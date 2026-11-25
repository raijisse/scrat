import type { Account, DividendReceived, Entry, EnvelopeSummary, EnvelopeType, Projection } from "../types";
import rules from "../rules/regulated_rates.json";

/**
 * Livrets réglementés : taux en vigueur (src/rules/regulated_rates.json, daté
 * et sourcé), intérêts estimés selon la règle des quinzaines à partir des
 * soldes saisis, et revenus du patrimoine par mois (dividendes + intérêts).
 * Tout ici est une ESTIMATION : les relevés ne disent pas le jour exact de
 * chaque mouvement, seulement le solde à la date saisie. Fonctions pures.
 */

export type RatedEnvelope = "livret_a" | "ldds" | "lep";

interface RatePeriod {
  from: string;
  rate: number;
}

const RATES: Record<RatedEnvelope, RatePeriod[]> = rules.rates;

/** Livret dont le taux est fixé par l'État (le PEL a le taux de son ouverture). */
export const isRated = (t: EnvelopeType): t is RatedEnvelope => t in RATES;

/** Assurance-vie ou PER dont le taux du fonds euros est renseigné (lot F). */
export function euroFundRate(a: Pick<Account, "envelope_type" | "euro_fund_rate">): number | null {
  const r = a.euro_fund_rate;
  return (a.envelope_type === "assurance_vie" || a.envelope_type === "per") && r != null && r >= 0 ? r : null;
}

/**
 * Taux qui fait courir les intérêts d'un compte le jour `iso` : celui d'un
 * livret réglementé, ou celui du fonds euros saisi (constant). null : aucun.
 */
export function accountRate(a: Pick<Account, "envelope_type" | "euro_fund_rate">, iso: string): number | null {
  if (isRated(a.envelope_type)) return regulatedRate(a.envelope_type, iso)?.rate ?? null;
  return euroFundRate(a);
}

export interface RateAt {
  /** Taux annuel (0.017 = 1,7 %). */
  rate: number;
  /** Premier jour d'application, « AAAA-MM-JJ ». */
  from: string;
}

/** Taux en vigueur le jour `iso` ; null hors livret réglementé ou avant l'historique. */
export function regulatedRate(t: EnvelopeType, iso: string): RateAt | null {
  if (!isRated(t)) return null;
  let found: RatePeriod | null = null;
  for (const p of RATES[t]) if (p.from <= iso) found = p;
  return found && { rate: found.rate, from: found.from };
}

// ─── Règle des quinzaines ────────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Le 1er ou le 16 du mois, en ISO. */
const qStart = (y: number, m: number, half: 0 | 1) => `${y}-${pad2(m)}-${half ? "16" : "01"}`;

/**
 * Date de valeur d'un mouvement : un versement rapporte à partir du 1er ou du
 * 16 qui SUIT ; un retrait cesse de rapporter dès le début de sa quinzaine.
 */
export function valueDate(iso: string, amount: number): string {
  const y = +iso.slice(0, 4);
  const m = +iso.slice(5, 7);
  const firstHalf = +iso.slice(8, 10) <= 15;
  if (amount < 0) return qStart(y, m, firstHalf ? 0 : 1);
  if (firstHalf) return qStart(y, m, 1);
  return m === 12 ? qStart(y + 1, 1, 0) : qStart(y, m + 1, 0);
}

interface Movement {
  date: string;
  amount: number;
}

/**
 * Le solde du livret en mouvements datés en valeur, d'après les relevés : le
 * solde initial, puis à chaque relevé le versement déclaré et l'écart restant
 * (intérêts capitalisés, correction). Un écart positif relevé en janvier est
 * l'intérêt versé le 31/12 : il compte dès le 1er janvier.
 */
