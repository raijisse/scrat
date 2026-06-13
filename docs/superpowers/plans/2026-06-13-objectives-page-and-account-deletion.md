# Objectives Page + Account Deletion + Progression/Perf Rows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dedicated Objectifs page (replacing Badges) centralizing long-term + per-account objectives, a leaner dashboard, account-row showing progression AND perf together (perf unit togglable), and account deletion from the detail card.

**Architecture:** New `delete_account` cascade across the full stack (storage → Tauri command + web). Frontend: new `ObjectifsPage` hosting the moved `UltimateTargetCard` + `AnnualObjectives`; dashboard drops both; `AccountRow` drops its `mode` prop and shows both metrics; `MetricToggle` removed from section pages.

**Tech Stack:** Rust (chrono/serde), React 19 TS, vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-06-13-objectives-page-and-account-deletion-design.md`
**Conventions:** branch `feature/objectives-and-account-deletion`; one commit per task with the Claude trailer; suites `cd src-tauri && cargo test`, `npx vitest run`, `npm run build`. Detail test mocks `../../platform`={isTauri:true} + `../../AppDataContext`.

---

### Task 0: Branch

- [ ] `cd ~/Documents/perso/scrat && git checkout -b feature/objectives-and-account-deletion`

---

### Task 1: `delete_account` — full stack (backend)

**Files:**
- Modify: `src-tauri/src/storage.rs` (add `delete_account` near `delete_position`)
- Modify: `src-tauri/src/commands/accounts.rs` (Tauri command)
- Modify: `src-tauri/src/lib.rs` (register command)
- Modify: `src-tauri/src/web_server.rs` (handler + route)
- Modify: `src/web-api.ts` (deleteAccount)
- Modify: `src/main.tsx` (invoke case)
- Test: create `src-tauri/tests/account_deletion.rs`

- [ ] **Step 1 — failing integration test** `src-tauri/tests/account_deletion.rs` (own process → safe `SCRAT_DATA_DIR`):

```rust
use scrat_lib::storage::{self, Account, AppData, Entry, EnvelopeType, Position};
use chrono::NaiveDate;
use std::collections::HashMap;

