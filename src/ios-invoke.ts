import type * as WebApi from "./web-api";
import { createWebApiInvoke } from "./web-invoke";
import { getOffline, setOffline } from "./utils/offline";
import { readCache, writeCache } from "./utils/offlineCache";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

/** Thrown when an edit is attempted while the Mac is unreachable. The UI is
 *  already read-only (banner + disabled controls), so callers can ignore it. */
export class OfflineError extends Error {
  constructor() {
    super("offline");
    this.name = "OfflineError";
  }
}

/** Reads we persist for offline rendering. Keyed "_global" for get_profiles. */
const CACHEABLE = new Set(["get_all_data", "get_profiles"]);

/** Commands that mutate the Mac's store → blocked while offline. */
const WRITES = new Set([
  "add_entry", "add_property_update", "add_property", "update_property", "set_ultimate_target",
  "clear_ultimate_target", "set_account_target", "set_account_envelope",
  "set_yearly_targets", "add_position", "update_position", "delete_position",
  "delete_entry", "delete_account", "add_account", "update_account",
  "set_currency", "set_household", "delete_household",
  "set_pace_override", "set_allocation_targets", "set_ticker_zones", "mark_insights_seen", "set_projection_interest", "add_profile",
  "rename_profile", "set_birth_year", "delete_profile", "import_data", "import_entries",
  "set_account_asset_class", "set_position_asset_class", "set_account_euro_rate", "set_account_for_projects",
  "create_share", "revoke_share", "undo_import",
  "apply_operation", "update_operation", "delete_operation",
  "add_loan", "update_loan", "delete_loan", "add_loan_adjustment", "delete_loan_adjustment",
  "add_loan_insurance", "update_loan_insurance", "delete_loan_insurance",
  "add_plan", "update_plan", "delete_plan", "confirm_plan_occurrence", "skip_plan_occurrence", "unskip_plan_occurrence", "confirm_plan_occurrences",
  "add_subscription", "update_subscription", "delete_subscription",
  "add_project", "update_project", "delete_project", "set_project_reserve", "set_pinned_project", "set_project_parts", "finish_project",
  "follow_stock", "unfollow_stock", "set_price_alert", "delete_price_alert",
]);

/** Purely local commands (no network) → must never touch the offline flag. */
const LOCAL = new Set(["get_current_profile", "set_current_profile"]);

function scopeFor(cmd: string, profile: string): string {
  return cmd === "get_profiles" ? "_global" : profile;
}

/** iOS thin-client invoke: same command→HTTP mapping as web, wrapped with an
 *  offline cache. `fetch` rejects with a TypeError on network failure, whereas
 *  HTTP errors (401/5xx) surface as ordinary Errors from web-api's
 *  handleResponse — so `e instanceof TypeError` cleanly means "Mac unreachable". */
export function createIosInvoke(api: typeof WebApi): InvokeFn {
  const { invoke: base, currentProfile } = createWebApiInvoke(api);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (cmd: string, args?: Record<string, any>) => {
    const isWrite = WRITES.has(cmd);
    if (isWrite && getOffline()) throw new OfflineError();

    try {
      const res = await base(cmd, args);
      if (!LOCAL.has(cmd)) setOffline(false);
      if (CACHEABLE.has(cmd)) await writeCache(scopeFor(cmd, args?.profileId ?? currentProfile()), cmd, res);
      return res;
    } catch (e) {
      if (e instanceof TypeError) {
        setOffline(true);
        if (isWrite) throw new OfflineError();
        const cached = await readCache(scopeFor(cmd, args?.profileId ?? currentProfile()), cmd);
        if (cached !== undefined) return cached;
      }
      throw e;
    }
  };
}
