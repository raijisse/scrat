import rules from "../rules/broker_fees.json";
import { invoke } from "../invoke-adapter";
import type {
  Account, AccountProjection, ConfirmedOccurrence, ConfirmItem, DashboardData, DueCoverage, DueOccurrence, EnvelopeType, FeeModel, InterestItem,
  PlanFields, PlanKind, PlanOccurrence, PlanOverrides, PlanProposal, Position, Projection, RecurringPlan,
} from "../types";
import { addMonths } from "./loans";
import { coverageStart, localId, round2, statementDays, type WriteTarget } from "./operations";

/**
 * Versements programmés, côté front : le même calcul que src-tauri/src/plans.rs
 * (échéances, frais, proposition) pour l'aperçu d'une correction avant de
 * confirmer et pour la démo, et les gestes envoyés au serveur — une requête
 * chacun. Rien n'est enregistré sans confirmation.
 */

// ─── Préréglages de frais (src/rules/broker_fees.json) ───────────────────────

export interface Bracket {
  up_to?: number;
  fixed?: number;
  pct?: number;
  min?: number;
}

export interface FeePreset {
  id: string;
  label: string;
  envelopes: EnvelopeType[];
  kinds: PlanKind[];
  brackets: Bracket[];
  cap_pct?: number;
}

export const FEE_PRESETS: FeePreset[] = rules.presets as FeePreset[];

export const presetById = (id: string): FeePreset | undefined => FEE_PRESETS.find((p) => p.id === id);

function presetFee(p: FeePreset, amount: number): number {
  const b = p.brackets.find((x) => x.up_to == null || amount <= x.up_to) ?? p.brackets[p.brackets.length - 1];
  const fee = b ? Math.max(b.min ?? 0, (b.fixed ?? 0) + (b.pct ?? 0) * amount) : 0;
  return p.cap_pct != null ? Math.min(fee, p.cap_pct * amount) : fee;
}

const cents = (x: number) => {
  const v = round2(x);
  return v === 0 ? 0 : v;
};

/** Frais d'un ordre de `amount`, au centime : le barème du préréglage, sinon max(min, fixe + % × ordre). */
export function feeFor(fees: FeeModel, amount: number): number {
  const p = fees.preset ? presetById(fees.preset) : undefined;
  const raw = p ? presetFee(p, amount) : Math.max(fees.min, fees.fixed + fees.pct * amount);
  return cents(Math.max(0, raw));
}

export type Broker = "boursobank" | "linxea" | "lucya";

const BROKERS: { id: Broker; pattern: RegExp }[] = [
  { id: "boursobank", pattern: /bourso/i },
  { id: "linxea", pattern: /linxea/i },
  { id: "lucya", pattern: /lucya|cardif/i },
];

/** Le courtier lu dans le nom du compte (« PEA BoursoBank », « AV Linxea ») ; null : inconnu. */
export function brokerOf(label: string): Broker | null {
  return BROKERS.find((b) => b.pattern.test(label))?.id ?? null;
}

/** Préréglages proposés pour ce compte : ceux de son courtier qui vont à son enveloppe et au geste. */
export function presetsFor(account: Pick<Account, "label" | "envelope_type">, kind: PlanKind): FeePreset[] {
  const broker = brokerOf(account.label);
  if (!broker) return [];
  return FEE_PRESETS.filter((p) => p.id.startsWith(`${broker}-`) && p.envelopes.includes(account.envelope_type) && p.kinds.includes(kind));
}

// ─── Échéances ───────────────────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** La date du plan dans le mois (jour 0 : le dernier ; au-delà du mois : son dernier jour). */
export function planDate(day: number, year: number, month: number): string {
  const last = lastDay(year, month);
  return `${year}-${pad2(month)}-${pad2(day === 0 ? last : Math.min(day, last))}`;
}

// ─── Cadence (S1) ────────────────────────────────────────────────────────────

/** Mois entre deux échéances : chaque mois, tous les 2 mois, chaque trimestre, semestre, année. */
export const CADENCES = [1, 2, 3, 6, 12] as const;

const CADENCE_LABEL: Record<number, string> = {
  1: "chaque mois", 2: "tous les 2 mois", 3: "chaque trimestre", 6: "chaque semestre", 12: "chaque année",
};

/** « chaque mois », « tous les 2 mois », « chaque trimestre »… */
export function cadenceLabel(every = 1): string {
  return CADENCE_LABEL[every] ?? `tous les ${every} mois`;
}

