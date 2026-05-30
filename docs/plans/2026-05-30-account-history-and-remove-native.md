# Account History Page + Remove Native iOS App — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Remove the native iOS Tauri scaffolding (keep server + Tailscale + Safari access) and add a per-account detail page (`/comptes/:id`) with a summary header, a balance chart, and an operations history with per-row delete.

**Architecture:** Part A reverts the Part-2 (native app) additions so the frontend is same-origin again. Part B adds a new route + page that reads the existing `AppDataContext` (no new backend for viewing) and uses the existing `delete_entry` command for deletions.

**Tech Stack:** React 19 + react-router, TypeScript, Vitest + @testing-library/react, Rust (Axum), Tauri 2.

---

## File Structure

**Part A — Remove native app (modify/delete):**
- `src/web-api.ts` — `apiBase()` → `const API = "";`
- `src/web-api.token.test.ts` — drop the `apiBase` describe block (keep `resolveToken`)
- `src/main.tsx` — branch on `isTauri` directly
- `src/data-mode.ts`, `src/data-mode.test.ts` — DELETE
- `vite.config.ts` — remove the iOS URL-baking block
- `src-tauri/src/web_server.rs` — remove CORS layer (keep `build_router`)
- `src-tauri/Cargo.toml` — drop tower-http `cors` feature + `tower` dev-dep
- `src-tauri/tests/cors.rs` — DELETE
- `src-tauri/gen/` — DELETE (generated Xcode project)
- `docs/plans/2026-05-30-native-ios-app.md` — DELETE (obsolete)

**Part B — Account history (create/modify):**
- `src/utils/accountHistory.ts` + `src/utils/__tests__/accountHistory.test.ts` — pure helper
- `src/AppDataContext.tsx` — add `deleteEntry`
- `src/pages/ComptesDetailPage.tsx` + `.css` — the page
- `src/pages/__tests__/ComptesDetailPage.test.tsx` — component test
- `src/App.tsx` — add the route
- `src/components/AccountCard.tsx` — click → navigate (+ stopPropagation on controls)

---

## Task A1: Remove native-app frontend code

**Files:** `src/web-api.ts`, `src/main.tsx`, `src/web-api.token.test.ts`, delete `src/data-mode.ts` + `src/data-mode.test.ts`, `vite.config.ts`

- [ ] **Step 1: Revert `web-api.ts` base URL**

In `src/web-api.ts`, replace the `apiBase` function + `const API = apiBase();` with:
```ts
const API = "";
```
(Leave every `${API}` usage as-is.)

- [ ] **Step 2: Remove the `apiBase` test block**

In `src/web-api.token.test.ts`, delete the entire `describe("apiBase", ...)` block and remove `apiBase` from the import from `./web-api` (keep `resolveToken`).

- [ ] **Step 3: Revert `main.tsx` routing**

In `src/main.tsx`: remove `import { chooseDataMode } from "./data-mode";`, remove the `const remoteUrl = ...` line, and change the branch back to:
```ts
const isTauri = !!(window as any).__TAURI_INTERNALS__;

if (isTauri) {
  import("@tauri-apps/api/core").then(({ invoke }) => {
    setInvokeImpl(invoke);
    mount();
  });
} else {
  import("./web-api").then((api) => {
    // ... existing web-path body UNCHANGED ...
  });
}
```
(Only the condition + the two removed lines change; keep the whole web-path body.)

- [ ] **Step 4: Delete the data-mode module + test**

```bash
git rm src/data-mode.ts src/data-mode.test.ts
```

- [ ] **Step 5: Remove the iOS URL-baking from `vite.config.ts`**

Delete the block that starts with the comment `// iOS builds are a thin remote client ...` through the closing `}` of the `if (process.env.TAURI_ENV_PLATFORM?.toLowerCase() === "ios" ...)` statement. Leave the `host` line and the rest of the config.

- [ ] **Step 6: Build + test**

Run: `npm run build && npm run test`
Expected: clean build; all tests pass (data-mode + apiBase tests gone, no references remain). If a stale import of `chooseDataMode`/`apiBase`/`data-mode` remains anywhere, the build fails — grep and remove: `grep -rn "chooseDataMode\|apiBase\|data-mode\|VITE_SCRAT_REMOTE_URL" src` should return nothing.

