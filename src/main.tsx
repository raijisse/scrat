import React from "react";
import ReactDOM from "react-dom/client";
import { setInvokeImpl } from "./invoke-adapter";
import { isTauri, isIOS } from "./platform";
import { createWebApiInvoke } from "./web-invoke";
import { createIosInvoke } from "./ios-invoke";
import { getPeer, clearPeer } from "./utils/peer";
import { chooseDesktopBoot } from "./utils/desktopBoot";
import { ServerSetup } from "./components/ServerSetup";
import App from "./App";
import "./styles.css";

if (isTauri) {
  // Marque l'app desktop/iOS : décalage de la barre de titre macOS + safe-area iOS.
  document.documentElement.classList.add("tauri");
  if (isIOS) {
    bootIos();
  } else {
    bootDesktop();
  }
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

    const { invoke } = createWebApiInvoke(api);
    setInvokeImpl(invoke);
    mount();
  });
}

async function bootIos() {
  const server = getPeer();
  if (!server) {
    mountServerSetup();
    return;
  }
  const api = await import("./web-api");
  api.setApiBase(server.url);
  api.setToken(server.token);
  // 401 (token changé/invalide) → on oublie la config et on repart sur le setup.
  window.addEventListener("scrat-unauthorized", () => {
    clearPeer();
    location.reload();
  });
  setInvokeImpl(createIosInvoke(api));
  mount();
}

async function bootDesktop() {
  const boot = chooseDesktopBoot(getPeer());
  if (boot.mode === "setup") {
    mountServerSetup();
    return;
  }
  const api = await import("./web-api");
  api.setApiBase(boot.url);
  api.setToken(boot.token);
  // 401 (token changé/invalide) → on oublie la config et on repart sur le setup.
  window.addEventListener("scrat-unauthorized", () => {
    clearPeer();
    location.reload();
  });
  setInvokeImpl(createWebApiInvoke(api).invoke);
  mount();
}

function mountServerSetup() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ServerSetup onSaved={() => location.reload()} />
    </React.StrictMode>,
  );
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

