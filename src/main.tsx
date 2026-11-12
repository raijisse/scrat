import React from "react";
import ReactDOM from "react-dom/client";
import { setInvokeImpl } from "./invoke-adapter";
import { isTauri, isIOS } from "./platform";
import { createWebApiInvoke } from "./web-invoke";
import { createIosInvoke } from "./ios-invoke";
import { getPeer, clearPeer } from "./utils/peer";
import { chooseDesktopBoot } from "./utils/desktopBoot";
import { ServerSetup } from "./components/ServerSetup";
import { LoginScreen, loginTheme } from "./components/LoginScreen";
import { applyTheme, STORAGE_KEY as THEME_KEY } from "./utils/theme";
import App from "./App";
import { IS_DEMO } from "./demo/mode";
import "./styles.css";

if (IS_DEMO) {
  // Démo publique (npm run build:demo) : données fictives en mémoire, ni
  // serveur ni code d'accès. Absent des autres builds.
  void import("./demo/boot")
    .then((m) => m.loadDemoInvoke())
    .then((invoke) => {
      setInvokeImpl(invoke);
      mount();
    });
} else if (isTauri) {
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
      mountLogin(authFailed ? "Code d'accès refusé. Vérifie-le et réessaie." : undefined);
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
  let stored: string | null = null;
  try { stored = localStorage.getItem(THEME_KEY); } catch { /* stockage indisponible : thème système */ }
  applyTheme(loginTheme(stored, window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false));
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <LoginScreen
        error={error}
        onSubmit={(token) => {
          localStorage.setItem("scrat_token", token);
          window.location.search = ""; // recharge sans paramètres : web-api relit le token
        }}
      />
    </React.StrictMode>,
  );
}