- [ ] **Step 7: Commit**

```bash
git add -A src vite.config.ts
git commit -m "refactor(web): remove native-app remote-routing; back to same-origin"
```
End commit body with a blank line then:
`Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`

---

## Task A2: Remove the CORS layer (backend)

**Files:** `src-tauri/src/web_server.rs`, `src-tauri/Cargo.toml`, delete `src-tauri/tests/cors.rs`

- [ ] **Step 1: Delete the cors test**

```bash
git rm src-tauri/tests/cors.rs
```

- [ ] **Step 2: Remove CORS from `build_router`**

In `src-tauri/src/web_server.rs`:
- Remove the imports `use tower_http::cors::{Any, CorsLayer};` and `use axum::http::{Method, header};`.
- In `build_router`, remove the `let cors = CorsLayer::new()...;` block and change the final `app.layer(cors)` to just `app`. So the function ends:
```rust
    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
        }
        None => api,
    };
    app
}
```
Keep the rest of `build_router` and `start()` unchanged.

- [ ] **Step 3: Drop the cors feature + tower dev-dep in `Cargo.toml`**

In `src-tauri/Cargo.toml`:
- Change `tower-http = { version = "0.6", features = ["fs", "cors"] }` → `tower-http = { version = "0.6", features = ["fs"] }`.
- Remove the `[dev-dependencies]` `tower = { version = "0.5", features = ["util"] }` line (and the `[dev-dependencies]` header if it becomes empty).

- [ ] **Step 4: Build + test**

Run: `cd src-tauri && cargo build && cargo test`
Expected: clean build, no warnings (no unused `Method`/`header`/cors imports), all remaining tests pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/web_server.rs src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "refactor(web): drop CORS layer (only the native webview needed it)"
```
End commit body with the Co-Authored-By trailer.

---

## Task A3: Delete the Xcode project + obsolete plan

**Files:** delete `src-tauri/gen/`, `docs/plans/2026-05-30-native-ios-app.md`

- [ ] **Step 1: Remove the generated iOS project + obsolete doc**

`src-tauri/gen/` is untracked (not in git), so remove it from disk; the plan doc is tracked.
```bash
rm -rf src-tauri/gen
git rm docs/plans/2026-05-30-native-ios-app.md
```

- [ ] **Step 2: Confirm nothing references it**

Run: `grep -rn "gen/apple\|tauri ios\|scrat_iOS" src-tauri/src src 2>/dev/null` → expect nothing. `cd src-tauri && cargo build` → clean (the desktop build never referenced gen/).

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "chore(ios): remove generated Xcode project + obsolete native-app plan"
```
End commit body with the Co-Authored-By trailer.

---

## Task B1: Pure helper — entries for an account, newest first

**Files:** Create `src/utils/accountHistory.ts`, `src/utils/__tests__/accountHistory.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/utils/__tests__/accountHistory.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { accountEntriesNewestFirst } from "../accountHistory";
import type { Entry } from "../../types";

const e = (id: string, account_id: string, date: string): Entry => ({
  id, account_id, date, contribution: 0, balance: 0,
});

describe("accountEntriesNewestFirst", () => {
  it("filters to the account and sorts by date descending", () => {
    const entries = [
      e("1", "pea", "2026-01-10"),
      e("2", "livret-a", "2026-03-01"),
      e("3", "pea", "2026-05-30"),
      e("4", "pea", "2026-02-15"),
    ];
    const out = accountEntriesNewestFirst(entries, "pea");
    expect(out.map((x) => x.id)).toEqual(["3", "4", "1"]);
  });

  it("does not mutate the input array", () => {
    const entries = [e("1", "pea", "2026-01-10"), e("2", "pea", "2026-05-30")];
    const copy = [...entries];
    accountEntriesNewestFirst(entries, "pea");
    expect(entries).toEqual(copy);
  });

  it("returns empty for an unknown account", () => {
    expect(accountEntriesNewestFirst([e("1", "pea", "2026-01-10")], "per")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it, expect FAIL**

Run: `npx vitest run src/utils/__tests__/accountHistory.test.ts`
Expected: FAIL — module/function not found.

- [ ] **Step 3: Implement**

Create `src/utils/accountHistory.ts`:
```ts
import type { Entry } from "../types";