#[test]
fn delete_account_cascades_and_leaves_others_intact() {
    let tmp = std::env::temp_dir().join(format!("scrat-del-acct-{}", std::process::id()));
    std::env::set_var("SCRAT_DATA_DIR", &tmp);
    let profile = "test";

    let mut data = AppData::default_data();
    let mk = |id: &str, env: EnvelopeType| Account {
        id: id.into(), label: id.into(), initial_balance: 0.0, target: 0.0, color: "#fff".into(),
        target_history: HashMap::new(), total_deposits: None, envelope_type: env,
        opening_date: None, needs_typing: false, legacy_category: None,
    };
    data.accounts = vec![mk("a", EnvelopeType::Pea), mk("b", EnvelopeType::LivretA)];
    let e = |id: &str, acc: &str, bal: f64| Entry {
        id: id.into(), account_id: acc.into(), date: NaiveDate::from_ymd_opt(2026, 5, 1).unwrap(),
        contribution: 0.0, balance: bal, deductible: false,
    };
    data.entries = vec![e("e1", "a", 100.0), e("e2", "b", 200.0)];
    data.positions = vec![Position {
        id: "p1".into(), account_id: "a".into(), ticker: "X".into(), label: "X".into(),
        shares: 1.0, avg_cost: 1.0, shares_history: vec![],
    }];
    data.portfolio_snapshots.insert("2026-05_a".into(), 50.0);
    data.portfolio_snapshots.insert("2026-05_b".into(), 60.0);
    storage::save_data(profile, &data).unwrap();

    assert!(storage::delete_account(profile, "a").unwrap());
    let after = storage::load_data(profile).unwrap();
    assert_eq!(after.accounts.len(), 1);
    assert_eq!(after.accounts[0].id, "b");
    assert!(after.entries.iter().all(|x| x.account_id == "b"));
    assert!(after.positions.is_empty());
    assert_eq!(after.portfolio_snapshots.len(), 1);
    assert!(after.portfolio_snapshots.contains_key("2026-05_b"));

    assert!(!storage::delete_account(profile, "zzz").unwrap()); // unknown id → false

    std::fs::remove_dir_all(&tmp).ok();
}
```

Run `cd src-tauri && cargo test --test account_deletion` → fails (no `delete_account`). Confirm `Account`/`Entry`/`Position`/`EnvelopeType`/`AppData`/`save_data`/`load_data` are `pub` and re-exported under `scrat_lib::storage` (they are — used by `tests/households.rs`). If `save_data` isn't visible, it is `pub fn save_data` in storage.rs.

- [ ] **Step 2 — implement** in `src-tauri/src/storage.rs` (mirror `delete_position`, add cascade):

```rust
pub fn delete_account(profile: &str, account_id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let len_before = data.accounts.len();
    data.accounts.retain(|a| a.id != account_id);
    let removed = data.accounts.len() < len_before;
    if removed {
        // Cascade: drop the account's entries, positions, and month-end
        // portfolio snapshots (keys "YYYY-MM_<id>") so nothing orphans.
        data.entries.retain(|e| e.account_id != account_id);
        data.positions.retain(|p| p.account_id != account_id);
        let suffix = format!("_{account_id}");
        data.portfolio_snapshots.retain(|k, _| {
            !(k.len() == 8 + account_id.len() && k.as_bytes().get(7) == Some(&b'_') && k.ends_with(&suffix))
        });
        save_data(profile, &data)?;
    }
    Ok(removed)
}
```

- [ ] **Step 3 — Tauri command** in `src-tauri/src/commands/accounts.rs` (mirror the other commands there; `se` helper + `storage` import already present):

```rust
#[tauri::command]
pub fn delete_account(state: State<'_, AppState>, account_id: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::delete_account(&profile, &account_id).map_err(se)
}
```

Register in `src-tauri/src/lib.rs` `tauri::generate_handler![...]` — add `commands::accounts::delete_account,` next to `commands::accounts::delete_entry,`.

- [ ] **Step 4 — web server** in `src-tauri/src/web_server.rs` (after `delete_entry_handler`):

```rust
async fn delete_account_handler(
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::delete_account(&profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}
```

Add the route next to the entry route: `.route("/api/account/{profile}/{id}", axum::routing::delete(delete_account_handler))`.

- [ ] **Step 5 — web adapter** in `src/web-api.ts` (after `deleteEntry`):

```ts
export function deleteAccount(profile: string, accountId: string): Promise<boolean> {
  return fetch(`${API}/api/account/${profile}/${accountId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}
```

And in `src/main.tsx`, add the case next to `delete_entry`:

```ts
        case "delete_account":
          return api.deleteAccount(_currentProfile, args!.accountId);
```

- [ ] **Step 6** — `cd src-tauri && cargo test` (all green incl. the new test) + `cargo build` clean; `npm run build` clean. **Step 7** — commit `feat: delete_account cascade across the stack (storage, tauri, web)`.

---

### Task 2: Delete-account UI on the detail card

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx` (+CSS)
- Test: `src/pages/__tests__/ComptesDetailPage.test.tsx`

- [ ] **Step 1 — failing tests** (the file mocks `../../platform`={isTauri:true} + `../../AppDataContext`; add an invoke mock for this flow — note the file does NOT currently mock invoke-adapter, so add a top-level mock and a `useNavigate` capture):

```tsx
// At the top of the file, alongside the existing mocks:
const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const navigateMock = vi.fn();
vi.mock("react-router-dom", async (orig) => ({ ...(await orig() as object), useNavigate: () => navigateMock }));

// New tests:
  it("asks for confirmation before deleting the account", () => {
    invokeMock.mockReset();
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /Supprimer ce compte/i }));
    expect(screen.getByText(/et tout son historique/i)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("delete_account", expect.anything());
  });

  it("deletes the account on confirm then navigates back to the section", async () => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(true);
    navigateMock.mockReset();
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /Supprimer ce compte/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Confirmer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "pea" }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/investissements"));
  });
