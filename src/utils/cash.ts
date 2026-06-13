import type { Account, Entry } from "../types";

/** Cash balance of an account = its latest entry balance, else initial_balance.
 *  Same-date entries keep backend insertion order (stable sort). */
export function lastCash(accountId: string, entries: Entry[], accounts: Account[]): number {
  const accountEntries = entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}
