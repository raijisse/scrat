import type { Account, DashboardData, DashboardLoan, Projection, Property, PropertyUpdate } from "../types";
import { accountPeriod } from "./growth";
import {
  computeMonthlyContributions, computeSavingsMonthlyGrowth, computeYearlyCheckpoints, monthlyGap,
  monthsToTargetWithInterest, streamTotals, type ProjectionStreams, type YearlyCheckpoint,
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
  /** false : sans « au rythme actuel » ni « avec X %/an » (dits à côté). */
  how?: boolean;
}

/**
 * Une seule phrase, cohérente (calc09) : la date d'atteinte, le mode de calcul,
 * et sa position par rapport à l'échéance — au lieu de « 3 ans 9 mois restants »
 * juxtaposé à « Au rythme actuel : 20 mois ✓ », qui se lisaient comme une
 * contradiction.
 */
export function goalSentence({ paceMonths, deadlineMonths, rate, rateLabel, now, how: withHow = true }: GoalSentenceInput): {
  text: string;
  tone: "reached" | "ahead" | "late" | "none";
} {
  if (paceMonths === 0) return { text: "Objectif atteint.", tone: "reached" };
  const how = !withHow ? "" : rate != null && rate > 0 ? ` avec ${rateLabel ?? `${rate * 100} %/an`}` : " au rythme actuel";
  const deadline = deadlineMonths != null ? monthLabel(now, deadlineMonths) : null;
  // Le constat, sans injonction ; l'échéance n'est pas redite entre
  // parenthèses (elle est affichée à côté de la phrase, avec son année).
  if (paceMonths == null) {
    return {
      text: `Hors d'atteinte${how}${deadline ? ` d'ici ${deadline}` : ""}.`,
      tone: "none",
    };
  }
  const when = monthLabel(now, paceMonths);
  if (deadlineMonths == null) return { text: `Atteint vers ${when}${how}.`, tone: "ahead" };
  if (deadlineMonths <= 0) return { text: `Atteint vers ${when}${how}, après l'échéance passée.`, tone: "late" };
  const gap = deadlineMonths - paceMonths;
  if (gap === 0) return { text: `Atteint vers ${when}${how}, pile à l'échéance.`, tone: "ahead" };
  return gap > 0
    ? { text: `Atteint vers ${when}${how}, ${formatDuration(gap)} avant l'échéance.`, tone: "ahead" }
    : { text: `Atteint vers ${when}${how}, ${formatDuration(-gap)} après l'échéance.`, tone: "late" };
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
  /** Versements mensuels supposés (« et si je versais… ») à la place des siens. */
  apports?: number;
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

/** Où en est l'objectif long terme, quand il sera atteint, et l'effort mensuel
 *  qui tient son échéance (même modèle, inversé). */
export function goalModel(input: GoalInput): GoalModel {
  const { target, netWorth, projection, now } = input;
  const current = netWorth?.total ?? 0;
  const streams = goalStreams(input);
  const paceMonths = monthsToTargetWithInterest(streams);
  const deadlineMonths = target.target_date ? monthsUntil(target.target_date, now) : null;
  const gap = paceMonths !== 0 && deadlineMonths != null ? monthlyGap(streams, deadlineMonths) : null;
  const paid = input.apports ?? computeMonthlyContributions(projection);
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

/**
 * La couleur de l'objectif long terme, même règle que l'année (paceTone) : le
 * patrimoine projeté à l'échéance contre la cible, « proche » quand il manque
 * au plus 10 % du chemin qui reste à faire. Sans échéance : atteignable ou non.
 */
export function goalTone(model: GoalModel): PaceTone {
  if (model.paceMonths === 0) return "ok";
  const d = model.deadlineMonths;
  if (d == null) return model.paceMonths != null ? "ok" : "far";
  if (d <= 0) return "far";
  const expected = streamTotals(model.streams, d)[d - 1];
  return paceTone(expected, model.target, model.target - model.current);
}

/** Arrondi d'affichage de l'effort : à la dizaine d'euros supérieure (ce qui
 *  « suffit » ne doit pas manquer de quelques euros). */
const tens = (x: number) => Math.ceil(x / 10 - 1e-9) * 10;

/**
 * La ligne de l'effort, sous la phrase de l'objectif : « 490 €/mois
 * suffisent · tu verses 755 € » ou « Il manque 210 €/mois ». `who` : le
 * prénom en vue foyer (« Sam verse »), absent pour soi (« tu verses »), null
 * pour ne pas dire ce qu'on verse (la ligne Hypothèses le dit déjà).
 */
export function effortParts(effort: GoalEffort, who?: string | null): RichText {
  const pays: RichText =
    who !== null && effort.current >= 0.5 ? [` · ${who ? `${who} verse` : "tu verses"} `, { money: effort.current }] : [];
  if (effort.needed > effort.current + 0.5) return ["Il manque ", { money: tens(effort.needed - effort.current) }, "/mois"];
  if (effort.needed <= 0) return ["Aucun versement nécessaire", ...pays];
  return [{ money: Math.min(tens(effort.needed), Math.round(effort.current)) }, "/mois suffisent", ...pays];
}