```

(Import `waitFor`/`fireEvent` if not already imported in the file. The existing tests use a real router via MemoryRouter in `renderAt`; mocking `useNavigate` overrides navigation capture — verify `renderAt` still renders. If mocking react-router-dom breaks `MemoryRouter`/`Routes` used by `renderAt`, instead spy via a wrapper: keep MemoryRouter real and assert the URL through a `LocationDisplay` test component, OR assert `invoke` only and drop the navigate assertion. Pick whichever keeps the existing tests green — the navigate assertion is secondary to the delete invoke.)

- [ ] **Step 2** — fails. **Step 3 — implement** in `ComptesDetailPage.tsx`. Add state `const [confirmingDelete, setConfirmingDelete] = useState(false);` and `const backPath = ...` already exists. At the very bottom of the page JSX (after the operations list, before the closing `</div>`), gated on `isTauri`:

```tsx
      {isTauri && (
        <div className="compte-detail-danger">
          {confirmingDelete ? (
            <span className="compte-detail-danger-confirm">
              Supprimer {account.label} et tout son historique ? Irréversible.
              <button className="op-confirm-yes" onClick={async () => {
                await invoke("delete_account", { accountId: account.id });
                await reload();
                navigate(backPath);
              }}>Confirmer</button>
              <button className="op-confirm-no" aria-label="Annuler" onClick={() => setConfirmingDelete(false)}>✕</button>
            </span>
          ) : (
            <button className="compte-detail-delete-btn" onClick={() => setConfirmingDelete(true)}>Supprimer ce compte</button>
          )}
        </div>
      )}
```

Ensure `navigate` (from `useNavigate()`) and `invoke` (from `../invoke-adapter`) are imported/available (navigate is already used for nothing yet — add `const navigate = useNavigate();` and the import if missing; `invoke` is already imported for the cash/objective edits).

- [ ] **Step 4 — CSS** (`ComptesDetailPage.css`):

```css
.compte-detail-danger { margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--border); }
.compte-detail-delete-btn { background: none; border: none; color: var(--red); font-size: 12px; cursor: pointer; padding: 4px 0; }
.compte-detail-delete-btn:hover { text-decoration: underline; }
.compte-detail-danger-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); }
```

- [ ] **Step 5** — `npx vitest run` + `npm run build` green. **Step 6** — commit `feat: delete account from the detail card (inline confirm)`.

---

### Task 3: Objectifs page replaces Badges

**Files:**
- Create: `src/pages/ObjectifsPage.tsx`, `src/pages/ObjectifsPage.css`
- Modify: `src/components/Sidebar.tsx`, `src/App.tsx`
- Delete: `src/pages/BadgesPage.tsx`, `src/pages/BadgesPage.css`, `src/components/BadgesSection.tsx` (+ its CSS/tests if any)
- Test: create `src/pages/__tests__/ObjectifsPage.test.tsx`; update any test referencing `/badges` or `BadgesPage`

- [ ] **Step 1 — failing test** `src/pages/__tests__/ObjectifsPage.test.tsx` (mirror the AnnualObjectives/Dashboard test mocking of `../../AppDataContext` + `../../platform`={isTauri:true}; provide `accounts`, `ultimateTarget`, `projection`, `netWorth`, `properties`, `propertyUpdates`, `currency`, `reload`):

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mockData = {
  accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea" }],
  ultimateTarget: { amount: 500000, target_date: null },
  projection: { total_current: 0, total_target: 0, per_account: [], estimated_target_date: null },
  netWorth: { total: 0, total_savings: 0, total_equity: 0, properties: [] },
  properties: [], propertyUpdates: [], currency: "EUR", reload: vi.fn(),
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../platform", () => ({ isTauri: true }));
import { ObjectifsPage } from "../ObjectifsPage";

it("shows the long-term objective and per-account objectives", () => {
  render(<MemoryRouter><ObjectifsPage /></MemoryRouter>);
  expect(screen.getByText(/Objectif long terme/i)).toBeInTheDocument();
  expect(screen.getByText(/Mes objectifs annuels/i)).toBeInTheDocument();
  expect(screen.getByText("PEA")).toBeInTheDocument();
});
```

