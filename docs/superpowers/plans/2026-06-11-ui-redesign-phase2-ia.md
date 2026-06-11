# UI Redesign Phase 2 (IA Restructure) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restructure Scrat's IA Finary-style: sidebar by account nature (Actions & Fonds / Livrets / Immobilier), a global performance indicator with a toggleable %⇄€ unit, fiscal PER panel moved onto the PER account card, "Patrimoine net" rename, and the dashboard reduced to an overview.

**Architecture:** Frontend-heavy + a small Rust catalog extension (2 envelope types). New section pages filter accounts via a `sidebarSection` mapping; a `PerfUnitProvider` context syncs the %/€ unit across the app; the dashboard drops the per-account list (moved to sections) and gains perf + objective/checkpoints + clickable section répartition; the PER fiscal `FoyerPanel` moves to `ComptesDetailPage`; positions/perf return to the account detail page.

**Tech Stack:** Rust (Tauri 2, serde), React 19 + TS, recharts, vitest. 

**Spec:** `docs/superpowers/specs/2026-06-11-ui-redesign-phase2-ia-design.md`

**Conventions:** commits in English. Rust: `cd src-tauri && cargo test`. TS: `node_modules/.bin/vitest run` + `node_modules/.bin/tsc --noEmit`. Money via `useMoney()`. Color theme + Space Grotesk font untouched.

---

### Task 1: Rust — add `Cto` + `Pel` envelope types

**Files:** `src-tauri/src/storage.rs`, `src-tauri/src/envelopes.rs`, `src-tauri/src/envelope_rules_2026.json`

- [ ] **Step 1: Write failing tests** (storage.rs + envelopes.rs tests):

```rust
// storage.rs
#[test]
fn test_cto_pel_serde_and_category() {
    assert_eq!(serde_json::to_string(&EnvelopeType::Cto).unwrap(), "\"cto\"");
    assert_eq!(serde_json::to_string(&EnvelopeType::Pel).unwrap(), "\"pel\"");
    assert_eq!(EnvelopeType::Cto.category(), "market");
    assert_eq!(EnvelopeType::Pel.category(), "safe");
}
#[test]
fn test_cto_pel_label_heuristic() {
    assert_eq!(envelope_type_from_label("Mon CTO Bourso"), Some(EnvelopeType::Cto));
    assert_eq!(envelope_type_from_label("compte-titres"), Some(EnvelopeType::Cto));
    assert_eq!(envelope_type_from_label("PEL"), Some(EnvelopeType::Pel));
}
// envelopes.rs
#[test]
fn test_cto_pel_rules() {
    assert_eq!(rule_for(EnvelopeType::Pel).plafond, Some(61200.0));
    assert!(rule_for(EnvelopeType::Cto).plafond.is_none());
    assert!(rule_for(EnvelopeType::Cto).maturity_years.is_none());
    assert!(rule_for(EnvelopeType::Pel).maturity_years.is_none());
}
```

- [ ] **Step 2:** `cd src-tauri && cargo test cto_pel` → FAIL.

- [ ] **Step 3: Implement.** In `storage.rs`: add `Cto` and `Pel` variants to `EnvelopeType` (before `#[default] #[serde(other)] Other`). Add to `category()`: `Cto` → join the `"market"` arm (`Pea | PeaPme | AssuranceVie | Cto => "market"`), `Pel` → join the `"safe"` arm (`LivretA | Ldds | Lep | Pel => "safe"`). In `envelope_type_from_label`, add (before the generic checks): `if n.contains("compte-titres") || has_word(&n, "cto") { return Some(Cto); }` and `if has_word(&n, "pel") { return Some(Pel); }`. In `envelope_rules_2026.json`, add:
```json
    "cto": { "label": "CTO", "plafond": null, "basis": null },
    "pel": { "label": "PEL", "plafond": 61200, "basis": "balance" },
```
Fix the rules-key-count test (`test_rules_json_has_exactly_expected_keys`: 9 → 11, add "cto"/"pel") and `test_rules_parse_and_cover_all_types` (add Cto/Pel to the array).

- [ ] **Step 4:** `cd src-tauri && cargo test` → full PASS. **Step 5: Commit** `git commit -am "feat: add CTO and PEL envelope types"`.

---

### Task 2: TS types + helpers (sidebarSection, formatPerf, buildAccountRows gain)

**Files:** `src/types.ts`, `src/utils.ts`, `src/utils/accountRows.ts`; tests in `src/__tests__/`