/** Le mois `month` (1–12) de `year` décalé de `by` mois. */
function shiftMonth(year: number, month: number, by: number): [number, number] {
  const k = year * 12 + (month - 1) + by;
  return [Math.floor(k / 12), (k % 12) + 1];
}

/** La première date du plan à partir de `from` (ce mois-ci si son jour n'est pas passé, sinon le suivant). */
export function nextPlanDate(day: number, from: string): string {
  const [y, m] = [+from.slice(0, 4), +from.slice(5, 7)];
  const here = planDate(day, y, m);
  if (here >= from) return here;
  const [ny, nm] = shiftMonth(y, m, 1);
  return planDate(day, ny, nm);
}

/** Une tous les `every_months` mois à partir du mois du début, jusqu'à aujourd'hui (et la fin),
 *  sauf un mois déjà réglé ; rien en pause (plans.rs `due_dates`). */
export function dueDates(plan: RecurringPlan, occurrences: PlanOccurrence[], today: string): string[] {
  if (plan.paused) return [];
  const end = plan.end_date && plan.end_date < today ? plan.end_date : today;
  const covered = new Set(occurrences.filter((o) => o.plan_id === plan.id).map((o) => o.date.slice(0, 7)));
  const out: string[] = [];
  let [year, month] = [+plan.start_date.slice(0, 4), +plan.start_date.slice(5, 7)];
  for (;;) {
    const date = planDate(plan.day_of_month, year, month);
    if (date > end) break;
    if (date >= plan.start_date && !covered.has(date.slice(0, 7))) out.push(date);
    [year, month] = shiftMonth(year, month, Math.max(1, plan.every_months ?? 1));
  }
  return out;
}

/**
 * Ce qui contient déjà l'échéance `date` (plans.rs `covered_by`) : un relevé
 * du compte après elle, ou (achat) un historique des parts qui commence après.
 */
export function coveredBy(
  d: Pick<DashboardData, "entries" | "operations" | "positions">,
  accountId: string,
  date: string,
  buys: boolean,
  today: string,
): DueCoverage | undefined {
  const after = statementDays(accountId, d.entries, d.operations ?? []).find((day) => day > date);
  if (after) return { kind: "statement", date: after };
  if (!buys) return undefined;
  const lines = d.positions.filter((p) => p.account_id === accountId);
  if (lines.length === 0) return undefined;
  const start = coverageStart(lines);
  if (start != null) return date < start ? { kind: "shares_history", date: start } : undefined;
  return date < today ? { kind: "shares_history" } : undefined;
}

/** Le plan propose-t-il encore des échéances ? (ni en pause, ni fini) */
export function isActive(plan: RecurringPlan, today: string): boolean {
  return !plan.paused && !(plan.end_date && plan.end_date < today);
}

// ─── Proposition ─────────────────────────────────────────────────────────────

/** Parts entières (PEA, PEA-PME, CTO) ou fractionnaires (assurance-vie, PER…). */
export const wholeShares = (e: EnvelopeType) => e === "pea" || e === "pea_pme" || e === "cto";

/** Parts achetables avec `budget`, arrondies vers le bas : jamais plus que le budget. */
export function affordableShares(budget: number, price: number, whole: boolean): number {
  if (!(budget > 0 && price > 0)) return 0;
  const raw = budget / price;
  return whole ? Math.floor(raw + 1e-9) : Math.floor(raw * 1e6 + 1e-6) / 1e6;
}

function checked(x: number | undefined, what: string, positive: boolean): number | undefined {
  if (x == null) return undefined;
  if (!Number.isFinite(x) || x < 0 || (positive && x === 0)) throw new Error(`${what} invalide`);
  return x;
}

/** Le plus de parts que `amount` paie, frais de l'ordre compris (plans.rs `shares_within`). */
function sharesWithin(amount: number, price: number, whole: boolean, fees: (order: number) => number): number {
  const fits = (n: number) => cents(n * price + fees(n * price)) <= amount;
  let n = affordableShares(amount - fees(amount), price, whole);
  for (let i = 0; i < 4; i++) {
    const more = affordableShares(amount - fees(n * price), price, whole);
    if (!(more > n && fits(more))) break;
    n = more;
  }
  while (n > 0 && !fits(n)) n = whole ? n - 1 : affordableShares(n * price - 0.01, price, false);
  return n;
}

/**
 * L'opération que confirmer enregistrerait (plans.rs `propose`) : le plus de
 * parts que le montant paie avec les frais de l'ordre exécuté (barème et
 * plafond sur l'ordre), le reste en espèces ; aucune part : versement seul,
 * sans frais. Lève une erreur sur une correction invalide.
 */
