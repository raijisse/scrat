# iOS thin-client — Phase 2 (front thin-client) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faire de l'app iOS (Tauri) un **client léger du Mac** : en ligne, lectures **et** écritures passent en HTTP au serveur Mac (même chemin que le web, base URL configurable + token) ; hors ligne, **cache lecture seule** (dernier état connu) avec écritures bloquées et un bandeau « hors-ligne ».

**Architecture :** `main.tsx` ouvre une 3ᵉ voie. `isTauri` est vrai sur desktop **et** iOS ; on distingue via l'User-Agent (`isIOS`). Sur iOS on réutilise le **chemin web** (`./web-api`) mais avec la **base URL pointée sur le Mac** + token, enveloppé d'une couche cache/offline. La détection « Mac injoignable » exploite le fait que `fetch` rejette avec un `TypeError` sur échec réseau, alors que les erreurs HTTP (401/5xx) sont des `Error` ordinaires levées par `handleResponse` — donc `e instanceof TypeError` suffit. Le blocage des écritures offline se fait **dans la couche invoke** (garantie universelle anti-perte), le bandeau et la désactivation des boutons sont l'UX par-dessus.

**Tech Stack :** React 19, TypeScript, Vite, Vitest + @testing-library/react (jsdom). Détails spec : `docs/superpowers/specs/2026-06-22-ios-thin-client-design.md` (§2–§6).

**Commande de test du projet :** `npm test` (= `vitest run`). Pour un fichier : `npx vitest run <path>`. Setup tests : `src/test-setup.ts`, jsdom, `globals: true`.

---

## File Structure

**Créer :**
- `src/utils/offline.ts` — état global `offline` (drapeau + abonnement) + hooks `useOffline()` / `useReadOnly()`. Responsabilité : signaler l'état hors-ligne à l'UI.
- `src/utils/offlineCache.ts` — cache localStorage des lectures (`get_all_data`, `get_profiles`). Responsabilité : persister/relire le dernier état connu.
- `src/web-invoke.ts` — `createWebApiInvoke(api)` : le `switch` commande→`api.*` extrait de `main.tsx` (partagé web + iOS). Responsabilité : router une commande invoke vers la bonne fonction HTTP.
- `src/ios-invoke.ts` — `createIosInvoke(api)` : enveloppe `createWebApiInvoke` d'une couche cache + détection offline + blocage des écritures. Responsabilité : le comportement thin-client iOS.
- `src/components/ServerSetup.tsx` — écran de 1er lancement iOS (saisie URL Mac + token). Responsabilité : configurer le serveur.
- `src/components/OfflineBanner.tsx` (+ `OfflineBanner.css`) — bandeau « hors-ligne, lecture seule ». Responsabilité : signal visuel global.

**Modifier :**
- `src/platform.ts` — ajouter `detectIOS()` (pur, testable) + `isIOS`.
- `src/web-api.ts` — base URL configurable (`_apiBase` + `setApiBase`) + `setToken`.
- `src/main.tsx` — 3ᵉ voie iOS (boot remote ou setup) ; brancher le web sur `createWebApiInvoke`.
- `src/components/OnboardingGate.tsx` — sur iOS : pas d'onboarding démo/SyncPrompt (les données viennent du Mac).
- `src/components/AppShell.tsx` — monter `<OfflineBanner />`.
- `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/ImmobilierPage.tsx` — désactiver le bouton d'ajout en lecture seule.
- `src/components/EntryForm.tsx` — désactiver le submit en lecture seule.