- [ ] **Step 1: Write failing tests** `src/__tests__/ia-helpers.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { sidebarSection, ENVELOPE_LABELS, categoryOf } from "../utils";
import { formatPerf } from "../utils/accountRows";

describe("sidebarSection", () => {
  it("routes investment vs livret envelopes", () => {
    for (const t of ["pea","pea_pme","cto","per","pee","assurance_vie"] as const)
      expect(sidebarSection(t)).toBe("investissements");
    for (const t of ["livret_a","ldds","lep","pel","other"] as const)
      expect(sidebarSection(t)).toBe("livrets");
  });
});
describe("labels & category", () => {
  it("has CTO and PEL labels and categories", () => {
    expect(ENVELOPE_LABELS.cto).toBe("CTO");
    expect(ENVELOPE_LABELS.pel).toBe("PEL");
    expect(categoryOf("cto")).toBe("market");
    expect(categoryOf("pel")).toBe("safe");
  });
});
describe("formatPerf", () => {
  const money = (n: number) => `${n.toFixed(0)} €`;
  it("formats pct and eur, — when versed<=0", () => {
    expect(formatPerf(640, 10000, "pct", money, "EUR")).toMatch(/6[.,]4\s?%/);
    expect(formatPerf(640, 10000, "eur", money, "EUR")).toMatch(/640/);
    expect(formatPerf(0, 0, "pct", money, "EUR")).toBe("—");
  });
});
```

- [ ] **Step 2:** `node_modules/.bin/vitest run ia-helpers` → FAIL.

- [ ] **Step 3: Implement.**
  - `types.ts`: add `"cto"` and `"pel"` to the `EnvelopeType` union.
  - `utils.ts`: add `cto: "CTO"`, `pel: "PEL"` to `ENVELOPE_LABELS`; in `categoryOf` add `case "cto": return "market";` and `case "pel": return "safe";` (or rely on the default for pel="safe" — be explicit for cto→market). Add:
    ```ts
    export function sidebarSection(t: EnvelopeType): "investissements" | "livrets" {
      switch (t) {
        case "pea": case "pea_pme": case "cto": case "per": case "pee": case "assurance_vie":
          return "investissements";
        default:
          return "livrets"; // livret_a, ldds, lep, pel, other
      }
    }
    ```
  - `accountRows.ts`: add `gainEur` to `AccountRowData` (= `currentBalance - lifetimeVersed`) and have `buildAccountRows` set it; add:
    ```ts
    export function formatPerf(gain: number, versed: number, unit: "pct" | "eur", money: (n: number, c?: string) => string, currency: string): string {
      if (versed <= 0) return "—";
      if (unit === "eur") return `${gain >= 0 ? "+" : ""}${money(gain, currency)}`;
      const pct = (gain / versed) * 100;
      return `${pct >= 0 ? "+" : ""}${pct.toFixed(1).replace(".", ",")} %`;
    }
    ```

- [ ] **Step 4:** `node_modules/.bin/vitest run && node_modules/.bin/tsc --noEmit` → PASS. **Step 5: Commit** `git commit -am "feat: sidebarSection, CTO/PEL labels, formatPerf, gainEur"`.

---

### Task 3: PerfUnit context + AccountRow perf-unit display

**Files:** Create `src/PerfUnitContext.tsx`; modify `src/main.tsx` or `src/App.tsx` (wrap provider), `src/components/AccountRow.tsx`; tests.

