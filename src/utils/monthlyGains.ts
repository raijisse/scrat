import type { Account, MonthlySnapshot } from "../types";

/**
 * Economic gain for the current month, summed across accounts.
 *
 * Per account:
 *   gain = (cash_now + portfolio_now) - (cash_prev + portfolio_prev) - contributions_now
 *
 * For accounts without positions, portfolio terms are 0 and this collapses to the
 * legacy capital_gain formula. Accounts with no snapshot this month are skipped.
 */
export function computeMonthlyGains(
  currentMonth: string,
  prevMonth: string,
  snapshots: MonthlySnapshot[],
  accounts: Account[],
  portfolioSnapshots: Record<string, number>,
  livePortfolioValues: Record<string, number>,
): number {
  let total = 0;
  for (const account of accounts) {
    const cur = snapshots.find((s) => s.account_id === account.id && s.month === currentMonth);
    if (!cur) continue;

    const prevSnaps = snapshots
      .filter((s) => s.account_id === account.id && s.month <= prevMonth)
      .sort((a, b) => a.month.localeCompare(b.month));
    const prevSnap = prevSnaps[prevSnaps.length - 1];
    const cashPrev = prevSnap?.balance ?? account.initial_balance;
    const portfolioNow = livePortfolioValues[account.id] ?? 0;
    const portfolioPrev = portfolioSnapshots[`${prevMonth}_${account.id}`] ?? 0;

    total += cur.balance + portfolioNow - (cashPrev + portfolioPrev) - cur.total_contributions;
  }
  return total;
}
