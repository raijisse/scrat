# iOS thin-client — Phase 3 (retrait sync morte + robustesse) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retirer toute la machinerie de **sync multi-maître** (devenue morte depuis le passage de l'iOS en client léger) côté front **et** Rust, corriger le « collé en offline » (re-fetch au premier plan sur iOS), refaire le bandeau hors-ligne, et remplacer la section Réglages → Synchronisation par une section « Serveur » iOS.

**Architecture:** L'iOS lit/écrit le Mac en direct (Ph2). Le desktop est la source de vérité (ne synchronise jamais), le web parle same-origin. Donc `syncNow`/`sync_now`/`/api/sync`/`merge_store`/tombstones-merge n'ont plus aucun appelant vivant → suppression. La config « pair » (`src/utils/peer.ts`) **reste** (réutilisée comme config serveur iOS). Le `Tombstone` struct + les champs restent (rétro-compat des JSON existants) mais on **cesse d'écrire** des tombstones (plus aucun lecteur). `default_data()` reste (jamais atteint sur iOS).

**Tech Stack:** React 19 + TS (Vitest/jsdom), Rust + Axum (cargo test). Spec : `docs/superpowers/specs/2026-06-22-ios-thin-client-design.md` §6.3 (retraits) + §5 (récupération). Carte de la surface morte établie le 2026-06-23.

**Commandes de test :** front `npx vitest run <path>` / `npm test` / `npm run build` ; Rust `cd src-tauri && cargo test --lib`.

---

## File Structure

