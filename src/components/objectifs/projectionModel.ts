import type { DailyPoint, DashboardData, NetWorth, Projection } from "../../types";
import { computeMonthlyContributions, inTodayEuros, RANGE_POINTS, streamTotals } from "../../utils/projections";
import { goalStreams } from "../../utils/objectives";
import { localIsoDate } from "../../utils/dates";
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
 * La courbe d'une personne sur `months` mois : le même moteur que la phrase
 * « Atteint vers … » (goalStreams, Régis 30/11). Avec un rendement, les
 * versements capitalisés au taux (livrets au leur) ; sans, les versements et
 * gains moyens de chaque compte sur 12 mois, hors mois exceptionnels, plans
 * compris. L'immobilier croît du capital remboursé. `apports` : versements
 * mensuels supposés à la place des siens (« et si je versais… »).
 */
export function memberCurve(m: ProjectionMember, months: number, now: Date, apports?: number): MemberCurve | null {
  if (months <= 0) return null;
  const streams = (rate: number | null) =>
    goalStreams({
      target: { amount: 0, target_date: null }, netWorth: m.netWorth, projection: m.projection, properties: m.data.properties,
      propertyUpdates: m.data.property_updates, loans: m.data.loans, rate, livrets: m.livrets, now, apports,
    });
  const run = (rate: number | null) => {
    const s = streams(rate);
    const start = s.financialStart + s.realEstateStart + (s.livrets ?? []).reduce((t, l) => t + l.balance, 0);
    return { start, totals: streamTotals(s, months), monthly: s.savingsMonthly + (s.livrets ?? []).reduce((t, l) => t + l.monthly, 0) };
  };
  const mid = run(m.rate);
  const low = m.rate === null ? mid : run(Math.max(0, m.rate - RANGE_POINTS));
  const high = m.rate === null ? mid : run(m.rate + RANGE_POINTS);
  const date0 = m.data.history[m.data.history.length - 1]?.date ?? localIsoDate(now);
  const at = (r: typeof mid, k: number) => (k === 0 ? r.start : r.totals[k - 1]);
  const points: RangePoint[] = [];
  for (let k = 0; k <= months; k++) {
    points.push({ date: k === 0 ? date0 : addMonthsIso(date0, k), total: at(mid, k), low: at(low, k), high: at(high, k) });
  }
  return { points, monthly: mid.monthly, rate: m.rate };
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
 */
export function householdCurve(
  members: ProjectionMember[],
  months: number,
  now: Date,
  opts: { start?: DailyPoint; apports?: Record<string, number | undefined>; real?: boolean } = {},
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
  for (let k = 0; k <= months; k++) {
    let total = shift;
    let low = shift;
    let high = shift;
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
