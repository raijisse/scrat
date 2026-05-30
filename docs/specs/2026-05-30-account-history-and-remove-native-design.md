# Account history page + remove native iOS app — Design

**Date:** 2026-05-30
**Status:** Approved (design), pending implementation

## Goal

Two changes, done together:
1. **Simplify:** remove the native iOS Tauri app entirely. Access stays via the Mac's
   Rust server + Tailscale, opened in any browser (Safari) at the `.ts.net` URL.
2. **Feature:** clicking an account card opens a dedicated detail page showing that
   account's operation history (entries), with a summary header, a balance chart, and
   per-row delete.

## Background / current state

- React 19 + react-router app (`BrowserRouter`), routes: `/`, `/comptes`, `/portfolio`,
  `/patrimoine`, `/badges` — all under `AppShell`.
- `AppDataContext` already holds `entries: Entry[]` (all accounts) and `reload()`. No
  `deleteEntry` helper yet; the backend already has a `delete_entry` command.
- `Entry { id, account_id, date, contribution, balance }`.
- `ComptesPage` maps visible accounts → `AccountCard` (not yet clickable for navigation).
- An existing `Sparkline` component is available for the chart.
- Design system: the app has its own themes/CSS vars (`--green`, `--violet`, …) and card
  patterns. The new page matches THIS, not the external Aperture DS (owner-confirmed), for
  visual consistency.

## Part 1 — Remove the native iOS app

Revert only the Part-2 (native app) additions; keep the server, Tailscale, Safari access,
and all data-safety / à-faire / quotes fixes.

- Delete `src-tauri/gen/` (generated Xcode project).
- `src/web-api.ts`: replace `apiBase()` with `const API = "";` (same-origin). Remove the
  `apiBase` test block from `src/web-api.token.test.ts` (keep the `resolveToken` tests).
- `src/main.tsx`: branch on `isTauri` directly again (Tauri → local invoke, else → web-api).
  Delete `src/data-mode.ts` and `src/data-mode.test.ts`.
- `vite.config.ts`: remove the `TAURI_ENV_PLATFORM === "ios"` URL-baking block.
- `src-tauri/src/web_server.rs`: remove the `CorsLayer` (imports + `.layer(cors)`). Keep the
  `build_router(token, cache, dist_dir)` extraction (clean, testable) but without CORS.
- `src-tauri/Cargo.toml`: drop the `cors` feature from `tower-http`; remove the `tower`
  dev-dependency.
- Delete `src-tauri/tests/cors.rs`.
- Delete `docs/plans/2026-05-30-native-ios-app.md` (obsolete).

Result: the frontend is simpler; the web app served to Safari uses same-origin (`API=""`)
exactly as before the native-app work. No behavior change for Tailscale/browser access.

## Part 2 — Account detail / history page

### Routing & navigation
- New route `/comptes/:accountId` → `ComptesDetailPage`.
- `AccountCard` becomes clickable: its body/title navigates to `/comptes/<id>` via
  `useNavigate()`. Existing interactive controls inside the card (edit-target input/buttons,
  position add/edit/delete) call `e.stopPropagation()` so they don't trigger navigation.

### ComptesDetailPage
Reads `useAppData()` (`accounts`, `entries`, `projection`, `snapshots`, `portfolioSnapshots`,
`currency`). Resolves the account by `:accountId`; if missing → `<Navigate to="/comptes" replace/>`.
- **Header:** account name, solde actuel (`projection.per_account[id].current_balance`,
  fallback `account.initial_balance`), objectif (`account.target`), and "reste à faire"
  = `max(target − startOfYearBalance(...), 0)` (reuse the shared util — same semantics as the
  cards/total).
- **Graph:** balance over time for this account, reusing `Sparkline` fed from the account's
  entries (and/or snapshots).
- **Operations list:** this account's entries sorted **newest date first**; columns:
  date · versé (`contribution`, signed, no "+" on negatives per existing convention) · solde
  (`balance`). Each row has a delete button → confirm inline → `deleteEntry(entry.id)`.
- **Back link** to `/comptes`.

### Delete wiring
Add `deleteEntry(entryId: string): Promise<void>` to `AppDataContext`: calls
`invoke("delete_entry", { entryId })` then `reload()`. The page uses it; a lightweight inline
confirm (two-step button, matching the existing position-delete pattern in AccountCard) guards it.

### Pure helper (testable)
`accountEntriesNewestFirst(entries: Entry[], accountId: string): Entry[]` in a small util —
filters by account and sorts by date desc (stable). Unit tested.

## Files
- **Create:** `src/pages/ComptesDetailPage.tsx`, `src/pages/ComptesDetailPage.css`,
  `src/utils/accountHistory.ts` (the pure helper) + its test.
- **Modify:** `src/App.tsx` (add the route), `src/components/AccountCard.tsx`
  (click→navigate + stopPropagation), `src/AppDataContext.tsx` (add `deleteEntry`).
- **Remove:** see Part 1.

## Testing
- Unit: `accountEntriesNewestFirst` — filters to the account, newest first, doesn't mutate input.
- Component (`@testing-library/react`): ComptesDetailPage renders the right account's entries
  newest-first; clicking a row's delete (after confirm) calls `deleteEntry` with the entry id.
- Regression: full Vitest + cargo suites green after the Part-1 removal (cors test gone, etc.).

## Out of scope
- Editing existing operations (only add via the existing form + delete here).
- Showing position/portfolio transactions in the history (entries only).
- Any change to how data syncs (server + Tailscale unchanged).
