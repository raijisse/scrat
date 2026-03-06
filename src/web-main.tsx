import React from "react";
import ReactDOM from "react-dom/client";
import { setInvokeImpl } from "./invoke-adapter";
import * as api from "./web-api";
import App from "./App";
import "./styles.css";

/**
 * Web invoke adapter — maps Tauri command names to web API fetch calls.
 * Profile is tracked here and updated via set_current_profile command.
 */
let _currentProfile = "regis";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
setInvokeImpl(async (cmd: string, args?: Record<string, any>) => {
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
      return api.addEntry(_currentProfile, args!.accountId, args!.date, args!.contribution, args!.balance);
    case "add_property_update":
      return api.addPropertyUpdate(_currentProfile, args!.propertyId, args!.date, args!.estimatedValue, args!.crd);
    case "add_property":
      return api.addProperty(_currentProfile, args!.label, args!.purchasePrice, args!.share);
    case "get_badges":
      return api.getBadges(_currentProfile);
    case "unlock_badge":
      // Badge unlocking is computed client-side in BadgesSection — just no-op on web
      return false;
    case "set_ultimate_target":
      return api.setUltimateTarget(_currentProfile, args!.amount, args!.targetDate ?? null);
    case "set_account_target":
      return api.setAccountTarget(_currentProfile, args!.accountId, args!.target);
    case "set_yearly_targets":
      return api.setYearlyTargets(_currentProfile, args!.archiveYear, args!.targets);
    case "add_position":
      return api.addPosition(_currentProfile, args!.accountId, args!.ticker, args!.label, args!.shares, args!.avgCost);
    case "update_position":
      return api.updatePosition(_currentProfile, args!.positionId, args!.shares, args!.avgCost);
    case "delete_position":
      return api.deletePosition(_currentProfile, args!.positionId);
    case "get_portfolio":
      return api.getPortfolio(_currentProfile, args!.accountId);
    case "search_ticker":
      return api.searchTicker(args!.query);
    case "set_currency":
      // TODO: add server endpoint for set_currency if needed
      return args!.currency;
    default:
      console.warn(`Unknown invoke command on web: ${cmd}`);
      return null;
  }
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
