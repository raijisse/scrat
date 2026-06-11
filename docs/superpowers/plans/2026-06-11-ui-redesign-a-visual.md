# UI Redesign A (Visual) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finary-style visual refresh of Scrat — Space Grotesk font, area-chart hero + period tabs, accounts as compact grouped rows with a Progression/Perf toggle — keeping the color theme and backend untouched.

**Architecture:** Frontend-only. Swap the font CSS var; build new `AccountRow`/`AccountRowGroup`, `NetWorthAreaChart`/`PeriodTabs`, `MetricToggle` components; re-lay-out `DashboardPage` (focused) and `ComptesPage` (rows); move foyer/yearly-checkpoints blocks to `PatrimoinePage`. The monthly net-worth series already exists in `DashboardPage` (`monthData`) and recharts is already a dependency.

**Tech Stack:** React 19 + TypeScript, recharts ^3.7, vitest. (No Rust changes.)

**Spec:** `docs/superpowers/specs/2026-06-11-ui-redesign-a-visual-design.md`

**Conventions:** commits in English. TS tests: `npx vitest run`; typecheck `node_modules/.bin/tsc --noEmit` (use binaries directly). Money always via `useMoney()` (privacy mode). Category mapping via `categoryOf(envelope_type)` from `src/utils.ts`.

---

### Task 1: Font swap → Space Grotesk

**Files:**
- Modify: `src/styles.css` (the `@import` line + `--font-family` in `:root` and each theme block)

- [ ] **Step 1: Read** `src/styles.css` — the Google Fonts `@import` (line 1) and every `--font-family: 'JetBrains Mono', monospace;` (`:root` ~line 5 and theme blocks ~line 48+).

- [ ] **Step 2: Replace the import** (line 1):

```css
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap');
```

- [ ] **Step 3: Replace every `--font-family` value** (in `:root` and ALL theme blocks) with:

```css
  --font-family: 'Space Grotesk', sans-serif;
```

- [ ] **Step 4: Verify no other JetBrains/monospace reference remains**

Run: `grep -rn "JetBrains\|monospace" src/` — expect no hits in styles (a `monospace` fallback inside a code-specific class is fine if intentional; otherwise remove).

- [ ] **Step 5: Build check**

Run: `npx vitest run && node_modules/.bin/tsc --noEmit` — expect green (no test asserts the font; this is a CSS-only change). Visual confirmation happens in Task 7.

- [ ] **Step 6: Commit**

```bash
git add src/styles.css
git commit -m "feat: switch app font to Space Grotesk"
```

---

### Task 2: Account row components + metric toggle

**Files:**
- Create: `src/components/AccountRow.tsx` + `.css`
- Create: `src/components/AccountRowGroup.tsx`
- Create: `src/components/MetricToggle.tsx` + `.css`
- Create: `src/utils/accountRows.ts` (grouping + perf helper)
- Test: `src/components/__tests__/AccountRow.test.tsx`, `AccountRowGroup.test.tsx`, `MetricToggle.test.tsx`

- [ ] **Step 1: Write the failing tests.**

`MetricToggle.test.tsx`:
```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MetricToggle, useMetricMode } from "../MetricToggle";

beforeEach(() => localStorage.clear());

function Harness() {
  const [mode, setMode] = useMetricMode();
  return <MetricToggle mode={mode} onChange={setMode} />;
}

describe("MetricToggle", () => {
  it("defaults to progression and toggles to perf, persisting to localStorage", () => {
    render(<Harness />);
    const perf = screen.getByRole("button", { name: /perf/i });
    expect(localStorage.getItem("scrat.dashboard.metric")).not.toBe("perf");
    fireEvent.click(perf);
    expect(localStorage.getItem("scrat.dashboard.metric")).toBe("perf");
  });
});
```

