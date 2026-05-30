# Shared backend over Tailscale + native iOS client — Design

**Date:** 2026-05-30
**Status:** Proposed (awaiting review)

## Goal

Let Régis and Eva each run Scrat on their own iPhone (installed natively via Xcode)
and **see each other's edits**, while keeping the existing static-HTML-in-iCloud as a
read-only last-resort fallback. The whole system must run at **€0/month** (excluding the
optional Apple Developer account) and expose **nothing on the public internet**.

## Background / current state

- Scrat is a Tauri 2 (Rust) + React 19 desktop app for macOS.
- Data is JSON files in iCloud Drive: `profiles.json`, `<profile>/data.json`
  (`storage.rs:208` resolves the base dir under `com~apple~CloudDocs/scrat`).
- An **Axum web server already exists** (`web_server.rs`), exposing the full REST API
  with bearer-token auth, currently bound to `0.0.0.0:3001` for same-wifi iPhone access.
- The frontend already abstracts its data calls through `invoke-adapter.ts`; `main.tsx`
  auto-selects the Tauri `invoke` (desktop) or the HTTP client `web-api.ts` (web).
- The iCloud static HTML dashboard already **auto-regenerates on every write**
  (`web_server.rs:284-290` → `dashboard::refresh_dashboard`).

### Why iCloud-only / shared-file approaches were rejected

- iOS sandboxing prevents an app from reading arbitrary iCloud Drive paths the way macOS
  can; it would require document-picker + security-scoped bookmarks + `NSFileCoordinator`,
  i.e. custom native code — deceptively expensive.
- A shared JSON file with no server has no merge: concurrent edits produce lost updates or
  `data 2.json` conflict copies, and iCloud sync is eventual, not instant.

A single server that referees all writes avoids both problems.

## Architecture

One source of truth: the **Axum server on Régis's Mac**, reachable from anywhere over a
**Tailscale** private mesh. Both phones are thin clients of it.

```
  iPhone (Régis)        iPhone (Eva)          Safari (fallback)
  native Tauri app      native Tauri app      any browser
        │                     │                     │
        │  HTTPS over Tailscale (.ts.net) + bearer token
        └──────────┬──────────┴──────────┬──────────┘
                   ▼                      ▼
        Tailscale mesh (only the 3 signed-in devices can reach it; nothing public)
                   │
                   ▼
        Tailscale Serve (HTTPS, auto cert)  →  Axum server on 127.0.0.1:3001
                   │
                   ▼
        JSON store in iCloud Drive  ──(auto on write)──▶  static HTML (read-only last resort)
```

### Fallback tiers (in order)

1. **Native iOS app** — primary; requires Apple Developer account to install/sign.
2. **Safari web app** over the same Tailscale URL — full read/write, needs no dev account;
   this is the automatic fallback when the dev account lapses.
3. **iCloud static HTML** — read-only snapshot, for when the Mac/server is down. Honest
   limitation: it only syncs to Régis's Apple ID, so it is Régis's safety net; Eva's safety
   net is tier 2 (needs the Mac up).

## Components & changes

### 1. Backend concurrency fix (Rust) — the must-fix

`storage.rs::save_data` (and the other `fs::write` paths) do an unguarded
read-modify-write of whole JSON files. Two concurrent writes from two phones can interleave
and lose an update or corrupt a file.

- Add a write lock in the Axum `AppState` (a `tokio::sync::Mutex`, or a per-profile lock map)
  so mutating requests serialize. Read endpoints stay concurrent.
- Semantics: **last-write-wins at the request level** — correct because the server applies one
  mutation at a time and the two users rarely touch the same field within the same instant.
- Test: fire two concurrent `add_entry` requests for the same profile; assert both entries
  persist (no lost update, no corruption).

### 2. Token out of the URL (TS/Rust)

`web-api.ts` currently reads the token from `?token=` and mirrors it to `localStorage`.
Query-string secrets leak into logs/history.

- Keep accepting `?token=` **once** for first-run bootstrap, then immediately store it and use
  the `Authorization: Bearer` header (already implemented via `authHeaders()`); stop depending
  on the query string thereafter.
- No new auth layer is needed: the Tailscale mesh already restricts network reachability to the
  three signed-in devices, and the bearer token is the second layer.

### 3. Bind server to localhost + Tailscale Serve (Rust/config)

- Change the Axum bind from `0.0.0.0:3001` to `127.0.0.1:3001` so the server is reachable
  **only** through Tailscale Serve (which proxies the `.ts.net` HTTPS name to localhost).
  This removes the current plaintext exposure on the home LAN.
- Provide a setup script + launchd snippet so `tailscale serve --bg --https=443 127.0.0.1:3001`
  (exact syntax confirmed during implementation) runs persistently, mirroring the existing
  `com.ascent` auto-start pattern.

### 4. Native iOS app as a thin remote client (Tauri iOS + TS)

- Add the Tauri 2 **iOS target** to the existing project (single codebase for desktop/web/iOS).
- Wire the iOS build's `invoke-adapter` to the **HTTP client** (`web-api.ts`) pointed at the
  Tailscale `.ts.net` URL — *not* a bundled local backend. So the app ships only the UI and
  talks to the Mac for all data, which is what makes sync work.
- The base URL + bearer token are configured once on first launch (entered or via a bootstrap
  link) and stored.

### 5. iCloud HTML fallback — no change

Already regenerates on write and lives in iCloud. Documented here as tier 3; no code change.

## Manual setup (owner-only; cannot be automated)

1. Sign in to Tailscale on the Mac (creates the tailnet).
2. Admin console → DNS: enable MagicDNS and HTTPS Certificates.
3. Note the Mac's MagicDNS name (`tailscale status`).
4. Run the provided Tailscale Serve script.
5. Install Tailscale on both phones; invite Eva as a tailnet user (free, ≤3 users).
6. Verify `https://<mac>.tailXXXX.ts.net` opens the app in Safari on each phone.
7. (Later) Apple Developer account + Xcode to sign/install the native app.

## Cost

€0/month: Tailscale Personal (free, ≤3 users/100 devices) + free `.ts.net` MagicDNS name +
free auto HTTPS cert + the existing Mac + the existing Axum server. No domain required. The
only optional paid item is the Apple Developer account to install the native app — covered by
the Safari fallback if it lapses.

## Testing

- **Concurrency:** two simultaneous writes to one profile → no lost update / no corruption.
- **Auth:** request without bearer token → rejected; with token → accepted; query-string token
  bootstraps once, then header path works without it.
- **Bind:** server not reachable on the LAN IP directly; reachable via the Tailscale HTTPS name.
- **Manual e2e:** install on Régis's iPhone via Xcode; edit; confirm Eva's phone reflects it and
  vice-versa. Kill Tailscale Serve → Safari fails closed while the iCloud HTML still opens.

## Out of scope / non-goals

- No move to SQLite/Postgres — JSON-in-iCloud with serialized writes is adequate for two users.
- No real-time push/websockets — clients fetch on load / pull-to-refresh (existing behavior).
- No offline write queue on the phones (a future enhancement if desired).
- No multi-tenant / >2-user support.
