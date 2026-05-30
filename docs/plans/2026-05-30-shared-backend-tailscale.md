# Shared Backend over Tailscale — Implementation Plan (Part 1 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Scrat's existing Axum server safe for two concurrent users and reachable from both iPhones over Tailscale, so Régis and Eva can both read/write the same data from Safari — with the Mac as the single source of truth.

**Architecture:** The Mac's existing Axum server (`web_server.rs`) stays the only data store (JSON in iCloud Drive). We (1) serialize all writes with a process-global lock and make file writes atomic so two simultaneous edits can't lose data or read a torn file, (2) bind the server to `127.0.0.1` so Tailscale Serve is the only door, (3) harden the bearer-token handoff to stop leaking the token in the URL, and (4) ship a Tailscale Serve setup script. No new database, no public exposure, €0.

**Tech Stack:** Rust (Axum 0.8, tokio, serde_json, edition 2021), TypeScript (Vite/React, Vitest), Tailscale Serve.

**Scope note:** This is Part 1. The native iOS Tauri app (remote-mode routing, CORS, Xcode build/signing) is **Part 2**, written after this part is verified working in Safari.

---

## File Structure

**Modified:**
- `src-tauri/src/storage.rs` — add `SCRAT_DATA_DIR` env override to `base_dir()`; make `save_data` atomic (temp+rename); add a process-global write lock applied to every mutating function; add `set_ultimate_target` and `insert_portfolio_snapshots` so web-server inline writes also go through the lock.
- `src-tauri/src/web_server.rs` — bind to `127.0.0.1`; route the two inline load→save handlers through the new locked storage functions; update startup log to describe Tailscale usage.
- `src/web-api.ts` — extract token resolution into a pure, testable function that strips the token from the URL after capture.

**Created:**
- `src-tauri/tests/storage_concurrency.rs` — integration tests for atomic writes and the write lock (separate test binary → isolated process env).
- `src/web-api.token.test.ts` — Vitest unit test for token resolution.
- `scripts/tailscale-serve.sh` — one-command Tailscale Serve setup for the Mac.
- `docs/tailscale-setup.md` — the owner's manual checklist (Tailscale + phones).

---

## Task 1: Make storage location overridable + atomic writes

**Why:** Tests must not touch the real iCloud directory, and concurrent readers must never see a half-written JSON file. `base_dir()` (`storage.rs:208`) is hardcoded; `save_data` (`storage.rs:308`) truncates-then-writes (a reader can catch it mid-write).

**Files:**
- Modify: `src-tauri/src/storage.rs` (`base_dir` ~208, `save_data` ~308)
- Test: `src-tauri/tests/storage_concurrency.rs` (create)

- [ ] **Step 1: Write the failing test**

Create `src-tauri/tests/storage_concurrency.rs`:

```rust
use scrat_lib::storage;
use std::env;

/// Each test uses a unique SCRAT_DATA_DIR. Integration tests run as their own
/// process, so this env var does not collide with the lib's unit tests.
fn set_temp_data_dir(tag: &str) -> std::path::PathBuf {
    let dir = env::temp_dir().join(format!("scrat-test-{}-{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    env::set_var("SCRAT_DATA_DIR", &dir);
    dir
}

#[test]
fn save_data_is_atomic_and_roundtrips() {
    let dir = set_temp_data_dir("atomic");
    let mut data = storage::AppData::default_data();
    data.currency = "USD".to_string();

    storage::save_data("regis", &data).expect("save should succeed");
    let loaded = storage::load_data("regis").expect("load should succeed");

    assert_eq!(loaded.currency, "USD");
    // No temp file left behind.
    let leftovers: Vec<_> = walkdir(&dir)
        .into_iter()
        .filter(|p| p.to_string_lossy().contains(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "temp files left behind: {:?}", leftovers);
}

fn walkdir(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() { out.extend(walkdir(&p)); } else { out.push(p); }
        }
    }
    out
}
```