`AccountRow.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRow } from "../AccountRow";
import type { Account } from "../../types";

const account = { id: "a1", label: "PEA", color: "00d4ff", envelope_type: "pea", initial_balance: 0, target: 10000 } as unknown as Account;

function row(mode: "progression" | "perf", extra: object = {}) {
  return render(
    <MemoryRouter>
      <AccountRow account={account} currentBalance={5000} progressPct={50}
        perfPct={6.4} ownerName="Régis" currency="EUR" mode={mode} {...extra} />
    </MemoryRouter>,
  );
}

describe("AccountRow", () => {
  it("shows name, value and the objective % in progression mode", () => {
    row("progression");
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText(/50\s?%/)).toBeInTheDocument();
  });
  it("shows the perf % in perf mode", () => {
    row("perf");
    expect(screen.getByText(/6[.,]4\s?%/)).toBeInTheDocument();
  });
  it("renders — for perf when perfPct is null", () => {
    row("perf", { perfPct: null });
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
```

`AccountRowGroup.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRowGroup } from "../AccountRowGroup";
import type { Account } from "../../types";

const a = (id: string, bal: number) => ({ id, label: id, color: "fff", envelope_type: "livret_a", initial_balance: bal, target: 1 } as unknown as Account);

describe("AccountRowGroup", () => {
  it("shows the category label and the subtotal (sum of balances)", () => {
    render(
      <MemoryRouter>
        <AccountRowGroup label="Sécurisé"
          rows={[{ account: a("Livret A", 18450), currentBalance: 18450, progressPct: 80, perfPct: 2, ownerName: "R" },
                 { account: a("LDDS", 11550), currentBalance: 11550, progressPct: 96, perfPct: 1, ownerName: "E" }]}
          currency="EUR" mode="progression" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Sécurisé")).toBeInTheDocument();
    expect(screen.getByText(/30\s?000/)).toBeInTheDocument(); // 18450 + 11550
  });
});
```

- [ ] **Step 2:** Run `npx vitest run AccountRow MetricToggle AccountRowGroup` — expect FAIL.

- [ ] **Step 3: Implement `MetricToggle.tsx`** — a 2-segment control + a `useMetricMode` hook backed by localStorage:

```tsx
import { useState } from "react";
import "./MetricToggle.css";

export type MetricMode = "progression" | "perf";
const KEY = "scrat.dashboard.metric";

export function useMetricMode(): [MetricMode, (m: MetricMode) => void] {
  const [mode, setMode] = useState<MetricMode>(() => {
    try { return localStorage.getItem(KEY) === "perf" ? "perf" : "progression"; }
    catch { return "progression"; }
  });
  const set = (m: MetricMode) => {
    setMode(m);
    try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
  };
  return [mode, set];
}

export function MetricToggle({ mode, onChange }: { mode: MetricMode; onChange: (m: MetricMode) => void }) {
  return (
    <div className="metric-toggle" role="group" aria-label="Métrique">
      <button type="button" className={mode === "progression" ? "on" : ""} onClick={() => onChange("progression")}>Progression</button>
      <button type="button" className={mode === "perf" ? "on" : ""} onClick={() => onChange("perf")}>Perf</button>
    </div>
  );
}
```

- [ ] **Step 4: Implement `accountRows.ts`** — grouping + perf helper:

```tsx
import type { Account, AccountProjection, MonthlySnapshot } from "../types";
import { categoryOf } from "../utils";

export interface AccountRowData {
  account: Account;
  currentBalance: number;
  progressPct: number;
  perfPct: number | null;
  ownerName: string;
}

export const CATEGORY_LABEL: Record<"safe" | "market" | "retirement", string> = {
  safe: "Sécurisé", market: "Marché", retirement: "Retraite",
};

/** Lifetime perf %: (current - versed) / versed, null when versed <= 0. */
export function accountPerfPct(current: number, lifetimeVersed: number): number | null {
  if (lifetimeVersed <= 0) return null;
  return ((current - lifetimeVersed) / lifetimeVersed) * 100;
}

/** Group row data by derived category, in safe → market → retirement order. */
export function groupRowsByCategory(rows: AccountRowData[]): { key: "safe" | "market" | "retirement"; label: string; rows: AccountRowData[]; subtotal: number }[] {
  const order: ("safe" | "market" | "retirement")[] = ["safe", "market", "retirement"];
  return order
    .map((key) => {
      const groupRows = rows.filter((r) => categoryOf(r.account.envelope_type) === key);
      return { key, label: CATEGORY_LABEL[key], rows: groupRows, subtotal: groupRows.reduce((s, r) => s + r.currentBalance, 0) };
    })
    .filter((g) => g.rows.length > 0);
}
```

