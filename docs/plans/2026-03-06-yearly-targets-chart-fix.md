# Yearly Targets, Interactive Chart & Deadline Fix

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add yearly target history with new-year prompt, make the monthly chart interactive (rich tooltip + detail panel on click), and fix the hardcoded deadline in TotalCard.

**Architecture:** Extend `Account` with `target_history: HashMap<u16, f64>` to archive past targets. Add `set_yearly_targets` command that archives current targets and applies new ones. Enrich `MonthlyChart` with a custom Recharts tooltip and a click-to-expand detail panel fed by snapshots + entries. Replace hardcoded "2026-12-31" in TotalCard with dynamic year-end. Add `NewYearBanner` component shown when current year has no archived targets yet.

**Tech Stack:** Rust (serde, chrono), React 19, TypeScript, Recharts

---

## Task 1: Add `target_history` to Account (backend)

**Files:**
- Modify: `src-tauri/src/storage.rs:8-15` (Account struct)
- Modify: `src-tauri/src/storage.rs:80-98` (default_data, tests)

**Step 1: Add `target_history` field to Account**

In `storage.rs`, update the Account struct:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
    #[serde(default)]
    pub target_history: HashMap<u16, f64>,
}
```

`#[serde(default)]` ensures backward compatibility with existing data.json files.

**Step 2: Run tests to verify backward compat**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All 23+ tests pass (serde default handles missing field)

**Step 3: Commit**

```
feat: add target_history field to Account
```

---

## Task 2: Add `set_yearly_targets` command (backend)

**Files:**
- Modify: `src-tauri/src/storage.rs` (new function)
- Modify: `src-tauri/src/commands.rs` (new command)
- Modify: `src-tauri/src/lib.rs` (register command)
- Modify: `src-tauri/src/web_server.rs` (new route)

**Step 1: Write test for `set_yearly_targets` logic**

Add to `storage.rs` tests:

```rust
#[test]
fn test_set_yearly_targets_archives_old() {
    let mut data = AppData::default_data();
    // Simulate: current targets are for 2026
    let old_target = data.accounts[0].target;
    set_yearly_targets_in_memory(&mut data, 2026, &[
        ("livret-a".into(), 25000.0),
        ("per".into(), 7000.0),
        ("pee".into(), 7000.0),
        ("pea".into(), 28000.0),
    ]);
    // Old target archived under 2026
    assert_eq!(data.accounts[0].target_history.get(&2026), Some(&old_target));
    // New target applied
    assert_eq!(data.accounts[0].target, 25000.0);
}
```

**Step 2: Implement `set_yearly_targets_in_memory`**

In `storage.rs`:

```rust
pub fn set_yearly_targets_in_memory(data: &mut AppData, archive_year: u16, new_targets: &[(String, f64)]) {
    for account in &mut data.accounts {
        // Archive current target under the given year
        account.target_history.insert(archive_year, account.target);
        // Apply new target if provided
        if let Some((_, new_target)) = new_targets.iter().find(|(id, _)| *id == account.id) {
            account.target = *new_target;
        }
    }
}

pub fn set_yearly_targets(profile: &str, archive_year: u16, new_targets: &[(String, f64)]) {
    let mut data = load_data(profile);
    set_yearly_targets_in_memory(&mut data, archive_year, new_targets);
    save_data(profile, &data);
}
```

**Step 3: Run test**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_set_yearly_targets`
Expected: PASS

**Step 4: Add Tauri command in `commands.rs`**

```rust
#[derive(Debug, Clone, Deserialize)]
pub struct AccountTarget {
    pub account_id: String,
    pub target: f64,
}