This requires `storage::AppData` and `currency` to be public. `AppData` is already `pub` (used across modules); confirm `currency` field is `pub` when implementing (it is read via `data.currency` in `web_server.rs:187`).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd src-tauri && cargo test --test storage_concurrency save_data_is_atomic_and_roundtrips`
Expected: FAIL — without the env override the data is written under the real iCloud path (not `dir`), and/or compilation succeeds but the temp-file assertion is irrelevant. The key failing signal is the test writing outside `dir`. (If it accidentally passes by writing to iCloud, the override step below makes it deterministic.)

- [ ] **Step 3: Add the env override to `base_dir()`**

In `src-tauri/src/storage.rs`, make `base_dir()` check the env var first:

```rust
fn base_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("SCRAT_DATA_DIR") {
        return PathBuf::from(custom);
    }

    #[cfg(target_os = "macos")]
    {
        let home = dirs::home_dir().expect("Could not find home directory");
        home.join("Library/Mobile Documents/com~apple~CloudDocs/scrat")
    }

    #[cfg(target_os = "windows")]
    {
        let home = dirs::home_dir().expect("Could not find home directory");
        let icloud = home.join("iCloudDrive").join("iCloud~is~workflow~my~friend").join("scrat");
        if icloud.exists() {
            icloud
        } else {
            dirs::data_dir().expect("Could not find AppData directory").join("scrat")
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        dirs::data_dir().expect("Could not find data directory").join("scrat")
    }
}
```

- [ ] **Step 4: Make `save_data` atomic (temp + rename)**

Replace the body of `save_data` in `src-tauri/src/storage.rs`:

```rust
pub fn save_data(profile: &str, data: &AppData) -> Result<(), StorageError> {
    let path = data_file_path(profile);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(data)?;
    // Write to a temp file then atomically rename, so concurrent readers never
    // observe a half-written file. rename() is atomic on the same filesystem.
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd src-tauri && cargo test --test storage_concurrency save_data_is_atomic_and_roundtrips`
Expected: PASS (data round-trips in the temp dir, no `.tmp` left behind).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/tests/storage_concurrency.rs
git commit -m "feat(storage): SCRAT_DATA_DIR override + atomic writes"
```

---

## Task 2: Serialize writes with a process-global lock

**Why:** Every mutating function does `load_data` → mutate → `save_data` with no lock (`storage.rs:318` etc.). Two phones writing at once interleave and lose an update. We add one global lock and acquire it at the top of every mutating function (last-write-wins at the request level). The lock must NOT be inside `load_data`/`save_data` (they are also called by read paths and by the locked functions — a `std::sync::Mutex` is not reentrant).

**Files:**
- Modify: `src-tauri/src/storage.rs`
- Test: `src-tauri/tests/storage_concurrency.rs`

- [ ] **Step 1: Write the failing test**

Append to `src-tauri/tests/storage_concurrency.rs`:

```rust
#[test]
fn concurrent_add_entry_loses_no_updates() {
    set_temp_data_dir("concurrent");
    // Initialize default data (4 accounts incl. "livret-a").
    let _ = storage::load_data("regis").unwrap();

    let handles: Vec<_> = (0..50)
        .map(|i| {
            std::thread::spawn(move || {
                storage::add_entry(
                    "regis",
                    "livret-a".to_string(),
                    chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
                    0.0,
                    1000.0 + i as f64,
                )
                .expect("add_entry should succeed");
            })
        })
        .collect();
    for h in handles { h.join().unwrap(); }

    let data = storage::load_data("regis").unwrap();
    assert_eq!(data.entries.len(), 50, "all 50 concurrent entries must persist");
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd src-tauri && cargo test --test storage_concurrency concurrent_add_entry_loses_no_updates`
Expected: FAIL — `entries.len()` is < 50 (lost updates under contention).

- [ ] **Step 3: Add the lock helper**

At the top of `src-tauri/src/storage.rs`, add to the existing `use std::sync::...` (currently the file imports `std::fs` etc.; add the sync imports):

```rust
use std::sync::{Mutex, MutexGuard, OnceLock};
```

Then add, near the top of the file (after the `use` block):

```rust
/// Process-global write lock. Serializes the load→mutate→save critical section
/// of every mutating function so concurrent writers cannot lose updates.
/// NOTE: never call this from inside load_data/save_data — std Mutex is not reentrant.
fn write_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
```

- [ ] **Step 4: Acquire the lock at the top of every mutating function**

Add `let _guard = write_lock();` as the **first line** of each of these functions in `storage.rs` (do NOT add it to `load_data` or `save_data`):

- `add_entry` (~318)
- `delete_entry` (~340)
- `set_yearly_targets` (~360)
- `set_account_target` (~366)
- `add_property` (~377)
- `delete_property` (~390)
- `add_property_update` (~402)
- `add_position` (~422)
- `update_position` (~437)
- `delete_position` (~449)

Example — `add_entry` becomes:

```rust
pub fn add_entry(profile: &str, account_id: String, date: NaiveDate, contribution: f64, balance: f64) -> Result<Entry, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    // Auto-increment total_deposits when contribution > 0
    if contribution > 0.0 {
        if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            if let Some(ref mut td) = account.total_deposits {
                *td += contribution;
            }
        }
    }
    let entry = Entry {
        id: Uuid::new_v4().to_string(),
        account_id,
        date,
        contribution,
        balance,
    };
    data.entries.push(entry.clone());
    save_data(profile, &data)?;
    Ok(entry)
}
```

Apply the identical one-line addition (`let _guard = write_lock();` as the first statement) to the other nine functions listed above. `set_yearly_targets` calls `set_yearly_targets_in_memory` (a pure helper, no lock) — that is fine.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd src-tauri && cargo test --test storage_concurrency`
Expected: PASS — both tests green; `entries.len() == 50`.

- [ ] **Step 6: Run the full Rust test suite (no regressions / no deadlock)**

Run: `cd src-tauri && cargo test`
Expected: PASS — all existing unit tests still pass, no hang.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/tests/storage_concurrency.rs
git commit -m "feat(storage): serialize writes with global lock (no lost updates)"
```

---

## Task 3: Route web-server inline writes through the lock

**Why:** Two handlers in `web_server.rs` write data *without* going through a locked storage function, so they bypass Task 2's protection: `post_ultimate_target` (~370-381) does an inline `load_data`/`save_data`, and `get_all_data` (~259-271) inserts portfolio snapshots inline. Move both behind locked `storage` functions.

**Files:**
- Modify: `src-tauri/src/storage.rs` (add two functions)
- Modify: `src-tauri/src/web_server.rs` (call them)
- Test: `src-tauri/tests/storage_concurrency.rs`

- [ ] **Step 1: Write the failing test**

Append to `src-tauri/tests/storage_concurrency.rs`:

```rust
#[test]
fn set_ultimate_target_persists() {
    set_temp_data_dir("ultimate");
    let _ = storage::load_data("regis").unwrap();

    storage::set_ultimate_target(
        "regis",
        500000.0,
        Some(chrono::NaiveDate::from_ymd_opt(2040, 1, 1).unwrap()),
    )
    .expect("set_ultimate_target should succeed");

    let data = storage::load_data("regis").unwrap();
    let ut = data.ultimate_target.expect("ultimate_target should be set");
    assert_eq!(ut.amount, 500000.0);
}
```

This assumes the `UltimateTarget` type has a public `amount` field and `AppData.ultimate_target: Option<UltimateTarget>`. Confirm the exact field/struct names in `storage.rs` when implementing (the GET handler reads `data.ultimate_target` at `web_server.rs:180`); adjust the assertion to match the real field names.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd src-tauri && cargo test --test storage_concurrency set_ultimate_target_persists`
Expected: FAIL — `storage::set_ultimate_target` does not exist (compile error).

- [ ] **Step 3: Add the two locked functions to `storage.rs`**

Read `web_server.rs:370-381` first to copy the exact mutation logic. Add to `storage.rs` (signatures shown; match the real `UltimateTarget` construction used today):

```rust
pub fn set_ultimate_target(profile: &str, amount: f64, target_date: Option<NaiveDate>) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    // Replicate the construction currently inlined in web_server::post_ultimate_target.
    data.ultimate_target = Some(UltimateTarget { amount, target_date });
    save_data(profile, &data)?;
    Ok(())
}

