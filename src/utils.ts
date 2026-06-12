import type { EnvelopeType } from "./types";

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

export function sidebarSection(t: EnvelopeType): "investissements" | "livrets" {
  switch (t) {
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

export function formatCurrency(n: number, currency: string = "EUR"): string {
  const locale = currency === "USD" ? "en-US" : currency === "GBP" ? "en-GB" : currency === "JPY" ? "ja-JP" : "fr-FR";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}