#[tauri::command]
pub fn set_yearly_targets(state: State<'_, AppState>, archive_year: u16, targets: Vec<AccountTarget>) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let pairs: Vec<(String, f64)> = targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, archive_year, &pairs);
    dashboard::refresh_dashboard(&profile);
    true
}
```

**Step 5: Register in `lib.rs`**

Add `commands::set_yearly_targets` to the `generate_handler!` macro.

**Step 6: Add web server route in `web_server.rs`**

Request payload:

```rust
#[derive(Deserialize)]
struct SetYearlyTargetsPayload {
    archive_year: u16,
    targets: Vec<commands::AccountTarget>,
}
```

Handler:

```rust
async fn post_yearly_targets(
    Path(profile): Path<String>,
    Json(payload): Json<SetYearlyTargetsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let pairs: Vec<(String, f64)> = payload.targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, payload.archive_year, &pairs);
    dashboard::refresh_dashboard(&profile);
    Ok(Json(true))
}
```

Add route: `.route("/api/yearly-targets/{profile}", post(post_yearly_targets))`

**Step 7: Run all tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All pass

**Step 8: Commit**

```
feat: add set_yearly_targets command with history archival
```

---

## Task 3: Expose `target_history` and `set_yearly_targets` to frontend

**Files:**
- Modify: `src/types.ts` (Account type)
- Modify: `src/web-api.ts` (new function)
- Modify: `src/web-main.tsx` (invoke mapping)

**Step 1: Update Account type**

In `types.ts`:

```typescript
export interface Account {
  id: string;
  label: string;
  initial_balance: number;
  target: number;
  color: string;
  target_history: Record<number, number>;
}
```

**Step 2: Add web API function**

In `web-api.ts`:

```typescript
export function setYearlyTargets(
  profile: string,
  archiveYear: number,
  targets: { account_id: string; target: number }[],
): Promise<boolean> {
  return postJson(`/api/yearly-targets/${profile}`, {
    archive_year: archiveYear,
    targets,
  });
}
```

**Step 3: Add invoke mapping**

In `web-main.tsx`, add case:

```typescript
case "set_yearly_targets":
  return api.setYearlyTargets(_currentProfile, args!.archiveYear, args!.targets);
```

**Step 4: Commit**

```
feat: expose yearly targets to frontend
```

---

## Task 4: New Year Banner component

**Files:**
- Create: `src/components/NewYearBanner.tsx`
- Create: `src/components/NewYearBanner.css`
- Modify: `src/App.tsx` (integrate banner)

**Step 1: Create NewYearBanner component**

`src/components/NewYearBanner.tsx`:

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account } from "../types";
import { formatCurrency } from "../utils";
import "./NewYearBanner.css";

interface Props {
  accounts: Account[];
  previousYear: number;
  onComplete: () => void;
  currency: string;
}

export function NewYearBanner({ accounts, previousYear, onComplete, currency }: Props) {
  const [targets, setTargets] = useState<Record<string, string>>(
    Object.fromEntries(accounts.map((a) => [a.id, String(a.target)]))
  );
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const payload = accounts.map((a) => ({
      account_id: a.id,
      target: parseFloat(targets[a.id]) || a.target,
    }));
    await invoke("set_yearly_targets", {
      archiveYear: previousYear,
      targets: payload,
    });
    setSubmitting(false);
    onComplete();
  };

  return (
    <div className="new-year-banner">
      <div className="new-year-title">Nouveaux objectifs {previousYear + 1}</div>
      <div className="new-year-subtitle">
        Targets {previousYear} archivees. Definir les objectifs pour cette annee :
      </div>
      <form className="new-year-form" onSubmit={handleSubmit}>
        {accounts.map((a) => (
          <label key={a.id} className="new-year-field">
            <span className="new-year-label">{a.label}</span>
            <span className="new-year-previous">
              {previousYear}: {formatCurrency(a.target, currency)}
            </span>
            <input
              type="number"
              value={targets[a.id]}
              onChange={(e) => setTargets({ ...targets, [a.id]: e.target.value })}
              className="form-input"
              required
            />
          </label>
        ))}
        <button type="submit" className="form-submit" disabled={submitting}>
          {submitting ? "..." : "VALIDER"}
        </button>
      </form>
    </div>
  );
}
```

**Step 2: Create CSS**