/// Insert/overwrite portfolio snapshot values (key -> value) for a profile.
pub fn insert_portfolio_snapshots(profile: &str, snapshots: std::collections::HashMap<String, f64>) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    for (key, value) in snapshots {
        data.portfolio_snapshots.insert(key, value);
    }
    save_data(profile, &data)?;
    Ok(())
}
```

If `UltimateTarget` has more fields than `amount`/`target_date`, copy the exact struct-literal from `web_server.rs:370-381`.

- [ ] **Step 4: Call them from `web_server.rs`**

In `post_ultimate_target` (~370-381), replace the inline `load_data` + mutate + `save_data` with:

```rust
async fn post_ultimate_target(
    Path(profile): Path<String>,
    Json(payload): Json<SetUltimateTargetPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_ultimate_target(&profile, payload.amount, payload.target_date).map_err(storage_err)?;
    Ok(Json(true))
}
```

In `get_all_data` (~259-271), replace the inline snapshot `load_data`/`save_data` block with a single call that builds the `HashMap` and calls `storage::insert_portfolio_snapshots(&profile, map)` (keep the surrounding `snapshot_created` flag logic, but obtain the new values through the locked function instead of `storage::save_data` directly).

- [ ] **Step 5: Run tests + build**

Run: `cd src-tauri && cargo test --test storage_concurrency && cargo build`
Expected: PASS and clean build.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/web_server.rs src-tauri/tests/storage_concurrency.rs
git commit -m "refactor(web): route inline writes through locked storage fns"
```