**Front — Modify :** `src/App.tsx` (retirer l'effet foreground-sync) ; `src/components/OnboardingGate.tsx` (retirer la branche SyncPrompt) ; `src/pages/SettingsPage.tsx` (retirer « Synchronisation » dead, ajouter « Serveur » iOS) ; `src/AppDataContext.tsx` (re-fetch au premier plan iOS) ; `src/components/OfflineBanner.tsx` + `.css` (refonte). **Delete :** `src/utils/sync.ts`, `src/components/SyncPrompt.tsx`, `src/utils/__tests__/sync.ios.test.ts`. **Test :** mise à jour `OnboardingGate.test.tsx` (retrait du cas SyncPrompt) ; nouveaux tests AppDataContext recovery + Settings Serveur.

**Rust — Delete :** `src-tauri/src/commands/sync.rs`, `src-tauri/src/sync.rs`. **Modify :** `src-tauri/src/commands/mod.rs` + le `invoke_handler` (déréférencer `sync_now`) ; `src-tauri/src/lib.rs` (`pub mod sync;`) ; `src-tauri/src/web_server.rs` (retirer `post_sync` + route `/api/sync` + migrer les tests d'auth) ; `src-tauri/src/storage.rs` (cesser d'écrire les tombstones ; garder struct/champs).

**KEEP (ne PAS toucher) :** `src/utils/peer.ts` (config serveur iOS), `default_data()`, le `Tombstone` struct + champs `tombstones`.

---

## Task 1 : retrait front — syncNow + foreground-sync

**Files:** Delete `src/utils/sync.ts`, `src/utils/__tests__/sync.ios.test.ts` ; Modify `src/App.tsx`.

- [ ] **Step 1 : Supprimer les fichiers morts**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git rm src/utils/sync.ts src/utils/__tests__/sync.ios.test.ts
```

- [ ] **Step 2 : `src/App.tsx`** — retirer l'import `import { syncNow } from "./utils/sync";` ET l'`useEffect` du foreground-sync (le bloc `useEffect(() => { const onVisible = () => { ... syncNow(peer) ... }; document.addEventListener("visibilitychange", onVisible); return () => ...; }, []);`). Retirer aussi l'import `getPeer` de `./utils/peer` **s'il n'est plus utilisé ailleurs dans App.tsx** (vérifier : `grep -n getPeer src/App.tsx` après retrait de l'effet → si plus rien, retirer l'import). La récupération au premier plan est réintroduite proprement en Task 4 (dans AppDataContext).

- [ ] **Step 3 : Build + tests**
Run: `npx tsc --noEmit` (clean — aucun import cassé) puis `npm test` (vert ; le fichier `sync.ios.test.ts` a disparu, aucun autre test ne référence `syncNow`).
Expected: vert. (Si un test importe encore `syncNow`, c'est qu'un appelant a été manqué — le retrouver via `grep -rn syncNow src`.)

- [ ] **Step 4 : Commit**
```bash
git add -A && git commit -m "refactor(ios): retirer syncNow + la sync au premier plan (code mort)"
```

---

## Task 2 : retrait front — SyncPrompt

**Files:** Delete `src/components/SyncPrompt.tsx` ; Modify `src/components/OnboardingGate.tsx`, `src/components/__tests__/OnboardingGate.test.tsx`.

- [ ] **Step 1 : Mettre à jour le test** `src/components/__tests__/OnboardingGate.test.tsx` — SUPPRIMER le cas de test `it("montre le prompt de synchronisation (pas la démo) si un pair est configuré", ...)` (lignes ~38-44) et l'import `setPeer` s'il n'est plus utilisé dans ce fichier (vérifier).

- [ ] **Step 2 : Lancer → le test retiré ne casse rien** : `npx vitest run src/components/__tests__/OnboardingGate.test.tsx` → les cas restants (wizard démo, done flag, non-démo) passent.

- [ ] **Step 3 : `src/components/OnboardingGate.tsx`** — retirer :
  - l'import `import { SyncPrompt } from "./SyncPrompt";`
  - le bloc `if (getPeer() && (untouchedDemo || accounts.length === 0)) { return <SyncPrompt .../>; }`
  - l'import `getPeer` de `../utils/peer` **s'il n'est plus utilisé** dans le fichier (vérifier après retrait du bloc).
  Conserver `if (isIOS) return null;` et la logique wizard démo.

- [ ] **Step 4 : Supprimer le composant mort** `git rm src/components/SyncPrompt.tsx`.

- [ ] **Step 5 : Build + tests** : `npx tsc --noEmit` clean ; `npm test` vert. Vérifier qu'aucun fichier ne référence encore SyncPrompt : `grep -rn SyncPrompt src` → vide.

- [ ] **Step 6 : Commit**
```bash
git add -A && git commit -m "refactor(ios): retirer SyncPrompt (mort — l'iOS lit le Mac, pas de prompt sync)"
```

---

## Task 3 : Réglages — retirer « Synchronisation », ajouter « Serveur » (iOS only)

**Files:** Modify `src/pages/SettingsPage.tsx` ; Test `src/pages/__tests__/SettingsPage.server.test.tsx` (créer).

**But :** sur iOS, l'utilisateur doit pouvoir voir/changer l'URL du Mac + token (sinon, après le 1er setup, seul un 401 permet de reconfigurer). Sur web/desktop : aucune section (inutile).

- [ ] **Step 1 : Test rouge** — créer `src/pages/__tests__/SettingsPage.server.test.tsx`

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { getPeer } from "../../utils/peer";

vi.mock("../../platform", () => ({ isTauri: true, isIOS: true }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ currency: "EUR", reload: vi.fn(), currentProfile: "regis" }) }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../components/tour/TourProvider", () => ({ useTour: () => ({ start: vi.fn() }) }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue("EUR") }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => localStorage.clear());

describe("SettingsPage — section Serveur (iOS)", () => {
  it("n'affiche PLUS la section Synchronisation", () => {
    render(<SettingsPage />);
    expect(screen.queryByText(/Synchronisation/i)).toBeNull();
  });
  it("affiche une section Serveur et enregistre l'URL+token", () => {
    render(<SettingsPage />);
    expect(screen.getByText(/Serveur/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/URL du Mac/i), { target: { value: "https://mac.tail.ts.net" } });
    fireEvent.change(screen.getByLabelText(/Token/i), { target: { value: "tok9" } });
    fireEvent.click(screen.getByRole("button", { name: /enregistrer/i }));
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "tok9" });
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/pages/__tests__/SettingsPage.server.test.tsx` → FAIL (la section Synchronisation existe encore / pas de section Serveur).

- [ ] **Step 3 : Éditer `src/pages/SettingsPage.tsx`** :
  - Remplacer l'import `import { getPeer, setPeer, clearPeer } from "../utils/peer";` + `import { syncNow } from "../utils/sync";` par : `import { getPeer, setPeer, clearPeer } from "../utils/peer";` et `import { isIOS } from "../platform";` (retirer l'import `syncNow`).
  - Retirer les states `peerUrl, peerToken, syncStatus, syncing` et les handlers `savePeer, onForgetPeer, onSyncNow`. Les remplacer par un état serveur minimal :
