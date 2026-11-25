import type { Account, DashboardData, Household, TaxSaving } from "../types";
import { decompose, splitParts, valueAt, type SplitParts } from "./growth";
import { incomeByMonth } from "./livrets";
import { taxGroups, unitOf } from "./foyerFiscal";

/**
 * Le bilan d'une année (« Bilan 2026 », page façon Wrapped) : rien de stocké,
 * tout se relit dans l'historique, les saisies et les plafonds. Les calculs
 * sont ceux du reste de l'app — decompose() pour la variation (règle
 * d'honnêteté : épargne, marchés et comptes ajoutés séparés), incomeByMonth()
 * pour les revenus — pour que le bilan et l'accueil disent les mêmes chiffres.
 * Fonctions pures, dates « AAAA-MM-JJ ».
 */

export type BilanData = Pick<
  DashboardData,
  | "accounts" | "entries" | "history" | "account_history" | "properties" | "property_updates" | "loans"
  | "dividends_received" | "envelope_summaries"
>;

export interface BilanWindow {
  year: number;
  /** Valeur de départ tenue à cette date : le 31/12 de l'année d'avant, ou
   *  le premier jour suivi si l'historique commence pendant l'année. */
  from: string;
  /** Le 31/12, ou aujourd'hui pour l'année en cours. */
  to: string;
  /** L'historique commence pendant l'année : le départ n'est pas le 1er janvier. */
  startsLate: boolean;
  /** Année en cours : l'arrivée n'est pas le 31 décembre. */
  ongoing: boolean;
}

/** La fenêtre du bilan de `year`, ou null si l'historique ne la couvre pas
 *  (année future, ou d'avant le premier point). */
export function bilanWindow(history: { date: string }[], year: number, today: string): BilanWindow | null {
  const first = history[0]?.date;
  if (!first) return null;
  const prevEnd = `${year - 1}-12-31`;
  const yearEnd = `${year}-12-31`;
  if (first > yearEnd || `${year}-01-01` > today) return null;
  const from = first > prevEnd ? first : prevEnd;
  const to = yearEnd < today ? yearEnd : today;
  if (from >= to) return null;
  return { year, from, to, startsLate: first > prevEnd, ongoing: to < yearEnd };
}

/** Les années qu'un bilan peut couvrir, de la plus récente à la plus ancienne. */
export function bilanYears(history: { date: string }[], today: string): number[] {
  const first = history[0]?.date;
  if (!first) return [];
  const out: number[] = [];
  for (let y = +today.slice(0, 4); y >= +first.slice(0, 4); y--) if (bilanWindow(history, y, today)) out.push(y);
  return out;
}

/**
 * L'année dont le bilan se propose : en janvier, celle qui vient de finir.
 * Hors janvier, rien (le bilan reste ouvrable par son adresse).
 */