---

## Task 4: Bind the server to localhost only

**Why:** The server binds `0.0.0.0:3001` (`web_server.rs:566`), exposing plaintext on the home LAN. With Tailscale Serve terminating HTTPS and proxying to localhost, the server should listen only on `127.0.0.1` so Tailscale is the single door.

**Files:**
- Modify: `src-tauri/src/web_server.rs` (~566 and the startup `println!`s ~497-507)

- [ ] **Step 1: Change the bind address**

In `web_server.rs`, change:

```rust
let addr = format!("0.0.0.0:{}", port);
```

to:

```rust
let addr = format!("127.0.0.1:{}", port);
```

- [ ] **Step 2: Update the startup log**

Replace the LAN-IP discovery `println!` block (~497-507) with a message that reflects Tailscale usage:

```rust
println!("Scrat web server starting (localhost only)...");
println!("  Local:     http://localhost:{}?token={}", port, config.web_token);
println!("  Phones:    serve this via `scripts/tailscale-serve.sh`, then open");
println!("             https://<your-mac>.<tailnet>.ts.net  and enter the token once.");
```

(Removes the printed LAN URLs that leaked the token across the network. `local_ip_address` may now be unused — if the compiler warns about an unused import/crate, remove the `use local_ip_address...` line; leave the `Cargo.toml` dep unless the build complains.)

- [ ] **Step 3: Build + smoke test**

Run: `cd src-tauri && cargo build`
Expected: clean build.

Manual: launch the app, then `curl -s "http://127.0.0.1:3001/api/profiles?token=<token>"` returns JSON, and `curl -s "http://<LAN-IP>:3001/api/profiles?token=<token>"` now fails to connect (no longer on the LAN).

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/web_server.rs
git commit -m "feat(web): bind to 127.0.0.1 (Tailscale Serve is the only door)"
```

---

## Task 5: Stop leaking the token in the URL

**Why:** `web-api.ts` reads the token from `?token=` and mirrors it to `localStorage`, but leaves it in the address bar/history (`web-api.ts:5-10`). Capture it, store it, then strip it from the URL. A login form already exists for tokenless entry (`main.tsx:mountLogin`), so this is purely hardening the bootstrap path.

**Files:**
- Modify: `src/web-api.ts` (~4-10)
- Test: `src/web-api.token.test.ts` (create)

- [ ] **Step 1: Write the failing test**

Create `src/web-api.token.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { resolveToken } from "./web-api";

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  } as Storage;
}

