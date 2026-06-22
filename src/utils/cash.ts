import type { Account, Entry } from "../types";

/** Cash balance of an account = its latest entry balance, else initial_balance.
 *  Same-date entries are broken by `modified_at` (most recently edited wins) — NOT by
 *  array order, which the sync merge re-sorts by id (cf. src-tauri/src/sync.rs). So a
 *  fresh correction beats an older same-date entry coming from another device. */
export function lastCash(accountId: string, entries: Entry[], accounts: Account[]): number {
  const accountEntries = entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.modified_at ?? "").localeCompare(b.modified_at ?? ""));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}
