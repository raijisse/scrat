import type { Entry } from "../types";

/** Entries for one account, most recent date first. Pure; does not mutate input. */
export function accountEntriesNewestFirst(entries: Entry[], accountId: string): Entry[] {
  return entries
    .filter((e) => e.account_id === accountId)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date));
}
