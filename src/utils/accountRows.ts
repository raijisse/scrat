import type { Account } from "../types";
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

export function groupRowsByCategory(rows: AccountRowData[]): { key: "safe" | "market" | "retirement"; label: string; rows: AccountRowData[]; subtotal: number }[] {
  const order: ("safe" | "market" | "retirement")[] = ["safe", "market", "retirement"];
  return order
    .map((key) => {
      const groupRows = rows.filter((r) => categoryOf(r.account.envelope_type) === key);
      return { key, label: CATEGORY_LABEL[key], rows: groupRows, subtotal: groupRows.reduce((s, r) => s + r.currentBalance, 0) };
    })
    .filter((g) => g.rows.length > 0);
}
