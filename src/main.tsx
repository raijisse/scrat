import React from "react";
import ReactDOM from "react-dom/client";
import { setInvokeImpl } from "./invoke-adapter";
import { isTauri } from "./platform";
import App from "./App";
import "./styles.css";

if (isTauri) {
  // Marque l'app desktop : la barre de titre macOS est en mode Overlay
  // (feux tricolores flottants), donc on décale le haut du contenu. La
  // version web (Safari/Tailscale) n'a pas cette classe et reste inchangée.
  document.documentElement.classList.add("tauri");
  // Dynamic import so the Tauri SDK is not bundled when running as web
  import("@tauri-apps/api/core").then(({ invoke }) => {
    setInvokeImpl(invoke);
    mount();
  });
} else {
  import("./web-api").then((api) => {
    // Check if we have a token — if not, show login
    if (!api.getToken()) {
      const authFailed = new URLSearchParams(window.location.search).get("auth") === "failed";
      mountLogin(authFailed ? "Token invalide" : undefined);
      return;
    }

    // Listen for 401 to clear token and reload → login page will show
    window.addEventListener("scrat-unauthorized", () => {
      window.location.href = "/?auth=failed";
    });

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
          return false;
        case "set_ultimate_target":
          return api.setUltimateTarget(_currentProfile, args!.amount, args!.targetDate ?? null);
        case "clear_ultimate_target":
          return api.clearUltimateTarget(_currentProfile);
        case "set_account_target":
          return api.setAccountTarget(_currentProfile, args!.accountId, args!.target);
        case "set_account_envelope":
          return api.setAccountEnvelope(_currentProfile, args!.accountId, args!.envelopeType, args!.openingDate ?? null);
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
          return api.addAccount(_currentProfile, args!.label, args!.envelopeType, args!.initialBalance, args!.target, args!.openingDate ?? null);
        case "update_account":
          return api.updateAccount(_currentProfile, args!.accountId, args!.label, args!.envelopeType, args!.openingDate ?? null, args!.initialBalance);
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
    });
    mount();
  });
}

function mount() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

function mountLogin(error?: string) {
  const root = document.getElementById("root") as HTMLElement;
  root.innerHTML = "";
  const container = document.createElement("div");
  container.style.cssText = "display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:'Space Grotesk',sans-serif;background:#0a0a0f;color:#c0c0d0";
  const card = document.createElement("div");
  card.style.cssText = "background:#0f0f1a;border:1px solid #1a1a2e;border-radius:8px;padding:24px;width:280px;text-align:center";
  card.innerHTML = `
    <div style="font-size:18px;font-weight:700;letter-spacing:2px;color:#e0e0f0;margin-bottom:16px">SCRAT</div>
    ${error ? `<div style="font-size:11px;color:#ff5555;margin-bottom:12px">${error}</div>` : ""}
    <form id="login-form">
      <input id="token-input" type="password" placeholder="Token" autocomplete="off"
        style="width:100%;box-sizing:border-box;padding:8px 10px;font-family:inherit;font-size:12px;background:#0a0a0f;border:1px solid #1a1a2e;border-radius:4px;color:#e0e0f0;outline:none;margin-bottom:12px" />
      <button type="submit"
        style="width:100%;padding:8px;font-family:inherit;font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;background:#00ff9f;color:#0a0a0f;border:none;border-radius:4px;cursor:pointer">
        Connexion
      </button>
    </form>
  `;
  container.appendChild(card);
  root.appendChild(container);
  const form = document.getElementById("login-form")!;
  const input = document.getElementById("token-input") as HTMLInputElement;
  input.focus();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const token = input.value.trim();
    if (token) {
      localStorage.setItem("scrat_token", token);
      window.location.search = "";  // reload without query params
    }
  });
}

