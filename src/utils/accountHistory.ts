import type { Entry } from "../types";

/** Entries for one account, most recent first. Ties on date broken by `modified_at`
 *  (latest edit first) — array order is unreliable after a sync (the merge re-sorts
 *  by id, cf. src-tauri/src/sync.rs). Pure; does not mutate input. */
export function accountEntriesNewestFirst(entries: Entry[], accountId: string): Entry[] {
  return entries
    .filter((e) => e.account_id === accountId)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || (b.modified_at ?? "").localeCompare(a.modified_at ?? ""));
}