export function propose(
  plan: Pick<RecurringPlan, "kind" | "amount" | "fees" | "position_id">,
  envelope: EnvelopeType,
  close: { date: string; price: number } | null,
  overrides: PlanOverrides = {},
): PlanProposal {
  const amount = plan.amount;
  if (plan.kind === "deposit") {
    if (overrides.price != null || overrides.shares != null || overrides.fees != null) {
      throw new Error("Un versement programmé n'a ni cours, ni parts, ni frais");
    }
    return { price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: amount };
  }
  const typedPrice = checked(overrides.price, "Cours", true);
  const typedShares = checked(overrides.shares, "Parts", false);
  const typedFees = checked(overrides.fees, "Frais", false);
  const whole = wholeShares(envelope);
  if (typedShares != null && whole && !Number.isInteger(typedShares)) throw new Error("Parts entières sur ce compte");
  const [price, priceDate] = typedPrice != null
    ? [typedPrice, null]
    : close && close.price > 0 ? [close.price, close.date] : [null, null];
  const typed = typedFees != null ? cents(typedFees) : null;
  const shares = typedShares != null
    ? whole ? typedShares : Math.round(typedShares * 1e6) / 1e6
    : price == null ? null
    : typed != null ? affordableShares(amount - typed, price, whole)
    : sharesWithin(amount, price, whole, (order) => feeFor(plan.fees, order));
  const bought = shares != null && price != null && shares > 0;
  const fees = bought ? typed ?? feeFor(plan.fees, shares * price) : 0;
  const cost = bought ? cents(shares * price + fees) : 0;
  return {
    ...(plan.position_id ? { position_id: plan.position_id } : {}),
    price, price_date: priceDate, shares, fees, cost, remainder: cents(amount - cost),
  };
}

// ─── Objectifs : apports mensuels ────────────────────────────────────────────

/** D'où viennent les apports de la projection. */
export type ContributionSource = "plans" | "mixed" | "pace";

export const CONTRIBUTION_LABEL: Record<ContributionSource, string> = {
  plans: "Apports : programmés",
  mixed: "Apports : programmés + rythme moyen",
  pace: "Apports : rythme moyen",
};

/**
 * Apport mensuel d'un plan, en moyenne sur les 12 prochains mois : le montant
 * ÷ la cadence (un versement trimestriel de 600 € vaut 200 € par mois) ; une
 * fin proche le réduit. Lu par la projection (withPlans) : la cadence y est
 * comptée ici, sans toucher projection.rs.
 */
export function plannedMonthly(plan: RecurringPlan, today: string): number {
  const every = Math.max(1, plan.every_months ?? 1);
  if (!plan.end_date) return plan.amount / every;
  // Les 12 prochains mois : jusqu'au même jour, un an plus tard (exclu).
  const horizon = `${+today.slice(0, 4) + 1}${today.slice(4)}`;
  let year: number, month: number;
  // Les mois du plan (à partir de son début, de cadence en cadence) dans les 12 prochains mois.
  [year, month] = [+plan.start_date.slice(0, 4), +plan.start_date.slice(5, 7)];
  let kept = 0;
  for (;;) {
    const date = planDate(plan.day_of_month, year, month);
    if (date >= horizon) break;
    if (date >= today && date >= plan.start_date && date <= plan.end_date) kept++;
    [year, month] = shiftMonth(year, month, every);
  }
  return (plan.amount * kept) / 12;
}

/** Date d'objectif d'un compte à ce rythme (projection.rs, 10 ans au plus). */
function targetDateAt(a: AccountProjection, monthly: number, today: string): string | null {
  const remaining = a.target - a.current_balance;
  if (remaining <= 0) return today;
  const growth = monthly + a.monthly_avg_gain;
  if (!(growth > 0)) return null;
  const months = Math.ceil(remaining / growth);
  return months > 120 ? null : addMonths(today, months);
}

/**
 * Les plans actifs d'un compte remplacent son rythme moyen de versement (et
 * la date d'objectif qui en découle) ; les comptes sans plan gardent le leur.
 * Un achat dont la ligne a disparu ne compte pas. `delta` : l'écart d'apport
 * mensuel que cela fait (pour la tendance, qui contient déjà le rythme moyen).
 */