`src/components/NewYearBanner.css`:

```css
.new-year-banner {
  border: 1px solid var(--violet);
  border-radius: 4px;
  background: var(--bg-card);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.new-year-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--violet);
  letter-spacing: 1px;
}

.new-year-subtitle {
  font-size: 11px;
  color: var(--text-secondary);
}

.new-year-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.new-year-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.new-year-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  min-width: 80px;
}

.new-year-previous {
  font-size: 10px;
  color: var(--text-secondary);
  min-width: 100px;
}
```

**Step 3: Integrate in App.tsx**

Detection logic: if the current year > the max year found in any account's `target_history` AND `target_history` does not contain the previous year, show the banner.

In `App.tsx`, after `loadData`:

```tsx
const currentYear = new Date().getFullYear();
const previousYear = currentYear - 1;
const needsYearlyUpdate = accounts.length > 0
  && !accounts[0].target_history?.[previousYear];

// State
const [showNewYear, setShowNewYear] = useState(false);

// In the loadData effect, after data loads:
// setShowNewYear(needsYearlyUpdate) — computed from fresh accounts
```

Render the banner before the cards grid when `showNewYear` is true.

**Step 4: Commit**

```
feat: add new year banner for yearly target rollover
```

---

## Task 5: Fix hardcoded deadline in TotalCard

**Files:**
- Modify: `src/components/TotalCard.tsx:33-35`

**Step 1: Replace hardcoded date**

Current code:
```tsx
const onTrack = projection.estimated_target_date
  ? new Date(projection.estimated_target_date) <= new Date("2026-12-31")
  : false;
```

Replace with:
```tsx
const yearEnd = new Date(new Date().getFullYear(), 11, 31);
const onTrack = projection.estimated_target_date
  ? new Date(projection.estimated_target_date) <= yearEnd
  : false;
```

**Step 2: Commit**

```
fix: use dynamic year-end instead of hardcoded 2026-12-31
```

---

## Task 6: Rich tooltip on MonthlyChart

**Files:**
- Modify: `src/components/MonthlyChart.tsx`
- Modify: `src/components/MonthlyChart.css`

**Step 1: Build enriched chart data**

The current `chartData` only has balance per account. We need to also store contributions and gains per account per month. Modify the data-building loop to include `{accountId}_contrib` and `{accountId}_gain` keys in each row:

```tsx
const chartData = months.map((month) => {
  const row: Record<string, string | number> = { month: formatMonth(month), rawMonth: month };
  let total = 0;
  for (const account of accounts) {
    const snap = snapshots.find(
      (s) => s.month === month && s.account_id === account.id
    );
    const balance = snap?.balance ?? lastKnown[account.id];
    lastKnown[account.id] = balance;
    row[account.id] = balance;
    row[`${account.id}_contrib`] = snap?.total_contributions ?? 0;
    row[`${account.id}_gain`] = snap?.capital_gain ?? 0;
    total += balance;
  }
  row.total = total;
  return row;
});
```

**Step 2: Create custom tooltip component**

```tsx
function ChartTooltip({ active, payload, accounts, currency }: any) {
  if (!active || !payload?.length) return null;
  const data = payload[0]?.payload;
  if (!data) return null;

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-month">{data.month}</div>
      {accounts.map((a: Account) => (
        <div key={a.id} className="chart-tooltip-row">
          <span className="chart-tooltip-dot" style={{ background: themeColor(a.color) }} />
          <span className="chart-tooltip-label">{a.label}</span>
          <span className="chart-tooltip-values">
            {formatCurrency(data[a.id] as number, currency)}
            <span className="chart-tooltip-detail">
              {" "}(+{formatCurrency(data[`${a.id}_contrib`] as number, currency)} / {formatCurrency(data[`${a.id}_gain`] as number, currency)})
            </span>
          </span>
        </div>
      ))}
      <div className="chart-tooltip-total">
        Total: {formatCurrency(data.total as number, currency)}
      </div>
    </div>
  );
}
```

