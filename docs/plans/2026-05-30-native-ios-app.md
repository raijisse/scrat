# Native iOS App (Tauri) — Implementation Plan (Part 2 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement the CODE tasks (1-3). Tasks 4-6 are manual owner steps (Xcode/CocoaPods/Apple ID) and are not subagent work. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Ship Scrat as a native iOS app (installed from Xcode) that is a thin client of the Mac's server over Tailscale — both phones read/write the same data, no data stored on the phone.

**Architecture:** Reuse the existing React UI. The iOS build runs inside Tauri but is forced into HTTP/remote mode: instead of calling the local Rust backend, it talks to the Mac's Axum server at the Tailscale `.ts.net` URL via the existing `web-api.ts` HTTP client. The server gains a CORS layer so the iOS webview origin (`tauri://localhost`) can call it. The token is entered once on first launch (existing login form) and stored.

**Tech Stack:** Tauri 2 mobile (iOS), Rust (Axum 0.8, tower-http cors), TypeScript/React/Vite, Tailscale.

**Depends on:** Part 1 (shared backend over Tailscale) — must be complete and the Tailscale Serve URL working in Safari first.

---

## File Structure

**Modified (code — Tasks 1-3):**
- `src/web-api.ts` — base URL becomes configurable from `import.meta.env.VITE_SCRAT_REMOTE_URL` (default `""` = same-origin, unchanged for desktop/web).
- `src/main.tsx` — extract a pure `chooseDataMode(isTauri, remoteUrl)` and route to the HTTP path whenever a remote URL is set (so the iOS Tauri app uses HTTP, not local invoke); keep the existing login-form path for token entry in remote mode.
- `src-tauri/Cargo.toml` — add `cors` feature to `tower-http`.
- `src-tauri/src/web_server.rs` — extract `build_router(...)` and add a permissive `CorsLayer` as the outermost layer (so OPTIONS preflight is answered before auth).
- `src-tauri/tauri.conf.json` — no structural change required for iOS bundling, but documented.

**Created (tests):**
- `src/main.datamode.test.ts` — unit tests for `chooseDataMode`.
- `src-tauri/tests/cors.rs` — integration test for the CORS preflight via `tower::ServiceExt::oneshot`.

**Manual (owner — Tasks 4-6):** Tauri iOS init, build with the remote URL baked in, Xcode signing, device install, e2e verification.

---

## Task 1: Configurable API base URL in web-api.ts

**Why:** The iOS app's webview is served from `tauri://localhost`, so `fetch("/api/...")` would hit the app bundle, not the Mac. The base URL must point at the `.ts.net` server for the iOS build, while staying `""` (same-origin) for desktop/web.

**Files:**
- Modify: `src/web-api.ts:3` (`const API = ""`)
- Test: `src/web-api.token.test.ts` (extend) — or a new assertion; keep it minimal.

- [ ] **Step 1: Write the failing test**

Add to `src/web-api.token.test.ts` a new `describe`:

```ts
import { apiBase } from "./web-api";

describe("apiBase", () => {
  it("is empty (same-origin) when no remote URL configured", () => {
    // VITE_SCRAT_REMOTE_URL is unset in the test env.
    expect(apiBase()).toBe("");
  });
});
```

- [ ] **Step 2: Run it, expect FAIL** (`apiBase` not exported)

Run: `npx vitest run src/web-api.token.test.ts`
Expected: FAIL — `apiBase is not a function`.

- [ ] **Step 3: Implement**

In `src/web-api.ts`, replace `const API = "";` with:

```ts
/** Base URL for API calls. Empty = same-origin (desktop web / Safari).
 *  The iOS build sets VITE_SCRAT_REMOTE_URL to the Mac's Tailscale URL. */
export function apiBase(): string {
  return import.meta.env.VITE_SCRAT_REMOTE_URL ?? "";
}
const API = apiBase();
```

Leave every existing `` `${API}${path}` `` / `` `${API}/api/...` `` usage as-is (they read the resolved `API` constant).

- [ ] **Step 4: Run it, expect PASS**

