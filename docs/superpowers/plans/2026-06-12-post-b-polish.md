# Post-B Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the fabricated-past perf bug (grounded history) and apply Régis's 6 visual feedback items from the first real-data session.

**Architecture:** Rust-side: `history.rs` gains per-account `grounded_from` gating (no invented values; accounts contribute 0 before their first real observation; tracking-entry counts as versement in windows). Frontend: hero chart becomes the full-bleed background of the main panel with a data-fitted Y domain and « depuis le … » labels when history < period; violet monochrome section palette; PEE regrouped as market; account detail page regains the objective progress bar, pencil-only edit, expanded+rich positions table, and the orphaned geo components (GeoDonut/GeoMap/GeoZoneEditor) per account.

**Tech Stack:** Rust (chrono/serde), React 19 TS, recharts, vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-06-12-post-b-polish-design.md`
**Conventions:** branch `feature/post-b-polish` from main; commit per task; Rust tests `cd src-tauri && cargo test`; TS `npx vitest run`; build `npm run build`. Commits in English ending with the Claude trailer.

---

### Task 0: Branch

- [ ] `cd ~/Documents/perso/scrat && git checkout -b feature/post-b-polish`

---

### Task 1: Grounded history (perf bug fix) — Rust

**Files:**
- Modify: `src-tauri/src/history.rs` (+ tests)

**Step 1 — failing test reproducing Régis's bug shape** (tests module; helpers `d`, `pos`, `invest_data`/`base_data`, `prices_with` exist):

```rust
    #[test]
    fn perf_windows_ignore_the_fabricated_pre_data_past() {
        // Régis 2026-06-12 shape: initial_balance is an OLD TOTAL (12_500),
        // single recent entry shows the real cash (1_606) + contributions,
        // positions anchored from a month-end snapshot. The 1A window must
        // NOT reach into the pre-entry fabricated zone.
        let mut data = invest_data(); // one PEA account "pea", initial_balance set below
        data.accounts[0].initial_balance = 12_500.0;
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-05-30"),
            contribution: 2_250.0, balance: 1_606.0, deductible: false,
        });
        data.positions = vec![pos("BNP.PA", 100.0, vec![(d("2026-06-12"), 100.0)])];
        data.portfolio_snapshots.insert("2026-04_pea".into(), 5_300.0);
        data.portfolio_snapshots.insert("2026-05_pea".into(), 15_000.0);
        let prices = prices_with("BNP.PA", &[("2026-04-01", 50.0), ("2026-04-30", 50.0), ("2026-05-31", 50.0), ("2026-06-11", 50.0)]);
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 15_200.0);
        let today = d("2026-06-12");

        let (points, perf) = compute_history(&data, &prices, &live, today);

        // Series starts at the account's grounded date (max(first entry, first anchor) = 2026-05-30),
        // NOT at the snapshot month start (2026-04-01).
        assert_eq!(points.first().unwrap().date, d("2026-05-30"));
        // y1 window clamps to 2026-05-30: V_start = 1_606 + anchored(05-30);
        // versements in (05-30, 06-12] = 0 (the 05-30 contribution is ON the boundary).
        // gain must be small and positive-ish (live 15_200 vs anchored ~15_000-ish + flat cash),
        // definitely NOT the -10% produced by the fabricated 12_500 cash.
        let y1 = perf.y1.unwrap();
        assert!(y1.gain_pct.unwrap() > -1.0, "fabricated past leaked into the window: {:?}", y1);
    }

    #[test]
    fn account_grounded_mid_window_counts_first_value_as_versement() {
        // Two invest accounts; the second one enters tracking inside the window:
        // its first observed value must be subtracted like a versement.
        let mut data = invest_data();
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-01-01"),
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
        let today = d("2026-06-12");
        let (_, perf) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        // 1M window (since 05-12): pea flat 1_000 contributes nothing; the CTO's 5_000
        // appears mid-window but is offset as a tracking-entry versement → gain ≈ 0.
        let m1 = perf.m1.unwrap();
        assert!(m1.gain_eur.abs() < 1e-6, "tracking entry counted as gain: {:?}", m1);
    }
