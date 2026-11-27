import type { DailyPoint, DashboardData, NetWorth, Projection } from "../../types";
import {
  computeMonthlyContributions, inTodayEuros, projectCompound, projectLinear, RANGE_POINTS, trendHistory,
} from "../../utils/projections";
import { monthlyRepayments } from "../../utils/propertyEquity";
import type { LivretStream } from "../../utils/livrets";
import type { ContributionSource } from "../../utils/plans";

/**
 * La courbe de la carte Projection (lot D, P2 et P4), pour un profil ou un
 * foyer : chaque personne avec son hypothèse (rendement ou rythme des 12
 * derniers mois), ses apports et sa fourchette ; le foyer est la somme.
 * Fonctions pures.
 */

export type TrendData = Pick<DashboardData, "history" | "accounts" | "entries" | "account_history" | "properties" | "property_updates" | "loans">;

export interface ProjectionMember {
  id: string;
  name: string;
  data: TrendData;
  netWorth: NetWorth | null;
  /** Projection du serveur, plans actifs à la place du rythme moyen (withPlans). */
  projection: Projection | null;
  livrets: LivretStream[];
  source: ContributionSource;
  /** Écart d'apport des plans sur le rythme moyen (pour la tendance). */
  delta: number;
  /** Rendement supposé ; null = rythme des 12 derniers mois. */
  rate: number | null;
}

/** Point projeté : central, et la fourchette (égale au central sans rendement). */
export interface RangePoint extends DailyPoint {
  low: number;
  high: number;
}

export interface MemberCurve {
  /** k = 0 (aujourd'hui) … horizon. */
  points: RangePoint[];
  /** Avec un rendement : versements mensuels ; sans : pente mensuelle. */
  monthly: number;
  rate: number | null;
}

/** Versements mensuels de la personne (programmés ou rythme moyen). */
export const apportsOf = (m: ProjectionMember) => computeMonthlyContributions(m.projection);

/**
 * La courbe d'une personne sur `months` mois. `apports` : versements mensuels
 * supposés à la place des siens (« et si je versais… ») ; sans rendement,
 * l'écart s'ajoute à la pente. null sans historique exploitable.
 */
export function memberCurve(m: ProjectionMember, months: number, now: Date, apports?: number): MemberCurve | null {
  const extra = apports != null ? apports - apportsOf(m) : 0;
  if (m.rate === null) {
    const p = projectLinear(trendHistory(m.data), months, now, m.delta + extra);
    return p && { points: p.points.map((x) => ({ ...x, low: x.total, high: x.total })), monthly: p.monthlyRate, rate: null };
  }
  const run = (rate: number) =>
    projectCompound(m.data.history, months, {
      realEstateStart: m.netWorth?.total_equity ?? 0,
      realEstateMonthly: monthlyRepayments(m.data),
      monthlyContribution: apports ?? apportsOf(m),
      annualRate: rate,
      livrets: m.livrets,
    });
  const mid = run(m.rate);
  const low = run(Math.max(0, m.rate - RANGE_POINTS));
  const high = run(m.rate + RANGE_POINTS);
  if (!mid || !low || !high) return null;
  return {
    points: mid.points.map((x, k) => ({ date: x.date, total: x.total, low: low.points[k].total, high: high.points[k].total })),
    monthly: mid.monthlyContribution,
    rate: m.rate,
  };
}

export interface HouseholdCurve {
  points: RangePoint[];
  /** Somme des versements (ou pentes) mensuels. */
  monthly: number;
  /** Chaque personne a un rendement supposé (sinon, la tendance de l'une au moins). */
  allRated: boolean;
  noneRated: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const nd = Math.min(d, new Date(ny, nm + 1, 0).getDate());
  return `${ny}-${pad2(nm + 1)}-${pad2(nd)}`;
}

/**
 * Projection du foyer = la somme des projections de chacun (P2), au lieu de
 * prolonger la pente de la courbe fusionnée : chaque personne garde son
 * hypothèse. Une personne sans courbe compte pour sa valeur d'aujourd'hui.
 * `start` : le dernier point de la courbe affichée (jonction) ; l'écart entre
 * lui et la somme des points de départ est reporté tel quel, pour que le
 * pointillé parte du point affiché. `real` : en euros d'aujourd'hui.
 * `adjust` : effet des projets mois par mois (utils/projects.ts), ajouté
 * avant l'inflation ; au-delà de sa longueur, sa dernière valeur.
 */
export function householdCurve(
  members: ProjectionMember[],
  months: number,
  now: Date,
  opts: { start?: DailyPoint; apports?: Record<string, number | undefined>; real?: boolean; adjust?: number[] } = {},
): HouseholdCurve | null {
  if (months <= 0 || members.length === 0) return null;
  const curves = members.map((m) => memberCurve(m, months, now, opts.apports?.[m.id]));
  if (curves.every((c) => c === null)) return null;
  const startOf = (m: ProjectionMember, c: MemberCurve | null) =>
    c ? c.points[0].total : m.data.history[m.data.history.length - 1]?.total ?? m.netWorth?.total ?? 0;
  const base = members.reduce((t, m, i) => t + startOf(m, curves[i]), 0);
  const first = curves.find((c) => c !== null)!.points[0];
  const start = opts.start ?? { date: first.date, total: base };
  const shift = start.total - base;
  const deflate = (x: number, k: number) => (opts.real ? inTodayEuros(x, k) : x);
  const points: RangePoint[] = [];
  const adjustAt = (k: number) => (opts.adjust?.length ? opts.adjust[Math.min(k, opts.adjust.length - 1)] : 0);
  for (let k = 0; k <= months; k++) {
    let total = shift + adjustAt(k);
    let low = shift + adjustAt(k);
    let high = shift + adjustAt(k);
    members.forEach((m, i) => {
      const p = curves[i]?.points[k];
      const flat = startOf(m, curves[i]);
      total += p?.total ?? flat;
      low += p?.low ?? flat;
      high += p?.high ?? flat;
    });
    points.push({
      date: k === 0 ? start.date : addMonthsIso(start.date, k),
      total: Math.max(0, deflate(total, k)),
      low: Math.max(0, deflate(low, k)),
      high: Math.max(0, deflate(high, k)),
    });
  }
  const rated = members.filter((m) => m.rate !== null).length;
  return {
    points,
    monthly: curves.reduce((t, c) => t + (c?.monthly ?? 0), 0),
    allRated: rated === members.length,
    noneRated: rated === 0,
  };
}
