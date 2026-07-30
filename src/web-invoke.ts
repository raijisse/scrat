import type * as WebApi from "./web-api";

type Api = typeof WebApi;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

/** Builds the invoke implementation that maps Tauri command names to the
 *  HTTP web-api functions. Shared by the web entry point and the iOS
 *  thin-client (which wraps it with an offline cache layer).
 *  Holds the current-profile selection in a closure (no Rust call on web/iOS). */
export function createWebApiInvoke(api: Api): { invoke: InvokeFn; currentProfile: () => string } {
  let _currentProfile = "regis";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const invoke: InvokeFn = async (cmd: string, args?: Record<string, any>) => {
    switch (cmd) {
      case "get_profiles":
        return api.getProfiles();
      case "get_current_profile":
        return _currentProfile;
      case "set_current_profile": {
        const id = args!.profileId as string;
        _currentProfile = id;
        return id;
      }
      case "get_all_data":
        return api.getAllData(_currentProfile);
      case "add_entry":
        return api.addEntry(_currentProfile, args!.accountId, args!.date, args!.contribution, args!.balance, args!.deductible ?? false);
      case "simulate_per_contribution":
        return api.simulatePerContribution(_currentProfile, args!.householdId, args!.extra);
      case "add_property_update":
        return api.addPropertyUpdate(_currentProfile, args!.propertyId, args!.date, args!.estimatedValue, args!.crd);
      case "add_property":
        return api.addProperty(_currentProfile, args!.label, args!.purchasePrice, args!.share);
      case "get_badges":
        return api.getBadges(_currentProfile);
      case "unlock_badge":
        return false;
      case "set_ultimate_target":
        return api.setUltimateTarget(_currentProfile, args!.amount, args!.targetDate ?? null);
      case "clear_ultimate_target":
        return api.clearUltimateTarget(_currentProfile);
      case "set_account_target":
        return api.setAccountTarget(_currentProfile, args!.accountId, args!.target);
      case "set_projection_interest":
        return api.setProjectionInterest(_currentProfile, args!.enabled, args!.rate);
      case "set_pace_override":
        return api.setPaceOverride(_currentProfile, args!.accountId, args!.month, args!.included);
      case "set_account_envelope":
        return api.setAccountEnvelope(_currentProfile, args!.accountId, args!.envelopeType, args!.openingDate ?? null);
      case "set_position_asset_class":
        return api.setPositionAssetClass(_currentProfile, args!.positionId, args!.assetClass ?? null);
      case "set_account_asset_class":
        return api.setAccountAssetClass(_currentProfile, args!.accountId, args!.assetClass ?? null);
      case "set_yearly_targets":
        return api.setYearlyTargets(_currentProfile, args!.archiveYear, args!.targets);
      case "add_position":
        return api.addPosition(_currentProfile, args!.accountId, args!.ticker, args!.label, args!.shares, args!.avgCost);
      case "update_position":
        return api.updatePosition(_currentProfile, args!.positionId, args!.shares, args!.avgCost);
      case "delete_position":
        return api.deletePosition(_currentProfile, args!.positionId);
      case "delete_entry":
        return api.deleteEntry(_currentProfile, args!.entryId);
      case "delete_account":
        return api.deleteAccount(_currentProfile, args!.accountId);
      case "add_account":
        return api.addAccount(_currentProfile, args!.label, args!.envelopeType, args!.initialBalance, args!.target, args!.openingDate ?? null, args!.totalDeposits ?? null);
      case "update_account":
        return api.updateAccount(_currentProfile, args!.accountId, args!.label, args!.envelopeType, args!.openingDate ?? null, args!.initialBalance, args!.totalDeposits ?? null);
      case "get_portfolio":
        return api.getPortfolio(_currentProfile, args!.accountId);
      case "search_ticker":
        return api.searchTicker(args!.query);
      case "set_currency":
        return api.setCurrency(_currentProfile, args!.currency);
      case "set_household":
        return api.setHousehold(args!.household);
      case "delete_household":
        return api.deleteHousehold(args!.householdId);
      default:
        console.warn(`Unknown invoke command on web: ${cmd}`);
        return null;
    }
  };

  return { invoke, currentProfile: () => _currentProfile };
}
