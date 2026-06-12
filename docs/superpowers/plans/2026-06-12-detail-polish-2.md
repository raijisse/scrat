# Detail Polish 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-account daily history surfaced as a background chart on the detail page, section-palette bullets, objective wording/визuals, PER zero-state fix, refined simulator.

**Architecture:** `compute_history` already values every account daily — capture those values per account (from each account's grounded date) into `DashboardData.account_history`. Frontend renders it with the existing `NetWorthAreaChart` background variant on the detail page header. Everything else is targeted TS/CSS.

**Spec:** `docs/superpowers/specs/2026-06-12-detail-polish-2-design.md`
**Conventions:** branch `feature/detail-polish-2`; commit per task with the Claude trailer; suites: `cd src-tauri && cargo test`, `npx vitest run`, `npm run build`.

---

### Task 1: `account_history` (Rust)

**Files:** `src-tauri/src/history.rs`, `src-tauri/src/commands/mod.rs`, `src-tauri/src/web_server.rs`

- [ ] Test first (history.rs tests module, helpers exist):

```rust
    #[test]
    fn account_history_starts_at_each_accounts_grounded_date() {
        let mut data = invest_data(); // pea, initial 1000
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-05-01"),
            contribution: 0.0, balance: 1_000.0, deductible: false,
        });
        data.accounts.push(crate::storage::Account {
            id: "cto".into(), label: "CTO".into(), initial_balance: 0.0, target: 0.0,
            color: "#fff".into(), target_history: HashMap::new(), total_deposits: None,
            envelope_type: crate::storage::EnvelopeType::Cto, opening_date: None,
            needs_typing: false, legacy_category: None,
        });
        data.entries.push(crate::storage::Entry {
            id: "e2".into(), account_id: "cto".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 5_000.0, deductible: false,
        });
        let (out, _, accounts_hist) = compute_history_with_accounts(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-12"));
        let _ = out;
        let pea = accounts_hist.get("pea").unwrap();
        let cto = accounts_hist.get("cto").unwrap();
        assert_eq!(pea.first().unwrap().date, d("2026-05-01"));
        assert_eq!(cto.first().unwrap().date, d("2026-06-01")); // nothing before grounding
        assert!((cto.first().unwrap().total - 5_000.0).abs() < 1e-9);
    }
```

  DESIGN NOTE on the API: rather than a new `compute_history_with_accounts` wrapper, you MAY
  change `compute_history` to return a 3-tuple `(Vec<DailyPoint>, PeriodPerf, HashMap<String, Vec<DailyPoint>>)`
  directly and update the two call sites + existing tests' destructuring (mechanical `let (points, perf, _)`).
  Pick whichever keeps the diff smallest; the test above adapts to your choice.

- [ ] Implement: inside the daily loop, when an account is at/after its grounded date, push
  `DailyPoint { date, total: value }` into a per-account vec (skip pre-grounded days entirely;
  undatable accounts (grounded None) DO get their flat value — they're real, just static).
- [ ] Wire `pub account_history: HashMap<String, Vec<crate::history::DailyPoint>>` into
  `DashboardData` + both `get_all_data`s.
- [ ] `cargo test` all green; commit `feat: per-account daily history in DashboardData`.

### Task 2: Detail page mini-hero chart (TS)

**Files:** `src/types.ts`, `src/AppDataContext.tsx`, `src/pages/ComptesDetailPage.tsx` (+CSS), tests

- [ ] types: `DashboardData.account_history: Record<string, DailyPoint[]>`; context exposes
  `accountHistory` (default `{}`).
- [ ] ComptesDetailPage: replace the `Sparkline` block (`.compte-detail-chart`, ~line 152-156)
  with a header card that mirrors the dashboard hero in miniature: a relative container around
  the existing header+summary (title, solde, objectif, reste à faire) with
  `<NetWorthAreaChart data={accountChartPoints} currency={currency} background />` as an
  absolute bottom layer (top fade mask, ~55-60% height, min-height ~180px), KPIs overlaid
  (`pointer-events: none` on the text layer so the tooltip works — mirror Hero.css patterns).
  `accountChartPoints = buildChartPoints(accountHistory[account.id] ?? [])`; render the chart
  layer only when ≥ 2 points. Remove the `Sparkline` import if now unused.
- [ ] Tests: account with history shows the chart layer; account without keeps plain header;
  existing detail tests adapted (fixture gains `accountHistory`).
- [ ] vitest + build green; commit `feat: account daily curve as detail header background`.

### Task 3: Bullets + objective wording/visuals (TS/CSS)

**Files:** `src/components/AccountRow.tsx`, `src/pages/ComptesDetailPage.tsx` (+CSS), tests

- [ ] `AccountRow`: dot color = `sidebarSection(account.envelope_type) === "investissements" ? "var(--section-invest)" : "var(--section-livrets)"` (replaces `themeColor(account.color)` for the dot ONLY — perf/gauge untouched). Same for the detail header `.account-dot`.
- [ ] Detail summary: label « À faire » → « Reste à faire » ; when `aFaire <= 0`, « objectif atteint » gets a violet class (`.cd-done { color: var(--violet); }`).
- [ ] `.compte-detail-progress`: drop `max-width: 360px` (full width).
- [ ] Update tests referencing « À faire »; vitest + build green; commit `feat: section-palette bullets, reste à faire wording, full-width objective bar`.

### Task 4: PER zero-state (TS)

**Files:** `src/components/FoyerPanel.tsx` (+CSS), tests

- [ ] When `saving.total_deductible === 0`, replace the `− 0 €` line + `via 0 € versés…` sub
  with a single muted hint: « Aucun versement déductible enregistré cette année — coche
  “déductible” en saisissant tes versements PER. » (keep the ceiling + simulator blocks).
- [ ] Test: zero-state renders the hint and no « − 0 € »; non-zero unchanged.
- [ ] Commit `fix: helpful zero-state for PER tax panel`.

NOTE: the user's real data fix (flip the legacy +200 PER entry to deductible) is done OUTSIDE
this plan by the orchestrator (data.json edit with backup), not in code.

### Task 5: Simulator refinement (CSS + light TSX)

**Files:** `src/components/FoyerPanel.tsx`, its CSS

- [ ] `.foyer-sim`: separator line on top (1px var(--border)) instead of any boxed look; label
  bumped (13px → 14px, `color: var(--text-primary)`, the amount in violet bold); slider
  `accent-color: var(--violet)`; result line `→ + X € d'économie` in a violet-tinted pill
  (subtle background `color-mix` or rgba violet 12%, radius 6px, padding 2px 8px); spacing
  normalized (12px gaps). Keep restrained — no new borders/cards.
- [ ] Visual-structure test only if cheap (class presence); vitest + build green.
- [ ] Commit `style: clearer, cleaner PER simulator`.

### Task 6: Verify + merge

- [ ] Full suites + build; final integration review (small batch — focus: account_history payload size sanity, grounded coherence with task 1 of the previous batch, no Sparkline orphan); merge into main checking the log; delete branch.

## Self-review notes
- Spec §1→T3, §2→T1+T2, §3-5→T3, §6→T4 (+orchestrator data fix), §7→T5.
- account_history reuses the loop's per-account `value` — no second valuation pass.
