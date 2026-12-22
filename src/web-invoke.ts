import type * as WebApi from "./web-api";
import type { CommandMap, WebCommand } from "./command-map";

type Api = typeof WebApi;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

/** One handler per command listed in CommandMap. Typed as a mapped type (not
 *  a loose `Record<WebCommand, Handler>`) so each handler's `args` is checked
 *  against its own CommandMap entry, AND omitting a command from this object
 *  is a compile error (TS "missing property") — a new command can no longer
 *  silently fall through to a warn+null default like it used to. */
type Handlers = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [C in WebCommand]: (args: CommandMap[C]) => Promise<any>;
};

/** localStorage key of the profile chosen on this device. */
export const CURRENT_PROFILE_KEY = "scrat-current-profile";

/** Reads the persisted profile choice; "" when none (or storage unavailable:
 *  private browsing, blocked site data…). */
function readStoredProfile(store: Storage | undefined): string {
  try {
    return store?.getItem(CURRENT_PROFILE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeStoredProfile(store: Storage | undefined, id: string): void {
  try {
    if (id) store?.setItem(CURRENT_PROFILE_KEY, id);
    else store?.removeItem(CURRENT_PROFILE_KEY);
  } catch {
    // Storage unavailable: the choice lives in memory for this session only.
  }
}

/** Builds the invoke implementation that maps Tauri command names to the
 *  HTTP web-api functions. Shared by the web entry point and the iOS
 *  thin-client (which wraps it with an offline cache layer).
 *  Holds the current-profile selection in a closure (no Rust call on web/iOS),
 *  persisted per device so a reload keeps the same profile. "" = not chosen
 *  yet: AppDataContext then falls back to the first profile (or onboarding). */
export function createWebApiInvoke(
  api: Api,
  store: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
): { invoke: InvokeFn; currentProfile: () => string } {
  let _currentProfile = readStoredProfile(store);

  const handlers: Handlers = {
    get_profiles: () => api.getProfiles(),
    get_current_profile: () => Promise.resolve(_currentProfile),
    set_current_profile: (args) => {
      const id = args.profileId;
      _currentProfile = id;
      writeStoredProfile(store, id);
      return Promise.resolve(id);
    },
    add_profile: (args) => api.addProfile(args.id, args.name, args.color),
    rename_profile: (args) => api.renameProfile(args.profileId, args.name),
    set_birth_year: (args) => api.setBirthYear(args.profileId, args.birthYear),
    delete_profile: async (args) => {
      const res = await api.deleteProfile(args.profileId);
      if (_currentProfile === args.profileId) {
        _currentProfile = "";
        writeStoredProfile(store, "");
      }
      return res;
    },
    get_all_data: (args) => api.getAllData(args?.profileId ?? _currentProfile),
    export_data: () => api.exportData(),
    import_data: (args) => api.importData(args.bundle),
    import_entries: (args) => api.importEntries(_currentProfile, args.entries),
    add_entry: (args) =>
      api.addEntry(_currentProfile, args.accountId, args.date, args.contribution, args.balance, args.deductible ?? false),
    simulate_per_contribution: (args) => api.simulatePerContribution(_currentProfile, args.householdId, args.extra),
    add_property_update: (args) =>
      api.addPropertyUpdate(_currentProfile, args.propertyId, args.date, args.estimatedValue, args.crd),
    add_property: (args) =>
      api.addProperty(_currentProfile, args.label, args.purchasePrice, args.owners, { purchaseDate: args.purchaseDate, usage: args.usage }),
    get_property_owners: (args) => api.getPropertyOwners(args.profileId || _currentProfile, args.propertyId),
    update_property: (args) =>
      api.updateProperty(args.profileId || _currentProfile, args.propertyId, args.label, args.purchasePrice, args.owners, args.seen, args.detach, {
        purchaseDate: args.purchaseDate, usage: args.usage,
      }),
    get_badges: () => api.getBadges(_currentProfile),
    unlock_badge: () => Promise.resolve(false),
    set_ultimate_target: (args) => api.setUltimateTarget(_currentProfile, args.amount, args.targetDate ?? null),
    clear_ultimate_target: () => api.clearUltimateTarget(_currentProfile),
    set_account_target: (args) => api.setAccountTarget(args.profileId || _currentProfile, args.accountId, args.target),
    set_projection_interest: (args) => api.setProjectionInterest(args.profileId || _currentProfile, args.enabled, args.rate),
    set_pace_override: (args) =>
      api.setPaceOverride(args.profileId || _currentProfile, args.accountId, args.month, args.included, args.rule),
    set_allocation_targets: (args) => api.setAllocationTargets(args.profileId || _currentProfile, args.targets),
    set_ticker_zones: (args) => api.setTickerZones(args.profileId || _currentProfile, args.ticker, args.zones),
    get_seen_insights: (args) => api.getSeenInsights(args.profileId),
    mark_insights_seen: (args) => api.markInsightsSeen(args.profileId, args.add ?? [], args.remove ?? []),
    set_account_envelope: (args) =>
      api.setAccountEnvelope(_currentProfile, args.accountId, args.envelopeType, args.openingDate ?? null),
    set_position_asset_class: (args) =>
      api.setPositionAssetClass(_currentProfile, args.positionId, args.assetClass ?? null),
    set_account_euro_rate: (args) => api.setAccountEuroRate(args.profileId || _currentProfile, args.accountId, args.rate ?? null),
    set_account_for_projects: (args) =>
      api.setAccountForProjects(args.profileId || _currentProfile, args.accountId, args.forProjects ?? null),
    set_account_asset_class: (args) =>
      api.setAccountAssetClass(args.profileId || _currentProfile, args.accountId, args.assetClass ?? null),
    set_yearly_targets: (args) => api.setYearlyTargets(_currentProfile, args.archiveYear, args.targets),
    add_position: (args) =>
      api.addPosition(_currentProfile, args.accountId, args.ticker, args.label, args.shares, args.avgCost),
    update_position: (args) => api.updatePosition(_currentProfile, args.positionId, args.shares, args.avgCost),
    delete_position: (args) => api.deletePosition(_currentProfile, args.positionId),
    delete_entry: (args) => api.deleteEntry(_currentProfile, args.entryId),
    delete_account: (args) => api.deleteAccount(args.profileId || _currentProfile, args.accountId),
    add_account: (args) =>
      api.addAccount(
        args.profileId || _currentProfile,
        args.label,
        args.envelopeType,
        args.initialBalance,
        args.target,
        args.openingDate ?? null,
        args.totalDeposits ?? null,
      ),
    update_account: (args) =>
      api.updateAccount(
        args.profileId || _currentProfile,
        args.accountId,
        args.label,
        args.envelopeType,
        args.openingDate ?? null,
        args.initialBalance,
        args.totalDeposits ?? null,
        // Absent : le serveur garde la valeur (un client d'avant ne l'envoie pas).
        ...((args.abroad === undefined ? [] : [args.abroad]) as [] | [boolean]),
      ),
    get_portfolio: (args) => api.getPortfolio(_currentProfile, args.accountId),
    search_ticker: (args) => api.searchTicker(args.query),
    get_isin: (args) => api.getIsin(args.ticker),
    set_currency: (args) => api.setCurrency(_currentProfile, args.currency),
    apply_operation: (args) =>
      api.applyOperation(args.profileId || _currentProfile, args.ops, args.replaces ?? [], args.expectedCash ?? null, args.confirms ?? []),
    update_operation: (args) =>
      api.updateOperation(args.profileId || _currentProfile, args.operationId, args.op, args.expectedCash ?? null),
    delete_operation: (args) => api.deleteOperation(args.profileId || _currentProfile, args.operationId),
    add_loan: (args) => api.addLoan(args.profileId || _currentProfile, args.loan, args.targets, args.insurance ?? []),
    update_loan: (args) => api.updateLoan(args.profileId || _currentProfile, args.loanId, args.loan),
    delete_loan: (args) => api.deleteLoan(args.profileId || _currentProfile, args.loanId),
    add_loan_adjustment: (args) =>
      api.addLoanAdjustment(args.profileId || _currentProfile, args.loanId, args.date, args.outstanding),
    delete_loan_adjustment: (args) => api.deleteLoanAdjustment(args.profileId || _currentProfile, args.adjustmentId),
    add_loan_insurance: (args) => api.addLoanInsurance(args.profileId || _currentProfile, args.loanId, args.period),
    update_loan_insurance: (args) => api.updateLoanInsurance(args.profileId || _currentProfile, args.periodId, args.period),
    delete_loan_insurance: (args) => api.deleteLoanInsurance(args.profileId || _currentProfile, args.periodId),
    add_plan: (args) => api.addPlan(args.profileId || _currentProfile, args.plan),
    update_plan: (args) => api.updatePlan(args.profileId || _currentProfile, args.planId, args.plan),
    delete_plan: (args) => api.deletePlan(args.profileId || _currentProfile, args.planId),
    confirm_plan_occurrence: (args) =>
      api.confirmPlanOccurrence(args.profileId || _currentProfile, args.planId, args.date, args.overrides ?? null),
    skip_plan_occurrence: (args) => api.skipPlanOccurrence(args.profileId || _currentProfile, args.planId, args.date),
    unskip_plan_occurrence: (args) => api.unskipPlanOccurrence(args.profileId || _currentProfile, args.planId, args.date),
    confirm_plan_occurrences: (args) => api.confirmPlanOccurrences(args.profileId || _currentProfile, args.items, args.interest ?? []),
    add_subscription: (args) => api.addSubscription(args.profileId || _currentProfile, args.subscription),
    update_subscription: (args) =>
      api.updateSubscription(args.profileId || _currentProfile, args.subscriptionId, args.subscription),
    delete_subscription: (args) => api.deleteSubscription(args.profileId || _currentProfile, args.subscriptionId),
    add_project: (args) => api.addProject(args.profileId || _currentProfile, args.project),
    update_project: (args) => api.updateProject(args.profileId || _currentProfile, args.projectId, args.project),
    delete_project: (args) => api.deleteProject(args.profileId || _currentProfile, args.projectId),
    set_project_reserve: (args) => api.setProjectReserve(args.profileId || _currentProfile, args.amount),
    set_pinned_project: (args) => api.setPinnedProject(args.profileId || _currentProfile, args.pin),
    set_project_parts: (args) =>
      api.setProjectParts(args.profileId || _currentProfile, args.projectProfileId, args.projectId, args.parts),
    finish_project: (args) => api.finishProject(args.profileId || _currentProfile, args.projectId, args.request),
    follow_stock: (args) => api.followStock(args.profileId || _currentProfile, args.ticker, args.label),
    unfollow_stock: (args) => api.unfollowStock(args.profileId || _currentProfile, args.ticker),
    set_price_alert: (args) => api.setPriceAlert(args.profileId || _currentProfile, args.ticker, args.direction, args.price),
    delete_price_alert: (args) => api.deletePriceAlert(args.profileId || _currentProfile, args.ticker),
    get_candles: (args) => api.getCandles(args.ticker),
    set_household: (args) => api.setHousehold(args.household),
    delete_household: (args) => api.deleteHousehold(args.householdId),
    whoami: () => api.whoami(),
    create_share: (args) =>
      api.createShare(args.label, args.profileId ?? null, args.householdId ?? null, args.expiresAt ?? null, args.kind),
    list_shares: () => api.listShares(),
    revoke_share: (args) => api.revokeShare(args.id),
    list_imports: (args) => api.listImports(args?.profileId || _currentProfile),
    undo_import: (args) => api.undoImport(args.profileId || _currentProfile, args.id),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const invoke: InvokeFn = async (cmd: string, args?: Record<string, any>) => {
    // Cast to a plain function type (not the per-key union `Handlers[WebCommand]`):
    // calling a union of functions makes TS intersect their parameter types,
    // which collapses to `never` here since each handler expects a different
    // args shape. The runtime dispatch is dynamic by nature (cmd is a plain
    // string on this public boundary) — this is the one deliberate `any`.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = handlers[cmd as WebCommand] as ((args: any) => Promise<any>) | undefined;
    if (!handler) {
      // Fail loud: a command reaching here means the web/iOS path has no
      // wiring for it at all. It used to warn+return null, which is exactly
      // how `deductible` and `simulate_per_contribution` shipped silently
      // broken on mobile/PWA while working fine on Tauri desktop.
      throw new Error(`Unknown invoke command on web: ${cmd}`);
    }
    return handler(args);
  };

  return { invoke, currentProfile: () => _currentProfile };
}