- [ ] **Step 5: Implement `AccountRow.tsx`** — props `{ account, currentBalance, progressPct, perfPct, ownerName, currency, mode }`; uses `useMoney`, `themeColor`, `useNavigate` to `/comptes/:id`; renders dot + name + owner + value + (progression: mini-gauge + `progressPct.toFixed(0)%`; perf: `Sparkline` + `perfPct==null ? "—" : "+X,X%"` colored by sign). Read `AccountCard.tsx` for the `themeColor`/`Sparkline`/`useMoney` usage and CSS var conventions; keep the row compact. Add `.account-row` styles in `AccountRow.css` (theme vars, ~9-13px text, bottom border `--border`).

- [ ] **Step 6: Implement `AccountRowGroup.tsx`** — props `{ label, rows: AccountRowData[], currency, mode }`; renders a group header (label + subtotal via `useMoney`) then an `AccountRow` per row. No own CSS file needed (reuse AccountRow.css classes).

- [ ] **Step 7:** Run `npx vitest run AccountRow MetricToggle AccountRowGroup && node_modules/.bin/tsc --noEmit` — expect PASS.

- [ ] **Step 8: Commit**

```bash
git add src/components/AccountRow.tsx src/components/AccountRow.css src/components/AccountRowGroup.tsx src/components/MetricToggle.tsx src/components/MetricToggle.css src/utils/accountRows.ts src/components/__tests__/AccountRow.test.tsx src/components/__tests__/AccountRowGroup.test.tsx src/components/__tests__/MetricToggle.test.tsx
git commit -m "feat: account row, row group and metric toggle components"
```

---

### Task 3: NetWorthAreaChart + PeriodTabs

**Files:**
- Create: `src/components/NetWorthAreaChart.tsx` + `.css`
- Create: `src/components/PeriodTabs.tsx`
- Test: `src/components/__tests__/PeriodTabs.test.tsx`, `NetWorthAreaChart.test.tsx`

- [ ] **Step 1: Write the failing tests.**

`PeriodTabs.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PeriodTabs, slicePeriod, type Period } from "../PeriodTabs";

describe("slicePeriod", () => {
  const pts = Array.from({ length: 18 }, (_, i) => ({ label: `m${i}`, value: i }));
  it("1M→last 1, 3M→last 3, 1A→last 12, Tout→all", () => {
    expect(slicePeriod(pts, "1M").length).toBe(1);
    expect(slicePeriod(pts, "3M").length).toBe(3);
    expect(slicePeriod(pts, "1A").length).toBe(12);
    expect(slicePeriod(pts, "Tout").length).toBe(18);
  });
  it("does not overflow when fewer points than the window", () => {
    expect(slicePeriod(pts.slice(0, 2), "1A").length).toBe(2);
  });
});

describe("PeriodTabs", () => {
  it("highlights the active period and fires onChange", () => {
    let p: Period = "1A";
    render(<PeriodTabs value={p} onChange={(v) => (p = v)} />);
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    expect(p).toBe("3M");
  });
});
```

`NetWorthAreaChart.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { NetWorthAreaChart } from "../NetWorthAreaChart";

describe("NetWorthAreaChart", () => {
  it("renders without crashing on a single point", () => {
    const { container } = render(<NetWorthAreaChart data={[{ label: "Jan", value: 1000 }]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
  it("renders without crashing on empty data", () => {
    const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
});
```

