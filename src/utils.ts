import type { AssetClass, EnvelopeType, Projection } from "./types";

export const ENVELOPE_LABELS: Record<EnvelopeType, string> = {
  livret_a: "Livret A",
  ldds: "LDDS",
  lep: "LEP",
  pel: "PEL",
  pea: "PEA",
  pea_pme: "PEA-PME",
  cto: "CTO",
  per: "PER",
  pee: "PEE",
  assurance_vie: "Assurance-vie",
  other: "Autre",
};

export const CLASS_LABELS: Record<AssetClass, string> = {
  stocks: "Actions",
  bonds: "Obligations",
  funds_euro: "Fonds euros",
  money_market: "Monétaire",
  cash: "Liquidités",
  real_estate: "Immobilier",
  crypto: "Crypto",
  commodities: "Or & mat. premières",
  private_equity: "Capital-investissement",
};

export function categoryOf(t: EnvelopeType): "safe" | "market" | "retirement" {
  switch (t) {
    case "pea":
    case "pea_pme":
    case "cto":
    case "assurance_vie":
    // PEE = épargne salariale investie en fonds → marché (Régis 2026-06-12)
    case "pee":
      return "market";
    case "per":
      return "retirement";
    default:
      return "safe";
  }
}

export function sidebarSection(
  account: { envelope_type: EnvelopeType; asset_class?: AssetClass | null },
): "investissements" | "livrets" | "crypto" {
  if (account.asset_class === "crypto") return "crypto";
  switch (account.envelope_type) {
    case "pea":
    case "pea_pme":
    case "cto":
    case "per":
    case "pee":
    case "assurance_vie":
      return "investissements";
    default: // livret_a, ldds, lep, pel, other
      return "livrets";
  }
}

/** Map account colors to CSS custom properties that adapt per theme */
const COLOR_VAR_MAP: Record<string, string> = {
  "#00ff9f": "var(--c-00ff9f)",
  "#20b2aa": "var(--c-20b2aa)",
  "#00d4ff": "var(--c-00d4ff)",
  "#ffb300": "var(--c-ffb300)",
  "#b388ff": "var(--c-b388ff)",
};

export function themeColor(color: string): string {
  return COLOR_VAR_MAP[color.toLowerCase()] ?? color;
}

export function computeStreak(snapshots: { month: string; total_contributions: number }[]): number {
  const monthSet = new Set(snapshots.map((s) => s.month));
  const months = Array.from(monthSet).sort().reverse();
  let streak = 0;
  for (const month of months) {
    const contrib = snapshots
      .filter((s) => s.month === month)
      .reduce((sum, s) => sum + s.total_contributions, 0);
    if (contrib > 0) streak++;
    else break;
  }
  return streak;
}

/** Get the total balance of an account at the end of last year (cash + portfolio). */
export function startOfYearBalance(
  accountId: string,
  initialBalance: number,
  snapshots: { month: string; account_id: string; balance: number }[],
  portfolioSnapshots?: Record<string, number>,
  _positions?: { account_id: string; shares: number; avg_cost: number }[],
): number {
  const prevDec = `${new Date().getFullYear() - 1}-12`;
  const decSnap = snapshots
    .filter((s) => s.account_id === accountId && s.month <= prevDec)
    .sort((a, b) => a.month.localeCompare(b.month));
  const cash = decSnap.length > 0 ? decSnap[decSnap.length - 1].balance : initialBalance;
  // Add portfolio value at end of previous year (snapshot only; never cost basis to avoid double-counting)
  const portfolioKey = `${prevDec}_${accountId}`;
  const portfolioValue = portfolioSnapshots?.[portfolioKey] ?? 0;
  return cash + portfolioValue;
}

/** Aggregate short-term ("objectif court terme") progress across all accounts.
 *  `target` = sum of every account's annual objective (projection.total_target).
 *
 *  ⚠ The objective is a BALANCE TO REACH, not an amount to save: projection.rs
 *  compares total_target to the current balance, and the UI captures it right
 *  under the account's balance field. So both sides of the ratio measure the
 *  same thing — a balance increase — and market gains legitimately count toward
 *  it. Do NOT describe `done`/`gap` as savings: a rally advances the % with no
 *  contribution, and a drawdown can floor it at 0 in a year of steady saving.
 *  Contributions alone are `ytdSavings` on the dashboard, a different figure.
 *
 *  Single source of truth shared by DashboardPage (Hero) and the Objectifs page. */
export interface AnnualProgress {
  current: number; // total balance now (projection.total_current)
  target: number; // sum of per-account objectives (projection.total_target)
  soy: number; // total balance at start of the year
  gap: number; // target − soy  → balance increase needed this year
  done: number; // current − soy → balance increase achieved so far (savings + market)
  pct: number; // done / gap, floored at 0 (100 when gap ≤ 0)
}

export function computeAnnualProgress(
  accounts: { id: string; initial_balance: number }[],
  projection: Projection | null,
  snapshots: { month: string; account_id: string; balance: number }[] = [],
  portfolioSnapshots?: Record<string, number>,
  positions?: { account_id: string; shares: number; avg_cost: number }[],
): AnnualProgress | null {
  if (!projection) return null;
  const soy = accounts.reduce(
    (sum, a) => sum + startOfYearBalance(a.id, a.initial_balance, snapshots, portfolioSnapshots, positions),
    0,
  );
  const gap = projection.total_target - soy;
  const done = projection.total_current - soy;
  const pct = gap > 0 ? Math.max(0, (done / gap) * 100) : 100;
  return { current: projection.total_current, target: projection.total_target, soy, gap, done, pct };
}

export function formatCurrency(n: number, currency: string = "EUR", decimals: number = 0): string {
  const locale = currency === "USD" ? "en-US" : currency === "GBP" ? "en-GB" : currency === "JPY" ? "ja-JP" : "fr-FR";
  // Tout ce qui s'arrondit à 0 devient un vrai 0 : Intl garde le signe de -0
  // (somme Rust d'une liste vide) et de -0,4, d'où des « −0 € ».
  const value = Math.abs(n) < 0.5 / 10 ** decimals ? 0 : n;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}
