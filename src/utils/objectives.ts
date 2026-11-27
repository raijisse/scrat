import type { Account, DashboardData, DashboardLoan, Projection, Property, PropertyUpdate } from "../types";
import { accountPeriod } from "./growth";
import {
  computeMonthlyContributions, computeSavingsMonthlyGrowth, computeYearlyCheckpoints, monthlyGap,
  monthsToTargetWithInterest, type ProjectionStreams, type YearlyCheckpoint,
} from "./projections";
import type { RichText } from "./richText";
import { monthlyRepayments } from "./propertyEquity";
import { localIsoDate } from "./dates";
import type { LivretStream } from "./livrets";

/**
 * Objectifs : l'objectif de l'année par compte (un SOLDE à atteindre au
 * 31 décembre, cf. projection.rs) et la phrase de l'objectif long terme.
 * Fonctions pures, dates « AAAA-MM-JJ ».
 */

type AnnualData = Pick<DashboardData, "accounts" | "entries" | "account_history"> & {
  projection?: Projection | null;
};

export interface AnnualRow {
  accountId: string;
  label: string;
  /** Solde visé au 31 décembre ; 0 = pas d'objectif. */
  target: number;
  /** Solde de départ : au 1er janvier, ou à l'entrée dans le suivi. */
  base: number;
  /** null = 1er janvier ; sinon date d'entrée dans le suivi cette année. */
  baseSince: string | null;
  current: number;
  /** Progression depuis la base : current − base (épargne + marché). */
  done: number;
  /** Dont versements nets depuis la base (le reste de `done` est l'effet marché). */
  saved: number;
  /** Progression prévue : target − base. */
  planned: number;
  /** done / planned en % (non borné) ; null sans objectif. */
  pct: number | null;
  reached: boolean;
}

export interface AnnualTotal extends Omit<AnnualRow, "accountId" | "label" | "baseSince"> {
  /** Ce qu'il reste pour amener chaque compte à sa cible : Σ max(0, cible − solde). */
  remaining: number;
  /** Progression comptée vers les cibles : planned − remaining (pct = counted / planned). */
  counted: number;
  /** Progression au-delà des cibles (done − counted) : un compte qui dépasse la
   *  sienne ne réduit pas le reste des autres. */
  beyond: number;
  /** Comptes qui dépassent leur cible pendant l'année (libellés). */
  beyondLabels: string[];
  /** Date de la base : null = 1er janvier ; « mixed » = comptes entrés dans le suivi à des dates différentes. */
  baseSince: string | null | "mixed";
}

export interface AnnualSummary {
  rows: AnnualRow[];
  /** Somme sur les comptes qui ont un objectif. */
  total: AnnualTotal | null;
}

function progress(done: number, planned: number, target: number): { pct: number | null; reached: boolean } {
  if (target <= 0) return { pct: null, reached: false };
  // Base déjà au-dessus de la cible au 1er janvier : atteint, et le % n'a pas de sens.
  if (planned <= 0) return { pct: null, reached: true };
  const pct = (done / planned) * 100;
  return { pct, reached: pct >= 100 };
}

/**
 * Objectifs de l'année, un seul pourcentage et une seule base (calc03/ux-d08) :
 * « +X € depuis janvier sur Y € prévus (Z %) ». Base, versements et effet
 * marché : la définition de la décomposition de l'année (accountPeriod du
 * 1er janvier au 31 décembre) — valeur tenue au 1er janvier, titres valorisés,
 * jamais un instantané partiel. Un compte entré dans le suivi en cours
 * d'année part de son premier relevé (hors versement du même jour) : son
 * arrivée n'est pas une progression.
 */
export function annualObjectives(data: AnnualData, year: number): AnnualSummary {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const rows: AnnualRow[] = data.accounts.map((a: Account) => {
    const p = accountPeriod(data.account_history[a.id], data.entries, a.id, from, to);
    const base = p ? p.start + p.ajoute : a.initial_balance;
    const current = p ? p.end : data.projection?.per_account.find((x) => x.account_id === a.id)?.current_balance ?? a.initial_balance;
    const saved = p ? p.versements : 0;
    const target = a.target > 0 ? a.target : 0;
    const done = current - base;
    const planned = target - base;
    return { accountId: a.id, label: a.label, target, base, baseSince: p?.addedOn ?? null, current, done, saved, planned, ...progress(done, planned, target) };
  });
  const withGoal = rows.filter((r) => r.target > 0);
  if (withGoal.length === 0) return { rows, total: null };
  const sum = (f: (r: AnnualRow) => number) => withGoal.reduce((t, r) => t + f(r), 0);
  const target = sum((r) => r.target);
  const base = sum((r) => r.base);
  const current = sum((r) => r.current);
  // Prévu et reste, bornés compte par compte de la même façon : un compte déjà
  // au-dessus de son objectif ne réduit ni l'effort prévu ni le reste ailleurs.
  // D'où prévu = progression comptée + reste, et le dépassement à part.
  const planned = sum((r) => Math.max(0, r.planned));
  const remaining = sum((r) => Math.max(0, r.target - r.current));
  const counted = planned - remaining;
  const done = current - base;
  const saved = sum((r) => r.saved);
  const beyondLabels = withGoal.filter((r) => r.current > r.target && r.current > r.base).map((r) => r.label);
  const reached = remaining <= 0;
  const sinces = new Set(withGoal.map((r) => r.baseSince));
  const baseSince = sinces.size === 1 ? [...sinces][0] : "mixed";
  return {
    rows,
    total: {
      target, base, current, done, saved, planned, remaining, counted, beyond: done - counted, beyondLabels, baseSince,
      pct: planned > 0 ? (counted / planned) * 100 : null,
      reached,
    },
  };
}

