# Cache offline durable — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:test-driven-development per task. Steps use `- [ ]`.

**Goal:** Sur iOS, garder les dernières données affichées quand le Mac est injoignable — un instantané persistant qui survit à la purge WebKit et aux mises à jour de l'app — et, à défaut total de données, afficher un écran clair « Mac injoignable » plutôt qu'un dashboard vide.

**Architecture:** L'instantané (réponses `get_all_data` / `get_profiles`) quitte le `localStorage` fragile de la WebView pour un **fichier JSON côté Rust natif** (`app_local_data_dir/offline_cache/<clé>.json`), appelé depuis le front via les commandes Tauri locales `offline_cache_read/write` (canal séparé du HTTP→Mac). Repli `localStorage` hors-Tauri (web/tests). Un drapeau `offlineNoData` pilote l'écran de secours.

**Tech Stack:** Rust (Tauri v2, `app.path().app_local_data_dir`, `std::fs`), TS/React, Vitest.

---

## File Structure

- Create `src-tauri/src/commands/offline_cache.rs` — commandes `offline_cache_read/write` + helper pur `cache_filename`.
- Modify `src-tauri/src/commands/mod.rs` — `pub mod offline_cache;`.
- Modify `src-tauri/src/lib.rs` — enregistrer les 2 commandes dans `generate_handler!`.
- Modify `src/utils/offlineCache.ts` — async, Rust-backed sur Tauri, repli localStorage sinon.
- Modify `src/ios-invoke.ts` — `await readCache`, `void writeCache`.
- Modify `src/AppDataContext.tsx` — drapeau `offlineNoData`.
- Create `src/components/OfflineNoData.tsx` (+ `.css`) — écran de secours.
- Modify `src/components/mobile/MobileShell.tsx` — afficher `OfflineNoData` si `offlineNoData`.
- Tests : `src-tauri/src/commands/offline_cache.rs` (#[cfg(test)]), `src/utils/__tests__/offlineCache.test.ts`, `src/__tests__/ios-invoke.test.ts` (ajuste).

---

### Task 1: Commandes Rust de cache fichier

**Files:** Create `src-tauri/src/commands/offline_cache.rs`; Modify `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`.

- [ ] **Step 1: Test du helper pur `cache_filename`** (dans le module, `#[cfg(test)]`)

```rust
#[test]
fn cache_filename_sanitizes_and_suffixes() {
    assert_eq!(cache_filename("regis.get_all_data"), "regis.get_all_data.json");
    assert_eq!(cache_filename("_global.get_profiles"), "_global.get_profiles.json");
    // pas de traversée de chemin
    assert_eq!(cache_filename("../../etc/passwd"), "______etc_passwd.json");
}
```

- [ ] **Step 2: Lancer → échec** (`cargo test --lib cache_filename` → not found)

- [ ] **Step 3: Implémenter le module**

```rust
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

/// PUR/TESTABLE : clé → nom de fichier plat sûr (alphanum + . - _, le reste → _).
pub(crate) fn cache_filename(key: &str) -> String {
    let safe: String = key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    format!("{}.json", safe)
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("offline_cache");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn offline_cache_write(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let path = cache_dir(&app)?.join(cache_filename(&key));
    fs::write(path, value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn offline_cache_read(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    let path = cache_dir(&app)?.join(cache_filename(&key));
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(ref e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
```

`commands/mod.rs` : ajouter `pub mod offline_cache;`. `lib.rs` `generate_handler!` : ajouter `commands::offline_cache::offline_cache_read, commands::offline_cache::offline_cache_write,`.

- [ ] **Step 4: Lancer → vert** (`cargo test --lib cache_filename`, puis `cargo check`)

- [ ] **Step 5: Commit** (`git add src-tauri/src/commands/offline_cache.rs src-tauri/src/commands/mod.rs src-tauri/src/lib.rs`)

---

### Task 2: Backend de cache front (Rust-backed + repli)

**Files:** Modify `src/utils/offlineCache.ts`, `src/ios-invoke.ts`; Create `src/utils/__tests__/offlineCache.test.ts`; Modify `src/__tests__/ios-invoke.test.ts`.

- [ ] **Step 1: Test** — hors-Tauri (`isTauri=false`), `writeCache` puis `readCache` round-trip via localStorage ; clé inconnue → `undefined`.

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { readCache, writeCache } from "../offlineCache";

describe("offlineCache (repli localStorage hors-Tauri)", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips une valeur", async () => {
    await writeCache("regis", "get_all_data", { a: 1 });
    expect(await readCache("regis", "get_all_data")).toEqual({ a: 1 });
  });
  it("rend undefined si absent", async () => {
    expect(await readCache("regis", "get_all_data")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Lancer → échec** (signatures sync actuelles : `await` sur non-promesse passe, mais le test force la nouvelle forme ; surtout, valider après implémentation).

- [ ] **Step 3: Implémenter** — `offlineCache.ts` async, Rust-backed sur Tauri :

```ts
import { isTauri } from "../platform";

const PREFIX = "scrat.cache.";
const keyOf = (scope: string, cmd: string) => `${scope}.${cmd}`;

export async function writeCache(scope: string, cmd: string, value: unknown): Promise<void> {
  const payload = JSON.stringify(value);
  if (isTauri) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("offline_cache_write", { key: keyOf(scope, cmd), value: payload });
      return;
    } catch { /* repli ci-dessous */ }
  }
  try { localStorage.setItem(`${PREFIX}${keyOf(scope, cmd)}`, payload); } catch { /* best-effort */ }
}

export async function readCache<T = unknown>(scope: string, cmd: string): Promise<T | undefined> {
  let raw: string | null | undefined;
  if (isTauri) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      raw = await invoke<string | null>("offline_cache_read", { key: keyOf(scope, cmd) });
    } catch { raw = undefined; }
  } else {
    raw = localStorage.getItem(`${PREFIX}${keyOf(scope, cmd)}`);
  }
  if (raw == null) return undefined;
  try { return JSON.parse(raw) as T; } catch { return undefined; }
}
```

`ios-invoke.ts` : `if (CACHEABLE.has(cmd)) void writeCache(...)` ; `const cached = await readCache(...)`.

- [ ] **Step 4: Lancer → vert** (`npm test -- offlineCache ios-invoke`)

- [ ] **Step 5: Commit** (`git add src/utils/offlineCache.ts src/ios-invoke.ts src/utils/__tests__/offlineCache.test.ts src/__tests__/ios-invoke.test.ts`)

---

### Task 3: Écran « Mac injoignable » (offlineNoData)

**Files:** Modify `src/AppDataContext.tsx`; Create `src/components/OfflineNoData.tsx`, `src/components/OfflineNoData.css`; Modify `src/components/mobile/MobileShell.tsx`.

- [ ] **Step 1: Test** — `AppDataContext` expose `offlineNoData`. Après un `reload` où `get_all_data` rejette ET `getOffline()` est vrai ET aucune donnée n'a jamais été chargée → `offlineNoData === true` ; redevient `false` après un `reload` réussi. (Test via un provider monté avec invoke mocké rejetant + `setOffline(true)`.)

- [ ] **Step 2: Lancer → échec** (`offlineNoData` indéfini).

- [ ] **Step 3: Implémenter** — dans `AppDataContext` : `const [everLoaded, setEverLoaded] = useState(false)` (passe à true à la 1re réussite de `reload`) ; dans le `catch` de `reload`, ne rien changer ; calcul dérivé `offlineNoData = isIOS && getOffline() && !everLoaded && !loading`. Exposer dans le contexte + l'interface `AppData`. `OfflineNoData.tsx` : carte centrée « Mac injoignable — aucune donnée en cache. Connecte-toi au Mac (Tailscale) puis rouvre l'app. » + bouton « Réessayer » → `loadAll`/`reload`. `MobileShell` : `if (offlineNoData) return <OfflineNoData onRetry={reload} />` (au-dessus du contenu, sous la top bar).

- [ ] **Step 4: Lancer → vert** (`npm test`).

- [ ] **Step 5: Commit** (`git add src/AppDataContext.tsx src/components/OfflineNoData.tsx src/components/OfflineNoData.css src/components/mobile/MobileShell.tsx`)

---

## Notes
- Le repli `localStorage` garde web + tests (jsdom, `isTauri=false`) fonctionnels sans mocker Tauri.
- `offline_cache_*` n'utilise PAS `storage::base_dir` → pas concerné par le guard `SCRAT_DATA_DIR`.
- Validation finale on-device : après rebuild + nouvel .ipa, ouvrir en ligne (remplit le fichier), tuer l'app, couper le Mac, rouvrir → données toujours là. Confirme empiriquement la cause (localStorage non-persistant vs réinstall).