export function januaryBilanYear(today: string, history: { date: string }[]): number | null {
  if (today.slice(5, 7) !== "01") return null;
  const year = +today.slice(0, 4) - 1;
  return bilanWindow(history, year, today) ? year : null;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Dernier jour du mois `m` (1–12) de `y`. */
const monthEnd = (y: number, m: number) => `${y}-${pad2(m)}-${pad2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;

export interface BilanMonth {
  /** « AAAA-MM ». */
  month: string;
  delta: number;
  epargne: number;
  valorisation: number;
  ajoutes: number;
  /** Capital des prêts remboursé dans le mois (à part de l'épargne versée). */
  pret: number;
  /** Épargne versée + prêt remboursé + valorisation : ce que le mois a fait
   *  gagner, hors comptes ajoutés au suivi (ni épargne ni gain, règle
   *  d'honnêteté). */
  progress: number;
}

export interface BilanAccount {
  account: Account;
  start: number;
  end: number;
  versements: number;
  /** Ce que le compte a rapporté : cours, intérêts, valorisation. */
  gain: number;
}

export interface BilanCeiling {
  account: Account;
  plafond: number;
  /** Solde (livrets) ou cumul versé (PEA) à la fin de la période. */
  amount: number;
  /** 0–1, borné. */
  ratio: number;
  reached: boolean;
}

export interface Bilan {
  window: BilanWindow;
  start: number;
  end: number;
  /** Épargne versée, prêt remboursé, comptes ajoutés, valorisation : arrondis
   *  qui somment au delta (splitParts, « Épargne versée » sans le capital remboursé). */
  parts: SplitParts;
  /** Mois de la fenêtre, dans l'ordre. */
  months: BilanMonth[];
  /** Le mois qui a le plus fait progresser (épargne + marchés, sans les
   *  comptes ajoutés) ; null avec moins de deux mois. */
  bestMonth: BilanMonth | null;
  /** Le compte qui a le plus rapporté (gain > 0), sinon null. */
  topAccount: BilanAccount | null;
  /** Somme des gains des comptes qui ont rapporté : la part du premier s'y lit. */
  gainsTotal: number;
  /** Dividendes bruts estimés et intérêts courus dans l'année. */
  income: { dividends: number; interest: number };
  /** Les mêmes, mois par mois (douze mois, zéros hors fenêtre). */
  incomeMonths: { dividends: number; interest: number }[];
  /** Versements PER déduits du revenu, datés de la période. */
  perDeductible: number;
  /** Les mêmes, mois par mois (douze mois). */
  perMonths: number[];
  /** Les mêmes, par compte PER. */
  perByAccount: Record<string, number>;
  hasPer: boolean;
  /** Enveloppes à plafond, la plus remplie d'abord. */
  ceilings: BilanCeiling[];
  /** Mois avec au moins un relevé (compte ou bien), par mois de l'année. */
  pointMonths: boolean[];
  /** Série du patrimoine sur la fenêtre (départ compris), pour la courbe. */
  curve: { date: string; total: number }[];
}

/** Mois « AAAA-MM » de la fenêtre et leurs bornes ]from, to]. */
function monthSpans(w: BilanWindow): { month: string; from: string; to: string }[] {
  const out: { month: string; from: string; to: string }[] = [];
  for (let m = 1; m <= 12; m++) {
    const end = monthEnd(w.year, m);
    const begin = m === 1 ? `${w.year - 1}-12-31` : monthEnd(w.year, m - 1);
    if (end <= w.from || begin >= w.to) continue;
    out.push({ month: `${w.year}-${pad2(m)}`, from: begin < w.from ? w.from : begin, to: end > w.to ? w.to : end });
  }
  return out;
}

/** Cumul versé d'un compte au soir de `date` (base de plafond d'un PEA). */
function depositsAt(d: Pick<BilanData, "entries">, a: Account, date: string): number {
  const own = d.entries.filter((e) => e.account_id === a.id);
  const all = own.reduce((t, e) => t + e.contribution, 0);
  const base = a.total_deposits != null ? a.total_deposits - all : a.initial_balance;
  return own.filter((e) => e.date <= date).reduce((t, e) => t + e.contribution, base);
}

export function computeBilan(d: BilanData, year: number, today: string): Bilan | null {
  const w = bilanWindow(d.history, year, today);
  if (!w) return null;
  const whole = decompose(d, w.from, w.to, today);

  const months: BilanMonth[] = monthSpans(w).map(({ month, from, to }) => {
    const p = splitParts(decompose(d, from, to, today));
    return { month, delta: p.delta, epargne: p.epargne, valorisation: p.valorisation, ajoutes: p.ajoutes, pret: p.pret, progress: p.epargne + p.pret + p.valorisation };
  });
  const bestMonth = months.length < 2 ? null : months.reduce((best, m) => (m.progress > best.progress ? m : best));

  let topAccount: BilanAccount | null = null;
  let gainsTotal = 0;
  for (const p of whole.perAccount) {
    if (p.marche > 0) gainsTotal += p.marche;
    const account = d.accounts.find((a) => a.id === p.accountId);
    const gain = Math.round(p.marche);
    if (!account || gain <= 0 || (topAccount && gain <= topAccount.gain)) continue;
    topAccount = { account, start: p.start, end: p.end, versements: p.versements, gain };
  }

  const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${pad2(i + 1)}`).filter((m) => m <= w.to.slice(0, 7));
  const rows = incomeByMonth({ accounts: d.accounts, entries: d.entries, dividends: d.dividends_received ?? [] }, yearMonths);
  const income = {
    dividends: rows.reduce((t, r) => t + r.dividends, 0),
    interest: rows.reduce((t, r) => t + r.interest, 0),
  };
  const incomeMonths = Array.from({ length: 12 }, (_, i) => {
    const r = rows[i];
    return { dividends: r?.dividends ?? 0, interest: r?.interest ?? 0 };
  });

  const perIds = new Set(d.accounts.filter((a) => a.envelope_type === "per").map((a) => a.id));
  const perMonths = Array.from({ length: 12 }, () => 0);
  const perByAccount: Record<string, number> = {};
  for (const e of d.entries) {
    if (perIds.has(e.account_id) && e.deductible && e.date > w.from && e.date <= w.to) {
      perMonths[+e.date.slice(5, 7) - 1] += e.contribution;
      perByAccount[e.account_id] = (perByAccount[e.account_id] ?? 0) + e.contribution;
    }
  }
  const perDeductible = perMonths.reduce((t, v) => t + v, 0);

  const ceilings: BilanCeiling[] = [];
  for (const s of d.envelope_summaries ?? []) {
    const account = d.accounts.find((a) => a.id === s.account_id);
    if (!account || s.plafond == null || s.plafond <= 0) continue;
    const amount = s.basis === "deposits" ? depositsAt(d, account, w.to) : valueAt(d.account_history[account.id] ?? [], w.to);
    if (amount <= 0) continue;
    const ratio = Math.min(1, amount / s.plafond);
    ceilings.push({ account, plafond: s.plafond, amount, ratio, reached: amount >= s.plafond - 0.5 });
  }
  ceilings.sort((a, b) => b.ratio - a.ratio);

  const pointMonths = Array.from({ length: 12 }, () => false);
  for (const { date } of [...d.entries, ...d.property_updates]) {
    if (date.slice(0, 4) === String(year) && date <= w.to) pointMonths[+date.slice(5, 7) - 1] = true;
  }

  const curve = [{ date: w.from, total: whole.start }, ...d.history.filter((p) => p.date > w.from && p.date <= w.to)];

  return {
    window: w,
    start: whole.start,
    end: whole.end,
    parts: splitParts(whole),
    months,
    bestMonth,
    topAccount,
    gainsTotal: Math.round(gainsTotal),
    income,
    incomeMonths,
    perDeductible,
    perMonths,
    perByAccount,
    hasPer: perIds.size > 0,
    ceilings,
    pointMonths,
    curve,
  };
}