**Note config serveur :** Ph2 **réutilise** le stockage pair existant (`src/utils/peer.ts` : `getPeer`/`setPeer`/`clearPeer`, clé `scrat.peer`, `{url, token}` déjà normalisée à l'origine) comme config « serveur Mac » de l'iOS. Ph3 renommera `peer`→`server` en retirant la sync. Ne **pas** créer de nouveau module de config en Ph2.

---

## Task 1 : détection iOS

**Files:**
- Modify: `src/platform.ts`
- Test: `src/__tests__/platform.test.ts` (créer)

- [ ] **Step 1 : Test rouge** — créer `src/__tests__/platform.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { detectIOS } from "../platform";

describe("detectIOS", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

  it("vrai sur iPhone DANS Tauri", () => {
    expect(detectIOS(IPHONE, true)).toBe(true);
  });
  it("faux sur Mac desktop Tauri", () => {
    expect(detectIOS(MAC, true)).toBe(false);
  });
  it("faux hors Tauri (web mobile Safari) — le web garde son chemin same-origin", () => {
    expect(detectIOS(IPHONE, false)).toBe(false);
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/__tests__/platform.test.ts` → FAIL (`detectIOS` n'existe pas).

- [ ] **Step 3 : Implémenter** — remplacer le contenu de `src/platform.ts` par :

```ts
/**
 * Platform detection — shared across main.tsx and components.
 * Import this instead of re-detecting `__TAURI_INTERNALS__` in multiple places.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const isTauri = !!(window as any).__TAURI_INTERNALS__;

/** Pure, testable iOS detection. iOS only matters INSIDE Tauri: the web app
 *  (mobile Safari) keeps its same-origin path regardless of UA. The Tauri iOS
 *  WKWebView reports an "iPhone/iPad/iPod" UA; macOS desktop Tauri reports
 *  "Macintosh". */
export function detectIOS(userAgent: string, tauri: boolean): boolean {
  return tauri && /iPhone|iPad|iPod/i.test(userAgent);
}

/** True when running as the Tauri iOS app (→ thin-client remote path). */
export const isIOS = detectIOS(navigator.userAgent, isTauri);
```

- [ ] **Step 4 : Lancer → vert** — `npx vitest run src/__tests__/platform.test.ts` → PASS.

- [ ] **Step 5 : Commit**

```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add src/platform.ts src/__tests__/platform.test.ts
git commit -m "feat(ios): détection plateforme iOS (detectIOS + isIOS)"
```

---

## Task 2 : base URL + token configurables dans web-api

**Files:**
- Modify: `src/web-api.ts`
- Test: `src/__tests__/web-api-config.test.ts` (créer)

- [ ] **Step 1 : Test rouge** — créer `src/__tests__/web-api-config.test.ts`

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as api from "../web-api";

describe("web-api base URL + token configurables", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Réponse minimale satisfaisant handleResponse (status/ok/json) — évite de
    // dépendre du global `Response` (pas garanti sous l'env jsdom).
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      { status: 200, ok: true, json: async () => [] },
    ));
  });

  it("setApiBase préfixe l'URL des requêtes", async () => {
    api.setApiBase("https://mac.tail.ts.net");
    await api.getProfiles();
    expect(fetch).toHaveBeenCalledWith("https://mac.tail.ts.net/api/profiles", expect.anything());
  });

  it("setToken ajoute l'en-tête Authorization Bearer", async () => {
    api.setApiBase("https://mac.tail.ts.net");
    api.setToken("tok123");
    await api.getProfiles();
    const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/__tests__/web-api-config.test.ts` → FAIL (`setApiBase`/`setToken` absents ; base vide).

- [ ] **Step 3a : Base URL** — dans `src/web-api.ts`, remplacer la ligne `const API = "";` (≈ ligne 3) par :

```ts
let _apiBase = "";

/** Configure the API base URL. Web: stays "" (same-origin). iOS thin-client:
 *  set to the Mac server origin (cross-origin, see CORS layer Ph1). */
export function setApiBase(base: string): void {
  _apiBase = base;
}
```

- [ ] **Step 3b : Token setter** — juste après la fonction `clearToken` (≈ ligne 32), ajouter :

```ts
/** Set the bearer token at runtime (iOS thin-client injects the server token
 *  from the saved config; web resolves it from the URL/localStorage at import). */
export function setToken(token: string): void {
  _token = token;
}
```

- [ ] **Step 3c : Utiliser la base** — remplacer **toutes** les occurrences de `` `${API}`` par `` `${_apiBase}`` dans `src/web-api.ts`. Il y en a dans `get`, `postJson`, `clearUltimateTarget`, `updatePosition`, `deletePosition`, `deleteEntry`, `deleteAccount`, `updateAccount`, `deleteHousehold`. Vérifier qu'il ne reste **aucun** `${API}` :

Run: `grep -n '\${API}' src/web-api.ts` → doit ne **rien** renvoyer.

- [ ] **Step 4 : Lancer → vert + non-régression** — `npx vitest run src/__tests__/web-api-config.test.ts` → PASS. Puis `npm test` → tout vert.

- [ ] **Step 5 : Commit**

```bash
git add src/web-api.ts src/__tests__/web-api-config.test.ts
git commit -m "feat(ios): web-api base URL + token configurables (setApiBase/setToken)"
```

---

## Task 3 : état offline + hooks read-only

**Files:**
- Create: `src/utils/offline.ts`
- Test: `src/utils/__tests__/offline.test.ts`

- [ ] **Step 1 : Test rouge** — créer `src/utils/__tests__/offline.test.ts`

```ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getOffline, setOffline, subscribeOffline } from "../offline";

beforeEach(() => setOffline(false));

describe("offline store", () => {
  it("getOffline reflète setOffline", () => {
    expect(getOffline()).toBe(false);
    setOffline(true);
    expect(getOffline()).toBe(true);
  });

  it("notifie les abonnés uniquement au changement de valeur", () => {
    const cb = vi.fn();
    const unsub = subscribeOffline(cb);
    setOffline(true);          // false → true : notifie
    setOffline(true);          // true → true : pas de notif
    setOffline(false);         // true → false : notifie
    expect(cb).toHaveBeenCalledTimes(2);
    unsub();
    setOffline(true);          // désabonné : pas de notif
    expect(cb).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/utils/__tests__/offline.test.ts` → FAIL (module absent).

- [ ] **Step 3 : Implémenter** — créer `src/utils/offline.ts`

```ts
import { useSyncExternalStore } from "react";

/** Global "Mac unreachable → read-only" flag. Set by the iOS invoke layer
 *  (src/ios-invoke.ts) on network failure, cleared on the next successful
 *  network call. The web/desktop paths never set it. */
let _offline = false;
const subscribers = new Set<() => void>();

export function getOffline(): boolean {
  return _offline;
}

export function setOffline(value: boolean): void {
  if (value === _offline) return;
  _offline = value;
  subscribers.forEach((cb) => cb());
}

export function subscribeOffline(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

/** React hook: re-renders when the offline flag flips. */
export function useOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, getOffline, () => false);
}

/** Read-only when offline. A single chokepoint so the shared read-only mode
 *  (read-only profile sharing, future) can OR into the same flag later. */
export function useReadOnly(): boolean {
  return useOffline();
}
```

- [ ] **Step 4 : Lancer → vert** — `npx vitest run src/utils/__tests__/offline.test.ts` → PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/utils/offline.ts src/utils/__tests__/offline.test.ts
git commit -m "feat(ios): état global offline + hooks useOffline/useReadOnly"
```

---

## Task 4 : cache localStorage des lectures

**Files:**
- Create: `src/utils/offlineCache.ts`
- Test: `src/utils/__tests__/offlineCache.test.ts`

- [ ] **Step 1 : Test rouge** — créer `src/utils/__tests__/offlineCache.test.ts`

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { readCache, writeCache } from "../offlineCache";

beforeEach(() => localStorage.clear());

describe("offlineCache", () => {
  it("relit ce qui a été écrit (scopé)", () => {
    writeCache("regis", "get_all_data", { accounts: [{ id: "pea" }] });
    expect(readCache("regis", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
  });

  it("renvoie undefined si jamais écrit", () => {
    expect(readCache("regis", "get_all_data")).toBeUndefined();
  });

  it("isole par scope (profil)", () => {
    writeCache("regis", "get_all_data", { v: 1 });
    writeCache("eva", "get_all_data", { v: 2 });
    expect(readCache("regis", "get_all_data")).toEqual({ v: 1 });
    expect(readCache("eva", "get_all_data")).toEqual({ v: 2 });
  });

  it("renvoie undefined sur JSON corrompu", () => {
    localStorage.setItem("scrat.cache.regis.get_all_data", "{not json");
    expect(readCache("regis", "get_all_data")).toBeUndefined();
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/utils/__tests__/offlineCache.test.ts` → FAIL (module absent).

- [ ] **Step 3 : Implémenter** — créer `src/utils/offlineCache.ts`

```ts
/** Last-known-good cache for read commands, so the iOS app renders offline.
 *  Scoped by profile (e.g. "regis") for per-profile reads, or "_global" for
 *  cross-profile reads like get_profiles. Keys: `scrat.cache.<scope>.<cmd>`. */
const PREFIX = "scrat.cache.";

export function writeCache(scope: string, cmd: string, value: unknown): void {
  try {
    localStorage.setItem(`${PREFIX}${scope}.${cmd}`, JSON.stringify(value));
  } catch {
    // localStorage full / unavailable — caching is best-effort, never fatal.
  }
}

export function readCache<T = unknown>(scope: string, cmd: string): T | undefined {
  const raw = localStorage.getItem(`${PREFIX}${scope}.${cmd}`);
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}
```

- [ ] **Step 4 : Lancer → vert** — `npx vitest run src/utils/__tests__/offlineCache.test.ts` → PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/utils/offlineCache.ts src/utils/__tests__/offlineCache.test.ts
git commit -m "feat(ios): cache localStorage des lectures (offlineCache)"
```

---

## Task 5 : extraction du switch invoke web (createWebApiInvoke)

**Files:**
- Create: `src/web-invoke.ts`
- Modify: `src/main.tsx` (utiliser `createWebApiInvoke` dans la branche web)
- Test: `src/__tests__/web-invoke.test.ts`

- [ ] **Step 1 : Test rouge** — créer `src/__tests__/web-invoke.test.ts`

```ts
import { describe, it, expect, vi } from "vitest";
import { createWebApiInvoke } from "../web-invoke";

function fakeApi() {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "regis" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
  } as any;
}

describe("createWebApiInvoke", () => {
  it("route get_profiles → api.getProfiles", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("get_profiles");
    expect(api.getProfiles).toHaveBeenCalled();
  });

  it("get/set_current_profile gère l'état local et expose currentProfile()", async () => {
    const api = fakeApi();
    const { invoke, currentProfile } = createWebApiInvoke(api);
    expect(await invoke("get_current_profile")).toBe("regis"); // défaut
    await invoke("set_current_profile", { profileId: "eva" });
    expect(currentProfile()).toBe("eva");
    expect(await invoke("get_current_profile")).toBe("eva");
  });

  it("route get_all_data avec le profil courant", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("set_current_profile", { profileId: "eva" });
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("route une écriture (add_entry) avec ses args", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 10, balance: 100 });
    expect(api.addEntry).toHaveBeenCalledWith("regis", "pea", "2026-01-01", 10, 100);
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/__tests__/web-invoke.test.ts` → FAIL (module absent).

- [ ] **Step 3a : Implémenter** — créer `src/web-invoke.ts` (switch **identique** à celui de `main.tsx`, encapsulé) :

```ts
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
  };

  return { invoke, currentProfile: () => _currentProfile };
}
```

- [ ] **Step 3b : Brancher le web** — dans `src/main.tsx`, dans la branche `else { import("./web-api").then((api) => { ... }) }`, **remplacer** le bloc `let _currentProfile = "regis";` jusqu'à la fin du `setInvokeImpl(async (cmd, args) => { switch ... });` par :

```ts
    const { invoke } = createWebApiInvoke(api);
    setInvokeImpl(invoke);
```

Et ajouter en tête de `src/main.tsx` (après `import { isTauri } from "./platform";`) :

```ts
import { createWebApiInvoke } from "./web-invoke";
```

(La détection du token, le listener `scrat-unauthorized` et `mount()` de la branche web restent inchangés.)

- [ ] **Step 4 : Lancer → vert + non-régression** — `npx vitest run src/__tests__/web-invoke.test.ts` → PASS. Puis `npm run build` (tsc) → OK, et `npm test` → tout vert.

- [ ] **Step 5 : Commit**

```bash
git add src/web-invoke.ts src/main.tsx src/__tests__/web-invoke.test.ts
git commit -m "refactor(web): extraire le switch invoke dans createWebApiInvoke (partagé web+iOS)"
```

---

## Task 6 : couche iOS thin-client (createIosInvoke)

**Files:**
- Create: `src/ios-invoke.ts`
- Test: `src/__tests__/ios-invoke.test.ts`

**Comportement attendu :**
- Lecture réseau **OK** → renvoie + (si `get_all_data`/`get_profiles`) met en cache + `setOffline(false)`.
- Lecture réseau **échoue** (`TypeError`) → `setOffline(true)` + renvoie le cache si présent, sinon relève l'erreur.
- Écriture alors que `offline` (déjà connu) → rejet `OfflineError` immédiat (pas de tentative).
- Écriture qui échoue réseau (`TypeError`) → `setOffline(true)` + rejet `OfflineError`.
- Erreur **non réseau** (401/5xx = `Error` ordinaire) → propagée telle quelle, **sans** passer offline.
- Commandes locales (`get_current_profile`/`set_current_profile`) → ne touchent jamais le drapeau offline.

- [ ] **Step 1 : Test rouge** — créer `src/__tests__/ios-invoke.test.ts`

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createIosInvoke, OfflineError } from "../ios-invoke";
import { getOffline, setOffline } from "../utils/offline";
import { readCache } from "../utils/offlineCache";

function fakeApi(overrides: Record<string, any> = {}) {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "regis" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [{ id: "pea" }] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
    ...overrides,
  } as any;
}

beforeEach(() => { localStorage.clear(); setOffline(false); });

describe("createIosInvoke", () => {
  it("lecture OK → met en cache + offline reste false", async () => {
    const invoke = createIosInvoke(fakeApi());
    const data = await invoke("get_all_data");
    expect(data).toEqual({ accounts: [{ id: "pea" }] });
    expect(getOffline()).toBe(false);
    expect(readCache("regis", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
  });

  it("lecture échec réseau → offline=true + renvoie le cache", async () => {
    const ok = createIosInvoke(fakeApi());
    await ok("get_all_data"); // amorce le cache

    const failing = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    const data = await failing("get_all_data");
    expect(getOffline()).toBe(true);
    expect(data).toEqual({ accounts: [{ id: "pea" }] }); // depuis le cache
  });

  it("lecture échec réseau SANS cache → relève l'erreur", async () => {
    const failing = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    await expect(failing("get_all_data")).rejects.toBeInstanceOf(TypeError);
    expect(getOffline()).toBe(true);
  });

  it("écriture quand offline déjà connu → OfflineError sans tentative", async () => {
    setOffline(true);
    const api = fakeApi();
    const invoke = createIosInvoke(api);
    await expect(invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 0, balance: 1 }))
      .rejects.toBeInstanceOf(OfflineError);
    expect(api.addEntry).not.toHaveBeenCalled();
  });

  it("écriture qui échoue réseau → offline=true + OfflineError", async () => {
    const invoke = createIosInvoke(fakeApi({
      addEntry: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    await expect(invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 0, balance: 1 }))
      .rejects.toBeInstanceOf(OfflineError);
    expect(getOffline()).toBe(true);
  });

  it("erreur HTTP non réseau (401) → propagée, offline reste false", async () => {
    const invoke = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new Error("Unauthorized")),
    }));
    await expect(invoke("get_all_data")).rejects.toThrow("Unauthorized");
    expect(getOffline()).toBe(false);
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/__tests__/ios-invoke.test.ts` → FAIL (module absent).

- [ ] **Step 3 : Implémenter** — créer `src/ios-invoke.ts`

```ts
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
  "add_entry", "add_property_update", "add_property", "set_ultimate_target",
  "clear_ultimate_target", "set_account_target", "set_account_envelope",
  "set_yearly_targets", "add_position", "update_position", "delete_position",
  "delete_entry", "delete_account", "add_account", "update_account",
  "set_currency", "set_household", "delete_household",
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
      if (CACHEABLE.has(cmd)) writeCache(scopeFor(cmd, currentProfile()), cmd, res);
      return res;
    } catch (e) {
      if (e instanceof TypeError) {
        setOffline(true);
        if (isWrite) throw new OfflineError();
        const cached = readCache(scopeFor(cmd, currentProfile()), cmd);
        if (cached !== undefined) return cached;
      }
      throw e;
    }
  };
}
```

- [ ] **Step 4 : Lancer → vert** — `npx vitest run src/__tests__/ios-invoke.test.ts` → PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/ios-invoke.ts src/__tests__/ios-invoke.test.ts
git commit -m "feat(ios): couche thin-client (cache offline + blocage écritures hors-ligne)"
```

---

## Task 7 : écran de configuration serveur (ServerSetup)

**Files:**
- Create: `src/components/ServerSetup.tsx`
- Test: `src/components/__tests__/ServerSetup.test.tsx`

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/ServerSetup.test.tsx`

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ServerSetup } from "../ServerSetup";
import { getPeer } from "../../utils/peer";

beforeEach(() => localStorage.clear());

describe("ServerSetup", () => {
  it("enregistre l'URL+token (normalisée) et appelle onSaved", () => {
    const onSaved = vi.fn();
    render(<ServerSetup onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/URL du Mac/i), { target: { value: "https://mac.tail.ts.net/settings" } });
    fireEvent.change(screen.getByLabelText(/Token/i), { target: { value: "  tok42  " } });
    fireEvent.click(screen.getByRole("button", { name: /connecter/i }));
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "tok42" }); // URL réduite à l'origine
    expect(onSaved).toHaveBeenCalled();
  });

  it("n'enregistre rien si un champ est vide", () => {
    const onSaved = vi.fn();
    render(<ServerSetup onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/URL du Mac/i), { target: { value: "https://mac" } });
    fireEvent.click(screen.getByRole("button", { name: /connecter/i }));
    expect(getPeer()).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/components/__tests__/ServerSetup.test.tsx` → FAIL (composant absent).

- [ ] **Step 3 : Implémenter** — créer `src/components/ServerSetup.tsx`

```tsx
import { useState } from "react";
import { setPeer } from "../utils/peer";
import "./OnboardingWizard.css";

/** First-launch screen for the iOS thin-client: enter the Mac server URL +
 *  token. Reuses the existing peer config storage (scrat.peer); setPeer
 *  normalizes the URL to its origin. On save → onSaved() (reloads main.tsx,
 *  which then boots the remote invoke path). */
export function ServerSetup({ onSaved }: { onSaved: () => void }) {
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    const t = token.trim();
    if (!u || !t) return;
    setPeer({ url: u, token: t });
    onSaved();
  };

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Configuration du serveur">
        <h1 className="onboarding-title">Connexion à ton Mac</h1>
        <p className="onboarding-lead">
          Scrat sur iPhone affiche les données de ton Mac. Renseigne l'adresse de
          ton serveur Scrat (via Tailscale) et son token.
        </p>
        <form onSubmit={submit}>
          <label className="form-field">
            <span className="form-label">URL du Mac</span>
            <input
              className="form-input"
              type="text"
              placeholder="https://mac.tail.ts.net"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span className="form-label">Token</span>
            <input
              className="form-input"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <div className="onboarding-actions">
            <button type="submit" className="onboarding-primary">Connecter</button>
          </div>
        </form>
      </div>
    </div>
  );
}
```

> Note : `<label>` enveloppant l'`<input>` → `getByLabelText` matche via le texte du `<span class="form-label">`. Les classes `onboarding-*`/`form-*` existent déjà (réutilisées de `OnboardingWizard.css` / `styles.css`).

- [ ] **Step 4 : Lancer → vert** — `npx vitest run src/components/__tests__/ServerSetup.test.tsx` → PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/components/ServerSetup.tsx src/components/__tests__/ServerSetup.test.tsx
git commit -m "feat(ios): écran de configuration serveur (URL Mac + token)"
```

---

## Task 8 : câblage de la 3ᵉ voie iOS dans main.tsx

**Files:**
- Modify: `src/main.tsx`

> `main.tsx` est le point d'entrée (non unit-testé) ; la logique vit dans les modules déjà testés (Tasks 1–7). Vérification = `npm run build` (tsc) + relecture + smoke on-device.

- [ ] **Step 1 : Imports** — en tête de `src/main.tsx`, ajouter (après les imports existants) :

```ts
import { isTauri, isIOS } from "./platform";
import { createIosInvoke } from "./ios-invoke";
import { getPeer, clearPeer } from "./utils/peer";
import { ServerSetup } from "./components/ServerSetup";
```

(Remplacer l'import existant `import { isTauri } from "./platform";` par la version ci-dessus qui ajoute `isIOS`. `createWebApiInvoke` a déjà été importé en Task 5.)

- [ ] **Step 2 : Brancher la 3ᵉ voie** — remplacer le bloc d'ouverture `if (isTauri) { document.documentElement.classList.add("tauri"); import("@tauri-apps/api/core").then(({ invoke }) => { setInvokeImpl(invoke); mount(); }); }` par :

```ts
if (isTauri) {
  // Marque l'app desktop/iOS : décalage de la barre de titre macOS + safe-area iOS.
  document.documentElement.classList.add("tauri");
  if (isIOS) {
    bootIos();
  } else {
    // Desktop : backend Rust local (la base vit sur le Mac).
    import("@tauri-apps/api/core").then(({ invoke }) => {
      setInvokeImpl(invoke);
      mount();
    });
  }
} else {
  // ... branche web inchangée (déjà refactorée en Task 5) ...
}
```

- [ ] **Step 3 : Fonctions iOS** — ajouter, à côté de `mount()`/`mountLogin()` :

```ts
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

function mountServerSetup() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ServerSetup onSaved={() => location.reload()} />
    </React.StrictMode>,
  );
}
```

- [ ] **Step 4 : Vérifier** — `npm run build` → OK (tsc + vite). `npm test` → tout vert (non-régression). Relire le diff de `main.tsx` : desktop inchangé, web inchangé (sauf `createWebApiInvoke`), iOS = setup ou remote.

- [ ] **Step 5 : Commit**

```bash
git add src/main.tsx
git commit -m "feat(ios): câbler la 3e voie iOS (setup serveur ou invoke distant + cache)"
```

---

## Task 9 : OnboardingGate — pas d'onboarding démo sur iOS

**Files:**
- Modify: `src/components/OnboardingGate.tsx`
- Test: `src/components/__tests__/OnboardingGate.ios.test.tsx` (créer ; fichier séparé car `vi.mock` du module platform est par-fichier)

> Sur iOS thin-client les données viennent du Mac : ni démo, ni SyncPrompt. Empêche un état intermédiaire incohérent (le SyncPrompt renverrait vers une section sync que Ph3 supprimera).

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/OnboardingGate.ios.test.tsx`

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
const data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload: vi.fn(),
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));
// iOS : pas d'onboarding local.
vi.mock("../../platform", () => ({ isTauri: true, isIOS: true, detectIOS: () => true }));

import { OnboardingGate } from "../OnboardingGate";

beforeEach(() => localStorage.clear());

describe("OnboardingGate sur iOS", () => {
  it("ne montre ni démo ni SyncPrompt (données du Mac)", () => {
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    expect(screen.queryByText(/Synchronise tes données/i)).toBeNull();
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/components/__tests__/OnboardingGate.ios.test.tsx` → FAIL (la démo s'affiche encore).

- [ ] **Step 3 : Implémenter** — dans `src/components/OnboardingGate.tsx` :
  - ajouter l'import : `import { isIOS } from "../platform";`
  - ajouter, **juste après** `const tour = useTour();` et avant `if (isOnboardingDone(...))` :

```ts
  // iOS thin-client : les données viennent du Mac. Pas d'onboarding démo ni de
  // SyncPrompt (la sync disparaît en Ph3 ; voir docs/architecture.md).
  if (isIOS) return null;
```

- [ ] **Step 4 : Lancer → vert + non-régression** — `npx vitest run src/components/__tests__/OnboardingGate.ios.test.tsx` → PASS. Puis `npx vitest run src/components/__tests__/OnboardingGate.test.tsx` → toujours PASS (ces tests ne mockent pas platform → `isIOS` vaut false en jsdom).

- [ ] **Step 5 : Commit**

```bash
git add src/components/OnboardingGate.tsx src/components/__tests__/OnboardingGate.ios.test.tsx
git commit -m "feat(ios): pas d'onboarding démo/SyncPrompt sur iOS (données du Mac)"
```

---

## Task 10 : bandeau hors-ligne (OfflineBanner) + montage

**Files:**
- Create: `src/components/OfflineBanner.tsx`, `src/components/OfflineBanner.css`
- Modify: `src/components/AppShell.tsx`
- Test: `src/components/__tests__/OfflineBanner.test.tsx`

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/OfflineBanner.test.tsx`

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { OfflineBanner } from "../OfflineBanner";
import { setOffline } from "../../utils/offline";

beforeEach(() => setOffline(false));

describe("OfflineBanner", () => {
  it("rien quand en ligne", () => {
    render(<OfflineBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("affiche le bandeau quand offline", () => {
    render(<OfflineBanner />);
    act(() => setOffline(true));
    expect(screen.getByRole("status")).toHaveTextContent(/hors-ligne/i);
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/components/__tests__/OfflineBanner.test.tsx` → FAIL (composant absent).

- [ ] **Step 3a : Implémenter le composant** — créer `src/components/OfflineBanner.tsx`

```tsx
import { useOffline } from "../utils/offline";
import "./OfflineBanner.css";

/** App-wide banner shown when the Mac server is unreachable: the iOS app is in
 *  read-only mode on the last known data. */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      Hors-ligne — lecture seule. Dernières données connues.
    </div>
  );
}
```

- [ ] **Step 3b : CSS** — créer `src/components/OfflineBanner.css`

```css
.offline-banner {
  position: sticky;
  top: 0;
  z-index: 20;
  padding: 8px 16px;
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  color: #0a0a0f;
  background: #ffcc66;
  /* Respecte l'encoche iOS quand le bandeau est tout en haut. */
  padding-top: max(8px, env(safe-area-inset-top));
}
```

- [ ] **Step 3c : Monter dans AppShell** — dans `src/components/AppShell.tsx` :
  - ajouter l'import : `import { OfflineBanner } from "./OfflineBanner";`
  - dans le `<main className="appshell-content" ...>`, insérer `<OfflineBanner />` **juste avant** `<Outlet />` :

```tsx
        <main
          className="appshell-content"
          ref={contentRef}
          onTouchStart={isTouchDevice ? onTouchStart : undefined}
          onTouchMove={isTouchDevice ? onTouchMove : undefined}
          onTouchEnd={isTouchDevice ? onTouchEnd : undefined}
        >
          <OfflineBanner />
          <Outlet />
        </main>
```

- [ ] **Step 4 : Lancer → vert + non-régression** — `npx vitest run src/components/__tests__/OfflineBanner.test.tsx` → PASS. `npm test` → tout vert.

- [ ] **Step 5 : Commit**

```bash
git add src/components/OfflineBanner.tsx src/components/OfflineBanner.css src/components/AppShell.tsx src/components/__tests__/OfflineBanner.test.tsx
git commit -m "feat(ios): bandeau hors-ligne (lecture seule) monté dans AppShell"
```

---

## Task 11 : désactivation des actions d'édition en lecture seule

**Files:**
- Modify: `src/components/EntryForm.tsx`, `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/ImmobilierPage.tsx`
- Test: `src/components/__tests__/EntryForm.readonly.test.tsx` (créer)

> Le garde-fou anti-perte est **déjà** à la couche invoke (Task 6 : les écritures rejettent offline). Ici on désactive **visuellement** les affordances d'édition les plus visibles : le submit de saisie d'opération + les boutons « + … » des pages de section. Test représentatif sur `EntryForm`.

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/EntryForm.readonly.test.tsx`

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { EntryForm } from "../EntryForm";
import { setOffline } from "../../utils/offline";
import type { Account } from "../../types";

vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue({}) }));

const accounts = [{ id: "pea", label: "PEA", envelope_type: "pea" } as unknown as Account];

beforeEach(() => setOffline(false));

describe("EntryForm en lecture seule", () => {
  it("submit actif en ligne", () => {
    render(<EntryForm accounts={accounts} onEntryAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: /enregistrer/i })).not.toBeDisabled();
  });

  it("submit désactivé hors-ligne", () => {
    setOffline(true);
    render(<EntryForm accounts={accounts} onEntryAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: /enregistrer/i })).toBeDisabled();
  });
});
```

- [ ] **Step 2 : Lancer → échec** — `npx vitest run src/components/__tests__/EntryForm.readonly.test.tsx` → FAIL (submit toujours actif offline).

- [ ] **Step 3a : EntryForm** — dans `src/components/EntryForm.tsx` :
  - ajouter l'import : `import { useReadOnly } from "../utils/offline";`
  - dans le composant, après `const isPer = ...` : `const readOnly = useReadOnly();`
  - changer le submit : `disabled={submitting}` → `disabled={submitting || readOnly}`.

- [ ] **Step 3b : Pages de section** — dans chacun de `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/ImmobilierPage.tsx` :
  - ajouter l'import : `import { useReadOnly } from "../utils/offline";`
  - dans le composant, ajouter : `const readOnly = useReadOnly();`
  - ajouter `disabled={readOnly}` au `<button className="section-page-add" ...>` :
    - Investissements (`+ Nouveau compte`) : `<button className="section-page-add" disabled={readOnly} onClick={() => setAdding(true)}>+ Nouveau compte</button>`
    - Livrets (`+ Nouveau compte`) : idem.
    - Immobilier (`+ Ajouter un bien`) : `<button className="section-page-add" disabled={readOnly} onClick={() => setAdding(true)}>+ Ajouter un bien</button>`

- [ ] **Step 3c : Style désactivé** — dans `src/pages/section-page.css`, ajouter (si non présent) une règle pour l'état désactivé du bouton :

```css
.section-page-add:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
```

- [ ] **Step 4 : Lancer → vert + non-régression** — `npx vitest run src/components/__tests__/EntryForm.readonly.test.tsx` → PASS. `npm test` → tout vert. `npm run build` → OK.

- [ ] **Step 5 : Commit**

```bash
git add src/components/EntryForm.tsx src/pages/InvestissementsPage.tsx src/pages/LivretsPage.tsx src/pages/ImmobilierPage.tsx src/pages/section-page.css src/components/__tests__/EntryForm.readonly.test.tsx
git commit -m "feat(ios): désactiver les actions d'édition en lecture seule (offline)"
```

---

## Vérification finale Phase 2

- [ ] `npm test` → **tout vert** (anciens + nouveaux).
- [ ] `npm run build` → OK (tsc + vite, pas d'erreur de type).
- [ ] `grep -n '\${API}' src/web-api.ts` → vide ; `grep -rn 'let _currentProfile' src/main.tsx` → vide (déplacé dans web-invoke).
- [ ] Relecture : desktop **inchangé** (invoke Rust local) ; web **inchangé** fonctionnellement (passe par `createWebApiInvoke`) ; iOS = setup serveur au 1er lancement, puis lecture/écriture distantes + cache + bandeau offline + édition bloquée hors-ligne.
- [ ] **Smoke on-device** (hors CI, manuel) : rebuild + réinstall iOS (cf. mémoire `ios-signing`) → 1er lancement = setup → saisir URL Mac + token → données du Mac s'affichent → ajouter une opération (Mac up) → vérifier sur le Mac → couper le Mac/Tailscale → bandeau « hors-ligne » + données en cache + boutons d'ajout désactivés.

**Portée volontairement hors Ph2 :** retrait de `sync_now`/sync au premier plan/section Réglages→Synchronisation, neutralisation onboarding démo iOS côté Rust, dédup des opérations PER en double → **Ph3**. L'édition hors-ligne avec file d'attente reste **exclue** (réintroduirait la sync/merge). La désactivation visuelle d'édition couvre les affordances principales (submit de saisie + boutons « + » de section) ; le **garde-fou universel anti-perte** reste la couche invoke (Task 6), qui bloque **toute** écriture hors-ligne même sur une affordance non désactivée.