/** Entries for one account, most recent date first. Pure; does not mutate input. */
export function accountEntriesNewestFirst(entries: Entry[], accountId: string): Entry[] {
  return entries
    .filter((e) => e.account_id === accountId)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date));
}
```

- [ ] **Step 4: Run it, expect PASS**

Run: `npx vitest run src/utils/__tests__/accountHistory.test.ts` → 3 pass.

- [ ] **Step 5: Commit**

```bash
git add src/utils/accountHistory.ts src/utils/__tests__/accountHistory.test.ts
git commit -m "feat(history): accountEntriesNewestFirst helper"
```
End commit body with the Co-Authored-By trailer.

---

## Task B2: Add `deleteEntry` to AppDataContext

**Files:** `src/AppDataContext.tsx`

- [ ] **Step 1: Add to the interface**

In `src/AppDataContext.tsx`, in the `interface AppData { ... }` add (after `reload`):
```ts
  deleteEntry: (entryId: string) => Promise<void>;
```

- [ ] **Step 2: Implement + expose it**

In the provider body, near `reload` (which is a `useCallback`), add:
```ts
  const deleteEntry = useCallback(async (entryId: string) => {
    await invoke("delete_entry", { entryId });
    await reload();
  }, [reload]);
```
Confirm `invoke` is imported at the top of the file (from `./invoke-adapter`); if not, add `import { invoke } from "./invoke-adapter";`. Then add `deleteEntry` to the `value` object:
```ts
    switchProfile, reload, deleteEntry,
```

- [ ] **Step 3: Typecheck**

Run: `npm run build`
Expected: clean (the new context field is typed and provided).

- [ ] **Step 4: Commit**

```bash
git add src/AppDataContext.tsx
git commit -m "feat(history): deleteEntry helper in AppDataContext"
```
End commit body with the Co-Authored-By trailer.

---

## Task B3: Account detail page + route

**Files:** Create `src/pages/ComptesDetailPage.tsx`, `src/pages/ComptesDetailPage.css`, `src/pages/__tests__/ComptesDetailPage.test.tsx`; modify `src/App.tsx`

- [ ] **Step 1: Write the failing component test**

Create `src/pages/__tests__/ComptesDetailPage.test.tsx`. Mock `useAppData` so the page renders without the real provider:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Entry } from "../../types";

const deleteEntry = vi.fn();
const entries: Entry[] = [
  { id: "a", account_id: "pea", date: "2026-01-10", contribution: 100, balance: 1000 },
  { id: "b", account_id: "pea", date: "2026-05-30", contribution: 200, balance: 1500 },
  { id: "c", account_id: "livret-a", date: "2026-03-01", contribution: 50, balance: 500 },
];

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [{ id: "pea", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market" }],
    entries,
    projection: { total_current: 0, total_target: 0, per_account: [{ account_id: "pea", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }], estimated_target_date: null },
    snapshots: [],
    portfolioSnapshots: {},
    currency: "EUR",
    deleteEntry,
  }),
}));

import { ComptesDetailPage } from "../ComptesDetailPage";

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/comptes/${id}`]}>
      <Routes><Route path="/comptes/:accountId" element={<ComptesDetailPage />} /></Routes>
    </MemoryRouter>
  );
}

describe("ComptesDetailPage", () => {
  it("lists the account's operations newest-first", () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    expect(rows).toHaveLength(2); // only pea entries
    expect(within(rows[0]).getByText(/2026-05-30/)).toBeTruthy(); // newest first
  });

  it("calls deleteEntry after confirming a row delete", async () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    within(rows[0]).getByRole("button", { name: /supprimer/i }).click();
    // two-step confirm
    within(rows[0]).getByRole("button", { name: /confirmer/i }).click();
    expect(deleteEntry).toHaveBeenCalledWith("b");
  });
});
```

- [ ] **Step 2: Run it, expect FAIL**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx`
Expected: FAIL — `ComptesDetailPage` not found.

- [ ] **Step 3: Implement the page**