- [ ] **Step 2** — fails. **Step 3 — implement** `src/pages/ObjectifsPage.tsx` (compose the existing components; `UltimateTargetCard` props seen in `DashboardPage.tsx`):

```tsx
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { AnnualObjectives } from "../components/AnnualObjectives";
import { useAppData } from "../AppDataContext";
import "./ObjectifsPage.css";

export function ObjectifsPage() {
  const { ultimateTarget, netWorth, projection, properties, propertyUpdates, currency, accounts, reload } = useAppData();
  return (
    <div className="objectifs-page">
      <section className="objectifs-section">
        <header className="dashboard-divider"><span>Objectif long terme</span></header>
        <UltimateTargetCard
          ultimateTarget={ultimateTarget}
          netWorth={netWorth}
          projection={projection}
          properties={properties}
          propertyUpdates={propertyUpdates}
          onTargetSet={() => reload()}
          currency={currency}
        />
      </section>
      <AnnualObjectives accounts={accounts} currency={currency} onChanged={() => reload()} />
    </div>
  );
}
```

`ObjectifsPage.css`: `.objectifs-page { display: flex; flex-direction: column; gap: 20px; }` and reuse `.dashboard-divider` (already global) — if `dashboard-divider` is scoped to DashboardPage.css, copy its rule into ObjectifsPage.css. (`AnnualObjectives` already renders its own "Mes objectifs annuels" divider header.)

- [ ] **Step 4 — routing/sidebar**:
  - `src/components/Sidebar.tsx`: change the nav item `{ to: "/badges", label: "Badges", icon: "★" }` → `{ to: "/objectifs", label: "Objectifs", icon: "🎯" }`.
  - `src/App.tsx`: replace the `BadgesPage` import with `import { ObjectifsPage } from "./pages/ObjectifsPage";`; change `<Route path="/badges" element={<BadgesPage />} />` → `<Route path="/objectifs" element={<ObjectifsPage />} />`; add a redirect `<Route path="/badges" element={<Navigate to="/objectifs" replace />} />` (next to the other redirects).
  - Delete `src/pages/BadgesPage.tsx` (+ `.css`) and `src/components/BadgesSection.tsx` (+ `.css`). Grep `BadgesSection`/`BadgesPage` to ensure no other importer; if `BadgesSection` has a test, delete it.

- [ ] **Step 5** — `npx vitest run` + `npm run build` green; fix anything referencing the removed Badges page (e.g. SearchPalette nav targets — grep `badges`/`Badges`). **Step 6** — commit `feat: Objectifs page replaces Badges (long-term + per-account objectives)`.

---

### Task 4: Dashboard cleanup

**Files:**
- Modify: `src/pages/DashboardPage.tsx`
- Test: `src/pages/__tests__/DashboardPage.test.tsx`

- [ ] **Step 1 — update tests** in `DashboardPage.test.tsx`: the test `renders objectif long-terme when ultimateTarget exists, without the standalone projections section` and the `does not render a balance list, but lists accounts in the annual-objectives recap` test now assert the OPPOSITE for the moved bits. Rewrite to:

```tsx
  it("no longer shows the long-term objective or the annual-objectives recap (moved to /objectifs)", () => {
    mockAppData = { ...baseAppData, ultimateTarget: { amount: 500000, target_date: null } } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.queryByText(/Objectif long-terme/i)).toBeNull();
    expect(screen.queryByText("Mes objectifs annuels")).toBeNull();
  });
```

Remove the now-obsolete assertions that expected those sections on the dashboard.

