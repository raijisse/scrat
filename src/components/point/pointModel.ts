import type {
  Account, DashboardLoan, DueOccurrence, EnvelopeSummary, EnvelopeType, Entry, PlanProposal, Portfolio, Position, Projection,
  Property, PropertyUpdate,
} from "../../types";
import type { DividendReceived, OperationRecord } from "../../types";
import { splitScopedId } from "../../ScopeContext";
import type { InterestDue } from "../../utils/interestDues";
import { PFU_RATE } from "../../utils/exitTax";
import { statementDays } from "../../utils/operations";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { localIsoDate } from "../../utils/dates";
import { lastCash } from "../../utils/cash";
import { roundParts, splitParts, valuationKind, type PeriodBreakdown, type SplitInput, type ValuationKind } from "../../utils/growth";
import { crdAt, hasLoans, netOf, propertyCurve, repaidBetween, statementCrd, type EquityData } from "../../utils/propertyEquity";

/**
 * « Faire le point » pas à pas : quelles étapes, dans quel ordre, avec quelles
 * valeurs pré-remplies. Fonctions pures — l'écran (PointFlow) n'orchestre que
 * la saisie et les écritures.
 */

export interface PointInput {
  accounts: Account[];
  entries: Entry[];
  positions: Position[];
  portfolios: Record<string, Portfolio>;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  loans?: DashboardLoan[];
  envelopeSummaries?: EnvelopeSummary[];
  projection?: Projection | null;
  /** Échéances des versements programmés (serveur) : celles du compte, pas
   *  déjà dans un relevé, sont comptées dans son étape (D1). */
  dues?: DueOccurrence[];
  /** Comptes qui ont un programme actif : ses échéances disent quand il est
   *  versé, le rythme moyen ne se propose pas en plus (S1, lot D). */
  programmed?: Set<string>;
  /** Intérêts de l'année passée des livrets, à confirmer dès janvier (S2). */
  interest?: InterestDue[];
  /** Dividendes estimés par le serveur (brut, ligne × date de détachement) (S4). */
  dividends?: DividendReceived[];
  /** Journal : un dividende déjà saisi ne se propose pas (S4). */
  operations?: Pick<OperationRecord, "id" | "kind" | "date" | "account_id">[];
}

/** À qui appartient un id : en foyer, préfixé « profil:id » ; sinon le profil affiché. */
export interface OwnerCtx {
  isFoyer: boolean;
  /** Profil affiché (périmètre profil) ou profil courant (foyer). */
  profileId: string;
  /** Ordre des profils du périmètre (pastille pleine pour le premier). */
  memberOrder: string[];
  /** Ordre des étapes, s'il diffère : en foyer, la personne de l'appareil
   *  d'abord (C2) ; ses comptes ouvrent le point. */
  stepOrder?: string[];
}

/** L'ordre des étapes : la personne de l'appareil (`first`) d'abord, si elle est du périmètre. */
export function personFirst(memberOrder: string[], first: string | undefined): string[] {
  return first && memberOrder.includes(first) ? [first, ...memberOrder.filter((m) => m !== first)] : memberOrder;
}

/** Relevés par personne, dans `order` (intro du foyer : « Sam 6 · Camille 6 »).
 *  Un bien commun compte pour le premier de ses propriétaires dans l'ordre. */