```tsx
  const [srvUrl, setSrvUrl] = useState<string>(() => getPeer()?.url ?? "");
  const [srvToken, setSrvToken] = useState<string>(() => getPeer()?.token ?? "");
  const [srvSaved, setSrvSaved] = useState(false);
  const saveServer = () => {
    const url = srvUrl.trim(); const token = srvToken.trim();
    if (url && token) { setPeer({ url, token }); setSrvSaved(true); }
  };
  const forgetServer = () => { clearPeer(); setSrvUrl(""); setSrvToken(""); setSrvSaved(false); };
```
  - SUPPRIMER entièrement la `<section className="settings-card">` titrée « Synchronisation ».
  - À sa place, n'afficher une section **« Serveur »** QUE sur iOS :
```tsx
      {isIOS && (
        <section className="settings-card">
          <h2 className="settings-section-title">Serveur</h2>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-server-url">URL du Mac</label>
            <input
              id="settings-server-url" type="text" className="form-input"
              placeholder="https://mac.tail.ts.net"
              value={srvUrl} onChange={(e) => setSrvUrl(e.target.value)} onBlur={saveServer}
            />
          </div>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-server-token">Token</label>
            <input
              id="settings-server-token" type="password" className="form-input" autoComplete="off"
              value={srvToken} onChange={(e) => setSrvToken(e.target.value)} onBlur={saveServer}
            />
          </div>
          <div className="settings-row">
            <button type="button" className="settings-seg" onClick={saveServer}>Enregistrer</button>
            <button type="button" className="settings-seg" onClick={forgetServer}>Oublier</button>
          </div>
          {srvSaved && <p className="settings-hint settings-hint-ok">Enregistré ✓ — relance l'app pour recharger.</p>}
        </section>
      )}
```

- [ ] **Step 4 : Lancer → vert + non-régression** : `npx vitest run src/pages/__tests__/SettingsPage.server.test.tsx` → PASS. `npm test` vert. `npx tsc --noEmit` clean. Vérifier `grep -n "syncNow\|Synchronisation\|peerUrl\|onSyncNow" src/pages/SettingsPage.tsx` → vide.

- [ ] **Step 5 : Commit**
```bash
git add -A && git commit -m "feat(ios): Réglages — remplacer Synchronisation (morte) par Serveur (iOS only)"
```

---

## Task 4 : robustesse offline — re-fetch au premier plan + résilience au démarrage à froid (iOS)

**Files:** Modify `src/AppDataContext.tsx` ; Test `src/__tests__/appdata-foreground.test.tsx` (créer).

**But (DOUBLE) :**
1. **Résilience démarrage à froid** : si `get_profiles` rejette (offline + non caché), NE PAS bloquer — appeler quand même `reload()` (qui sait lire le cache `get_all_data`) pour afficher les dernières données connues au lieu d'un écran vide.
2. **Récupération** : au retour au premier plan, re-charger **profils + données** (le pull-to-refresh ne recharge que `get_all_data`, pas les profils) → sort de l'état « collé en offline » quand le Mac revient.

- [ ] **Step 1 : Extraire un chargement complet RÉSILIENT.** Dans `AppDataContext.tsx`, remplacer le corps du `useEffect` d'init par un `useCallback` `loadAll` avec `try/catch` sur le chargement des profils (le `reload()` final, qui a déjà son propre try/catch + repli cache, s'exécute TOUJOURS) :
```tsx
  const loadAll = useCallback(async () => {
    try {
      const [profs, current] = await Promise.all([
        invoke<Profile[]>("get_profiles"),
        invoke<string>("get_current_profile"),
      ]);
      setProfiles(profs);
      setCurrentProfile(current);
    } catch (e) {
      // Offline au démarrage à froid + profils non cachés : ne pas bloquer.
      // reload() ci-dessous tente quand même get_all_data (repli sur le cache).
      console.error("[scrat] profils indisponibles (offline ?)", e);
    }
    await reload();
  }, [reload]);
```
  et remplacer le `useEffect` d'init par : `useEffect(() => { loadAll(); }, [loadAll]);`

- [ ] **Step 2 : Test rouge** — créer `src/__tests__/appdata-foreground.test.tsx`

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";