- [ ] **Step 1: Write failing tests** — `src/__tests__/PerfUnit.test.tsx` (toggle + persistence, mirror PrivacyContext's test if present); extend `AccountRow.test.tsx`: in perf mode with `gainEur`/`lifetimeVersed`, the row shows the % by default and the € after the unit is toggled (wrap render in `PerfUnitProvider`; expose a way to toggle — clicking the perf element).

```tsx
// PerfUnit.test.tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { PerfUnitProvider, usePerfUnit } from "../PerfUnitContext";
function H() { const { unit, toggleUnit } = usePerfUnit(); return <button onClick={toggleUnit}>{unit}</button>; }
it("defaults pct, toggles to eur, persists", () => {
  localStorage.clear();
  render(<PerfUnitProvider><H/></PerfUnitProvider>);
  expect(screen.getByRole("button").textContent).toBe("pct");
  fireEvent.click(screen.getByRole("button"));
  expect(localStorage.getItem("scrat.perf.unit")).toBe("eur");
});
```

- [ ] **Step 2:** `node_modules/.bin/vitest run PerfUnit AccountRow` → FAIL.

- [ ] **Step 3: Implement** `PerfUnitContext.tsx` (mirror `src/PrivacyContext.tsx` — read it):
```tsx
import { createContext, useContext, useState, type ReactNode } from "react";
type Unit = "pct" | "eur";
const KEY = "scrat.perf.unit";
const Ctx = createContext<{ unit: Unit; toggleUnit: () => void }>({ unit: "pct", toggleUnit: () => {} });
export function PerfUnitProvider({ children }: { children: ReactNode }) {
  const [unit, setUnit] = useState<Unit>(() => {
    try { return localStorage.getItem(KEY) === "eur" ? "eur" : "pct"; } catch { return "pct"; }
  });
  const toggleUnit = () => setUnit((u) => { const n = u === "pct" ? "eur" : "pct"; try { localStorage.setItem(KEY, n); } catch { /* */ } return n; });
  return <Ctx.Provider value={{ unit, toggleUnit }}>{children}</Ctx.Provider>;
}
export function usePerfUnit() { return useContext(Ctx); }
```
Wrap the app tree with `<PerfUnitProvider>` (next to where `PrivacyProvider` wraps in `App.tsx`/`main.tsx`).
- `AccountRow.tsx`: replace the `perfPct` prop usage in perf mode. New props: `gainEur: number`, `lifetimeVersed: number` (keep `perfPct` if convenient, but the row must render via `usePerfUnit()` + `formatPerf(gainEur, lifetimeVersed, unit, money, currency)`). Make the perf span clickable → `onClick={(e)=>{e.stopPropagation(); toggleUnit();}}` (stopPropagation so it doesn't navigate to detail), with `cursor:pointer`/`title="Cliquer pour basculer % / €"`. Update `AccountRow.test.tsx` + `AccountRowGroup` row data accordingly (rows now carry `gainEur`/`lifetimeVersed`; `buildAccountRows` already provides `gainEur` from T2 — also expose `lifetimeVersed`). Adjust `AccountRowData`/`buildAccountRows` to include `lifetimeVersed`.

- [ ] **Step 4:** `node_modules/.bin/vitest run && node_modules/.bin/tsc --noEmit` → PASS. **Step 5: Commit** `git commit -am "feat: global perf unit context + clickable perf in account rows"`.

---

### Task 4: Sidebar + routes restructure

**Files:** `src/components/Sidebar.tsx`, `src/App.tsx`; tests.

- [ ] **Step 1: Write failing test** — Sidebar renders entries: Dashboard, Actions & Fonds, Livrets, Immobilier, Badges (and NOT "Comptes"/"Portfolio"). (Render Sidebar in a MemoryRouter with required props/mock.)

- [ ] **Step 2:** run → FAIL.

- [ ] **Step 3: Implement.**
  - `Sidebar.tsx` NAV_ITEMS → `{to:"/",label:"Dashboard",icon:"◆",end:true}`, `{to:"/investissements",label:"Actions & Fonds",icon:"≡"}`, `{to:"/livrets",label:"Livrets",icon:"▣"}`, `{to:"/immobilier",label:"Immobilier",icon:"⌂"}`, `{to:"/badges",label:"Badges",icon:"★"}`. Remove Comptes/Portfolio entries (and the `accountsCount` badge on Comptes — drop or move to Actions, your call; simplest: drop).
  - `App.tsx`: add routes `/investissements` → `InvestissementsPage`, `/livrets` → `LivretsPage`; rename `/patrimoine` → `/immobilier` → `ImmobilierPage`; remove `/comptes` and `/portfolio` routes; keep `/comptes/:accountId` → `ComptesDetailPage`. (InvestissementsPage/LivretsPage created in T5, ImmobilierPage in T6 — to keep this task green, you may temporarily point the new routes at a tiny placeholder OR implement T4 AFTER T5/T6; if you reorder, do T5+T6 first then T4. Recommended: implement T5 and T6 BEFORE wiring routes here, then this task is just Sidebar + App routing. Note the order you chose.)

- [ ] **Step 4:** build + tests green. **Step 5: Commit** `git commit -am "feat: sidebar + routes for IA sections"`.

---

### Task 5: InvestissementsPage + LivretsPage

**Files:** Create `src/pages/InvestissementsPage.tsx` + `.css`, `src/pages/LivretsPage.tsx` + `.css`; tests.

- [ ] **Step 1: Write failing tests** — each page lists only its section's accounts (via `sidebarSection`), shows a `MetricToggle`, excludes the other section's accounts. Mock `useAppData` (mirror DashboardPage.test).

- [ ] **Step 2:** run → FAIL.

- [ ] **Step 3: Implement.** Both pages: `const rows = buildAccountRows(accounts.filter(a => sidebarSection(a.envelope_type) === SECTION), perAccount, snapshots, ownerName)`; render `<MetricToggle>` + `groupRowsByCategory(rows).map(g => <AccountRowGroup .../>)` (or a flat list — grouping is fine). InvestissementsPage defaults the toggle view to perf-emphasis (still respects the shared `useMetricMode`); LivretsPage to progression. Empty state: "Aucun compte dans cette section" + add CTA. Account row click → `/comptes/:id` (already wired in AccountRow). Reuse `useMoney`, `useAppData` (accounts, projection, snapshots, profiles, currentProfile).

- [ ] **Step 4:** tests + tsc green. **Step 5: Commit** `git commit -am "feat: Actions & Fonds and Livrets section pages"`.

---

### Task 6: Rename PatrimoinePage → ImmobilierPage + strip non-real-estate

**Files:** rename `src/pages/PatrimoinePage.tsx` → `ImmobilierPage.tsx` (+ CSS), update its test; `App.tsx` import.

- [ ] **Step 1: Write/adjust failing test** — `ImmobilierPage` shows properties/biens + NetWorthCard, and does NOT show the FoyerPanel/économie d'impôt nor the objectif long-terme / yearly checkpoints (those move to the dashboard in T7).

- [ ] **Step 2:** run → FAIL.

- [ ] **Step 3: Implement.** Rename the file/component to `ImmobilierPage`. Remove the FoyerPanel/fiscal section + HouseholdModal mounts + the objectif long-terme (UltimateTargetCard) + YearlyCheckpoints blocks (the fiscal goes to ComptesDetailPage in T8; objectif/jalons go to the dashboard in T7 — so just delete them here). Keep: properties grid, NetWorthCard, any real-estate content. Update the page header label to « Immobilier ». Update its CSS class names if desired (`patrimoine-*` → `immobilier-*`) or leave (low priority).

- [ ] **Step 4:** tests + tsc green. **Step 5: Commit** `git commit -am "feat: rename Patrimoine page to Immobilier, strip fiscal/objective"`.

---

### Task 7: Dashboard rework — overview (perf KPI, objective/checkpoints, section répartition)

**Files:** `src/pages/DashboardPage.tsx` + `.css`, `src/components/Hero.tsx`; test.

- [ ] **Step 1: Write failing test** (extend DashboardPage.test): the dashboard shows the "Patrimoine net" hero with a perf KPI; shows the objectif long-terme + jalons; shows a section-répartition (Actions & Fonds / Livrets / Immobilier) that is clickable (links/navigations); and does NOT render individual account rows anymore (the per-account list moved to sections) — e.g. `queryByText("Sécurisé")` category group is absent.

- [ ] **Step 2:** run → FAIL.

- [ ] **Step 3: Implement.**
  - **Hero**: rename label to « Patrimoine net ». Add a perf KPI block: `perfText` computed from the investment accounts' aggregate gain/versed, rendered via `usePerfUnit()` + `formatPerf`, the block clickable to `toggleUnit()`. Keep the annual progression KPI. Make the perf KPI optional like objectiveLabel (only when there are investment accounts).
  - **DashboardPage**: keep the area chart + period tabs; **re-add** the objectif long-terme + jalons (bring back `computeUltimateMonthlyGrowth`/`computeYearlyCheckpoints` + UltimateTargetCard or the objectif block + `<YearlyCheckpoints>`); **remove** the per-account `AccountRowGroup` list + `MetricToggle` (those live in sections now); compute investment aggregate gain/versed for the hero perf; **replace the per-category répartition with a per-section répartition**: Actions & Fonds / Livrets / Immobilier subtotals (Actions+Livrets from accounts via `sidebarSection`; Immobilier from `netWorth.total_equity`/properties), each segment/row clickable → `navigate("/investissements"|"/livrets"|"/immobilier")`. Keep EnvelopeTypingBanner.
  - Wire perf unit + privacy via context/hooks.

- [ ] **Step 4:** `node_modules/.bin/vitest run && node_modules/.bin/tsc --noEmit` → PASS (full suite). **Step 5: Commit** `git commit -am "feat: dashboard overview — perf KPI, objective, section répartition"`.

---

### Task 8: ComptesDetailPage — fiscal PER + positions/perf for investment accounts

**Files:** `src/pages/ComptesDetailPage.tsx` + `.css`; test.

- [ ] **Step 1: Write failing tests** — for a PER account, the detail page renders the FoyerPanel (économie d'impôt); for a livret it does NOT; for an investment account holding positions, the detail page lists the positions with per-line value/gain and a total perf (read how `portfolios[account.id]` / `PortfolioLine` is shaped from `types.ts` + the old PortfolioPage). Mock `useAppData` accordingly (extend with `households, taxSavings, ceilingStatus, profiles, portfolios`).

- [ ] **Step 2:** run → FAIL.

- [ ] **Step 3: Implement.** In `ComptesDetailPage.tsx`:
  - **Fiscal PER**: when `account.envelope_type === "per"`, render `<FoyerPanel household={hh} saving={taxSavings.find(...)} ceiling={ceilingStatus.find(...)} profiles currency />` for the household containing `currentProfile` (mirror how PatrimoinePage/dashboard did it pre-move). Import FoyerPanel. Gate any edit affordance on isTauri as before.
  - **Positions/perf** (for `sidebarSection(account.envelope_type) === "investissements"`): render the account's portfolio from `portfolios[account.id]` (a `Portfolio` with `lines: PortfolioLine[]`, `total_value`, `total_gain`, `total_gain_pct`) — a list of positions (ticker, shares, market value, unrealized gain) + a total, reusing the markup the deleted AccountCard/old PortfolioPage used (recover it from git: `git show <pre-A-deletion>:src/components/AccountCard.tsx` for the `account-portfolio` block, or `PortfolioPage.tsx`). Position ADD/EDIT still happens via the global TabbedForm modal (unchanged) — this task just DISPLAYS positions on the detail page. The perf figures respect `usePerfUnit` where a perf is shown.
  - Keep the existing maturity line (V2c) and balance/chart/entries sections.

- [ ] **Step 4:** tests + tsc green (full suite). **Step 5: Commit** `git commit -am "feat: PER fiscal panel + positions on account detail page"`.

---

### Task 9: Cleanup + manual verification

- [ ] **Step 1: Remove orphans.** `grep -rn "ComptesPage\|PortfolioPage" src/` — if no longer routed/imported (only their own files/tests), delete `ComptesPage.tsx`/`.css`/test and `PortfolioPage.tsx`/`.css`/test. Confirm `MonthlyChart` is still used (ComptesPage used it — if now orphaned, decide keep/remove). Remove dead CSS/imports flagged by `tsc` (`noUnusedLocals`).

- [ ] **Step 2: Full suites + build.**
```bash
cd src-tauri && cargo test && cd .. && node_modules/.bin/vitest run && node_modules/.bin/tsc --noEmit && node_modules/.bin/vite build 2>&1 | tail -3
```
All green, build OK.

- [ ] **Step 3: ⚠️ ACTION RÉGIS — manual pass on real data (dev app).** Walk the new sidebar: Dashboard (Patrimoine net + perf KPI; click perf → % ⇄ € flips everywhere incl. in sections; objectif/jalons present; section répartition clickable), Actions & Fonds (investment accounts + perf + positions on a detail), Livrets, Immobilier (properties only, no fiscal/objective), and a PER detail page (économie d'impôt FoyerPanel present). Note nits.

- [ ] **Step 4: Commit polish** `git commit -am "chore: phase 2 IA polish after visual pass"`.

---

## Self-review notes

- **Spec coverage:** perf KPI (T7) + global %/€ toggle (T3) ; "Patrimoine net" rename (T7) ; sidebar by nature + routes (T4) ; perf tracking via positions on detail (T8) ; perf = investment accounts only (T2 gain helpers + T7 aggregate) ; fiscal PER on the PER card (T8) ; Patrimoine→Immobilier strip (T6) ; CTO/PEL types (T1/T2) ; objectif/jalons relocated to dashboard (T7) ; "other"→livrets (T2 sidebarSection). Dashboard de-mixed (no account list — T7).
- **Build order note:** implement T5 + T6 (pages) before T4 (route wiring) so routes point at real pages; or stub then fill. Stated in T4.
- **Type/name consistency:** `sidebarSection` (T2) used by T5/T7 ; `usePerfUnit`/`PerfUnitProvider`/`scrat.perf.unit` (T3) used by AccountRow/T7 ; `formatPerf`/`gainEur`/`lifetimeVersed` on `AccountRowData` (T2/T3) ; `Cto`/`Pel` spelled identically Rust/JSON/TS.
- **Recovering deleted markup (T8):** the positions block + AccountCard portfolio details were deleted in phase A; recover from git history (`git show`/`git log -- src/components/AccountCard.tsx`) rather than rewriting from scratch.
- **Out of scope (per spec):** period-aware perf (sub-project B), Settings page, onboarding.