export function stepsByPerson(steps: (Pick<PointStep, "owners"> & { lines?: { owners: string[] }[] })[], order: string[]): { profileId: string; count: number }[] {
  const rank = (p: string) => (order.includes(p) ? order.indexOf(p) : order.length);
  const counts = new Map<string, number>();
  // « Sans mouvement » : un relevé par compte, chacun chez son titulaire.
  for (const s of steps.flatMap((x) => x.lines ?? [x])) {
    const first = [...s.owners].sort((a, b) => rank(a) - rank(b))[0];
    if (first) counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  return [...counts].map(([profileId, count]) => ({ profileId, count })).sort((a, b) => rank(a.profileId) - rank(b.profileId));
}

export function ownerOf(id: string, ctx: OwnerCtx): { profileId: string; localId: string } {
  if (ctx.isFoyer) {
    const s = splitScopedId(id);
    if (s) return s;
  }
  return { profileId: ctx.profileId, localId: id };
}

export interface PointPosition {
  id: string;
  localId: string;
  ticker: string;
  label: string;
  shares: number;
  avgCost: number;
  /** Cours du jour ; null si la cotation manque (on retombe sur le PRU). */
  price: number | null;
  /** Ligne sans cotation valorisée à son dernier cours saisi : le jour de ce cours (lot F). */
  manual?: string | null;
}

export interface PropertyRef {
  id: string;
  localId: string;
  profileId: string;
  share: number;
}

interface StepBase {
  /** Clé stable de l'étape (id du compte, ou « bien:<libellé> »). */
  key: string;
  label: string;
  /** Profils concernés : un bien commun en a deux. */
  owners: string[];
  /** Dernière saisie (AAAA-MM-JJ), null si jamais. */
  lastDate: string | null;
  /** Valeur affichée dans l'intro. */
  value: number;
}

/** Ce qu'un compte attend en plus de son relevé : compté dans la saisie
 *  pré-remplie, enregistré avec le relevé (Enregistrer). */
interface Awaited {
  /** Échéances programmées à confirmer (D1), figées à l'arrivée. */
  dues?: DueOccurrence[];
  /** Intérêts (S2), dividendes (S4) arrivés depuis le dernier relevé, non saisis. */
  income?: AwaitedIncome[];
  /** Espèces du dernier relevé, quand `lastCash` compte déjà ce qui est attendu. */
  recordedCash?: number;
}

export interface CashStep extends StepBase, Awaited {
  kind: "cash";
  accountId: string;
  localId: string;
  profileId: string;
  envelope: EnvelopeType;
  valuation: ValuationKind;
  lastCash: number;
  /** L'écart peut contenir des intérêts ou de l'effet marché (AV, PER, PEE,
   *  livret qui a passé le 1er janvier) : « dont versé » n'en est pas déduit. */
  ambiguous: boolean;
  /** Versement mensuel régulier lu sur les saisies (regularMonthly) : seul
   *  lui pré-remplit « dont versé » d'un compte ambigu ; 0 sinon. */
  regularMonthly: number;
  /** Versement qui revient (même montant, cadence fixe) : « Programmer ? » (S1). */
  recurring?: Recurring | null;
  /** Versement mensuel moyen (projection) : proposé d'un geste, jamais pré-rempli. */
  habitualMonthly: number;
  /** % du plafond réglementaire, s'il y en a un. */
  ceilingPct: number | null;
  /** Plafond réglementaire : sur le solde (livrets) ou sur les versements
   *  (PEA) ; `amount` = la base actuelle (solde ou cumul versé). */
  ceiling?: { plafond: number; basis: "balance" | "deposits"; amount: number } | null;
}

export interface PortfolioStep extends StepBase, Awaited {
  kind: "portfolio";
  accountId: string;
  localId: string;
  profileId: string;
  envelope: EnvelopeType;
  lastCash: number;
  positions: PointPosition[];
}

export interface PropertyStep extends StepBase {
  kind: "property";
  refs: PropertyRef[];
  /** Somme des quotes-parts du périmètre. */
  share: number;
  lastValue: number;
  lastCrd: number;
  /** Avec un prêt : le CRD du jour selon son échéancier, affiché sans être demandé. */
  loanCrd: number | null;
}

/**
 * « Sans mouvement » (S3) : les comptes hors marché qui n'ont pas bougé,
 * réunis en une étape finale. « Rien n'a bougé » relève chacun à son dernier
 * solde ; toucher une ligne la corrige. Chaque ligne montre son solde.
 */
export interface QuietStep extends StepBase {
  kind: "quiet";
  lines: CashStep[];
}

export type PointStep = CashStep | PortfolioStep | PropertyStep | QuietStep;
/** Une étape de compte (un relevé de compte). */
export type AccountStep = CashStep | PortfolioStep;
export const isAccountStep = (s: PointStep): s is AccountStep => s.kind === "cash" || s.kind === "portfolio";

export const QUIET_KEY = "sans-mouvement";

/**
 * Un compte sans mouvement : hors marché (livret, compte courant…), au
 * versé lisible (pas d'intérêts en suspens), sans échéance ni revenu
 * attendu, et sans versement ni retrait depuis deux relevés : ses deux
 * derniers relevés n'en ont pas, ou son dernier, qui n'en a pas, date d'avant
 * le mois dernier (le compte a déjà été passé au moins un point).
 */
export function isQuiet(step: PointStep, entries: Pick<Entry, "account_id" | "date" | "contribution">[], now: Date): step is CashStep {
  if (step.kind !== "cash" || (step.valuation !== "livrets" && step.valuation !== "autres")) return false;
  if (step.ambiguous || step.lastDate == null || step.dues?.length || step.income?.length) return false;
  const own = entries.filter((e) => e.account_id === step.accountId).sort((a, b) => a.date.localeCompare(b.date));
  const still = (e?: { contribution: number }) => e != null && Math.abs(e.contribution) < 0.005;
  const [before, last] = own.length > 1 ? own.slice(-2) : [undefined, own[0]];
  if (!still(last)) return false;
  return still(before) || last.date < monthStartIso(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

/** Il faut au moins deux comptes pour les réunir : seul, un compte garde son étape. */
const QUIET_MIN = 2;

/** Les comptes sans mouvement réunis en une étape, à la fin ; moins de deux : les étapes telles quelles. */
export function gatherQuiet(steps: PointStep[], entries: Pick<Entry, "account_id" | "date" | "contribution">[], now: Date): PointStep[] {
  const quiet = steps.filter((s): s is CashStep => isQuiet(s, entries, now));
  if (quiet.length < QUIET_MIN) return steps;
  const owners = [...new Set(quiet.map((s) => s.profileId))];
  const group: QuietStep = {
    kind: "quiet", key: QUIET_KEY, label: "Sans mouvement", owners, lastDate: null,
    value: round2(quiet.reduce((t, s) => t + s.lastCash, 0)), lines: quiet,
  };
  return [...steps.filter((s) => !quiet.includes(s as CashStep)), group];
}

/** Ordre des enveloppes dans le point : l'épargne réglementée, puis les placements. */
const ENVELOPE_ORDER: EnvelopeType[] = [
  "livret_a", "ldds", "lep", "pel", "pea", "pea_pme", "assurance_vie", "per", "pee", "cto", "other",
];

export function monthStartIso(now: Date): string {
  return localIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « novembre » ; « Point de novembre » / « Point d'octobre ». */
export function monthName(now: Date): string {
  return MONTHS[now.getMonth()];
}
export function pointTitle(now: Date): string {
  const m = monthName(now);
  return /^[aeiou]/.test(m) ? `Point d'${m}` : `Point de ${m}`;
}

function lastDates<T>(items: T[], key: (t: T) => string, date: (t: T) => string): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of items) {
    const k = key(it);
    const d = date(it);
    if (d > (out.get(k) ?? "")) out.set(k, d);
  }
  return out;
}

function daysBetween(a: string, b: string): number {
  const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Les étapes du point. Même règle que le badge de la sidebar (countPointItems) :
 * tout compte dont la dernière saisie précède le 1er du mois — y compris un
 * compte à positions, dont liquidités et quantités sont saisies à la main —
 * et tout bien sans relevé ce mois-ci ; un bien commun aux deux profils du
 * foyer est une seule étape. Un compte périmé compte même si un autre est à
 * jour (calc07). `all` : tout reprendre, même à jour (« refaire le point »).
 * Ordre : par profil (la personne de l'appareil d'abord), puis par
 * enveloppe ; les biens à la fin.
 */
export function buildPointSteps(input: PointInput, ctx: OwnerCtx, now: Date, all = false): PointStep[] {
  const monthStart = monthStartIso(now);
  const today = localIsoDate(now);
  const lastEntry = lastDates(input.entries, (e) => e.account_id, (e) => e.date);
  const order = ctx.stepOrder ?? ctx.memberOrder;
  const ownerRank = (p: string) => {
    const i = order.indexOf(p);
    return i < 0 ? order.length : i;
  };

  const accounts = input.accounts
    .map((a, i) => ({ a, i, owner: ownerOf(a.id, ctx), last: lastEntry.get(a.id) ?? null }))
    .filter((x) => all || x.last === null || x.last < monthStart)
    .sort(
      (x, y) =>
        ownerRank(x.owner.profileId) - ownerRank(y.owner.profileId) ||
        ENVELOPE_ORDER.indexOf(x.a.envelope_type) - ENVELOPE_ORDER.indexOf(y.a.envelope_type) ||
        x.i - y.i,
    );

  const steps: PointStep[] = accounts.map(({ a, owner, last }) => {
    const cash = lastCash(a.id, input.entries, input.accounts);
    const lines = input.portfolios[a.id]?.lines ?? [];
    // Une ligne vendue (0 part, gardée pour son historique) n'est plus détenue.
    const positions: PointPosition[] = input.positions
      .filter((p) => p.account_id === a.id && p.shares > 0)
      .map((p) => ({
        id: p.id,
        localId: ownerOf(p.id, ctx).localId,
        ticker: p.ticker,
        label: p.label,
        shares: p.shares,
        avgCost: p.avg_cost,
        price: lines.find((l) => l.position.id === p.id)?.current_price ?? null,
        manual: lines.find((l) => l.position.id === p.id)?.manual_price_date ?? null,
      }));
    const dues = (input.dues ?? []).filter((d) => d.account_id === a.id && !d.covered_by);
    const base = {
      key: a.id, label: a.label, owners: [owner.profileId], lastDate: last, accountId: a.id, localId: owner.localId, profileId: owner.profileId,
      envelope: a.envelope_type, ...(dues.length ? { dues } : {}),
    };
    if (positions.length > 0) {
      const dividends = awaitedDividends(a, input, today);
      return {
        ...base, kind: "portfolio", lastCash: cash, positions, value: portfolioValue(cash, positions, positions.map((p) => p.shares)),
        ...(dividends.length ? { income: dividends } : {}),
      };
    }
    const valuation = valuationKind(a);
    const ceiling = input.envelopeSummaries?.find((e) => e.account_id === a.id && e.plafond != null);
    const interest: AwaitedIncome[] = (input.interest ?? [])
      .filter((i) => i.accountId === a.id)
      .map((i) => ({ key: i.key, kind: "interest", label: `Intérêts ${i.year}`, date: i.date, amount: i.amount }));
    return {
      ...base,
      ...(interest.length ? { income: interest } : {}),
      kind: "cash",
      valuation,
      lastCash: cash,
      value: cash,
      ambiguous: cashGapAmbiguous(valuation, last, today),
      regularMonthly: regularMonthly(input.entries, a.id, now),
      recurring: recurringDeposit(input.entries, a.id, today),
      habitualMonthly: input.programmed?.has(a.id) ? 0 : input.projection?.per_account.find((p) => p.account_id === a.id)?.monthly_avg_contribution ?? 0,
      ceilingPct: ceiling ? ceiling.pct : null,
      ceiling: ceiling?.plafond != null
        ? { plafond: ceiling.plafond, basis: ceiling.basis === "deposits" ? "deposits" : "balance", amount: ceiling.basis_amount }
        : null,
    };
  });

  // Biens : regroupés par libellé (un bien commun = une étape, écrit chez chacun).
  const groups = new Map<string, Property[]>();
  for (const p of input.properties) {
    const k = normalizeLabel(p.label);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const [k, props] of groups) {
    const ups = input.propertyUpdates
      .filter((u) => props.some((p) => p.id === u.property_id))
      .sort((a, b) => a.date.localeCompare(b.date));
    // Copie de référence, comme la fiche du bien (mergeProperties) : la plus
    // récemment relevée, le premier profil (le courant) à date égale. Deux
    // copies peuvent diverger le même jour ; Enregistrer réécrit les deux avec
    // ce qui est affiché, il ne doit pas reprendre l'autre (incident du 12/11/2026).
    const lastOf = (id: string) => ups.filter((u) => u.property_id === id).pop();
    const ref = props.reduce((best, p) => ((lastOf(p.id)?.date ?? "") > (lastOf(best.id)?.date ?? "") ? p : best));
    const last = lastOf(ref.id);
    // À faire tant qu'UNE des copies (un bien commun en a une par profil) n'a
    // pas son relevé du mois : sinon, après un point en vue profil, la copie
    // de l'autre resterait sur l'ancienne estimation.
    const fresh = props.every((p) => ups.some((u) => u.property_id === p.id && u.date >= monthStart));
    if (!all && fresh) continue;
    const refs = props
      .map((p) => ({ id: p.id, ...ownerOf(p.id, ctx), share: p.share }))
      .sort((a, b) => ownerRank(a.profileId) - ownerRank(b.profileId));
    const share = refs.reduce((t, r) => t + r.share, 0);
    // Chaque copie porte la valeur et le CRD du bien entier.
    const lastValue = last?.estimated_value ?? props[0].purchase_price;
    const lastCrd = last ? statementCrd(last) : 0;
    const equity = { properties: input.properties, property_updates: input.propertyUpdates, loans: input.loans };
    const withLoan = props.find((p) => hasLoans(equity, p.id));
    steps.push({
      kind: "property",
      key: `bien:${k}`,
      label: props[0].label,
      owners: refs.map((r) => r.profileId),
      lastDate: last?.date ?? null,
      value: share * (lastValue - lastCrd),
      refs,
      share,
      lastValue,
      lastCrd,
      loanCrd: withLoan ? crdAt(equity, withLoan.id, today) : null,
    });
  }
  return gatherQuiet(steps, input.entries, now);
}

// ─── Ce qui est attendu ──────────────────────────────────────────────────────

/** Un revenu arrivé depuis le dernier relevé et pas encore saisi : intérêts
 *  du 31/12 d'un livret (S2), dividende d'une ligne (S4). Coché, il est compté
 *  dans la saisie et enregistré avant le relevé (une opération Intérêts ou
 *  Dividende) ; son montant se corrige. */
export interface AwaitedIncome {
  key: string;
  kind: "interest" | "dividend";
  /** « Intérêts 2026 », « Dividende MC.PA ». */
  label: string;
  /** Jour de l'opération : le 31/12, ou la date de détachement. */
  date: string;
  /** Proposé, au centime : l'estimation (intérêts), le net (dividende). */
  amount: number;
}

/** Enveloppes dont la banque prélève le PFU sur un dividende (12,8 % + PS) :
 *  ce qui arrive sur le compte est le net. PEA, PEA-PME : le brut. */
const DIVIDEND_TAXED: EnvelopeType[] = ["cto", "other"];

/** Le net au centime, calculé en centimes et millièmes (22,50 × 0,686 = 15,435 → 15,44 € ; en
 *  flottants, 15,434999… s'arrondirait à 15,43). */
function netDividend(gross: number, rate: number): number {
  return Math.round((Math.round(gross * 100) * Math.round(rate * 1000)) / 1000) / 100;
}

/** Un dividende saisi peut tomber quelques jours avant la date de détachement estimée. */
const DIVIDEND_SLACK_DAYS = 10;

/**
 * Les dividendes estimés par le serveur depuis le dernier relevé du compte
 * (date de détachement après lui, jusqu'à aujourd'hui), sauf ceux déjà saisis
 * (bouton « Dividende » de la fiche : une opération Dividende du compte, au
 * plus tôt quelques jours avant la date). Montant net : PFU déduit sur un CTO.
 */
export function awaitedDividends(
  account: Pick<Account, "id" | "envelope_type">,
  input: Pick<PointInput, "dividends" | "operations" | "entries">,
  today: string,
): AwaitedIncome[] {
  const operations = input.operations ?? [];
  const days = statementDays(account.id, input.entries, operations);
  const anchor = days[days.length - 1];
  if (!anchor) return [];
  const expected = (input.dividends ?? [])
    .filter((d) => d.account_id === account.id && d.date > anchor && d.date <= today && d.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const recorded = operations.filter((o) => o.kind === "dividend" && o.account_id === account.id);
  const used = new Set<string>();
  const net = DIVIDEND_TAXED.includes(account.envelope_type) ? 1 - PFU_RATE : 1;
  const out: AwaitedIncome[] = [];
  for (const d of expected) {
    const earliest = localIsoDate(new Date(+d.date.slice(0, 4), +d.date.slice(5, 7) - 1, +d.date.slice(8, 10) - DIVIDEND_SLACK_DAYS));
    const match = recorded.find((o) => !used.has(o.id) && o.date >= earliest);
    if (match) {
      used.add(match.id);
      continue;
    }
    out.push({ key: `dividende:${account.id}:${d.ticker}:${d.date}`, kind: "dividend", label: `Dividende ${d.ticker}`, date: d.date, amount: netDividend(d.amount, net) });
  }
  return out;
}

/** Un revenu attendu tel que choisi : `amount` null s'il est décoché (ou illisible). */
export interface IncomeView {
  item: AwaitedIncome;
  amount: number | null;
}

/**
 * L'étape avec ses revenus cochés comptés : les espèces les contiennent, donc
 * « dont versé » ne les prend pas pour un versement ; un livret dont les
 * intérêts sont comptés n'a plus d'écart ambigu (tout le reste est versé).
 */
export function withIncome<S extends PointStep>(step: S, views: IncomeView[]): S {
  if (step.kind === "property" || step.kind === "quiet" || views.length === 0) return step;
  const counted = views.filter((v) => v.amount != null);
  const lastCash = round2(counted.reduce((t, v) => t + (v.amount ?? 0), step.lastCash));
  const recordedCash = step.recordedCash ?? step.lastCash;
  if (step.kind === "cash") {
    const interest = counted.some((v) => v.item.kind === "interest");
    return { ...step, lastCash, value: lastCash, recordedCash, ...(interest ? { ambiguous: false } : {}) };
  }
  return { ...step, lastCash, recordedCash, value: portfolioValue(lastCash, step.positions, step.positions.map((p) => p.shares)) };
}

/** Une échéance de l'étape et la proposition affichée (corrections comprises) ;
 *  `view` null : correction illisible, rien n'est compté. */
export interface DueView {
  due: DueOccurrence;
  view: PlanProposal | null;
}

/**
 * L'étape telle que la saisie la voit, échéances comptées (D1) : un versement
 * ajoute son montant aux espèces ; un achat, ses parts à la ligne et le reste
 * du montant aux espèces (PRU frais compris). Enregistrer confirme ces
 * échéances puis écrit le relevé : « dont versé » ne compte que ce qui s'y
 * ajoute, l'échéance étant versée par sa propre opération. Un compte au versé
 * ambigu (AV, PER) ne propose plus son versement régulier : c'est le programme.
 */
export function withDues<S extends PointStep>(step: S, views: DueView[]): S {
  if (step.kind === "property" || step.kind === "quiet" || views.length === 0) return step;
  let cash = 0;
  const bought = new Map<string, { shares: number; cost: number }>();
  for (const { due, view } of views) {
    if (!view) continue;
    const shares = view.shares ?? 0;
    if (due.kind === "buy" && shares > 0 && view.price != null && view.position_id) {
      const b = bought.get(view.position_id) ?? { shares: 0, cost: 0 };
      bought.set(view.position_id, { shares: b.shares + shares, cost: b.cost + view.cost });
      cash += due.amount - view.cost;
    } else {
      cash += due.amount;
    }
  }
  const lastCash = round2(step.lastCash + cash);
  if (step.kind === "cash") {
    return { ...step, lastCash, value: lastCash, recordedCash: step.lastCash, regularMonthly: 0, habitualMonthly: 0 };
  }
  const positions = step.positions.map((p) => {
    const b = bought.get(p.id);
    if (!b) return p;
    const shares = Math.round((p.shares + b.shares) * 1e6) / 1e6;
    return { ...p, shares, avgCost: (p.shares * p.avgCost + b.cost) / shares };
  });
  return { ...step, lastCash, positions, recordedCash: step.lastCash, value: portfolioValue(lastCash, positions, positions.map((p) => p.shares)) };
}

// ─── Pré-remplissages ────────────────────────────────────────────────────────

/**
 * L'écart d'un compte sans positions peut-il contenir des intérêts ou de
 * l'effet marché ? AV, PER, PEE, crypto, et un livret relevé avant le 31
 * décembre de l'an passé (ses intérêts, versés ce jour-là, sont dans
 * l'écart) ; une saisie du 31/12 (les intérêts confirmés, S2) les contient.
 * Même règle dans « Mettre à jour ».
 */
export function cashGapAmbiguous(valuation: ValuationKind, last: string | null, today: string): boolean {
  const paid = `${+today.slice(0, 4) - 1}-12-31`;
  return valuation === "placements" || valuation === "crypto" || (valuation === "livrets" && last !== null && last < paid);
}

/** Ce que « dont versé » lit d'un compte sans positions (étape du point ou « Mettre à jour »). */
export type CashBasis = Pick<CashStep, "lastCash" | "lastDate" | "ambiguous" | "regularMonthly">;

export interface CashSuggestion {
  /** Nouveau solde − dernier solde. */
  ecart: number;
  /** « Dont versé » proposé. */
  contribution: number;
}

/** Un versement qui revient : son montant, sa cadence (mois), son jour, sa prochaine date. */
export interface Recurring {
  amount: number;
  /** 1, 2, 3, 6 ou 12 mois entre deux versements. */
  every: number;
  /** Jour du mois (1–28, 0 = le dernier), celui du dernier versement. */
  day: number;
  /** Prochaine date attendue, aujourd'hui ou après (AAAA-MM-JJ). */
  next: string;
}

const RECURRING_CADENCES = [1, 2, 3, 6, 12];
const monthIndex = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const isoOfMonth = (k: number, day: number) => {
  const y = Math.floor(k / 12);
  const m = (k % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(day === 0 ? last : Math.min(day, last)).padStart(2, "0")}`;
};

/**
 * Un versement qui revient (S1) : les derniers versements du compte, du même
 * montant (à 50 centimes près), espacés d'une même cadence de 1, 2, 3, 6 ou
 * 12 mois — trois de suite (deux pour 6 et 12 mois), le dernier pas en
 * retard de plus d'une cadence. La plus courte cadence qui convient ; null
 * sinon. Un relevé qui regroupe deux mois de versements ne passe pas pour
 * un versement double : il casse la série, rien n'est proposé.
 */
export function recurringDeposit(entries: Pick<Entry, "account_id" | "date" | "contribution">[], accountId: string, today: string): Recurring | null {
  const byMonth = new Map<number, { amount: number; date: string }>();
  for (const e of entries) {
    if (e.account_id !== accountId || !(e.contribution > 0)) continue;
    const k = monthIndex(e.date);
    const was = byMonth.get(k);
    byMonth.set(k, { amount: (was?.amount ?? 0) + e.contribution, date: was && was.date > e.date ? was.date : e.date });
  }
  const paid = [...byMonth].sort((a, b) => a[0] - b[0]);
  const now = monthIndex(today);
  for (const every of RECURRING_CADENCES) {
    const need = every >= 6 ? 2 : 3;
    const last = paid.slice(-need);
    if (last.length < need) continue;
    const [lastMonth, { amount, date }] = last[last.length - 1];
    const steady = last.every(([k, p], i) => i === 0 || (k - last[i - 1][0] === every && Math.abs(p.amount - last[i - 1][1].amount) < 0.5));
    if (!steady || now - lastMonth > every + 1) continue;
    const dayOf = +date.slice(8, 10);
    const day = dayOf > 28 ? 0 : dayOf;
    let k = lastMonth + every;
    while (isoOfMonth(k, day) < today) k += every;
    return { amount: Math.round(amount * 100) / 100, every, day, next: isoOfMonth(k, day) };
  }
  return null;
}

/** Mois pleins à regarder pour juger un versement régulier, et combien doivent en avoir un. */
const REGULAR_WINDOW = 4;
const REGULAR_MIN = 3;

/**
 * Versement mensuel RÉGULIER d'un compte : s'il y a eu un versement dans au
 * moins 3 des 4 derniers mois pleins (avant le mois de `now`), la médiane de
 * ces mois ; 0 sinon. Une prime annuelle (PEE) ou des versements épars ne
 * sont pas réguliers : les pré-remplir ferait enregistrer un faux versement
 * à qui ne tape que le nouveau solde.
 */
export function regularMonthly(entries: Pick<Entry, "account_id" | "date" | "contribution">[], accountId: string, now: Date): number {
  const months: string[] = [];
  for (let k = REGULAR_WINDOW; k >= 1; k--) months.push(localIsoDate(new Date(now.getFullYear(), now.getMonth() - k, 1)).slice(0, 7));
  const sums = new Map<string, number>();
  for (const e of entries) {
    const m = e.date.slice(0, 7);
    if (e.account_id === accountId && months.includes(m)) sums.set(m, (sums.get(m) ?? 0) + e.contribution);
  }
  const paid = [...sums.values()].filter((v) => v > 0).sort((a, b) => a - b);
  if (paid.length < REGULAR_MIN) return 0;
  const mid = paid.length >> 1;
  return paid.length % 2 ? paid[mid] : (paid[mid - 1] + paid[mid]) / 2;
}

/** Mois écoulés depuis le dernier relevé (au moins un). */
function monthsSince(step: Pick<CashStep, "lastDate">, today: string): number {
  return step.lastDate ? Math.max(1, Math.round(daysBetween(step.lastDate, today) / 30.44)) : 1;
}

/**
 * « Dont versé » proposé pour un compte sans positions. Livret, compte
 * courant : tout l'écart est un versement (ou un retrait). Écart ambigu (AV,
 * PER, PEE, intérêts du 1er janvier) : le versement régulier sur la période
 * s'il y en a un, sinon 0 — le reste étant de l'effet marché, modifiable.
 */
export function suggestCashContribution(step: CashBasis, balance: number, today: string): CashSuggestion {
  const ecart = round2(balance - step.lastCash);
  if (Math.abs(ecart) < 0.005) return { ecart: 0, contribution: 0 };
  if (!step.ambiguous) return { ecart, contribution: ecart };
  return { ecart, contribution: Math.round(step.regularMonthly * monthsSince(step, today)) };
}

/**
 * Compte ambigu sans versement régulier : le versement habituel (projection)
 * sur la période, à accepter d'un geste (« Versement habituel ? 889 € »).
 * 0 quand il n'y a rien à proposer ou que le pré-rempli le contient déjà.
 */
export function habitualSuggestion(step: CashStep, today: string): number {
  if (!step.ambiguous || step.regularMonthly > 0 || step.habitualMonthly <= 0) return 0;
  return Math.round(step.habitualMonthly * monthsSince(step, today));
}

/**
 * Ce qu'un versement ferait dépasser du plafond réglementaire (0 sinon) :
 * livret = dernier solde + versement (les intérêts, eux, peuvent dépasser),
 * PEA = cumul versé + versement. Avertissement seulement : la saisie reste
 * libre (relevé tardif, plafond relevé par la loi…).
 */
export function ceilingOverflow(step: Pick<CashStep, "lastCash" | "ceiling">, contribution: number): number {
  const c = step.ceiling;
  if (!c || !(contribution > 0)) return 0;
  const base = c.basis === "deposits" ? c.amount : step.lastCash;
  return Math.max(0, round2(base + contribution - c.plafond));
}

const priceOf = (p: PointPosition) => p.price ?? p.avgCost;

/** Liquidités + parts × cours du jour (le PRU si la cotation manque). */
export function portfolioValue(cash: number, positions: PointPosition[], shares: number[]): number {
  return positions.reduce((t, p, i) => t + (shares[i] ?? p.shares) * priceOf(p), cash);
}

/**
 * Versé estimé sur un compte à positions : l'argent qui est entré = hausse des
 * liquidités + achats (au cours du jour) − ventes. Un dividende réinvesti
 * passerait pour un versement : d'où « un dividende ? Le préciser ».
 */
export function suggestPortfolioContribution(step: Pick<PortfolioStep, "lastCash" | "positions">, cash: number, shares: number[]): number {
  const moved = step.positions.reduce((t, p, i) => t + ((shares[i] ?? p.shares) - p.shares) * priceOf(p), 0);
  return Math.max(0, round2(cash - step.lastCash + moved));
}

/** PRU après la saisie : un renfort est compté au cours du jour ; une vente ne change pas le PRU. */
export function nextAvgCost(p: PointPosition, shares: number): number {
  if (shares <= p.shares || p.price == null || shares <= 0) return p.avgCost;
  return (p.shares * p.avgCost + (shares - p.shares) * p.price) / shares;
}

/** Décimales d'une quantité de parts à la saisie (le champ en montre 8 au plus). */
const SHARE_DECIMALS = 8;

/** Une quantité à la précision de saisie : 0,023999999999999997 stocké se lit 0,024. */
export function inputShares(shares: number): number {
  return Math.round(shares * 10 ** SHARE_DECIMALS) / 10 ** SHARE_DECIMALS;
}

/** Deux quantités égales à la précision de saisie (le relu contre le stocké, D6b). */
export function sameShares(a: number, b: number): boolean {
  return inputShares(a) === inputShares(b);
}

/** Pas du stepper : 1 part pour un titre entier, sinon la décimale saisie (0,001 BTC). */
export function shareStep(shares: number): number {
  const n = inputShares(shares);
  if (Number.isInteger(n)) return 1;
  const decimals = Math.min(SHARE_DECIMALS, (String(n).split(".")[1] ?? "").length);
  return 10 ** -decimals;
}

/** CRD proposé : celui du prêt s'il y en a un ; sinon le dernier relevé tel
 *  quel. Un CRD ne baisse qu'aux échéances, dont on ne connaît pas la date
 *  sans prêt : une baisse au prorata des jours serait une valeur inventée. */
export function suggestCrd(step: PropertyStep): number {
  return step.loanCrd ?? step.lastCrd;
}

// ─── Récapitulatif ───────────────────────────────────────────────────────────

export interface RecapTile {
  key: "epargne" | "pret" | "marche" | "ajoutes";
  value: number;
}

/** Libellés d'une liste d'étapes. En foyer, un libellé porté par deux comptes
 *  (le Livret A de chacun) prend le prénom : « Livret A de Camille ». */
export function stepLabels(steps: { label: string; owners: string[] }[], isFoyer: boolean, names: (id: string) => string): string[] {
  return steps.map((s) => {
    const twice = steps.filter((x) => x.label === s.label).length > 1;
    return isFoyer && twice ? `${s.label} de ${s.owners.map(names).join(" et ")}` : s.label;
  });
}

/** Les tuiles de l'équation : épargne versée (+ prêt remboursé) + effet
 *  marché (+ comptes ajoutés), mêmes arrondis que la phrase récit (splitParts). */
export function recapTiles(b: SplitInput): RecapTile[] {
  const p = splitParts(b);
  const tiles: RecapTile[] = [{ key: "epargne", value: p.epargne }];
  if (p.pret !== 0) tiles.push({ key: "pret", value: p.pret });
  tiles.push({ key: "marche", value: p.valorisation });
  if (p.ajoutes !== 0) tiles.push({ key: "ajoutes", value: p.ajoutes });
  return tiles;
}

/** En dessous, la variation se dit « quasi stable » (part du patrimoine de départ). */
export const QUASI_STABLE = 0.001;

/**
 * Récap « quasi stable » : le mouvement brut (|épargne| + |ajouts| + |effet
 * marché|) pèse moins de 0,1 % du patrimoine de départ. La barre empilée,
 * dont les largeurs suivent les seules parts, dessinerait sinon −9 € sur
 * 251 k€ comme une barre rouge pleine.
 */
export function quasiStable(b: SplitInput & Pick<PeriodBreakdown, "start">): boolean {
  const p = splitParts(b);
  const moved = Math.abs(p.epargne) + Math.abs(p.pret) + Math.abs(p.ajoutes) + Math.abs(p.valorisation);
  return moved <= QUASI_STABLE * Math.abs(b.start);
}

/** Part immobilière, arrondie dans chaque tuile : capital remboursé (épargne)
 *  et réestimation (effet marché, estimée). */
export function propertyShares(b: Pick<PeriodBreakdown, "capitalRembourse" | "reval">): { rembourse: number; reval: number } {
  const [rembourse, reval] = roundParts([b.capitalRembourse, b.reval], b.capitalRembourse + b.reval);
  return { rembourse, reval };
}

export interface RecapRow {
  key: string;
  step: PointStep;
  /** Variation de valeur sur la période. */
  delta: number;
  /** Versements nets (comptes) ou capital remboursé (biens). */
  saved: number;
  /** Effet marché (comptes) ou réestimation (biens, estimée). */
  market: number;
  unchanged: boolean;
}

/**
 * Une ligne par étape du point, chiffrée sur la même période que la phrase
 * récit (decompose) : variation, versé, effet marché. Les biens se lisent
 * comme la courbe (quote-part × valeur et CRD, cf. utils/propertyEquity).
 */
export function recapRows(
  steps: PointStep[],
  b: Pick<PeriodBreakdown, "from" | "to" | "perAccount">,
  equity: EquityData,
  /** Premier jour de la courbe : un bien y est compté dès ce jour (cf. propertyCurve). */
  historyStart?: string,
): RecapRow[] {
  return steps.map((step) => {
    let delta = 0;
    let saved = 0;
    let market = 0;
    if (step.kind === "property") {
      for (const ref of step.refs) {
        const curve = propertyCurve(equity, ref.id, b.to, historyStart);
        const z = curve.at(b.to);
        if (!z) continue;
        // Entré dans la courbe pendant la période : toute sa part nette, comme un compte ajouté
        // (et comme decompose, qui le compte en ajout).
        const added = curve.at(b.from) == null;
        const a = added ? curve.at(curve.since!)! : curve.at(b.from)!;
        saved += ref.share * repaidBetween(a, z);
        market += ref.share * (z.value - a.value);
        delta += ref.share * (added ? netOf(z) : netOf(z) - netOf(a));
      }
    } else {
      // « Sans mouvement » : la somme de ses comptes.
      for (const id of step.kind === "quiet" ? step.lines.map((l) => l.accountId) : [step.accountId]) {
        const acc = b.perAccount.find((p) => p.accountId === id);
        if (!acc) continue;
        delta += acc.end - acc.start;
        saved += acc.versements;
        market += acc.marche;
      }
    }
    const unchanged = Math.abs(delta) < 0.5 && Math.abs(saved) < 0.5;
    return { key: step.key, step, delta, saved, market, unchanged };
  });
}

/** « 1 min 48 s », « 42 s ». */
export function formatElapsed(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}