```

(Adapt the second test if `invest_data()` already seeds entries; ensure `pea` has NO positions in it so it stays a pure balance account.)

**Step 2 — implement.** In `history.rs`:

```rust
/// First date at which an account's value is grounded in real observations.
/// - with positions: max(first entry, first month-end anchor) — both are needed
///   (cash unknown before the first entry; position value unknown before the
///   first anchor, since pre-anchor projection uses CURRENT shares).
/// - without positions: first entry date.
/// - None = undatable (no entries, no anchors): the account contributes its
///   initial_balance flat (legacy semantics — constant, no fabricated dynamics).
fn grounded_from(account: &Account, data: &AppData, anchors: &[(NaiveDate, f64)]) -> Option<NaiveDate> {
    let first_entry = data.entries.iter().filter(|e| e.account_id == account.id).map(|e| e.date).min();
    let has_positions = data.positions.iter().any(|p| p.account_id == account.id);
    if has_positions {
        let first_anchor = anchors.first().map(|(d, _)| *d);
        match (first_entry, first_anchor) {
            (Some(e), Some(a)) => Some(e.max(a)),
            (None, Some(a)) => Some(a), // pure brokerage: cash treated as 0
            _ => None,
        }
    } else {
        first_entry
    }
}
```

In `compute_history`:
- Build `anchors` per account first, then `grounded = grounded_from(...)` into `AccountCtx`.
- Series start: `let start = contexts.iter().filter_map(|c| c.grounded).min()` — fallback to the
  existing `earliest_date(data)` if no account is grounded (preserves the empty-data path: keep
  the early return when `earliest_date` is None AND no grounded account).
- In the daily loop, per account:
  - if `ctx.grounded.map_or(false, |g| date < g)` → the account contributes **0** (both cash and invest);
  - pure-brokerage accounts (positions, no entries): cash = 0 instead of the cash_series value;
  - otherwise unchanged. Undatable accounts (grounded None, no positions/entries) keep contributing
    their flat initial_balance (cash_series already yields that).
- Window perf: add to `versements` the **first observed value** of every invest account whose
  `grounded` falls strictly inside the window (`g > w_start && g <= today`): that value is
  `invest-account value at g` = cash_series.value_at(g) (+ invest part at g) — compute it via the
  same per-date valuation used in the loop (store per-account value-at-grounded during the loop,
  or recompute). Tracking entry = external flow.
- `lifetime_only_perf` / `all`: UNCHANGED.

**Step 3 — keep existing tests green.** The Task-6 tests from sub-project B
(`history_spans_first_entry_to_today...`, `period_perf_subtracts_window_contributions`, etc.) use
accounts with entries only — their grounded date = first entry, which equals the old `start` in
those fixtures except where the fixture relied on snapshot-month starts. Update any test whose
expected series start legitimately moves to the grounded date (document each change in the commit
message). The invariant tests (`period_perf_all_matches_lifetime_formula`,
`livret_accounts_are_in_total_but_not_in_perf`, anchored/direct tests) must pass untouched.

**Step 4:** `cargo test` all green. **Step 5:** commit `fix: ground history and perf windows in real observations`.

---

### Task 2: Hero full-bleed + Y domain + « depuis le … » labels

**Files:**
- Modify: `src/components/AppShell.css` (extract content padding into CSS vars)
- Modify: `src/components/Hero.css`, `src/components/NetWorthAreaChart.tsx`
- Modify: `src/pages/DashboardPage.tsx`, `src/utils/chartSeries.ts` (+ tests)

**Steps:**

1. In `AppShell.css`, define on `.appshell-content`: `--content-pad-x: 28px; --content-pad-y: 22px;`
   and use `padding: var(--content-pad-y) var(--content-pad-x);`. In `.tauri .appshell-content`:
   `--content-pad-y: 38px;` (replace the padding-top override). Mobile media query: set the vars
   to `14px` instead of the literal padding.
2. In `Hero.css`, make `.hero-with-chart` bleed: `margin: calc(-1 * var(--content-pad-y)) calc(-1 * var(--content-pad-x)) 0; padding: var(--content-pad-y) var(--content-pad-x) 20px; border-radius: 0;`
   (remove/neutralize any card background/border so it reads as the panel background, not an inset
   card — check the existing `.hero` card styles and override them in the with-chart variant).
   Keep min-height ≥ 300px; chart layer still bottom-anchored with the top fade.
3. `NetWorthAreaChart`: add `<YAxis hide domain={["dataMin", "dataMax"]} />` in BOTH modes
   (import YAxis), with a small visual padding: use `domain={[(min: number) => min * 0.995, (max: number) => max * 1.005]}`
   (recharts accepts functions). Test: existing chart tests stay green; add one asserting the
   YAxis is hidden but present (or snapshot-free structural check).
4. « depuis le … » labels: in `chartSeries.ts`, extract the cutoff calendar arithmetic from
   `sliceByDate` into a shared `periodCutoffIso(period, today): string | null` helper (null for
   "Tout"), make `sliceByDate` use it, and add:

```ts
export function periodDeltaLabel(period: Period, points: ChartPoint[], today = new Date()): string {
  const cutoff = periodCutoffIso(period, today);
  if (cutoff == null || points.length === 0) return PERIOD_DELTA_LABEL[period];
  const first = points[0];
  if (first.date > cutoff) {
    return `depuis le ${first.label}`;
  }
  return PERIOD_DELTA_LABEL[period];
}
```

   DashboardPage uses `periodDeltaLabel(period, chartData)` instead of `PERIOD_DELTA_LABEL[period]`.
   The perf KPI keeps its value (it is computed over the same clamped window backend-side — the
   label change is what tells the user). Tests: cutoff-shorter-history → « depuis le 30 mai » style
   label; full-history → « sur 1 an ».

5. `npx vitest run` + `npm run build` green. Commit `feat: full-bleed hero chart, fitted Y domain, honest period labels`.

---

### Task 3: Violet palette + PEE = market

**Files:**
- Modify: `src/styles.css` (or wherever `--violet`/`--cyan`/`--amber` live — add section vars)
- Modify: `src/pages/DashboardPage.tsx` (SECTIONS colors)
- Modify: `src-tauri/src/storage.rs` (`category()`), check `src-tauri` tests mentioning pee/retirement
- Check: any TS test asserting « Retraite » grouping for PEE (`buildAccountRows.test`, page tests)

**Steps:**
1. Add CSS vars: `--section-invest: #B388FF; --section-livrets: #7C6FD8; --section-immo: #5347A8;`
   SECTIONS in DashboardPage.tsx → `var(--section-invest)` etc. Grep for other hardcoded uses of
   the old trio in section context (dots on rows/pages — `AccountRow`, section pages) and align.