Create `src/pages/ComptesDetailPage.tsx`:
```tsx
import { useState } from "react";
import { useParams, Navigate, Link } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { accountEntriesNewestFirst } from "../utils/accountHistory";
import { formatCurrency, startOfYearBalance, themeColor } from "../utils";
import { Sparkline } from "../components/Sparkline";
import "./ComptesDetailPage.css";

export function ComptesDetailPage() {
  const { accountId } = useParams();
  const { accounts, entries, projection, snapshots, portfolioSnapshots, currency, deleteEntry } = useAppData();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const account = accounts.find((a) => a.id === accountId);
  if (!account) return <Navigate to="/comptes" replace />;

  const proj = projection?.per_account.find((p) => p.account_id === account.id);
  const current = proj?.current_balance ?? account.initial_balance;
  const soy = startOfYearBalance(account.id, account.initial_balance, snapshots, portfolioSnapshots);
  const aFaire = Math.max(account.target - soy, 0);

  const ops = accountEntriesNewestFirst(entries, account.id);
  // chart: balances oldest -> newest
  const chartData = ops.map((e) => e.balance).reverse();

  return (
    <div className="compte-detail">
      <Link to="/comptes" className="compte-detail-back">← Comptes</Link>

      <header className="compte-detail-head">
        <span className="account-dot" style={{ background: themeColor(account.color) }} aria-hidden />
        <h1>{account.label}</h1>
      </header>

      <div className="compte-detail-summary">
        <div><span className="cd-label">Solde</span><b>{formatCurrency(current, currency)}</b></div>
        <div><span className="cd-label">Objectif</span><b>{formatCurrency(account.target, currency)}</b></div>
        <div><span className="cd-label">À faire</span><b>{aFaire > 0 ? formatCurrency(aFaire, currency) : "objectif atteint"}</b></div>
      </div>

      {chartData.length >= 2 && (
        <div className="compte-detail-chart">
          <Sparkline data={chartData} color={themeColor(account.color)} width={320} height={64} />
        </div>
      )}

      <h2 className="compte-detail-ops-title">Opérations</h2>
      {ops.length === 0 ? (
        <p className="compte-detail-empty">Aucune opération.</p>
      ) : (
        <ul className="compte-detail-ops">
          {ops.map((e) => (
            <li key={e.id} className="compte-detail-op" data-testid="op-row">
              <span className="op-date">{e.date}</span>
              <span className="op-contrib">{e.contribution >= 0 ? "+" : ""}{formatCurrency(e.contribution, currency)}</span>
              <span className="op-balance">{formatCurrency(e.balance, currency)}</span>
              {confirmingId === e.id ? (
                <span className="op-confirm">
                  <button className="op-confirm-yes" onClick={async () => { setConfirmingId(null); await deleteEntry(e.id); }}>Confirmer</button>
                  <button className="op-confirm-no" onClick={() => setConfirmingId(null)}>✕</button>
                </span>
              ) : (
                <button className="op-delete" aria-label="Supprimer l'opération" onClick={() => setConfirmingId(e.id)}>🗑</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

Create `src/pages/ComptesDetailPage.css` (match existing theme vars; keep it simple):
```css
.compte-detail { padding: 16px; max-width: 720px; margin: 0 auto; }
.compte-detail-back { display: inline-block; margin-bottom: 12px; color: var(--text-secondary); text-decoration: none; font-size: 13px; }
.compte-detail-head { display: flex; align-items: center; gap: 8px; }
.compte-detail-head h1 { font-size: 20px; margin: 0; }
.compte-detail-summary { display: flex; gap: 24px; margin: 12px 0; flex-wrap: wrap; }
.compte-detail-summary .cd-label { display: block; font-size: 11px; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 1px; }
.compte-detail-summary b { font-size: 16px; }
.compte-detail-chart { margin: 12px 0; }
.compte-detail-ops-title { font-size: 13px; text-transform: uppercase; letter-spacing: 1px; color: var(--text-secondary); margin: 16px 0 8px; }
.compte-detail-ops { list-style: none; margin: 0; padding: 0; }
.compte-detail-op { display: grid; grid-template-columns: 1fr 1fr 1fr auto; align-items: center; gap: 8px; padding: 8px 4px; border-bottom: 1px solid var(--border, #1a1a2e); font-size: 13px; }
.op-date { color: var(--text-secondary); }
.op-balance { text-align: right; font-weight: 600; }
.op-delete, .op-confirm-yes, .op-confirm-no { background: none; border: none; cursor: pointer; color: var(--text-secondary); }
.op-confirm-yes { color: var(--red, #ff5555); font-weight: 600; }
.compte-detail-empty { color: var(--text-secondary); font-size: 13px; }
```
(If the project's CSS var names differ, match the ones used in `AccountCard.css`/theme; the fallbacks above keep it working regardless.)

- [ ] **Step 4: Add the route in `src/App.tsx`**

Import the page and add a route inside the `AppShell` element block, after the `/comptes` route:
```tsx
import { ComptesDetailPage } from "./pages/ComptesDetailPage";
// ...
          <Route path="/comptes" element={<ComptesPage />} />
          <Route path="/comptes/:accountId" element={<ComptesDetailPage />} />
```

- [ ] **Step 5: Run test + build**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx` → 2 pass.
Run: `npm run build` → clean.

- [ ] **Step 6: Commit**

```bash
git add src/pages/ComptesDetailPage.tsx src/pages/ComptesDetailPage.css src/pages/__tests__/ComptesDetailPage.test.tsx src/App.tsx
git commit -m "feat(history): account detail page with operations + delete"
```
End commit body with the Co-Authored-By trailer.

---

## Task B4: Make AccountCard navigate to the detail page

**Files:** `src/components/AccountCard.tsx`

- [ ] **Step 1: Add navigation, guarding interactive controls**

In `src/components/AccountCard.tsx`:
- Add import: `import { useNavigate } from "react-router-dom";`
- Inside the component, add: `const navigate = useNavigate();`
- On the root `<article className="account-card">` add: `className="account-card account-card-clickable"` and `onClick={() => navigate(\`/comptes/${account.id}\`)}`.
- Add `e.stopPropagation()` to the interactive controls so they don't trigger navigation:
  - The edit button (`className="edit-btn"`): change its handler to `onClick={(e) => { e.stopPropagation(); setTargetValue(String(account.target)); setEditing(true); }}`.
  - The inline-edit `<form className="inline-edit">`: add `onClick={(e) => e.stopPropagation()}`.
  - The portfolio `<details className="account-portfolio">`: add `onClick={(e) => e.stopPropagation()}`.

- [ ] **Step 2: Add a cursor affordance in `src/components/AccountCard.css`**

Append:
```css
.account-card-clickable { cursor: pointer; }
```

- [ ] **Step 3: Build + full suite**

Run: `npm run build && npm run test`
Expected: clean build, all tests green (existing AccountCard tests still pass — navigation is additive; the test renderer has a router or the card test doesn't click the body).
NOTE: if an existing `AccountCard` test renders the card WITHOUT a Router and now fails because `useNavigate` requires a Router context, wrap that test's render in `<MemoryRouter>` (import from `react-router-dom`). Make that minimal change to the existing test if needed.

- [ ] **Step 4: Commit**

```bash
git add src/components/AccountCard.tsx src/components/AccountCard.css
git commit -m "feat(history): click an account card to open its detail page"
```
End commit body with the Co-Authored-By trailer.

---

## Self-Review (completed)

- **Spec coverage:** Remove native frontend → A1; remove CORS/backend → A2; delete gen/ + obsolete doc → A3. Helper → B1. deleteEntry → B2. Detail page (header/chart/list/delete) + route → B3. Card click→navigate → B4. All spec sections mapped.
- **Placeholder scan:** none — full code for every new file; removal steps show exact target code; one conditional note (wrap an existing AccountCard test in MemoryRouter) is a precise fallback, not a placeholder.
- **Type consistency:** `accountEntriesNewestFirst(entries, accountId)` defined B1, used B3. `deleteEntry(entryId)` defined B2 (interface + value), used B3 page + test. `startOfYearBalance(id, initial, snapshots, portfolioSnapshots)` used as the 4-arg form (positions optional, dropped earlier). Route param name `:accountId` matches `useParams().accountId`.
- **Out of scope (per spec):** no entry editing; no portfolio transactions in history; no sync changes.
```
