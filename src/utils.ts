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
  positions?: { account_id: string; shares: number; avg_cost: number }[],
): number {
  const prevDec = `${new Date().getFullYear() - 1}-12`;
  const decSnap = snapshots
    .filter((s) => s.account_id === accountId && s.month <= prevDec)
    .sort((a, b) => a.month.localeCompare(b.month));
  const cash = decSnap.length > 0 ? decSnap[decSnap.length - 1].balance : initialBalance;
  // Add portfolio value at end of previous year
  const portfolioKey = `${prevDec}_${accountId}`;
  const portfolioValue = portfolioSnapshots?.[portfolioKey]
    ?? positions?.filter((p) => p.account_id === accountId)
        .reduce((sum, p) => sum + p.shares * p.avg_cost, 0)
    ?? 0;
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
