import type { Account, Entry } from "../types";

/** Cash balance of an account = its latest entry balance, else initial_balance.
 *  Same-date entries: the last one in the array wins (insertion order — an edit keeps
 *  its slot), exactly like the server's latest_balance and history curve. Tie-breaking
 *  on `modified_at` made an edited older entry overtake the newer one on this screen only. */
export function lastCash(accountId: string, entries: Entry[], accounts: Account[]): number {
  // Array.prototype.sort is stable: same-date entries keep their array order.
  const accountEntries = entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}