/**
 * Le pourcentage affiché d'un objectif de l'année. Atteint : on le dit, sans
 * « 14 600 % » quand la base touchait déjà presque la cible.
 */
export function progressLabel(pct: number | null, reached: boolean, fmt: (n: number) => string): string {
  if (pct == null) return reached ? "atteint dès janvier" : "—";
  if (!reached) return fmt(pct);
  return pct <= 200 ? `${fmt(pct)} · atteint` : "atteint";
}

// ─── Objectif long terme ─────────────────────────────────────────────────────

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « juil. 2028 » pour le mois `months` après `now`. */
export function monthLabel(now: Date, months: number): string {
  const d = new Date(now.getFullYear(), now.getMonth() + months, 1);
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/** « 2 ans 3 mois », « 14 mois », « 3 ans ». */
export function formatDuration(months: number): string {
  if (months < 24) return `${months} mois`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return rem > 0 ? `${years} ans ${rem} mois` : `${years} ans`;
}

export interface GoalSentenceInput {
  /** Mois avant d'atteindre la cible au rythme retenu ; 0 = atteinte ; null = hors d'atteinte. */
  paceMonths: number | null;
  /** Mois jusqu'à l'échéance (null sans date cible). */
  deadlineMonths: number | null;
  /** Taux appliqué (null = rythme actuel, sans hypothèse de rendement). */
  rate: number | null;
  /** « 4 %/an » déjà formaté (fmtPct). */
  rateLabel?: string;
  now: Date;
}

/**
 * Une seule phrase, cohérente (calc09) : la date d'atteinte, le mode de calcul,
 * et sa position par rapport à l'échéance — au lieu de « 3 ans 9 mois restants »
 * juxtaposé à « Au rythme actuel : 20 mois ✓ », qui se lisaient comme une
 * contradiction.
 */
export function goalSentence({ paceMonths, deadlineMonths, rate, rateLabel, now }: GoalSentenceInput): {
  text: string;
  tone: "reached" | "ahead" | "late" | "none";
} {
  if (paceMonths === 0) return { text: "Objectif atteint.", tone: "reached" };
  const how = rate != null && rate > 0 ? `avec ${rateLabel ?? `${rate * 100} %/an`}` : "au rythme actuel";
  const deadline = deadlineMonths != null ? monthLabel(now, deadlineMonths) : null;
  // Le constat, sans injonction ; l'échéance n'est pas redite entre
  // parenthèses (elle est affichée à côté de la phrase, avec son année).
  if (paceMonths == null) {
    return {
      text: `Hors d'atteinte ${how}${deadline ? ` d'ici ${deadline}` : ""}.`,
      tone: "none",
    };
  }
  const when = monthLabel(now, paceMonths);
  if (deadlineMonths == null) return { text: `Atteint vers ${when} ${how}.`, tone: "ahead" };
  if (deadlineMonths <= 0) return { text: `Atteint vers ${when} ${how}, après l'échéance passée.`, tone: "late" };
  const gap = deadlineMonths - paceMonths;
  if (gap === 0) return { text: `Atteint vers ${when} ${how}, pile à l'échéance.`, tone: "ahead" };
  return gap > 0
    ? { text: `Atteint vers ${when} ${how}, ${formatDuration(gap)} avant l'échéance.`, tone: "ahead" }
    : { text: `Atteint vers ${when} ${how}, ${formatDuration(-gap)} après l'échéance.`, tone: "late" };
}

/** Mois entiers entre `now` et une date « AAAA-MM-JJ » (calendrier). */
export function monthsUntil(iso: string, now: Date): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1;
  return (y - now.getFullYear()) * 12 + (m - now.getMonth());
}

// ─── Modèle d'un objectif long terme ─────────────────────────────────────────