- [ ] **Step 2** — fails (sections still present). **Step 3 — implement**: in `DashboardPage.tsx` remove the `<AnnualObjectives .../>` line (added recently, below the répartition) AND the `{ultimateTarget && (<section>…UltimateTargetCard…</section>)}` block. Remove the now-unused imports: `AnnualObjectives`, `UltimateTargetCard`, and any now-unused destructured context fields (`ultimateTarget`, `properties`, `propertyUpdates` — verify none are still used elsewhere in the file before removing; `netWorth` is still used for répartition/netWorthValue, keep it).

- [ ] **Step 4** — `npx vitest run` + `npm run build` green. **Step 5** — commit `feat: dashboard drops objectives (moved to /objectifs)`.

---

### Task 5: AccountRow shows progression AND perf (toggle kept)

**Files:**
- Modify: `src/components/AccountRow.tsx` (+ `AccountRow.css`), `src/components/AccountRowGroup.tsx`
- Modify: `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`
- Delete: `src/components/MetricToggle.tsx` (+ `.css`) if no other importer remains
- Test: create/extend `src/components/__tests__/AccountRow.test.tsx`

- [ ] **Step 1 — failing test** `src/components/__tests__/AccountRow.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRow } from "../AccountRow";
import { PerfUnitProvider } from "../../PerfUnitContext";
import type { Account } from "../../types";

const acc = { id: "pea", label: "PEA", initial_balance: 0, target: 10000, color: "#fff", target_history: {}, envelope_type: "pea" } as unknown as Account;

function renderRow(props?: Partial<React.ComponentProps<typeof AccountRow>>) {
  return render(
    <MemoryRouter><PerfUnitProvider>
      <AccountRow account={acc} currentBalance={8000} progressPct={80} gainEur={1200} lifetimeVersed={6800} ownerName="Régis" currency="EUR" {...props} />
    </PerfUnitProvider></MemoryRouter>
  );
}

describe("AccountRow", () => {
  it("shows progression AND perf at the same time", () => {
    renderRow();
    expect(screen.getByText("80%")).toBeInTheDocument();      // progression
    expect(screen.getByText(/\+/)).toBeInTheDocument();       // perf (sign)
  });

  it("toggles the perf unit when clicking the perf or the balance", () => {
    renderRow();
    // default unit pct → perf shows "%"; clicking the balance flips to €
    const balance = screen.getByText(/8\s*000/);
    fireEvent.click(balance);
    expect(screen.getByText(/\+1\s*200/)).toBeInTheDocument(); // € now shown
  });

  it("shows — for progression when there is no objective (target 0)", () => {
    const noObj = { ...acc, target: 0 } as Account;
    renderRow({ account: noObj, progressPct: 0 });
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2** — fails (AccountRow still has `mode`). **Step 3 — implement** `src/components/AccountRow.tsx`:

```tsx
import { useNavigate } from "react-router-dom";
import type { Account } from "../types";
import { sidebarSection } from "../utils";
import { useMoney } from "../utils/money";
import { usePerfUnit } from "../PerfUnitContext";
import { formatPerf } from "../utils/accountRows";
import "./AccountRow.css";

export interface AccountRowProps {
  account: Account;
  currentBalance: number;
  progressPct: number;
  gainEur: number;
  lifetimeVersed: number;
  ownerName: string;
  currency: string;
  rowRef?: (el: HTMLElement | null) => void;
}

