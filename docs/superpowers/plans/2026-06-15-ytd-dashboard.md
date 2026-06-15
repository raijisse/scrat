# YTD Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show, under the dashboard hero's perf line, a discreet labelled "Cette année" line: savings YTD (net contributions since Jan 1, all accounts) + investment perf YTD.

**Architecture:** Perf YTD is a new `ytd` key on the backend `PeriodPerf` (computed by the same per-window logic as m1/m3/y1, over [Jan 1, today]) — no fragile frontend re-derivation. Savings YTD is a trivial frontend sum of `entries.contribution` for the current calendar year. The Hero renders both as one labelled line.

**Tech Stack:** Tauri 2 (Rust), React 19 + TS, vitest + cargo test.

---

## File structure

- `src-tauri/src/history.rs` (modify) — `PeriodPerf.ytd` field + compute it in `compute_history` + `lifetime_only_perf` + a Rust test.
- `src/types.ts` (modify) — `PeriodPerf.ytd`.
- `src/components/Hero.tsx` + `.css` (modify) — `ytdSavings`/`ytdPerf` props + the `.hero-ytd` line.
- `src/pages/DashboardPage.tsx` (modify) — compute `ytdSavings`, pass props.
- `src/pages/__tests__/DashboardPage.test.tsx` (modify) — fixture `ytd` + entries + assertions.

---

## Task 1: Backend `PeriodPerf.ytd`