Run: `npx vitest run src/web-api.token.test.ts`
Expected: PASS (4 prior + 1 new).

- [ ] **Step 5: Build + full suite**

Run: `npm run build` then `npm run test`
Expected: clean build, all green.

- [ ] **Step 6: Commit**

```bash
git add src/web-api.ts src/web-api.token.test.ts
git commit -m "feat(web-api): configurable API base URL via VITE_SCRAT_REMOTE_URL"
```
End commit body with a blank line then:
`Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`

---

## Task 2: Route the iOS (remote) build through the HTTP client

**Why:** `main.tsx` currently picks local Tauri `invoke` whenever `window.__TAURI_INTERNALS__` exists. On iOS that would read local (empty) data on the phone. We must use the HTTP `web-api` path whenever a remote URL is configured, even under Tauri.

**Files:**
- Modify: `src/main.tsx` (the `isTauri` branch logic)
- Test: `src/main.datamode.test.ts` (create)

- [ ] **Step 1: Write the failing test**

Create `src/main.datamode.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { chooseDataMode } from "./main";

describe("chooseDataMode", () => {
  it("uses local invoke on desktop Tauri with no remote URL", () => {
    expect(chooseDataMode(true, "")).toBe("local");
  });
  it("uses remote HTTP when a remote URL is set, even under Tauri (iOS app)", () => {
    expect(chooseDataMode(true, "https://mac.tailXXXX.ts.net")).toBe("remote");
  });
  it("uses remote HTTP in a plain browser (no Tauri)", () => {
    expect(chooseDataMode(false, "")).toBe("remote");
  });
});
```

- [ ] **Step 2: Run it, expect FAIL** (`chooseDataMode` not exported)

Run: `npx vitest run src/main.datamode.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `src/main.tsx`, add the exported pure helper near the top (after imports):

```ts
export type DataMode = "local" | "remote";

/** Desktop Tauri with no remote URL → talk to the bundled Rust backend.
 *  Anything else (browser, or the iOS app which bakes in a remote URL) → HTTP. */
export function chooseDataMode(isTauri: boolean, remoteUrl: string): DataMode {
  return isTauri && !remoteUrl ? "local" : "remote";
}
```

Then change the bootstrap so it branches on `chooseDataMode` instead of `isTauri` alone:

```ts
const isTauri = !!(window as any).__TAURI_INTERNALS__;
const remoteUrl = import.meta.env.VITE_SCRAT_REMOTE_URL ?? "";

if (chooseDataMode(isTauri, remoteUrl) === "local") {
  import("@tauri-apps/api/core").then(({ invoke }) => {
    setInvokeImpl(invoke);
    mount();
  });
} else {
  import("./web-api").then((api) => {
    // ... existing web path UNCHANGED (token check, login form, setInvokeImpl with the switch) ...
  });
}
```

Keep the entire existing web-path body (token/login handling + the `setInvokeImpl` command switch) exactly as it is. Only the branch condition changes from `if (isTauri)` to `if (chooseDataMode(...) === "local")`.

- [ ] **Step 4: Run it, expect PASS**

Run: `npx vitest run src/main.datamode.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Build + full suite**