Replace the `<Tooltip>` in the chart with:

```tsx
<Tooltip content={<ChartTooltip accounts={accounts} currency={currency} />} />
```

**Step 3: Add tooltip CSS**

In `MonthlyChart.css`:

```css
.chart-tooltip {
  background: var(--bg-card);
  border: 1px solid var(--border-highlight);
  border-radius: 4px;
  padding: 8px 10px;
  font-size: 11px;
  font-family: var(--font-family);
  min-width: 200px;
}

.chart-tooltip-month {
  font-weight: 600;
  color: var(--text-bright);
  margin-bottom: 6px;
  font-size: 12px;
}

.chart-tooltip-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
}

.chart-tooltip-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.chart-tooltip-label {
  color: var(--text-primary);
  min-width: 60px;
}

.chart-tooltip-values {
  color: var(--text-bright);
  font-weight: 500;
  margin-left: auto;
}

.chart-tooltip-detail {
  color: var(--text-secondary);
  font-weight: 400;
  font-size: 10px;
}

.chart-tooltip-total {
  border-top: 1px solid var(--border);
  margin-top: 4px;
  padding-top: 4px;
  font-weight: 600;
  color: var(--text-bright);
}
```

**Step 4: Commit**

```
feat: rich tooltip on monthly chart with contributions and gains
```

---

## Task 7: Click-to-expand detail panel on MonthlyChart

**Files:**
- Modify: `src/components/MonthlyChart.tsx`
- Modify: `src/components/MonthlyChart.css`
- Modify: `src/types.ts` (Entry already exists)

**Step 1: Add entries prop and selected month state**

Update `MonthlyChart` props to accept entries, and add a state for the selected month:

```tsx
interface Props {
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  entries: Entry[];
  totalTarget: number;
  currency: string;
}

export function MonthlyChart({ accounts, snapshots, entries, totalTarget, currency }: Props) {
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  // ...
```

**Step 2: Handle chart click**

Add onClick handler to the AreaChart:

```tsx
<AreaChart
  data={chartData}
  margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
  onClick={(e) => {
    if (e?.activePayload?.[0]?.payload?.rawMonth) {
      const month = e.activePayload[0].payload.rawMonth;
      setSelectedMonth(selectedMonth === month ? null : month);
    }
  }}
  style={{ cursor: "pointer" }}
>
```

**Step 3: Render detail panel**

After the `ResponsiveContainer`, add:

```tsx
{selectedMonth && (
  <MonthDetail
    month={selectedMonth}
    entries={entries.filter((e) => e.date.startsWith(selectedMonth))}
    accounts={accounts}
    snapshots={snapshots.filter((s) => s.month === selectedMonth)}
    currency={currency}
    onClose={() => setSelectedMonth(null)}
  />
)}
```

**Step 4: Create MonthDetail as a local component**