vi.mock("../platform", () => ({ isTauri: true, isIOS: true }));
const invoke = vi.fn();
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AppDataProvider } from "../AppDataContext";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "get_profiles") return Promise.resolve([{ id: "regis", name: "Régis", color: "#fff" }]);
    if (cmd === "get_current_profile") return Promise.resolve("regis");
    if (cmd === "get_all_data") return Promise.resolve({ accounts: [], entries: [], projection: null, snapshots: [], properties: [], net_worth: null, ultimate_target: null, currency: "EUR" });
    return Promise.resolve(null);
  });
});

describe("AppDataProvider — robustesse offline (iOS)", () => {
  it("recharge get_profiles quand l'app revient au premier plan", async () => {
    await act(async () => { render(<AppDataProvider><div /></AppDataProvider>); });
    const initialProfiles = invoke.mock.calls.filter((c) => c[0] === "get_profiles").length;
    expect(initialProfiles).toBeGreaterThanOrEqual(1);
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const afterProfiles = invoke.mock.calls.filter((c) => c[0] === "get_profiles").length;
    expect(afterProfiles).toBeGreaterThan(initialProfiles); // a re-fetché les profils
  });

  it("démarrage à froid : get_profiles qui rejette n'empêche PAS get_all_data (repli cache)", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "get_profiles") return Promise.reject(new TypeError("Load failed")); // offline, non caché
      if (cmd === "get_current_profile") return Promise.resolve("regis");
      if (cmd === "get_all_data") return Promise.resolve({ accounts: [], entries: [], projection: null, snapshots: [], properties: [], net_worth: null, ultimate_target: null, currency: "EUR" });
      return Promise.resolve(null);
    });
    await act(async () => { render(<AppDataProvider><div /></AppDataProvider>); });
    // Malgré le rejet de get_profiles, get_all_data DOIT avoir été appelé (résilience).
    expect(invoke.mock.calls.some((c) => c[0] === "get_all_data")).toBe(true);
  });
});
```

- [ ] **Step 3 : Lancer → échec** : `npx vitest run src/__tests__/appdata-foreground.test.tsx` → FAIL (pas de re-fetch au premier plan).

- [ ] **Step 4 : Implémenter le re-fetch iOS.** Dans `AppDataContext.tsx`, ajouter l'import `import { isIOS } from "./platform";` et, après le `useEffect` d'init, un effet de premier plan **iOS only** :
```tsx
  // iOS thin-client : au retour au premier plan, re-charger profils + données.
  // Récupère l'état "collé en offline" quand le Mac redevient joignable
  // (le pull-to-refresh ne recharge que get_all_data, pas les profils).
  useEffect(() => {
    if (!isIOS) return;
    const onVisible = () => { if (document.visibilityState === "visible") loadAll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadAll]);
```

- [ ] **Step 5 : Lancer → vert + non-régression** : `npx vitest run src/__tests__/appdata-foreground.test.tsx` → PASS. `npm test` vert. `npx tsc --noEmit` clean.

- [ ] **Step 6 : Commit**
```bash
git add -A && git commit -m "fix(ios): re-fetch profils+données au premier plan (sort de l'état collé offline)"
```

---

## Task 5 : refonte du bandeau hors-ligne

**Files:** Modify `src/components/OfflineBanner.tsx`, `src/components/OfflineBanner.css`.

**But :** un bandeau plus discret, aligné au thème (sombre), au lieu du bloc orange vif. Lire d'abord les variables de thème.

- [ ] **Step 1 : Repérer les tokens** — lire `src/styles.css` (et/ou `src/App.css`) pour les variables CSS du thème (couleurs de surface, texte, accents, p.ex. `--bg`, `--surface`, `--text`, `--accent`, `--warning`/`--danger`). Noter les noms réels.

- [ ] **Step 2 : Le test existant reste valide** — `src/components/__tests__/OfflineBanner.test.tsx` teste `role="status"` + texte `/hors-ligne/i`. Conserver le `role="status"` et le mot « hors-ligne » dans le markup pour ne pas le casser. Vérifier : `npx vitest run src/components/__tests__/OfflineBanner.test.tsx` (toujours vert après refonte).

- [ ] **Step 3 : Refondre le composant** `src/components/OfflineBanner.tsx` (garder `role="status"` + « hors-ligne » ; ajouter une pastille + un texte plus court) :
```tsx
import { useOffline } from "../utils/offline";
import "./OfflineBanner.css";

/** App-wide banner shown when the Mac server is unreachable: read-only on the
 *  last known data. */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      <span className="offline-banner-dot" aria-hidden="true" />
      <span>Hors-ligne — lecture seule</span>
    </div>
  );
}
```

- [ ] **Step 4 : Refondre le CSS** `src/components/OfflineBanner.css` — bandeau sombre discret, accent ambre, aligné au thème. Utiliser les variables RÉELLES repérées au Step 1 (remplacer les fallbacks ci-dessous par les tokens du projet si présents) :
```css
.offline-banner {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 16px;
  padding-top: max(6px, env(safe-area-inset-top));
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--text-muted, #c9a227);
  background: var(--surface, #14141c);
  border-bottom: 1px solid rgba(255, 196, 0, 0.35);
  backdrop-filter: saturate(1.2) blur(2px);
}
.offline-banner-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #ffb300;
  box-shadow: 0 0 6px rgba(255, 179, 0, 0.7);
  animation: offline-pulse 1.6s ease-in-out infinite;
}
@keyframes offline-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
```

- [ ] **Step 5 : Vérifier** : `npx vitest run src/components/__tests__/OfflineBanner.test.tsx` → PASS. `npm run build` → OK.

- [ ] **Step 6 : Commit**
```bash
git add -A && git commit -m "style(ios): refonte du bandeau hors-ligne (sombre, discret, aligné au thème)"
```

---

## Task 6 : retrait Rust — sync multi-maître (atomique)

**Files:** Delete `src-tauri/src/commands/sync.rs`, `src-tauri/src/sync.rs` ; Modify `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/web_server.rs`.

> **Atomique** : ces retraits sont interdépendants (web_server.rs et commands/sync.rs référencent `crate::sync`). Tout faire d'un bloc pour que `cargo build` reste vert. La couverture du middleware d'auth (actuellement testée via `/api/sync`) est **migrée** vers `/api/household`, pas supprimée.

- [ ] **Step 1 : Migrer les tests d'auth** dans `src-tauri/src/web_server.rs` (module `#[cfg(test)]`) AVANT de retirer la route :
  - Supprimer le helper `fn store_body()`.
  - Remplacer `api_sync_rejects_missing_auth` par un test sur une route POST encore vivante (le middleware rejette **avant** le handler, donc un corps vide suffit) :