**Files:** Modify `src-tauri/src/history.rs` (struct, `window_perf`, `compute_history`'s `PeriodPerf` build, `lifetime_only_perf`, + a test).

- [ ] **Step 1: Write the failing test** — append inside the `#[cfg(test)] mod tests` block of `src-tauri/src/history.rs` (mirror the existing `period_perf_subtracts_window_contributions` test's setup — read it first to reuse the same fixture builders):

```rust
    #[test]
    fn period_perf_exposes_ytd_window() {
        // Reuse the same data shape as period_perf_subtracts_window_contributions:
        // an investment account with a month-end anchor earlier this year and a
        // live value today, plus a contribution during the year. YTD must be a
        // Some(PerfStat) with the same shape as the month windows.
        let (data, prices, pv, today) = ytd_fixture();
        let (_pts, perf, _ah) = compute_history(&data, &prices, &pv, today);
        assert!(perf.ytd.is_some(), "ytd should be computed when there is investment history");
        let ytd = perf.ytd.unwrap();
        // gain = V_end − V_start(Jan 1, clamped to data start) − versements(window)
        assert!(ytd.gain_eur.is_finite());
        // No investment accounts → ytd is None (parallels y1).
        let (d2, p2, pv2, t2) = no_invest_fixture();
        let (_a, perf2, _b) = compute_history(&d2, &p2, &pv2, t2);
        assert!(perf2.ytd.is_none());
    }
```

Add two small fixture helpers next to the test (or inline the data like the neighbouring tests do — READ `period_perf_subtracts_window_contributions` and `livret_accounts_are_in_total_but_not_in_perf` and copy their exact construction style; name the helpers `ytd_fixture()` returning `(AppData, PriceHistory, HashMap<String,f64>, NaiveDate)` with `today` in the current year and an anchor/entry earlier in the same year, and `no_invest_fixture()` with only a livret). If inlining is simpler given the existing tests' style, inline instead of helpers — match the file's conventions.

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test period_perf_exposes_ytd_window`
Expected: FAIL — `perf.ytd` field does not exist (compile error).

- [ ] **Step 3: Add the struct field** — in `src-tauri/src/history.rs`, the `PeriodPerf` struct (around line 226):

```rust
#[derive(Debug, Clone, Serialize, Default)]
pub struct PeriodPerf {
    pub m1: Option<PerfStat>,
    pub m3: Option<PerfStat>,
    pub y1: Option<PerfStat>,
    pub ytd: Option<PerfStat>,
    pub all: Option<PerfStat>,
}
```

- [ ] **Step 4: Generalize `window_perf` to take a start date + compute `ytd`** — in `compute_history`:

Change the closure signature from `|months: u32|` to `|raw_start: NaiveDate|` and remove its internal `checked_sub_months` line. Replace:
```rust
    let window_perf = |months: u32| -> Option<PerfStat> {
        let raw_start = today.checked_sub_months(Months::new(months))?;
        let w_start = raw_start.max(start); // clamp: window can't predate the data
```
with:
```rust
    let window_perf = |raw_start: NaiveDate| -> Option<PerfStat> {
        let w_start = raw_start.max(start); // clamp: window can't predate the data
```
(the rest of the closure body is unchanged.)

Then replace the `PeriodPerf { … }` construction:
```rust
    let perf = PeriodPerf {
        m1: has_investments.then(|| window_perf(1)).flatten(),
        m3: has_investments.then(|| window_perf(3)).flatten(),
        y1: has_investments.then(|| window_perf(12)).flatten(),
        all: lifetime.all,
    };
```
with (compute each cutoff date at the call site; borrow `window_perf` so it can be reused):
```rust
    let perf = PeriodPerf {
        m1: has_investments.then(|| today.checked_sub_months(Months::new(1)).and_then(|d| window_perf(d))).flatten(),
        m3: has_investments.then(|| today.checked_sub_months(Months::new(3)).and_then(|d| window_perf(d))).flatten(),
        y1: has_investments.then(|| today.checked_sub_months(Months::new(12)).and_then(|d| window_perf(d))).flatten(),
        ytd: has_investments.then(|| NaiveDate::from_ymd_opt(today.year(), 1, 1).and_then(|d| window_perf(d))).flatten(),
        all: lifetime.all,
    };
```
(`today.year()` needs the `Datelike` trait, already in scope — `month_end` uses `.year()`/`.month()`. `Months`, `NaiveDate` already imported.)

- [ ] **Step 5: Add `ytd: None` to `lifetime_only_perf`** — in `src-tauri/src/history.rs`, its final return:
```rust
    PeriodPerf { m1: None, m3: None, y1: None, ytd: None, all }
```

- [ ] **Step 6: Run the test + full cargo**

Run: `cd src-tauri && cargo test`
Expected: all green incl. `period_perf_exposes_ytd_window`. (The existing `period_perf_*` tests still pass — the closure refactor is behaviour-preserving for m1/m3/y1.)

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/history.rs
git commit -m "feat: PeriodPerf.ytd — investment perf since Jan 1 (same window logic as m1/m3/y1)"
```
(Commit ONLY `history.rs` via explicit `git add` — the tree has unrelated icon files from a parallel session that must NOT be committed.)

---

## Task 2: TS type + Hero YTD line + DashboardPage wiring

**Files:** Modify `src/types.ts`, `src/components/Hero.tsx`, `src/components/Hero.css`, `src/pages/DashboardPage.tsx`, `src/pages/__tests__/DashboardPage.test.tsx`.

- [ ] **Step 1: Write the failing tests** — in `src/pages/__tests__/DashboardPage.test.tsx`:

First extend the fixture (READ the file): add `ytd` to `baseAppData.periodPerf` and give `baseAppData` some entries spanning two calendar years. Add near the top (using the current year so the YTD filter `date >= ${year}-01-01` catches the right ones):
```tsx
const YEAR = new Date().getFullYear();
```
In `baseAppData`, set:
```tsx
  entries: [
    { id: "y1", account_id: "pea-1", date: `${YEAR}-03-15`, contribution: 8400, balance: 9000 },
    { id: "y0", account_id: "pea-1", date: `${YEAR - 1}-11-01`, contribution: 500, balance: 600 },
  ],
```
and add to `periodPerf`:
```tsx
    ytd: { gain_eur: 1250, gain_pct: 3.2 },
```
Then add the tests inside `describe("DashboardPage", …)`:
```tsx
  it("shows a 'Cette année' line with savings YTD (Σ contributions this year) and perf YTD", () => {
    renderDashboard();
    // only the YEAR-03-15 entry (8400) is this year; YEAR-1 entry excluded
    expect(screen.getByText(/Cette année/i)).toBeInTheDocument();
    expect(screen.getByText(/\+8\s*400/)).toBeInTheDocument();   // épargné
    expect(screen.getByText(/\+3,2\s*%/)).toBeInTheDocument();   // perf YTD
  });

  it("shows savings-only on the 'Cette année' line when perf YTD is null", () => {
    mockAppData = {
      ...baseAppData,
      periodPerf: { ...baseAppData.periodPerf, ytd: null },
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.getByText(/Cette année/i)).toBeInTheDocument();
    expect(screen.getByText(/\+8\s*400/)).toBeInTheDocument();
  });

  it("hides the 'Cette année' line when there are no contributions this year and no perf YTD", () => {
    mockAppData = {
      ...baseAppData,
      entries: [],
      periodPerf: { ...baseAppData.periodPerf, ytd: null },
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.queryByText(/Cette année/i)).toBeNull();
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/DashboardPage.test.tsx`
Expected: FAIL — no "Cette année" line; and a TS error on `ytd` in the fixture until the type is added.

- [ ] **Step 3: Add `ytd` to the TS type** — in `src/types.ts`, the `PeriodPerf` interface:
```ts
export interface PeriodPerf {
  m1: PerfStat | null;
  m3: PerfStat | null;
  y1: PerfStat | null;
  ytd: PerfStat | null;
  all: PerfStat | null;
}
```

- [ ] **Step 4: Add the YTD line to `Hero.tsx`** — add the two props to the interface:
```tsx
  perf?: PerfStat | null;
  perfLabel?: string;
  /** Year-to-date: net savings (€, all accounts) + investment perf (PerfStat). */
  ytdSavings?: number;
  ytdPerf?: PerfStat | null;
  chart?: ReactNode;
```
Add them to the destructure (after `perfLabel`):
```tsx
  perf,
  perfLabel,
  ytdSavings,
  ytdPerf,
  chart,
```
Inside `hero-primary`, right after the `{perf && (<div className="hero-sub">…</div>)}` block (still inside the `hero-primary` div), add:
```tsx
          {(() => {
            const hasSavings = ytdSavings != null && ytdSavings !== 0;
            const hasPerf = !!ytdPerf;
            if (!hasSavings && !hasPerf) return null;
            return (
              <div className="hero-ytd">
                Cette année :{" "}
                {hasSavings && (
                  <span className={ytdSavings! >= 0 ? "positive" : "negative"}>
                    {ytdSavings! >= 0 ? "+" : ""}{money(ytdSavings!, currency)} épargnés
                  </span>
                )}
                {hasSavings && hasPerf ? " · " : ""}
                {hasPerf && (
                  <span className={ytdPerf!.gain_eur >= 0 ? "positive" : "negative"}>
                    {ytdPerf!.gain_pct != null
                      ? `${ytdPerf!.gain_pct >= 0 ? "+" : ""}${ytdPerf!.gain_pct.toFixed(1).replace(".", ",")} %`
                      : `${ytdPerf!.gain_eur >= 0 ? "+" : ""}${money(ytdPerf!.gain_eur, currency)}`} de perf
                  </span>
                )}
              </div>
            );
          })()}
```

- [ ] **Step 5: Style the line** — append to `src/components/Hero.css`:
```css
.hero-ytd { font-size: 11px; color: var(--text-secondary); margin-top: 2px; }
.hero-ytd .positive { color: var(--green); }
.hero-ytd .negative { color: var(--red); }
```

- [ ] **Step 6: Wire `DashboardPage.tsx`** — add `entries` to the `useAppData()` destructure (alongside the others). Compute YTD savings after the existing `perf` line:
```tsx
  // ── YTD savings (net contributions this calendar year, all accounts) ─────────
  const ytdStart = `${new Date().getFullYear()}-01-01`;
  const ytdSavings = entries
    .filter((e) => e.date >= ytdStart)
    .reduce((sum, e) => sum + e.contribution, 0);
```
Pass to `<Hero …>` (next to `perf`):
```tsx
        perf={perf}
        perfLabel={periodDeltaLabel(period, chartData)}
        ytdSavings={ytdSavings}
        ytdPerf={periodPerf?.ytd ?? null}
```

- [ ] **Step 7: Run tests + build**

Run: `npx vitest run src/pages/__tests__/DashboardPage.test.tsx` (the 3 new pass) ; `npx vitest run` (full suite green) ; `npm run build` (clean).

- [ ] **Step 8: Commit**

```bash
git add src/types.ts src/components/Hero.tsx src/components/Hero.css src/pages/DashboardPage.tsx src/pages/__tests__/DashboardPage.test.tsx
git commit -m "feat: dashboard 'Cette année' line — savings YTD + investment perf YTD"
```
(Commit ONLY these 5 files via explicit `git add` — never `-A` (parallel-session icon files must stay uncommitted).)

---

## Task 3: Verify + merge

- [ ] **Step 1: Full verification**

Run: `cd src-tauri && cargo test` (green) ; `cd .. && npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 2: Final review** — focus: `PeriodPerf.ytd` computed via the same window logic (m1/m3/y1 unchanged — the closure refactor is behaviour-preserving), None without investment; savings YTD = Σ contributions of the current calendar year (net, all accounts, last-year entries excluded); the "Cette année" line is labelled (€ épargnés · % de perf), savings-only when ytdPerf null, hidden when nothing; NO icon/png/svg files in any commit.

- [ ] **Step 3: Merge to local main**

```bash
git checkout main
git merge --no-ff feature/ytd-dashboard -m "Merge YTD dashboard (savings + investment perf this year)"
git branch -d feature/ytd-dashboard
```

---

## Self-review notes

- **Spec coverage:** Volet 1 backend ytd → Task 1. Volet 2 savings YTD frontend → Task 2 (DashboardPage). Volet 3 hero line → Task 2 (Hero). Tests in Tasks 1 & 2.
- **window_perf refactor:** signature changes from `months: u32` to `raw_start: NaiveDate`; the month cutoffs move to the call sites via `checked_sub_months(...).and_then(|d| window_perf(d))`. The inner `|d| window_perf(d)` borrows the `Fn` closure so it stays reusable across m1/m3/y1/ytd. Behaviour for m1/m3/y1 is identical (same dates, same clamp). The existing `period_perf_*` tests guard this.
- **Type consistency:** `ytd: Option<PerfStat>` (Rust) ↔ `ytd: PerfStat | null` (TS). Hero props `ytdSavings?: number` + `ytdPerf?: PerfStat | null`; DashboardPage passes `periodPerf?.ytd ?? null` + the computed `ytdSavings`.
- **Edge:** savings-only line when no investment perf; hidden when savings 0 AND no perf. `gain_pct` null fallback → show €. Labels ("épargnés"/"de perf") disambiguate the two different quantities from the main perf line.
