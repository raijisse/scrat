import React from "react";
import ReactDOM from "react-dom/client";
import { setInvokeImpl } from "./invoke-adapter";
import * as api from "./web-api";
import { WebApp } from "./WebApp";
import "./styles.css";

/**
 * Web invoke adapter — maps Tauri command names to web API fetch calls.
 * The current profile is stored here and updated by WebApp via setWebProfile().
 */
let _currentProfile = "regis";

export function setWebProfile(profile: string) {
  _currentProfile = profile;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
setInvokeImpl(async (cmd: string, args?: Record<string, any>) => {
  switch (cmd) {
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
      // TODO: add server endpoint for set_ultimate_target if needed
      return { amount: args!.amount, target_date: args!.targetDate ?? null };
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
    <WebApp />
  </React.StrictMode>,
);