```rust
    #[tokio::test]
    async fn write_rejects_missing_auth() {
        let (_dir, _guard) = set_temp_data_dir("write-auth-missing");
        let router = build_router("secret-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("POST").uri("/api/household")
            .header("content-type", "application/json")
            .body(Body::from("{}")).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "POST sans Authorization → 401");
    }
```
  - Supprimer `api_sync_accepts_valid_bearer` (la couverture « Bearer valide → 200 » est déjà assurée par `cors_header_on_authenticated_get` sur `GET /api/profiles`).
  - Dans `readonly_token_can_read_but_not_write`, remplacer le POST `/api/sync` (avec `store_body()`) par un POST `/api/household` corps `{}` (le middleware renvoie 403 read-only avant le handler) :
```rust
        let post = Request::builder()
            .method("POST").uri("/api/household")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from("{}")).unwrap();
        assert_eq!(router.oneshot(post).await.unwrap().status(), StatusCode::FORBIDDEN,
                   "token read-only → écriture interdite (403)");
```

- [ ] **Step 2 : Retirer la route + le handler** dans `web_server.rs` : supprimer la ligne `.route("/api/sync", post(post_sync))` (≈ ligne 750) et la fonction `async fn post_sync(...) { ... }` (≈ lignes 581-595, avec son doc-comment).