describe("resolveToken", () => {
  it("prefers the URL token and stores it", () => {
    const store = fakeStorage();
    const { token, stripUrl } = resolveToken("?token=abc123", store);
    expect(token).toBe("abc123");
    expect(store.getItem("scrat_token")).toBe("abc123");
    expect(stripUrl).toBe(true);
  });

  it("falls back to stored token and does not request URL stripping", () => {
    const store = fakeStorage({ scrat_token: "saved" });
    const { token, stripUrl } = resolveToken("", store);
    expect(token).toBe("saved");
    expect(stripUrl).toBe(false);
  });

  it("returns empty token when none present", () => {
    const { token } = resolveToken("", fakeStorage());
    expect(token).toBe("");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/web-api.token.test.ts`
Expected: FAIL — `resolveToken` is not exported.

- [ ] **Step 3: Implement `resolveToken` and use it**

In `src/web-api.ts`, replace the top-of-file token bootstrap (~4-10) with a pure exported function plus a thin runtime caller:

```ts
const API = "";

/** Pure, testable token resolution. Returns the token and whether the URL
 *  should be cleaned (i.e. the token came from the query string). */
export function resolveToken(search: string, store: Storage): { token: string; stripUrl: boolean } {
  const urlToken = new URLSearchParams(search).get("token");
  if (urlToken) {
    store.setItem("scrat_token", urlToken);
    return { token: urlToken, stripUrl: true };
  }
  return { token: store.getItem("scrat_token") || "", stripUrl: false };
}

const { token: _resolved, stripUrl: _strip } = resolveToken(window.location.search, localStorage);
let _token = _resolved;
if (_strip) {
  // Remove ?token=... from the address bar and history so it isn't logged.
  const clean = window.location.pathname + window.location.hash;
  window.history.replaceState({}, document.title, clean);
}
```

Keep the rest of `web-api.ts` (`getToken`, `clearToken`, `authHeaders`, etc.) unchanged — they already read `_token`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/web-api.token.test.ts`
Expected: PASS.

- [ ] **Step 5: Build the web bundle (no type errors)**

Run: `npm run build`
Expected: success.

- [ ] **Step 6: Commit**

```bash
git add src/web-api.ts src/web-api.token.test.ts
git commit -m "feat(web): capture bearer token then strip it from the URL"
```

---

## Task 6: Tailscale Serve setup script + owner checklist

**Why:** The owner-only steps can't be automated, but the recurring Serve command should be one script, and the manual steps should be written down.

**Files:**
- Create: `scripts/tailscale-serve.sh`
- Create: `docs/tailscale-setup.md`

- [ ] **Step 1: Write the Serve script**

Create `scripts/tailscale-serve.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

# Exposes the local Scrat server (127.0.0.1:3001) over HTTPS on this Mac's
# Tailscale MagicDNS name. Tailscale provisions the TLS cert automatically.
# Re-run is idempotent. Requires: tailscale up, MagicDNS + HTTPS enabled in the admin console.

PORT="${SCRAT_PORT:-3001}"

if ! command -v tailscale >/dev/null 2>&1; then
  echo "tailscale CLI not found. Install Tailscale and run 'tailscale up' first." >&2
  exit 1
fi

echo "Current Tailscale identity:"
tailscale status --self --peers=false || true

echo "Starting Tailscale Serve: https/443 -> http://127.0.0.1:${PORT}"
tailscale serve --bg --https=443 "http://127.0.0.1:${PORT}"

echo
echo "Done. Your phones can now open (after joining the tailnet):"
tailscale serve status || true
```

- [ ] **Step 2: Make it executable and verify syntax**

Run: `chmod +x scripts/tailscale-serve.sh && bash -n scripts/tailscale-serve.sh`
Expected: no syntax errors. (Running it for real is part of the manual checklist below — it needs Tailscale signed in.)

- [ ] **Step 3: Write the owner checklist**

Create `docs/tailscale-setup.md`:

```markdown
# Scrat over Tailscale — one-time setup

These steps need physical devices and sign-ins; they can't be scripted.

## On the Mac (the server)
1. Install Tailscale and sign in: `tailscale up`. This creates your tailnet.
2. Admin console (https://login.tailscale.com/admin/dns):
   - Enable **MagicDNS**.
   - Enable **HTTPS Certificates**.
3. Find this Mac's name: `tailscale status` → e.g. `macbook.tailXXXX.ts.net`.
4. Make sure Scrat (the app) is running so the server listens on 127.0.0.1:3001.
5. Run: `./scripts/tailscale-serve.sh`
6. Keep the Mac awake & online (System Settings → Battery/Energy → prevent sleep,
   or run `caffeinate -s`). The Mac is the single source of truth — if it sleeps,
   the phones can't sync.

## On both phones
7. Install the **Tailscale** app from the App Store and sign in.
8. For Eva: in the admin console → **Users → Invite**, invite her email (free, ≤3 users).
9. In Safari, open `https://<your-mac>.tailXXXX.ts.net`.
10. Enter the Scrat token once (find it in the Mac app's startup log). It's stored
    afterwards; the URL no longer needs `?token=`.

## Verify
- Edit something on your phone → it appears on Eva's phone after a refresh, and vice-versa.
- Turn off Tailscale on a phone → the app stops loading (fails closed), confirming nothing
  is reachable outside the tailnet.
```

- [ ] **Step 4: Commit**

```bash
git add scripts/tailscale-serve.sh docs/tailscale-setup.md
git commit -m "docs(tailscale): serve script + owner setup checklist"
```

---

## Task 7: End-to-end verification (manual, owner)

**Why:** Prove the whole tier-2 path works before building the native app (Part 2).

- [ ] **Step 1: Rebuild and relaunch the Mac app** so the localhost bind + token changes are live.

Run: `npm run build && cd src-tauri && cargo build` then launch the app (or `npm run tauri dev`).

- [ ] **Step 2: Run `./scripts/tailscale-serve.sh`** on the Mac.

- [ ] **Step 3: From your iPhone (on the tailnet), open `https://<mac>.tailXXXX.ts.net`,** enter the token once, confirm the dashboard loads and the URL has no `?token=`.

- [ ] **Step 4: From Eva's iPhone, open the same URL,** enter the token, confirm it loads.

- [ ] **Step 5: Concurrency sanity:** add an entry from your phone and (near-simultaneously) one from Eva's phone to the same profile; refresh both; confirm **both** entries are present (no lost update).

- [ ] **Step 6: Fail-closed check:** disable Tailscale on one phone; confirm the app no longer loads (nothing public). Re-enable; confirm it works again.

- [ ] **Step 7: Fallback check:** confirm the iCloud static `dashboard.html` still opens read-only on your device when the server is unreachable.

---

## Self-Review (completed)

- **Spec coverage:** Backend concurrency fix → Tasks 1-3. Token-out-of-URL → Task 5. Localhost bind → Task 4. Tailscale Serve/HTTPS/MagicDNS + manual setup → Task 6. iCloud HTML fallback (no code change) → verified in Task 7 step 7. Native iOS app + CORS → deferred to **Part 2** (documented scope split). Testing section of spec → Tasks 1,2,3 (concurrency/auth-bootstrap) + Task 7 (manual e2e, fail-closed).
- **Placeholder scan:** None. Two items are explicitly flagged to confirm real field/struct names against the live code (`AppData.currency` visibility in Task 1; `UltimateTarget` fields in Task 3) — these are verification instructions, not placeholders, because the exact construction must be copied from `web_server.rs:370-381`.
- **Type consistency:** `write_lock()` defined once (Task 2) and reused (Tasks 2-3). `resolveToken` signature matches its test (Task 5). `set_ultimate_target` / `insert_portfolio_snapshots` defined in Task 3 and called in the same task.
- **Out of scope (per spec non-goals):** no SQLite, no websockets, no offline write queue, no >2 users.
```
