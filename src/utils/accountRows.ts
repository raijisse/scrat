import type { Account, AccountProjection, MonthlySnapshot } from "../types";
import { categoryOf } from "../utils";

export interface AccountRowData {
  account: Account;
  currentBalance: number;
  progressPct: number;
  perfPct: number | null;
  ownerName: string;
}

export const CATEGORY_LABEL: Record<"safe" | "market" | "retirement", string> = {
  safe: "Sécurisé", market: "Marché", retirement: "Retraite",
};

export function accountPerfPct(current: number, lifetimeVersed: number): number | null {
  if (lifetimeVersed <= 0) return null;
  return ((current - lifetimeVersed) / lifetimeVersed) * 100;
}

export function buildAccountRows(
  accounts: Account[],
  perAccount: AccountProjection[],
  snapshots: MonthlySnapshot[],
  ownerName: string,
): AccountRowData[] {
  return accounts.map((a) => {
    const proj = perAccount.find((p) => p.account_id === a.id);
    const currentBalance = proj?.current_balance ?? a.initial_balance;
    const progressPct = a.target > 0 ? (currentBalance / a.target) * 100 : 0;

    // Lifetime versed: user-curated total_deposits if available, otherwise
    // initial_balance + sum of all snapshot contributions (mirrors AccountCard logic).
    const snapshotContributions = snapshots
      .filter((s) => s.account_id === a.id)
      .reduce((sum, s) => sum + s.total_contributions, 0);
    const lifetimeVersed = a.total_deposits ?? (a.initial_balance + snapshotContributions);
    const perfPct = accountPerfPct(currentBalance, lifetimeVersed);

    return { account: a, currentBalance, progressPct, perfPct, ownerName };
  });
}

export function groupRowsByCategory(rows: AccountRowData[]): { key: "safe" | "market" | "retirement"; label: string; rows: AccountRowData[]; subtotal: number }[] {
  const order: ("safe" | "market" | "retirement")[] = ["safe", "market", "retirement"];
  return order
    .map((key) => {
      const groupRows = rows.filter((r) => categoryOf(r.account.envelope_type) === key);
      return { key, label: CATEGORY_LABEL[key], rows: groupRows, subtotal: groupRows.reduce((s, r) => s + r.currentBalance, 0) };
    })
    .filter((g) => g.rows.length > 0);
}