- [ ] **Step 3 : Déréférencer la commande Rust** :
  - `src-tauri/src/commands/mod.rs` : retirer `pub mod sync;`.
  - Retirer `commands::sync::sync_now,` de la macro `tauri::generate_handler![...]` (chercher : `grep -rn "sync_now" src-tauri/src` → la retirer du `invoke_handler`, qu'il soit dans `lib.rs` ou `mod.rs`).
  - `src-tauri/src/lib.rs` : retirer `pub mod sync;` (le module top-level `src/sync.rs`).

- [ ] **Step 4 : Supprimer les fichiers**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git rm src-tauri/src/commands/sync.rs src-tauri/src/sync.rs
```

- [ ] **Step 5 : Compiler + tester** : `cd src-tauri && cargo build` → OK (aucune référence pendante à `crate::sync`, `merge_store`, `sync_now`, `post_sync`, `Store`). Puis `cargo test --lib` → vert, **dont** `write_rejects_missing_auth`, `readonly_token_can_read_but_not_write`, `cors_*`, `expired_share_token_is_unauthorized`.
Si une référence pendante subsiste (ex. `use crate::sync::...` ailleurs), la retirer. Vérifier : `grep -rn "crate::sync\|merge_store\|sync_now\|post_sync" src-tauri/src` → vide.

- [ ] **Step 6 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add -A && git commit -m "refactor(rust): retirer la sync multi-maître (sync_now, /api/sync, merge_store) — code mort"
```

---

## Task 7 : Rust — cesser d'écrire des tombstones

**Files:** Modify `src-tauri/src/storage.rs`.

> Plus aucun lecteur de tombstones après Task 6 (merge supprimé). On **cesse de les écrire** (poids mort). On **garde** le `Tombstone` struct + les champs `tombstones` (rétro-compat des JSON existants ; désérialisation OK).

- [ ] **Step 1 : Vérifier l'absence de test « delete crée une tombstone »** : `grep -rn "tombstone" src-tauri/src` → repérer tout test qui asserte la création d'une tombstone à la suppression. S'il en existe, le mettre à jour (la suppression n'ajoute plus de tombstone) dans ce même commit.

- [ ] **Step 2 : Retirer les `push(Tombstone { ... })`** dans les fonctions de suppression de `storage.rs` (delete_household, delete_entry, delete_property (×2), delete_position, delete_account (×3) — voir les lignes ≈ 435, 787, 900, 902, 974, 992, 994, 997). Supprimer uniquement les instructions `…tombstones.push(Tombstone { id: …, deleted_at: Utc::now() });`. Ne PAS toucher au `struct Tombstone`, ni aux champs `tombstones: Vec<Tombstone>` (gardés pour rétro-compat). Si `Utc::now()` ou `Tombstone` deviennent des imports inutilisés dans le fichier, ajuster les `use` pour éviter les warnings.

- [ ] **Step 3 : Compiler + tester** : `cd src-tauri && cargo build` → OK (zéro warning d'import inutilisé idéalement). `cargo test --lib` → vert. Confirmer qu'une suppression d'entrée/compte fonctionne toujours (les tests existants de delete passent — l'enregistrement est juste retiré de la liste, sans tombstone).

- [ ] **Step 4 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add -A && git commit -m "refactor(rust): cesser d'écrire des tombstones (plus aucun lecteur post-sync)"
```

---

## Task 8 (SUPERVISÉE, hors subagent) : dédup des opérations PER en double sur le Mac

> ⚠️ **Données live du Mac** — NE PAS automatiser en sous-agent. À faire par l'orchestrateur, **avec l'utilisateur**, APRÈS le reste : (1) l'utilisateur **quitte l'app Mac** (sinon écritures concurrentes / écrasement — cf. incident 2026-05-30), (2) **backup** de `regis/data.json` avant toute écriture, (3) script de dédup en écriture atomique (tmp → validate → rename), (4) relire pour vérifier. Détailler + confirmer avec l'utilisateur au moment de l'exécution. Cette tâche ne bloque pas le merge du nettoyage de code.

---

## Vérification finale Phase 3
- [ ] Front : `npm test` vert, `npm run build` OK. `grep -rn "syncNow\|SyncPrompt\|utils/sync" src` → vide ; `peer.ts` toujours présent et utilisé (main.tsx, ServerSetup, SettingsPage Serveur).
- [ ] Rust : `cd src-tauri && cargo build` + `cargo test --lib` verts. `grep -rn "crate::sync\|merge_store\|sync_now\|post_sync\|/api/sync" src-tauri/src` → vide.
- [ ] Comportement : desktop inchangé (source de vérité) ; web inchangé ; iOS = lit/écrit le Mac, **récupère** au premier plan quand le Mac revient, bandeau sobre, section « Serveur » dans les Réglages.
- [ ] Smoke iOS (manuel) : rebuild + réinstall ; couper le Mac → bandeau + lecture seule ; relancer le Mac → revenir au premier plan → données reviennent **sans** relancer l'app.
- [ ] **Rebuild + relancer l'app Mac** pour déployer le retrait `/api/sync` (sans danger : plus aucun client ne l'appelle).