export function AccountRow({ account, currentBalance, progressPct, gainEur, lifetimeVersed, ownerName, currency, rowRef }: AccountRowProps) {
  const navigate = useNavigate();
  const money = useMoney();
  const { unit, toggleUnit } = usePerfUnit();
  const dotColor = sidebarSection(account.envelope_type) === "investissements" ? "var(--section-invest)" : "var(--section-livrets)";
  const perfLabel = formatPerf(gainEur, lifetimeVersed, unit, money, currency);
  const perfClass = lifetimeVersed <= 0 ? "" : gainEur >= 0 ? "positive" : "negative";
  const toggle = (e: React.MouseEvent) => { e.stopPropagation(); toggleUnit(); };

  return (
    <div ref={rowRef} className="account-row" role="button" tabIndex={0}
      onClick={() => navigate(`/comptes/${account.id}`)}
      onKeyDown={(e) => e.key === "Enter" && navigate(`/comptes/${account.id}`)}>
      <span className="account-row-dot" style={{ background: dotColor }} aria-hidden />
      <span className="account-row-info">
        <span className="account-row-name">{account.label}</span>
        <span className="account-row-owner">{ownerName}</span>
      </span>
      <span className="account-row-value" title="Cliquer pour basculer % / €" style={{ cursor: "pointer" }} onClick={toggle}>
        {money(currentBalance, currency)}
      </span>
      <span className="account-row-metric">
        {account.target > 0 ? (
          <>
            <span className="account-row-gauge" aria-hidden>
              <span className="account-row-gauge-fill" style={{ width: `${Math.min(progressPct, 100)}%` }} />
            </span>
            <span className="account-row-pct violet">{progressPct.toFixed(0)}%</span>
          </>
        ) : (
          <span className="account-row-pct">—</span>
        )}
        <span className={`account-row-perf ${perfClass}`} title="Cliquer pour basculer % / €" style={{ cursor: "pointer" }} onClick={toggle}>
          {perfLabel}
        </span>
      </span>
    </div>
  );
}
```

Note on `formatPerf(gain, versed, unit, money, currency)`: `unit` comes from `usePerfUnit()` and decides whether the label is € or %. Clicking the balance or the perf flips `unit` globally via `toggleUnit()`, so the row re-renders in the other unit (this is the "toggle kept" behaviour).

- [ ] **Step 4 — AccountRowGroup**: remove the `mode: MetricMode` prop and the `MetricToggle` import; stop passing `mode` to `AccountRow`. Keep the `{ perfPct: _perfPct, ...r }` destructure (perfPct unused) or drop it cleanly.

- [ ] **Step 5 — section pages**: in `InvestissementsPage.tsx` and `LivretsPage.tsx`, remove `import { MetricToggle, useMetricMode }`, the `const [metric, setMetric] = useMetricMode();`, the `<MetricToggle .../>` in the header, and the `mode={metric}` prop on `<AccountRowGroup>`. Then delete `src/components/MetricToggle.tsx` + `MetricToggle.css` (grep `MetricToggle`/`useMetricMode`/`MetricMode` first — `AccountRowGroup` imports the `MetricMode` type; remove that import too).

- [ ] **Step 6 — CSS** (`AccountRow.css`): widen the metric cell so both fit: `.account-row-metric { min-width: 120px; gap: 8px; }`. Keep gauge/pct/perf styles.

- [ ] **Step 7** — `npx vitest run` + `npm run build` green; fix InvestissementsPage/LivretsPage tests that passed `mode`/used MetricToggle. **Step 8** — commit `feat: account rows show progression + perf together, drop MetricToggle`.

---

### Task 6: Verify + merge

- [ ] `cd src-tauri && cargo test` all green; `npx vitest run` all green; `npm run build` clean.
- [ ] Final integration review (focus: delete_account arg name `{accountId}` matches across Tauri `account_id` + web adapter; cascade purges snapshots; ObjectifsPage hosts both objective components and dashboard no longer does; AccountRow toggle works via balance+perf; no orphan Badges/MetricToggle references).
- [ ] Merge into main, check the log for all task commits, delete branch.

## Self-review notes
- Spec Volet 1 → Task 3; Volet 2 → Task 4; Volet 3 → Task 5; Volet 4 → Tasks 1-2.
- `delete_account` arg: JS `{ accountId }` → Tauri `account_id` (auto camelCase) and web adapter `deleteAccount(profile, accountId)` → URL path. Consistent with `delete_position`/`delete_entry`.
- PerfUnitContext stays (consumed by AccountRow). MetricToggle removed.
