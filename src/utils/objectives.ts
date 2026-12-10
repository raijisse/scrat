import type { Account, DashboardData, DashboardLoan, Projection, Property, PropertyUpdate } from "../types";
import { accountPeriod } from "./growth";
import { computeMonthlyContributions, computeSavingsMonthlyGrowth, type ProjectionStreams } from "./projections";
import { monthlyRepayments } from "./propertyEquity";
import { localIsoDate } from "./dates";
import type { LivretStream } from "./livrets";

/**
 * Objectifs : l'objectif de l'année par compte (un SOLDE à atteindre au
 * 31 décembre, cf. projection.rs) et les flux de la projection du patrimoine.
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
  /** Ce qu'il reste pour atteindre le solde visé : max(0, cible − solde). Un seul
   *  solde (Régis, 30/11) : l'avance d'un compte compense le retard d'un autre. */
  remaining: number;
  /** Date de la base : null = 1er janvier ; « mixed » = comptes entrés dans le suivi à des dates différentes. */
  baseSince: string | null | "mixed";
}

export interface AnnualSummary {
  rows: AnnualRow[];
  /** Somme sur les comptes qui ont un objectif. */
  total: AnnualTotal | null;
}

function progress(done: number, planned: number, current: number, target: number): { pct: number | null; reached: boolean } {
  if (target <= 0) return { pct: null, reached: false };
  // Base déjà au-dessus de la cible au 1er janvier : le % n'a pas de sens.
  return { pct: planned > 0 ? (done / planned) * 100 : null, reached: current >= target };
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
    return { accountId: a.id, label: a.label, target, base, baseSince: p?.addedOn ?? null, current, done, saved, planned, ...progress(done, planned, current, target) };
  });
  const withGoal = rows.filter((r) => r.target > 0);
  if (withGoal.length === 0) return { rows, total: null };
  const sum = (f: (r: AnnualRow) => number) => withGoal.reduce((t, r) => t + f(r), 0);
  const target = sum((r) => r.target);
  const base = sum((r) => r.base);
  const current = sum((r) => r.current);
  const sinces = new Set(withGoal.map((r) => r.baseSince));
  const baseSince = sinces.size === 1 ? [...sinces][0] : "mixed";
  // Un seul solde : progression + reste = prévu, tous les comptes visés comptés,
  // y compris ceux qui étaient déjà au-dessus de leur cible au 1er janvier.
  return {
    rows,
    total: {
      target, base, current, baseSince,
      done: current - base,
      saved: sum((r) => r.saved),
      planned: target - base,
      remaining: Math.max(0, target - current),
      ...progress(current - base, target - base, current, target),
    },
  };
}

// ─── Rythme de l'année ───────────────────────────────────────────────────────

/** ok : atteint au rythme actuel ; near : il manquerait au plus 10 % du prévu ; far : au-delà. */
export type PaceTone = "ok" | "near" | "far";

/** La couleur d'une progression vers une cible : `expected` = solde attendu à l'échéance. */
export function paceTone(expected: number, target: number, planned: number): PaceTone {
  if (expected >= target) return "ok";
  return target - expected <= 0.1 * Math.max(0, planned) ? "near" : "far";
}

const DAYS_PER_MONTH = 30.4375;
const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/**
 * Le rythme de l'année, pour la couleur de « +X / Y » : celui de la projection
 * (versements + gains moyens des 12 derniers mois, hors mois exceptionnels,
 * versements programmés à la place quand il y en a — cf. withPlans), sur les
 * seuls comptes visés, prolongé jusqu'au 31 décembre.
 */
export function annualPace(summary: AnnualSummary, projection: Projection | null, today: string): { monthly: number; expected: number; tone: PaceTone } {
  const t = summary.total;
  if (!t) return { monthly: 0, expected: 0, tone: "far" };
  const goals = new Set(summary.rows.filter((r) => r.target > 0).map((r) => r.accountId));
  const monthly = (projection?.per_account ?? [])
    .filter((a) => goals.has(a.account_id))
    .reduce((s, a) => s + a.monthly_avg_contribution + a.monthly_avg_gain, 0);
  const left = Math.max(0, dayNumber(`${today.slice(0, 4)}-12-31`) - dayNumber(today)) / DAYS_PER_MONTH;
  const expected = t.current + monthly * left;
  return { monthly, expected, tone: t.reached ? "ok" : paceTone(expected, t.target, t.planned) };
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

// ─── Flux de la projection du patrimoine ─────────────────────────────────────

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
  /** Versements mensuels supposés (« et si je versais… ») à la place des siens. */
  apports?: number;
}

/**
 * Les trois flux d'un objectif long terme (cf. ProjectionStreams) : les
 * placements capitalisent au taux et reçoivent leurs versements ; les livrets
 * suivent leur taux réglementé et leur plafond ; l'immobilier croît du seul
 * capital remboursé. Avec un taux, versements seuls : les gains passés
 * feraient double emploi avec lui. Sans taux, le rythme des 12 derniers mois,
 * livrets compris.
 */
export function goalStreams({ target, netWorth, projection, properties, propertyUpdates, loans, rate, livrets = [], now, apports }: GoalInput): ProjectionStreams {
  const r = rate && rate > 0 ? rate : 0;
  const ls = r > 0 ? livrets : [];
  // Apports supposés : l'écart avec les siens s'ajoute au rythme.
  const extra = apports != null ? apports - computeMonthlyContributions(projection) : 0;
  return {
    financialStart: (netWorth?.total_savings ?? 0) - ls.reduce((t, l) => t + l.balance, 0),
    savingsMonthly: extra + (r > 0
      ? computeMonthlyContributions(projection) - ls.reduce((t, l) => t + l.monthly, 0)
      : computeSavingsMonthlyGrowth(projection)),
    realEstateStart: netWorth?.total_equity ?? 0,
    realEstateMonthly: monthlyRepayments({ properties, property_updates: propertyUpdates, loans }, localIsoDate(now), undefined, true),
    target: target.amount,
    annualRate: r,
    livrets: ls,
  };
}