/**
 * L'impôt en moins des versements PER déductibles : chaque foyer fiscal à sa
 * TMI (taxGroups : un couple « en couple » déclare en deux foyers, chacun la
 * sienne). Le titulaire d'un compte est le préfixe de son id en vue foyer, le
 * profil vu (`viewer`) sinon. Un foyer dont la TMI est inconnue (revenus non
 * renseignés) ne compte pas ; null si aucun ne la connaît. C'est une
 * estimation : la TMI d'aujourd'hui, appliquée aux versements de l'année.
 */
export function perTaxSaving(
  b: Pick<Bilan, "perByAccount">,
  accounts: Account[],
  households: Household[] | undefined,
  taxSavings: Pick<TaxSaving, "household_id" | "marginal_rate" | "complete">[],
  viewer: string | null,
): number | null {
  const per = accounts.filter((a) => (b.perByAccount[a.id] ?? 0) > 0);
  let total = 0;
  let known = false;
  for (const g of taxGroups(per, households)) {
    const first = g.accounts[0].id;
    const i = first.indexOf(":");
    const owner = i > 0 ? first.slice(0, i) : viewer;
    const unitId = g.id || (owner ? unitOf(households, owner)?.id : undefined);
    const s = unitId != null ? taxSavings.find((t) => t.household_id === unitId && t.complete) : undefined;
    if (!s) continue;
    known = true;
    total += g.accounts.reduce((t, a) => t + (b.perByAccount[a.id] ?? 0), 0) * s.marginal_rate;
  }
  return known ? Math.round(total) : null;
}

/** Rien à raconter : ni patrimoine, ni mouvement. */
export function isEmptyBilan(b: Bilan): boolean {
  return Math.round(b.start) === 0 && Math.round(b.end) === 0 && b.parts.epargne === 0;
}

const MONTHS_LONG = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « Mars » pour « 2026-03 ». */
export function monthTitle(ym: string): string {
  const m = MONTHS_LONG[+ym.slice(5, 7) - 1];
  return m.charAt(0).toUpperCase() + m.slice(1);
}