export interface GoalInput {
  target: { amount: number; target_date: string | null };
  netWorth: { total: number; total_savings: number; total_equity: number } | null;
  projection: Projection | null;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  /** Prêts des biens : leur échéancier fait le capital remboursé à venir. */
  loans?: DashboardLoan[];
  /** Taux appliqué aux placements (0 ou null = rythme actuel). */
  rate: number | null;
  /** Livrets réglementés (livretStreams) : avec un taux, ils suivent le leur. */
  livrets?: LivretStream[];
  now: Date;
  /** Effet des projets mois par mois (utils/projects.ts). */
  adjust?: number[];
}

/** L'effort qui tient l'échéance (lot D, P1) : versements mensuels qui
 *  suffisent, et ceux d'aujourd'hui (programmés ou rythme moyen). */
export interface GoalEffort {
  needed: number;
  current: number;
}

export interface GoalModel {
  current: number;
  target: number;
  pct: number;
  paceMonths: number | null;
  deadlineMonths: number | null;
  checkpoints: YearlyCheckpoint[];
  /** null : pas d'échéance à venir, ou objectif déjà atteint. */
  effort: GoalEffort | null;
  /** Les flux du modèle (pour sommer plusieurs objectifs, cf. jointMonthsToTarget). */
  streams: ProjectionStreams;
}

/**
 * Les trois flux d'un objectif long terme (cf. ProjectionStreams) : les
 * placements capitalisent au taux et reçoivent leurs versements ; les livrets
 * suivent leur taux réglementé et leur plafond ; l'immobilier croît du seul
 * capital remboursé. Avec un taux, versements seuls : les gains passés
 * feraient double emploi avec lui. Sans taux, le rythme des 12 derniers mois,
 * livrets compris.
 */
export function goalStreams({ target, netWorth, projection, properties, propertyUpdates, loans, rate, livrets = [], now, adjust }: GoalInput): ProjectionStreams {
  const r = rate && rate > 0 ? rate : 0;
  const ls = r > 0 ? livrets : [];
  return {
    financialStart: (netWorth?.total_savings ?? 0) - ls.reduce((t, l) => t + l.balance, 0),
    savingsMonthly: r > 0
      ? computeMonthlyContributions(projection) - ls.reduce((t, l) => t + l.monthly, 0)
      : computeSavingsMonthlyGrowth(projection),
    realEstateStart: netWorth?.total_equity ?? 0,
    realEstateMonthly: monthlyRepayments({ properties, property_updates: propertyUpdates, loans }, localIsoDate(now), undefined, true),
    target: target.amount,
    annualRate: r,
    livrets: ls,
    ...(adjust?.length ? { adjust } : {}),
  };
}

/** Où en est l'objectif long terme, quand il sera atteint, et l'effort mensuel
 *  qui tient son échéance (même modèle, inversé). */
export function goalModel(input: GoalInput): GoalModel {
  const { target, netWorth, projection, now } = input;
  const current = netWorth?.total ?? 0;
  const streams = goalStreams(input);
  const paceMonths = monthsToTargetWithInterest(streams);
  const deadlineMonths = target.target_date ? monthsUntil(target.target_date, now) : null;
  const gap = paceMonths !== 0 && deadlineMonths != null ? monthlyGap(streams, deadlineMonths) : null;
  const paid = computeMonthlyContributions(projection);
  return {
    current,
    target: target.amount,
    pct: target.amount > 0 ? (current / target.amount) * 100 : 0,
    paceMonths,
    deadlineMonths,
    checkpoints: computeYearlyCheckpoints(streams, now),
    effort: gap == null ? null : { needed: paid + gap, current: paid },
    streams,
  };
}

/** Arrondi d'affichage de l'effort : à la dizaine d'euros supérieure (ce qui
 *  « suffit » ne doit pas manquer de quelques euros). */
const tens = (x: number) => Math.ceil(x / 10 - 1e-9) * 10;

/**
 * La ligne de l'effort, sous la phrase de l'objectif : « 490 €/mois
 * suffisent · tu verses 755 € » ou « Il manque 210 €/mois ». `who` : le
 * prénom en vue foyer (« Sam verse »), absent pour soi (« tu verses »).
 */
export function effortParts(effort: GoalEffort, who?: string): RichText {
  const pays: RichText = effort.current >= 0.5 ? [` · ${who ? `${who} verse` : "tu verses"} `, { money: effort.current }] : [];
  if (effort.needed > effort.current + 0.5) return ["Il manque ", { money: tens(effort.needed - effort.current) }, "/mois"];
  if (effort.needed <= 0) return ["Aucun versement nécessaire", ...pays];
  return [{ money: Math.min(tens(effort.needed), Math.round(effort.current)) }, "/mois suffisent", ...pays];
}