2. `storage.rs::category()`: move `EnvelopeType::Pee` from the "retirement" arm to the "market" arm.
   Doc comment notes Régis's framing (PEE = épargne salariale investie en fonds → marché).
   Run `cargo test` — fix any test asserting pee → retirement (legitimate spec change).
   TS side: `categoryOf` in `src/utils.ts` mirrors category? CHECK — if the frontend has its own
   mapping, change it identically. Run vitest; update grouping tests.
3. Both suites + build green. Commit `feat: violet monochrome section palette, PEE grouped as market`.

---

### Task 4: Account detail — objective progress, pencil-only, rich positions

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx`, its CSS (`ComptesDetailPage.css` or equivalent)
- Tests: `src/pages/__tests__/ComptesDetailPage.test.tsx`

**Steps:**
1. **Objective progress bar**: under the summary block (`.compte-detail-summary`), add the violet
   `ProgressBar` (existing component, used by UltimateTargetCard) showing `current / account.target`
   (guard target > 0): `<ProgressBar value={(current / account.target) * 100} color="var(--violet)" />`
   with a small caption `{pct}% de l'objectif`.
2. **Pencil-only**: the `✎ enveloppe` button (line ~94) becomes `✎` (keep `title`/`aria-label`
   "Modifier l'enveloppe fiscale"). Applies to every occurrence on the page (livrets AND fonds use
   the same page).
3. **Positions**: `<details className="compte-detail-portfolio" open>` (expanded by default).
   Enrich each line: column headers row (Ligne / Parts / Poids / Valeur / +/- / Jour); show
   `line.position.label` under the ticker; add weight = market_value / portfolio.total_value as
   `xx %` + a thin horizontal bar (div with width %), violet fill; keep colored gain/day. Grid
   CSS for alignment (extend the existing `.compte-detail-portfolio-line` styles).
4. Update/extend page tests: progress bar renders with target, pencil button has no text label
   but keeps aria, details is open by default, weight column sums sensibly.
5. Suites + build green. Commit `feat: detail page — objective progress, pencil-only edit, rich positions table`.

---

### Task 5: Geographic repartition per account

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx` (+ CSS)
- Reuse: `src/components/GeoDonut.tsx`, `GeoMap.tsx`, `GeoZoneEditor.tsx`, `src/utils/geo.ts`,
  `tickerGeo.ts`, `geoOverrides.ts` (all currently orphaned — read them + their old usage in git:
  `git show 0286a59 -- src/pages/PortfolioPage.tsx` shows how they were originally composed)

**Steps:**
1. For accounts with a portfolio: add a « Répartition géographique » section under the positions
   block. Compute per-account: `computeGeoBreakdown(lines, (t) => resolveZones(t, overrides))`
   where `lines` maps the account's `portfolio.lines` to `GeoLine` ({ticker, shares, avgCost,
   marketValue} — check the exact GeoLine fields in geo.ts) and `overrides` comes from
   `loadOverrides()` (localStorage, state-managed like PortfolioPage did).
2. Render `GeoDonut` + `GeoMap` side by side (stack on narrow), `GeoZoneEditor` for the override
   modal/edit affordance — mirror the original PortfolioPage composition, scoped to the account.
3. Reactivate the orphaned geo tests if they were skipped; add one page test: account with
   positions shows the geo section; account without positions doesn't.
4. Suites + build green. Commit `feat: per-account geographic repartition (geo components remounted)`.

---

### Task 6: Full verification + merge

- [ ] `cd src-tauri && cargo test` all green; `npx vitest run` all green; `npm run build` clean.
- [ ] Final review of `main..feature/post-b-polish` (integration view).
- [ ] Merge into main; check merge output + `git log` for all task commits (detached-HEAD lesson).

## Self-review notes

- Spec §1→Task 1, §2→Task 2, §3+§4→Task 3, §5+§6→Task 4, §7→Task 5.
- Type consistency: `grounded` lives in AccountCtx (Option<NaiveDate>); periodCutoffIso shared by
  sliceByDate + periodDeltaLabel.