In the same file (not a new file — it's only used here):

```tsx
function MonthDetail({ month, entries, accounts, snapshots, currency, onClose }: {
  month: string;
  entries: Entry[];
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  currency: string;
  onClose: () => void;
}) {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const accountMap = Object.fromEntries(accounts.map((a) => [a.id, a]));

  return (
    <div className="month-detail">
      <div className="month-detail-header">
        <span className="month-detail-title">{formatMonth(month)}</span>
        <button className="month-detail-close" onClick={onClose}>✕</button>
      </div>
      {snapshots.map((snap) => {
        const acct = accountMap[snap.account_id];
        if (!acct) return null;
        return (
          <div key={snap.account_id} className="month-detail-account">
            <span className="month-detail-dot" style={{ background: themeColor(acct.color) }} />
            <span className="month-detail-label">{acct.label}</span>
            <span className="month-detail-balance">{formatCurrency(snap.balance, currency)}</span>
            <span className="month-detail-contrib">+{formatCurrency(snap.total_contributions, currency)}</span>
            <span className={`month-detail-gain ${snap.capital_gain >= 0 ? "" : "negative"}`}>
              {snap.capital_gain >= 0 ? "+" : ""}{formatCurrency(snap.capital_gain, currency)}
            </span>
          </div>
        );
      })}
      {sorted.length > 0 && (
        <div className="month-detail-entries">
          <div className="month-detail-entries-title">Entries</div>
          {sorted.map((entry) => {
            const acct = accountMap[entry.account_id];
            return (
              <div key={entry.id} className="month-detail-entry">
                <span className="month-detail-date">{entry.date.slice(8)}/{entry.date.slice(5, 7)}</span>
                <span style={{ color: acct ? themeColor(acct.color) : undefined }}>{acct?.label}</span>
                <span>+{formatCurrency(entry.contribution, currency)}</span>
                <span className="month-detail-entry-bal">{formatCurrency(entry.balance, currency)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

**Step 5: Add CSS**

```css
.month-detail {
  border: 1px solid var(--border-highlight);
  border-radius: 4px;
  padding: 10px;
  margin-top: 8px;
  font-size: 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.month-detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.month-detail-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
}

.month-detail-close {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 13px;
}

.month-detail-close:hover {
  color: var(--red);
}

.month-detail-account {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
}

.month-detail-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.month-detail-label {
  color: var(--text-primary);
  min-width: 70px;
}

.month-detail-balance {
  color: var(--text-bright);
  font-weight: 600;
}

.month-detail-contrib {
  color: var(--text-primary);
  margin-left: auto;
}

.month-detail-gain {
  color: var(--green);
}

.month-detail-gain.negative {
  color: var(--red);
}

.month-detail-entries {
  border-top: 1px solid var(--border);
  padding-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.month-detail-entries-title {
  font-size: 10px;
  color: var(--text-secondary);
  font-weight: 600;
  letter-spacing: 0.5px;
}

.month-detail-entry {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 10px;
}

.month-detail-date {
  color: var(--text-secondary);
  min-width: 35px;
}

.month-detail-entry-bal {
  margin-left: auto;
  color: var(--text-bright);
}
```

**Step 6: Pass entries from App.tsx to MonthlyChart**

In `App.tsx`, add entries state and load from `get_all_data`. NOTE: entries are not currently in `DashboardData`. Two options:

- Add entries to `DashboardData` (backend change) — **recommended**, avoids extra API call
- Separate API call

Add `entries` to `DashboardData` in `commands.rs`:

```rust
pub struct DashboardData {
    // ... existing fields ...
    pub entries: Vec<Entry>,
}
```

And in `get_all_data`:
```rust
entries: data.entries.clone(),
```

Same for `web_server.rs` `get_all_data`.

Add to `types.ts` `DashboardData`:
```typescript
entries: Entry[];
```

In `App.tsx`, add state and pass to chart:
```tsx
const [entries, setEntries] = useState<Entry[]>([]);
// In loadData: setEntries(data.entries);
```

```tsx
<MonthlyChart
  accounts={accounts}
  snapshots={snapshots}
  entries={entries}
  totalTarget={projection?.total_target ?? 55000}
  currency={currency}
/>
```

**Step 7: Run `cargo test` and `npx tsc --noEmit`**

Expected: All pass

**Step 8: Commit**

```
feat: click-to-expand month detail panel on chart
```

---

## Task 8: Final integration test

**Step 1: Run full test suite**

```bash
cargo test --manifest-path src-tauri/Cargo.toml
npx tsc --noEmit
```

**Step 2: Manual verification checklist**

- [ ] App loads without new-year banner (current year targets exist)
- [ ] TotalCard shows dynamic "on track" based on current year end
- [ ] Hovering chart shows rich tooltip with per-account contrib/gain
- [ ] Clicking a month opens detail panel below chart
- [ ] Clicking same month again closes it
- [ ] Edit target on account still works (from previous session)
- [ ] Edit ultimate target still works

**Step 3: Commit any fixes, then final commit**

```
chore: integration verification complete
```
