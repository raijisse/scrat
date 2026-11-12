import type {
  Account,
  AccountProjection,
  EnvelopeSummary,
  EnvelopeType,
  Entry,
  MaturityStatus,
  PerfStat,
  Portfolio,
} from "../types";
import { todayLocalIso } from "./dates";
import { regulatedRate } from "./livrets";

/**
 * Faits d'un compte, calculés une seule fois pour toutes les vues (tableau
 * Patrimoine, fiche compte) : solde, versé net, dernier relevé, plafond,
 * badge fiscal, impôt de sortie estimé, et quelle mesure de rendement on a le
 * droit d'afficher. Une seule définition par notion (finding code01).
 */

// ─── Solde et versé ──────────────────────────────────────────────────────────

/** Solde courant : celui du serveur (cash + titres), sinon le solde initial. */
export function currentBalanceOf(account: Pick<Account, "id" | "initial_balance">, perAccount: AccountProjection[]): number {
  return perAccount.find((p) => p.account_id === account.id)?.current_balance ?? account.initial_balance;
}

/** Versé net = total versé déclaré, sinon solde initial + Σ versements − retraits.
 *  Même formule que le serveur (exit_tax.rs::versed) et que la courbe « versé
 *  net » (growth.ts::accountApportsSeries) : un seul « versé » dans l'app. */
export function versedNet(account: Pick<Account, "id" | "initial_balance" | "total_deposits">, entries: Entry[]): number {
  if (account.total_deposits != null) return account.total_deposits;
  return entries.reduce((t, e) => (e.account_id === account.id ? t + e.contribution : t), account.initial_balance);
}

/** Date de la dernière saisie du compte (« relevé »), null s'il n'y en a pas. */
export function lastReadingDate(accountId: string, entries: Entry[]): string | null {
  let last: string | null = null;
  for (const e of entries) if (e.account_id === accountId && (last === null || e.date > last)) last = e.date;
  return last;
}

/** Ligne du tableau de bord historique (Accueil) : solde et progression. */
export interface AccountRowData {
  account: Account;
  currentBalance: number;
  progressPct: number;
  ownerName: string;
}

/** Lignes simples (solde, progression vers l'objectif) pour l'Accueil.
 *  `_snapshots` est ignoré : gardé pour la signature de l'appelant. */
export function buildAccountRows(
  accounts: Account[],
  perAccount: AccountProjection[],
  _snapshots?: unknown,
  ownerName = "",
): AccountRowData[] {
  return accounts.map((a) => {
    const currentBalance = currentBalanceOf(a, perAccount);
    const progressPct = a.target > 0 ? (currentBalance / a.target) * 100 : 0;
    return { account: a, currentBalance, progressPct, ownerName };
  });
}

// ─── Enveloppes ──────────────────────────────────────────────────────────────

export const REGULATED: readonly EnvelopeType[] = ["livret_a", "ldds", "lep", "pel"];
export const INVESTMENT: readonly EnvelopeType[] = ["pea", "pea_pme", "cto", "assurance_vie", "per", "pee"];

export const isRegulated = (t: EnvelopeType) => REGULATED.includes(t);
export const isInvestment = (t: EnvelopeType) => INVESTMENT.includes(t);
export const isCrypto = (a: Pick<Account, "asset_class">) => a.asset_class === "crypto";
/** Le compte détient (ou peut détenir) des lignes cotées. */
export const holdsSecurities = (a: Pick<Account, "envelope_type" | "asset_class">) => isInvestment(a.envelope_type) || isCrypto(a);

/** Nom long de l'enveloppe, en sous-titre d'une ligne (« Plan d'épargne en actions »). */
export const ENVELOPE_LONG: Record<EnvelopeType, string> = {
  livret_a: "Livret A",
  ldds: "Livret de développement durable",
  lep: "Livret d'épargne populaire",
  pel: "Plan d'épargne logement",
  pea: "Plan d'épargne en actions",
  pea_pme: "PEA-PME",
  cto: "Compte-titres ordinaire",
  per: "Plan d'épargne retraite",
  pee: "Épargne salariale",
  assurance_vie: "Contrat d'assurance-vie",
  other: "Compte",
};

// ─── Plafond ─────────────────────────────────────────────────────────────────

export interface CeilingView {
  /** % utilisé, NON borné (un LEP à 103 % se dit 103 %, finding calc15). */
  pct: number;
  used: number;
  ceiling: number;
  remaining: number;
  /** Sur le solde (livrets) ou sur les versements (PEA). */
  basis: "balance" | "deposits";
  full: boolean;
}

/** Plafond réglementaire d'un compte (envelope_summaries), null sans plafond. */
export function ceilingOf(summary: EnvelopeSummary | undefined): CeilingView | null {
  if (!summary || summary.plafond == null || summary.plafond <= 0) return null;
  const used = summary.basis_amount;
  const pct = (used / summary.plafond) * 100;
  return {
    pct,
    used,
    ceiling: summary.plafond,
    remaining: Math.max(0, summary.plafond - used),
    basis: summary.basis === "deposits" ? "deposits" : "balance",
    full: pct >= 100 - 1e-9,
  };
}