function movements(account: Pick<Account, "id" | "initial_balance" | "opening_date">, entries: Entry[]): Movement[] {
  const own = entries
    .filter((e) => e.account_id === account.id)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.modified_at ?? "").localeCompare(b.modified_at ?? ""));
  const out: Movement[] = [];
  if (account.initial_balance !== 0) {
    out.push({ date: account.opening_date ? valueDate(account.opening_date, account.initial_balance) : "0000-01-01", amount: account.initial_balance });
  }
  let prev = account.initial_balance;
  for (const e of own) {
    if (e.contribution !== 0) out.push({ date: valueDate(e.date, e.contribution), amount: e.contribution });
    const rest = e.balance - prev - e.contribution;
    if (Math.abs(rest) >= 0.005) {
      const credited = rest > 0 && e.date.slice(5, 7) === "01";
      out.push({ date: credited ? `${e.date.slice(0, 4)}-01-01` : valueDate(e.date, rest), amount: rest });
    }
    prev = e.balance;
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Intérêts d'une quinzaine : solde en valeur à son début × taux / 24. */
function quinzaineInterest(account: LivretAccount, moves: Movement[], start: string): number {
  const rate = accountRate(account, start);
  if (rate == null) return 0;
  let balance = 0;
  for (const m of moves) {
    if (m.date > start) break;
    balance += m.amount;
  }
  return (Math.max(0, balance) * rate) / 24;
}

type LivretAccount = Pick<Account, "id" | "initial_balance" | "opening_date" | "envelope_type" | "euro_fund_rate">;

/** Le compte porte des intérêts estimables : livret réglementé, ou fonds euros
 *  dont le taux est renseigné (la part en euros d'une AV ou d'un PER : ses
 *  saisies d'espèces). */
const bearsInterest = (a: Pick<Account, "envelope_type" | "euro_fund_rate">) => isRated(a.envelope_type) || euroFundRate(a) != null;

/**
 * Intérêts courus de chaque mois « AAAA-MM » (ses deux quinzaines). Au-delà du
 * dernier relevé, le solde est tenu et le dernier taux connu prolongé. Zéros
 * hors livret réglementé et fonds euros sans taux.
 */
export function monthlyInterest(account: LivretAccount, entries: Entry[], months: string[]): number[] {
  if (!bearsInterest(account)) return months.map(() => 0);
  const moves = movements(account, entries);
  return months.map((ym) => {
    const y = +ym.slice(0, 4);
    const m = +ym.slice(5, 7);
    return quinzaineInterest(account, moves, qStart(y, m, 0)) + quinzaineInterest(account, moves, qStart(y, m, 1));
  });
}

/** Intérêts estimés de l'année `year`, crédités le 31/12 ; null hors livret
 *  réglementé et fonds euros sans taux. */
export function yearInterest(account: LivretAccount, entries: Entry[], year: number): number | null {
  if (!bearsInterest(account)) return null;
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad2(i + 1)}`);
  return monthlyInterest(account, entries, months).reduce((t, v) => t + v, 0);
}

// ─── Revenus ─────────────────────────────────────────────────────────────────

/** Les `n` mois « AAAA-MM » qui finissent au mois de `today`, du plus ancien au plus récent. */
export function lastMonths(today: string, n = 12): string[] {
  const total = +today.slice(0, 4) * 12 + (+today.slice(5, 7) - 1);
  return Array.from({ length: n }, (_, i) => {
    const k = total - (n - 1 - i);
    return `${Math.floor(k / 12)}-${pad2((k % 12) + 1)}`;
  });
}

export interface MonthIncome {
  month: string;
  /** Dividendes bruts estimés (date de détachement dans le mois). */
  dividends: number;
  /** Intérêts des livrets courus dans le mois, versés le 31/12. */
  interest: number;
}

/** Revenus bruts estimés de `accounts`, mois par mois. */
export function incomeByMonth(
  { accounts, entries, dividends }: { accounts: LivretAccount[]; entries: Entry[]; dividends: DividendReceived[] },
  months: string[],
): MonthIncome[] {
  const rows = months.map((month) => ({ month, dividends: 0, interest: 0 }));
  const index = new Map(months.map((m, i) => [m, i]));
  const ids = new Set(accounts.map((a) => a.id));
  for (const d of dividends) {
    const i = index.get(d.date.slice(0, 7));
    if (i != null && ids.has(d.account_id)) rows[i].dividends += d.amount;
  }
  for (const a of accounts) {
    if (!bearsInterest(a)) continue;
    monthlyInterest(a, entries, months).forEach((v, i) => (rows[i].interest += v));
  }
  return rows;
}

// ─── Projection ──────────────────────────────────────────────────────────────

/** Un livret dans la projection : il capitalise à son taux réglementé, pas au
 *  taux supposé des placements, et ne reçoit plus de versement une fois plein. */
export interface LivretStream {
  balance: number;
  /** Versements mensuels moyens (négatif : retraits). */
  monthly: number;
  /** Taux annuel en vigueur. */
  rate: number;
  /** Plafond de dépôt, null sans plafond. */
  ceiling: number | null;
}

export function livretStreams(
  accounts: Pick<Account, "id" | "envelope_type" | "euro_fund_rate">[],
  projection: Projection | null,
  summaries: Pick<EnvelopeSummary, "account_id" | "plafond">[],
  today: string,
  /** Espèces d'un compte (dernier relevé) : la part en fonds euros d'une AV ou
   *  d'un PER à lignes. Absent : tout le solde. */
  cashOf?: (accountId: string) => number,
): LivretStream[] {
  const out: LivretStream[] = [];
  for (const a of accounts) {
    const p = projection?.per_account.find((x) => x.account_id === a.id);
    // Fonds euros (lot F) : sa part du contrat capitalise à son taux ; les
    // versements, faute de répartition connue, restent au rendement supposé.
    const euro = euroFundRate(a);
    if (euro != null && p) {
      const balance = Math.max(0, Math.min(p.current_balance, cashOf ? cashOf(a.id) : p.current_balance));
      if (balance > 0) out.push({ balance, monthly: 0, rate: euro, ceiling: null });
      continue;
    }
    const r = regulatedRate(a.envelope_type, today);
    if (!r || !p) continue;
    const ceiling = summaries.find((s) => s.account_id === a.id)?.plafond ?? null;
    out.push({ balance: p.current_balance, monthly: p.monthly_avg_contribution, rate: r.rate, ceiling: ceiling && ceiling > 0 ? ceiling : null });
  }
  return out;
}