export function withPlans(
  projection: Projection | null,
  plans: RecurringPlan[],
  today: string,
  positions: Pick<Position, "id">[],
): { projection: Projection | null; source: ContributionSource; delta: number } {
  const lines = new Set(positions.map((p) => p.id));
  const planned = new Map<string, number>();
  for (const p of plans) {
    if (!isActive(p, today) || (p.kind === "buy" && !(p.position_id && lines.has(p.position_id)))) continue;
    planned.set(p.account_id, (planned.get(p.account_id) ?? 0) + plannedMonthly(p, today));
  }
  if (!projection || planned.size === 0) return { projection, source: "pace", delta: 0 };
  let delta = 0;
  let others = false;
  const per_account = projection.per_account.map((a) => {
    const monthly = planned.get(a.account_id);
    if (monthly == null) {
      if (Math.abs(a.monthly_avg_contribution) >= 0.5) others = true;
      return a;
    }
    delta += monthly - a.monthly_avg_contribution;
    return { ...a, monthly_avg_contribution: monthly, estimated_target_date: targetDateAt(a, monthly, today) };
  });
  return { projection: { ...projection, per_account }, source: others ? "mixed" : "plans", delta };
}

// ─── Gestes : une requête chacun ─────────────────────────────────────────────

const target = (o: WriteTarget) => (o.profileId ? { profileId: o.profileId } : {});

/** Le plan avec les ids du titulaire (vue foyer : ids préfixés). */
function localizePlan(f: PlanFields, owner?: string): PlanFields {
  return { ...f, account_id: localId(f.account_id, owner), ...(f.position_id ? { position_id: localId(f.position_id, owner) } : {}) };
}

/** Crée le plan, ou le modifie (`planId`). */
export function savePlan(fields: PlanFields, o: WriteTarget & { planId?: string } = {}): Promise<RecurringPlan> {
  const plan = localizePlan(fields, o.profileId);
  return o.planId
    ? invoke<RecurringPlan>("update_plan", { ...target(o), planId: localId(o.planId, o.profileId), plan })
    : invoke<RecurringPlan>("add_plan", { ...target(o), plan });
}

export function deletePlan(planId: string, o: WriteTarget = {}): Promise<boolean> {
  return invoke<boolean>("delete_plan", { ...target(o), planId: localId(planId, o.profileId) });
}

const hasOverrides = (o?: PlanOverrides): o is PlanOverrides => !!o && (o.price != null || o.shares != null || o.fees != null);

export function confirmDue(due: DueOccurrence, overrides?: PlanOverrides, o: WriteTarget = {}): Promise<ConfirmedOccurrence> {
  return invoke<ConfirmedOccurrence>("confirm_plan_occurrence", {
    ...target(o), planId: localId(due.plan_id, o.profileId), date: due.date, ...(hasOverrides(overrides) ? { overrides } : {}),
  });
}

export function skipDue(due: DueOccurrence, o: WriteTarget = {}): Promise<PlanOccurrence> {
  return invoke<PlanOccurrence>("skip_plan_occurrence", { ...target(o), planId: localId(due.plan_id, o.profileId), date: due.date });
}

/** « Annuler » après « Pas cette fois » : l'échéance redevient due. */
export function unskipDue(due: Pick<DueOccurrence, "plan_id" | "date">, o: WriteTarget = {}): Promise<boolean> {
  return invoke<boolean>("unskip_plan_occurrence", { ...target(o), planId: localId(due.plan_id, o.profileId), date: due.date });
}

/** « Tout confirmer » : une requête pour toutes, chacune vers son titulaire (vue foyer) ;
 *  `interest` : les intérêts de fin d'année des livrets (S2), rendus après les échéances. */
export function confirmAllDue(
  items: { due: DueOccurrence; overrides?: PlanOverrides; profileId?: string }[],
  interest: { accountId: string; year: number; amount: number; profileId?: string }[] = [],
): Promise<ConfirmedOccurrence[]> {
  const route = items.find((i) => i.profileId)?.profileId ?? interest.find((i) => i.profileId)?.profileId;
  const payload: ConfirmItem[] = items.map(({ due, overrides, profileId }) => ({
    ...(profileId ? { profile_id: profileId } : {}),
    plan_id: localId(due.plan_id, profileId),
    date: due.date,
    ...(hasOverrides(overrides) ? { overrides } : {}),
  }));
  const years: InterestItem[] = interest.map(({ accountId, year, amount, profileId }) => ({
    ...(profileId ? { profile_id: profileId } : {}), account_id: localId(accountId, profileId), year, amount,
  }));
  return invoke<ConfirmedOccurrence[]>("confirm_plan_occurrences", {
    ...(route ? { profileId: route } : {}), items: payload, ...(years.length ? { interest: years } : {}),
  });
}