(recharts in jsdom needs a sized container; if `ResponsiveContainer` warns/empties in tests, render the chart with explicit `width`/`height` props passed through, or guard the test to just assert no throw — the existing `MonthlyChart` test, if any, shows the repo's approach; mirror it.)

- [ ] **Step 2:** Run `npx vitest run PeriodTabs NetWorthAreaChart` — expect FAIL.

- [ ] **Step 3: Implement `PeriodTabs.tsx`**:

```tsx
export type Period = "1M" | "3M" | "1A" | "Tout";
const WINDOW: Record<Period, number | null> = { "1M": 1, "3M": 3, "1A": 12, Tout: null };

export function slicePeriod<T>(points: T[], period: Period): T[] {
  const n = WINDOW[period];
  return n == null ? points : points.slice(-n);
}

export function PeriodTabs({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const periods: Period[] = ["1M", "3M", "1A", "Tout"];
  return (
    <div className="period-tabs" role="group" aria-label="Période">
      {periods.map((p) => (
        <button key={p} type="button" className={p === value ? "on" : ""} onClick={() => onChange(p)}>{p}</button>
      ))}
    </div>
  );
}
```

(Add `.period-tabs` styles — reuse/extend MetricToggle.css conventions or add to NetWorthAreaChart.css.)

- [ ] **Step 4: Implement `NetWorthAreaChart.tsx`** — props `{ data: { label: string; value: number }[]; currency: string }`. Use recharts `AreaChart` (mirror `MonthlyChart.tsx`'s recharts setup: `ResponsiveContainer`, gradient fill in `--violet`, smooth `type="monotone"`, hidden axes or minimal, tooltip formatting amounts via `useMoney`). Empty data → a small "Pas encore d'historique" placeholder (no crash). Read `MonthlyChart.tsx` to match the recharts import set and theme-var gradient pattern.

- [ ] **Step 5:** Run `npx vitest run PeriodTabs NetWorthAreaChart && node_modules/.bin/tsc --noEmit` — expect PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/NetWorthAreaChart.tsx src/components/NetWorthAreaChart.css src/components/PeriodTabs.tsx src/components/__tests__/PeriodTabs.test.tsx src/components/__tests__/NetWorthAreaChart.test.tsx
git commit -m "feat: net-worth area chart and period tabs"
```

---

### Task 4: DashboardPage re-layout (focused)

**Files:**
- Modify: `src/pages/DashboardPage.tsx` + `DashboardPage.css`
- Test: `src/pages/__tests__/DashboardPage.test.tsx` (create/extend)

- [ ] **Step 1: Write the failing tests.** Mock `useAppData` (mirror other page tests). Assert:
  - hero shows the net-worth value and the area chart container renders;
  - account category groups render (e.g. "Sécurisé") with rows;
  - the MetricToggle is present;
  - the migrated blocks are ABSENT: no FoyerPanel content, no "Objectif long-terme" block, no YearlyCheckpoints on the dashboard.

```tsx
// example assertions (adapt to the mock):
expect(screen.getByText(/Patrimoine/i)).toBeInTheDocument();
expect(screen.getByRole("group", { name: /Métrique/i })).toBeInTheDocument();
expect(screen.queryByText(/Objectif long-terme/i)).not.toBeInTheDocument();
```

- [ ] **Step 2:** Run `npx vitest run DashboardPage` — expect FAIL.

- [ ] **Step 3: Re-layout.** In `DashboardPage.tsx`:
  - **Series**: extract the existing `monthData` computation but DON'T cap at 12 (remove `.slice(-12)`) so the full monthly series is available; `PeriodTabs` slices it. Keep the latest-month `projection.total_current` override. Add `const [period, setPeriod] = useState<Period>("1A");` and feed `slicePeriod(fullMonthData, period)` to `NetWorthAreaChart`.
  - **Hero block**: net-worth value + `monthDelta` + `<PeriodTabs>` + `<NetWorthAreaChart data={slicePeriod(...)} currency={currency} />` (replaces `<CompactBarChart>`).
  - **Metric toggle**: `const [metric, setMetric] = useMetricMode();` render `<MetricToggle mode={metric} onChange={setMetric} />` above the account groups.
  - **Account groups**: build `AccountRowData[]` from `active` accounts (current balance from `perAccount.find(p=>p.account_id===id)?.current_balance ?? initial_balance`; `progressPct` from that projection row; `perfPct` via `accountPerfPct(current, lifetimeVersed)` where `lifetimeVersed = account.total_deposits ?? (initial + snapshot contributions)` — reuse the AccountCard formula; `ownerName` from `profiles.find(p=>p.id===currentProfile)?.name`). Render `groupRowsByCategory(rows).map(g => <AccountRowGroup .../>)`.
  - **Répartition bar**: a segmented bar of the 3 category subtotals (theme colors).
  - **REMOVE from the dashboard**: the foyer section (FoyerPanel + edit + HouseholdModal mounts), the `dashboard-ultimate` objectif block, the `YearlyCheckpoints` section. (Those move to Patrimoine in Task 5. The HouseholdModal mounts move with them.)
  - Keep `EnvelopeTypingBanner`.
  - Drop now-unused imports/derivations (foyer/taxSaving derivations, ultimate checkpoints).

- [ ] **Step 4:** Run `npx vitest run DashboardPage && node_modules/.bin/tsc --noEmit` — expect PASS. Fix any dangling unused-var/type errors from removed blocks.

- [ ] **Step 5: Commit**

```bash
git add src/pages/DashboardPage.tsx src/pages/DashboardPage.css src/pages/__tests__/DashboardPage.test.tsx
git commit -m "feat: focused Finary-style dashboard layout"
```

---

### Task 5: Move foyer / objectif / checkpoints to PatrimoinePage

**Files:**
- Modify: `src/pages/PatrimoinePage.tsx` + `PatrimoinePage.css`
- Test: `src/pages/__tests__/PatrimoinePage.test.tsx` (create/extend)

- [ ] **Step 1: Write the failing test.** Mock `useAppData`; assert the migrated blocks now render on Patrimoine: a FoyerPanel (foyer économie d'impôt), the YearlyCheckpoints. (Objectif long-terme already lives here via `UltimateTargetCard`.)

```tsx
expect(screen.getByText(/économie d'impôt|Foyer/i)).toBeInTheDocument();
```

- [ ] **Step 2:** Run `npx vitest run PatrimoinePage` — expect FAIL.

- [ ] **Step 3: Implement.** In `PatrimoinePage.tsx`, add (reusing the exact JSX moved out of DashboardPage in Task 4):
  - a **Foyer fiscal / économie d'impôt** section: for each household, `<FoyerPanel household={h} saving={...} profiles ceiling currency />` + the `isTauri`-gated edit button + the `HouseholdModal` mounts (create + edit), mirroring what DashboardPage did. Pull `households`, `taxSavings`, `ceilingStatus`, `profiles`, `currentProfile`, `reload` from `useAppData()` (extend the destructure).
  - a **Jalons annuels** section: `<YearlyCheckpoints ... />` with the same props it had on the dashboard (compute `ultimateCheckpoints`/`monthlyGrowth` here via `computeUltimateMonthlyGrowth`/`computeYearlyCheckpoints`, moved from DashboardPage).
  - Keep the existing UltimateTargetCard / properties / net-worth sections.

- [ ] **Step 4:** Run `npx vitest run && node_modules/.bin/tsc --noEmit` — expect all PASS (the full suite; both pages now consistent).

- [ ] **Step 5: Commit**

```bash
git add src/pages/PatrimoinePage.tsx src/pages/PatrimoinePage.css src/pages/__tests__/PatrimoinePage.test.tsx
git commit -m "feat: relocate foyer, objective and yearly checkpoints to Patrimoine"
```

---

### Task 6: ComptesPage → rows

**Files:**
- Modify: `src/pages/ComptesPage.tsx` + `ComptesPage.css`
- Test: `src/pages/__tests__/ComptesPage.test.tsx` (create/extend)

- [ ] **Step 1: Write the failing test.** Mock `useAppData`; assert ComptesPage renders `AccountRowGroup` category headers (e.g. "Sécurisé") + a `MetricToggle`, and that an account name appears as a row (not the old `.account-card` grid). Mirror the DashboardPage test's mock.

- [ ] **Step 2:** Run `npx vitest run ComptesPage` — expect FAIL.

- [ ] **Step 3: Implement.** Replace the `comptes-grid` of `<AccountCard>` with the same `groupRowsByCategory(...) → <AccountRowGroup>` rendering used on the dashboard, plus a shared `<MetricToggle>` (same `useMetricMode` localStorage key, so the preference is shared). Build the `AccountRowData[]` the same way (extract a tiny shared builder if it avoids duplication — e.g. a `buildAccountRows(accounts, projection, snapshots, portfolioSnapshots, profiles, currentProfile)` helper in `accountRows.ts`, and use it in both DashboardPage and ComptesPage to stay DRY). Keep ComptesPage's existing chart section if present (or swap to NetWorthAreaChart for consistency — your call; if swapped, note it). Account row click → detail page.

- [ ] **Step 4:** Run `npx vitest run && node_modules/.bin/tsc --noEmit` — expect all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/ComptesPage.tsx src/pages/ComptesPage.css src/pages/__tests__/ComptesPage.test.tsx src/utils/accountRows.ts
git commit -m "feat: comptes page uses grouped rows + shared metric toggle"
```

---

### Task 7: Cleanup + manual visual verification

- [ ] **Step 1: Remove dead code.** If `CompactBarChart` is no longer imported anywhere (`grep -rn "CompactBarChart" src/`), delete `CompactBarChart.tsx` + `.css`. Same check for `AccountCard` — it should STILL be used by `ComptesDetailPage` (keep it). Remove any now-unused imports flagged by `tsc`.

- [ ] **Step 2: Full suites**

```bash
npx vitest run && node_modules/.bin/tsc --noEmit
```

Expected: all PASS, clean typecheck.

- [ ] **Step 3: ⚠️ ACTION RÉGIS — manual visual pass on real data.** Run the app (desktop) and walk Dashboard → Comptes → a detail page → Patrimoine: confirm the Space Grotesk font everywhere, the area chart + period tabs, the grouped rows + Progression/Perf toggle (and that the toggle persists across Dashboard↔Comptes), the répartition bar, and that foyer/objectif/jalons now live on Patrimoine. Check the iPhone web view renders too (read-only). Note any visual nits.

```bash
npm run tauri dev   # or the project's dev command
```

- [ ] **Step 4: Commit any polish** from the visual pass.

```bash
git add -A && git commit -m "chore: UI redesign A polish after visual pass"
```

---

## Self-review notes

- **Spec coverage:** font swap (T1), AccountRow/Group + MetricToggle progression/perf incl. versed=0→"—" (T2), NetWorthAreaChart + PeriodTabs incl. 1-point/empty (T3), focused dashboard with migrated blocks removed + répartition + period state (T4), foyer/objectif/jalons relocated to Patrimoine (T5), ComptesPage rows + shared toggle (T6), cleanup + visual verify (T7). Color theme untouched (T1 only edits font var + import). Privacy via useMoney throughout (T2/T4).
- **Type/name consistency:** `MetricMode`/`useMetricMode`/`scrat.dashboard.metric` key consistent T2/T4/T6; `AccountRowData`/`groupRowsByCategory`/`accountPerfPct`/`CATEGORY_LABEL` in accountRows.ts used by T2/T4/T6; `Period`/`slicePeriod` consistent T3/T4; `categoryOf` is the existing utils function (safe/market/retirement).
- **No backend changes** — DashboardData already carries everything; the chart series is derived frontend-side from existing `monthData`.
- **Out of scope (per spec):** daily perf (B), font picker / Settings page, property equity in the time series, onboarding.