// ─── Impôt de sortie ─────────────────────────────────────────────────────────

/** Taux 2026, miroir de src-tauri/src/exit_tax.rs (PS 18,6 %, PFU 31,4 %). */
export const SOCIAL_RATE = 0.186;
export const PFU_RATE = 0.314;

export interface ExitTax {
  /** Gain imposable estimé (borné à 0 pour l'impôt). */
  gain: number;
  tax: number;
  rate: number;
  /** PEA mûr : prélèvements sociaux seuls. */
  socialOnly: boolean;
}

/**
 * Impôt si retrait total, même modèle que le serveur (net_worth.latent_exit_tax) :
 * CTO = plus-value latente des lignes × PFU ; PEA / PEA-PME = (valeur − versé) ×
 * PS si plus de 5 ans, PFU sinon. Les autres enveloppes ne sont pas estimées
 * (null : on n'invente pas de fiscalité).
 */
export function exitTaxOf(
  account: Pick<Account, "envelope_type">,
  o: { value: number; versed: number; lineGain: number; matured: boolean },
): ExitTax | null {
  let gain: number;
  let rate: number;
  if (account.envelope_type === "cto") {
    gain = o.lineGain;
    rate = PFU_RATE;
  } else if (account.envelope_type === "pea" || account.envelope_type === "pea_pme") {
    gain = o.value - o.versed;
    rate = o.matured ? SOCIAL_RATE : PFU_RATE;
  } else return null;
  return { gain, tax: Math.max(0, gain) * rate, rate, socialOnly: rate === SOCIAL_RATE };
}

// ─── Rendement affichable ────────────────────────────────────────────────────

export type PerfView =
  /** Rendement suivi (XIRR serveur) : PerfStat. */
  | { kind: "stat"; stat: PerfStat }
  /** Plus-value latente des lignes vs prix de revient (crypto : pas de XIRR). */
  | { kind: "pru"; pct: number; gain: number }
  /** Livret réglementé : le taux annuel en vigueur (pas une perf), depuis `from`. */
  | { kind: "rate"; rate: number; from: string }
  /** Rien de mesurable : la raison s'affiche à la place du chiffre. */
  | { kind: "none"; reason: "regulated" | "stale" | "untracked"; since: string | null };

/**
 * Quelle mesure de rendement afficher. Le XIRR du serveur (account_returns)
 * est la seule mesure « rendement » ; il est absent d'un compte jamais
 * réévalué (rend06), auquel cas on dit depuis quand. Un livret dit son taux
 * en vigueur `today` (le PEL, dont le taux est propre au plan, n'en a pas).
 */
export function perfViewOf(
  account: Pick<Account, "envelope_type" | "asset_class">,
  stat: PerfStat | undefined,
  portfolio: Portfolio | null | undefined,
  lastReading: string | null,
  today: string = todayLocalIso(),
): PerfView {
  if (stat && stat.return_cumulative != null && stat.return_span_days != null) return { kind: "stat", stat };
  if (isRegulated(account.envelope_type)) {
    const r = regulatedRate(account.envelope_type, today);
    return r ? { kind: "rate", rate: r.rate, from: r.from } : { kind: "none", reason: "regulated", since: null };
  }
  if (isCrypto(account) && portfolio && portfolio.lines.length > 0 && portfolio.total_cost > 0) {
    return { kind: "pru", pct: portfolio.total_gain_pct, gain: portfolio.total_gain };
  }
  if (isInvestment(account.envelope_type)) return { kind: "none", reason: "stale", since: lastReading };
  return { kind: "none", reason: "untracked", since: null };
}

// ─── Échéances ───────────────────────────────────────────────────────────────

export interface MaturityView {
  years: number;
  date: string | null;
  matured: boolean;
  monthsRemaining: number | null;
  /** Date d'ouverture (ou d'adhésion) inconnue : échéance incalculable. */
  missingDate: boolean;
}

/** Échéance fiscale (PEA 5 ans, AV 8 ans, PEE 5 ans par versement). */
export function maturityOf(
  account: Pick<Account, "envelope_type" | "opening_date">,
  m: MaturityStatus | undefined,
): MaturityView | null {
  if (m) {
    return {
      years: m.maturity_years,
      date: m.maturity_date,
      matured: m.matured,
      monthsRemaining: m.months_remaining,
      missingDate: m.needs_opening_date,
    };
  }
  // Le serveur ne suit pas le PEE ; sa date d'adhésion reste utile (blocage).
  if (account.envelope_type === "pee" && !account.opening_date) {
    return { years: 5, date: null, matured: false, monthsRemaining: null, missingDate: true };
  }
  return null;
}