Run: `npm run build` then `npm run test`
Expected: clean build, all green. (Importing `./main` in the test must not crash — it runs the bootstrap; under jsdom with no Tauri and no remote URL it takes the web path and renders the login form, which is harmless. If importing `main.tsx` triggers side effects that break the test, refactor `chooseDataMode` into a tiny separate module `src/data-mode.ts` and import from there instead, updating both the test and `main.tsx` import. Prefer the separate module if there's any doubt.)

- [ ] **Step 6: Commit**

```bash
git add src/main.tsx src/main.datamode.test.ts
git commit -m "feat(ios): route remote/iOS builds through the HTTP client"
```
End commit body with the Co-Authored-By trailer as above.

---

## Task 3: CORS layer on the Axum server

**Why:** The iOS webview origin is `tauri://localhost`; cross-origin `fetch` with an `Authorization` header triggers a CORS preflight (`OPTIONS`). Without CORS headers the browser blocks the call. We add a permissive `CorsLayer` as the outermost layer so preflight is answered before the auth middleware. (Network access is already restricted by Tailscale + the bearer token, so permissive CORS is acceptable.)

**Files:**
- Modify: `src-tauri/Cargo.toml:30` (tower-http features)
- Modify: `src-tauri/src/web_server.rs` (extract `build_router`, add CorsLayer)
- Test: `src-tauri/tests/cors.rs` (create)

- [ ] **Step 1: Add the cors feature**

In `src-tauri/Cargo.toml` change:
```toml
tower-http = { version = "0.6", features = ["fs"] }
```
to:
```toml
tower-http = { version = "0.6", features = ["fs", "cors"] }
```
Also add (dev) `tower` for the test if not present — check `[dev-dependencies]`; if missing, add:
```toml
[dev-dependencies]
tower = { version = "0.5", features = ["util"] }
```

- [ ] **Step 2: Write the failing test**

Create `src-tauri/tests/cors.rs`:

```rust
use scrat_lib::web_server::build_router;
use axum::body::Body;
use axum::http::{Request, StatusCode, Method};
use tower::ServiceExt; // for oneshot

#[tokio::test]
async fn cors_preflight_is_allowed_without_auth() {
    std::env::set_var("SCRAT_DATA_DIR", std::env::temp_dir().join("scrat-cors-test"));
    let cache = scrat_lib::quotes::new_cache();
    let app = build_router("test-token".to_string(), cache, None);

    let res = app
        .oneshot(
            Request::builder()
                .method(Method::OPTIONS)
                .uri("/api/profiles")
                .header("Origin", "tauri://localhost")
                .header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "authorization")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    // Preflight must succeed WITHOUT a bearer token and return CORS headers.
    assert!(res.status() == StatusCode::OK || res.status() == StatusCode::NO_CONTENT);
    assert!(res.headers().contains_key("access-control-allow-origin"));
}
```

Note: the exact `build_router` signature is defined in Step 3 — match it. `web_server` must be made `pub` in `lib.rs` (currently `mod web_server;` → `pub mod web_server;`) and `build_router` must be `pub`. `quotes::new_cache` is already `pub`.

- [ ] **Step 3: Run it, expect FAIL** (compile error: `build_router` / pub module missing)

Run: `cd src-tauri && cargo test --test cors`
Expected: FAIL to compile.

- [ ] **Step 4: Implement**

1. In `src-tauri/src/lib.rs`: change `mod web_server;` to `pub mod web_server;`.

2. In `src-tauri/src/web_server.rs`, refactor the router construction currently inline in `start()` into a public function. Read the current `start()` router-building block first and move it verbatim, parameterized:

```rust
use tower_http::cors::{Any, CorsLayer};
use axum::http::{Method, header};

/// Builds the full Axum app: API routes + auth + static file fallback + CORS.
/// `dist_dir = None` lets callers (tests) skip static serving.
pub fn build_router(token: String, quote_cache: quotes::QuoteCache, dist_dir: Option<PathBuf>) -> Router {
    let token = Arc::new(token);

    let api = Router::new()
        // ... copy ALL existing .route(...) lines verbatim from start() ...
        .with_state(quote_cache)
        .route_layer(middleware::from_fn_with_state(token, auth_middleware));

    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
        }
        None => api,
    };

    // CORS as the OUTERMOST layer: preflight (OPTIONS) is answered here, before auth.
    // Permissive is safe — the network is already gated by Tailscale + bearer token.
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);

    app.layer(cors)
}
```

3. In `start()`, replace the inline router building with:

```rust
let dist = find_dist();
if dist.is_none() {
    eprintln!("Warning: dist/ not found — static files will not be served.");
}
let app = build_router(config.web_token.clone(), quote_cache, dist);
```

Keep the rest of `start()` (config load, prints, quote refresh loop, bind to 127.0.0.1, serve) unchanged.

- [ ] **Step 5: Run it, expect PASS**

Run: `cd src-tauri && cargo test --test cors`
Expected: PASS. Then full suite: `cd src-tauri && cargo test` (all green, no data-dir panic because the test sets `SCRAT_DATA_DIR`).

- [ ] **Step 6: Build**

Run: `cd src-tauri && cargo build`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs src-tauri/src/web_server.rs src-tauri/tests/cors.rs
git commit -m "feat(web): CORS layer + extract build_router (enables iOS webview)"
```
End commit body with the Co-Authored-By trailer.

---

## Task 4: (MANUAL — owner) Tauri iOS prerequisites + init

**Why:** `tauri ios init` needs Xcode, the Rust iOS targets, and CocoaPods. `pod` is currently NOT installed and no iOS Rust targets exist.

- [ ] Install CocoaPods: `brew install cocoapods` (or `sudo gem install cocoapods`). Verify: `pod --version`.
- [ ] Add Rust iOS targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios`.
- [ ] Confirm Xcode + command line tools: `xcodebuild -version` and `xcode-select -p`.
- [ ] From the repo root: `npm run tauri ios init`. This generates `src-tauri/gen/apple/` (the Xcode project). Commit the generated project:
  ```bash
  git add src-tauri/gen package.json package-lock.json
  git commit -m "chore(ios): tauri ios init (Xcode project scaffold)"
  ```

## Task 5: (MANUAL — owner) Build with the Tailscale URL + sign in Xcode

**Why:** The bundled app must point at your Mac's `.ts.net` URL, and installing on a device needs Apple signing.

- [ ] Find your Mac's Tailscale URL: `tailscale status` → e.g. `https://macbook.tailXXXX.ts.net`.
- [ ] Build the iOS app with the remote URL baked into the frontend bundle:
  ```bash
  VITE_SCRAT_REMOTE_URL="https://macbook.tailXXXX.ts.net" npm run tauri ios build
  ```
  (Or `npm run tauri ios dev` to run on a connected device while developing. The env var is read by Vite during the `beforeBuildCommand`.)
- [ ] Open the Xcode project (`src-tauri/gen/apple/*.xcodeproj`), set your Signing Team (free Apple ID works for 7-day sideload; paid account for 1-year), pick your iPhone as the target, and Run to install.

## Task 6: (MANUAL — owner) End-to-end verification

- [ ] Ensure the Mac app/server is running, `./scripts/tailscale-serve.sh` is active, and both phones are on the tailnet (Part 1, Task 7).
- [ ] Launch the installed app on your iPhone. On first run, enter the Scrat token once (login form); confirm your data loads from the Mac.
- [ ] Install on Eva's iPhone (repeat signing/install), enter the token, confirm her view loads.
- [ ] Add an entry on one phone → refresh the other → confirm it appears (two-way sync via the Mac).
- [ ] Turn off Tailscale on a phone → confirm the app fails to load (nothing reachable outside the tailnet). Re-enable → works again.

---

## Self-Review (completed)

- **Spec coverage:** "Tauri iOS thin client pointing at .ts.net" → Tasks 1-2 (config base URL + remote routing). CORS for the webview origin → Task 3. Tauri iOS target + Xcode build/sign → Tasks 4-5. e2e (both phones, two-way sync, fail-closed) → Task 6. Token entered once via existing login form → reused, noted in Task 2.
- **Placeholder scan:** None. Two items are flagged to match real code at implementation time (copy the exact `.route(...)` list into `build_router`; confirm `build_router`'s signature matches the test) — these are "copy from live code" instructions, not placeholders.
- **Type consistency:** `chooseDataMode` signature matches its test; `apiBase` matches its test; `build_router(token, quote_cache, dist_dir)` defined in Task 3 and called identically in the test and in `start()`.
- **Risk notes:** Tasks 4-6 depend on the owner's Xcode/Apple toolchain and can't be verified by an agent; they are explicitly manual. If `tauri ios init` materially rewrites `tauri.conf.json` or adds an iOS config block, that's expected — review the diff before committing.
- **Out of scope:** offline write queue on the phone; push/websockets; Android.
