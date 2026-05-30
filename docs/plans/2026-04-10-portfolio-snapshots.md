# Portfolio Monthly Snapshots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store end-of-month portfolio market values so the monthly summary delta accurately reflects position gains/losses.

**Architecture:** Add `portfolio_snapshots` field to AppData. Add historical quote fetching via yahoo_finance_api's `get_quote_history`. In `get_all_data`, lazily create snapshots for the previous month when missing. Pass snapshots to `computeMonthlySummary` to include portfolio values in delta calculation.

**Tech Stack:** Rust (storage, quotes, commands), yahoo_finance_api (historical quotes), time crate (OffsetDateTime), React/TypeScript (TotalCard)

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `src-tauri/Cargo.toml` | Modify | Add `time` dependency |
| `src-tauri/src/storage.rs` | Modify | Add `portfolio_snapshots` to `AppData` |
| `src-tauri/src/quotes.rs` | Modify | Add `fetch_historical_quotes` function |
| `src-tauri/src/commands/mod.rs` | Modify | Snapshot creation logic in `get_all_data` |
| `src-tauri/src/web_server.rs` | Modify | Snapshot creation logic in `get_all_data` handler |
| `src-tauri/src/dashboard.rs` | Modify | Pass snapshots to `compute_monthly_summary` |
| `src/types.ts` | Modify | Add `portfolio_snapshots` to `DashboardData` |
| `src/components/TotalCard.tsx` | Modify | Use portfolio snapshots in `computeMonthlySummary` |

---

### Task 1: Add portfolio_snapshots to data model

**Files:**
- Modify: `src-tauri/src/storage.rs` — `AppData` struct
- Modify: `src/types.ts` — `DashboardData` interface

- [ ] **Step 1: Add portfolio_snapshots field to AppData**

In `src-tauri/src/storage.rs`, add to the `AppData` struct after the `positions` field:

```rust
    #[serde(default)]
    pub positions: Vec<Position>,
    #[serde(default)]
    pub portfolio_snapshots: HashMap<String, f64>,
```

- [ ] **Step 2: Add portfolio_snapshots to TypeScript DashboardData**

In `src/types.ts`, add to the `DashboardData` interface:

```typescript
export interface DashboardData {
  // ... existing fields ...
  portfolio_snapshots: Record<string, number>;
}
```

- [ ] **Step 3: Add portfolio_snapshots to DashboardData in commands/mod.rs**

In `src-tauri/src/commands/mod.rs`, add to the `DashboardData` struct:

```rust
#[derive(Debug, Clone, Serialize)]
pub struct DashboardData {
    // ... existing fields ...
    pub portfolio_snapshots: HashMap<String, f64>,
}
```

And in the `get_all_data` function's `Ok(DashboardData { ... })` block, add:

```rust
        portfolio_snapshots: data.portfolio_snapshots.clone(),
```

- [ ] **Step 4: Add portfolio_snapshots to web_server.rs DashboardData construction**

In `src-tauri/src/web_server.rs`, in the `get_all_data` handler where `crate::commands::DashboardData` is constructed (around line 227), add:

```rust
        portfolio_snapshots: data.portfolio_snapshots.clone(),
```

- [ ] **Step 5: Run cargo test**

Run: `cd src-tauri && cargo test`
Expected: all tests pass (backward compat via serde default).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/commands/mod.rs src-tauri/src/web_server.rs src/types.ts
git commit -m "feat: add portfolio_snapshots field to AppData"
```

---

### Task 2: Add historical quote fetching

**Files:**
- Modify: `src-tauri/Cargo.toml` — add `time` dependency
- Modify: `src-tauri/src/quotes.rs` — add `fetch_historical_quotes`

- [ ] **Step 1: Add time dependency**

In `src-tauri/Cargo.toml`, add to `[dependencies]`:

```toml
time = "0.3"
```

- [ ] **Step 2: Add fetch_historical_quotes function**

In `src-tauri/src/quotes.rs`, add this function:

```rust
/// Fetch closing prices for a list of tickers at a specific date.
/// Looks back up to 5 days to handle weekends/holidays.
pub async fn fetch_historical_quotes(tickers: &[String], date: chrono::NaiveDate) -> HashMap<String, f64> {
    let provider = match yahoo::YahooConnector::new() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Failed to create Yahoo connector for historical quotes: {}", e);
            return HashMap::new();
        }
    };

    // Convert NaiveDate to time::OffsetDateTime range: [date-5days, date+1day]
    let end_date = date + chrono::Duration::days(1);
    let start_date = date - chrono::Duration::days(5);

    let to_offset_dt = |d: chrono::NaiveDate| -> time::OffsetDateTime {
        let midnight = d.and_hms_opt(0, 0, 0).unwrap();
        let ts = midnight.and_utc().timestamp();
        time::OffsetDateTime::from_unix_timestamp(ts).unwrap()
    };

    let start = to_offset_dt(start_date);
    let end = to_offset_dt(end_date);

    let mut results = HashMap::new();
    for ticker in tickers {
        match provider.get_quote_history(ticker, start, end).await {
            Ok(response) => {
                if let Ok(quotes) = response.quotes() {
                    // Take the last quote (closest to target date)
                    if let Some(q) = quotes.last() {
                        results.insert(ticker.clone(), q.close);
                    }
                }
            }
            Err(e) => {
                eprintln!("Failed to fetch historical quote for {}: {}", ticker, e);
            }
        }
    }
    results
}
```

- [ ] **Step 3: Run cargo check**

Run: `cd src-tauri && cargo check`
Expected: compiles successfully.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/src/quotes.rs
git commit -m "feat: add fetch_historical_quotes for end-of-month prices"
```

---

### Task 3: Create portfolio snapshots lazily in get_all_data

**Files:**
- Modify: `src-tauri/src/commands/mod.rs` — snapshot logic in `get_all_data`
- Modify: `src-tauri/src/web_server.rs` — same logic in web `get_all_data`

The logic is the same for both Tauri and web server handlers. For each account with positions, check if a portfolio snapshot exists for the previous month. If not, fetch historical prices and store the snapshot.

- [ ] **Step 1: Add snapshot creation to Tauri get_all_data**

In `src-tauri/src/commands/mod.rs`, in the `get_all_data` function, after the `drop(cache);` line and before the dashboard refresh block, add:

```rust
    // Lazily create portfolio snapshots for previous month if missing
    let prev_month = {
        let now = today;
        if now.month() == 1 {
            format!("{}-12", now.year() - 1)
        } else {
            format!("{}-{:02}", now.year(), now.month() - 1)
        }
    };
    let mut snapshot_created = false;
    {
        let mut missing_tickers: Vec<String> = Vec::new();
        let mut accounts_needing_snapshot: Vec<String> = Vec::new();
        for account in &data.accounts {
            let positions: Vec<_> = data.positions.iter()
                .filter(|p| p.account_id == account.id)
                .collect();
            if positions.is_empty() { continue; }
            let key = format!("{}_{}", prev_month, account.id);
            if data.portfolio_snapshots.contains_key(&key) { continue; }
            accounts_needing_snapshot.push(account.id.clone());
            for pos in positions {
                if !missing_tickers.contains(&pos.ticker) {
                    missing_tickers.push(pos.ticker.clone());
                }
            }
        }
        if !missing_tickers.is_empty() {
            let last_day = chrono::NaiveDate::parse_from_str(
                &format!("{}-01", prev_month), "%Y-%m-%d"
            ).ok().and_then(|d| {
                if d.month() == 12 {
                    chrono::NaiveDate::from_ymd_opt(d.year() + 1, 1, 1)
                } else {
                    chrono::NaiveDate::from_ymd_opt(d.year(), d.month() + 1, 1)
                }
            }).map(|d| d - chrono::Duration::days(1));

            if let Some(last_day) = last_day {
                let historical = quotes::fetch_historical_quotes(&missing_tickers, last_day).await;
                if !historical.is_empty() {
                    let mut updated_data = storage::load_data(&profile).unwrap_or(data.clone());
                    for account_id in &accounts_needing_snapshot {
                        let value: f64 = data.positions.iter()
                            .filter(|p| &p.account_id == account_id)
                            .map(|p| {
                                let price = historical.get(&p.ticker).copied().unwrap_or(p.avg_cost);
                                p.shares * price
                            })
                            .sum();
                        let key = format!("{}_{}", prev_month, account_id);
                        updated_data.portfolio_snapshots.insert(key, value);
                    }
                    let _ = storage::save_data(&profile, &updated_data);
                    snapshot_created = true;
                }
            }
        }
    }
    // Reload data if snapshots were created
    let data = if snapshot_created {
        storage::load_data(&profile).unwrap_or(data)
    } else {
        data
    };
```

Also update the import at the top of the file — add `Datelike` to chrono:

```rust
use chrono::{Datelike, Local};
```

- [ ] **Step 2: Add snapshot creation to web server get_all_data**

In `src-tauri/src/web_server.rs`, in the `get_all_data` handler, after `drop(cache_read);` and before the dashboard refresh block, add the identical snapshot logic as Step 1 but using `profile` (which is a `String` from the path param) and `data` (which is mutable in this context).

The code is identical to Step 1 — copy it exactly. The only differences:
- `profile` is already a `String` (not from mutex)
- Need to add `use chrono::Datelike;` to imports at the top of web_server.rs

- [ ] **Step 3: Update DashboardData construction to use fresh data**

In both `commands/mod.rs` and `web_server.rs`, the `DashboardData` construction must use the potentially-reloaded `data` (which it already does since we reassign `data`).

Verify that `portfolio_snapshots: data.portfolio_snapshots.clone()` is in both construction sites.

- [ ] **Step 4: Run cargo check and cargo test**

Run: `cd src-tauri && cargo check && cargo test`
Expected: compiles, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/commands/mod.rs src-tauri/src/web_server.rs
git commit -m "feat: lazily create portfolio snapshots for previous month in get_all_data"
```

---

### Task 4: Use portfolio snapshots in monthly summary

**Files:**
- Modify: `src/components/TotalCard.tsx` — update `computeMonthlySummary`
- Modify: `src-tauri/src/dashboard.rs` — update `compute_monthly_summary`

- [ ] **Step 1: Update TotalCard computeMonthlySummary**

In `src/components/TotalCard.tsx`, update the function signature and `totalAtMonth`:

```typescript
function computeMonthlySummary(
  snapshots: MonthlySnapshot[],
  accounts: Account[],
  totalTarget: number,
  portfolioSnapshots: Record<string, number>,
  livePortfolioValues: Record<string, number>,
): { month: string; contributions: number; gains: number; deltaPct: number } | null {
  const months = [...new Set(snapshots.map((s) => s.month))].sort();
  if (months.length < 2) return null;

  const currentMonth = months[months.length - 1];
  const prevMonth = months[months.length - 2];

  const currentSnaps = snapshots.filter((s) => s.month === currentMonth);

  const contributions = currentSnaps.reduce((sum, s) => sum + s.total_contributions, 0);
  const gains = currentSnaps.reduce((sum, s) => sum + s.capital_gain, 0);

  function totalAtMonth(upToMonth: string, isCurrentMonth: boolean): number {
    let total = 0;
    for (const account of accounts) {
      const accountSnaps = snapshots
        .filter((s) => s.account_id === account.id && s.month <= upToMonth)
        .sort((a, b) => a.month.localeCompare(b.month));
      total += accountSnaps.length > 0
        ? accountSnaps[accountSnaps.length - 1].balance
        : account.initial_balance;
      // Add portfolio value
      if (isCurrentMonth) {
        total += livePortfolioValues[account.id] ?? 0;
      } else {
        const key = `${upToMonth}_${account.id}`;
        total += portfolioSnapshots[key] ?? 0;
      }
    }
    return total;
  }

  const currentTotal = totalAtMonth(currentMonth, true);
  const prevTotal = totalAtMonth(prevMonth, false);

  const currentPct = totalTarget > 0 ? (currentTotal / totalTarget) * 100 : 100;
  const prevPct = totalTarget > 0 ? (prevTotal / totalTarget) * 100 : 100;
  const deltaPct = currentPct - prevPct;

  const [, m] = currentMonth.split("-");
  const names = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
  const month = names[parseInt(m) - 1];

  return { month, contributions, gains, deltaPct };
}
```

- [ ] **Step 2: Update TotalCard props and call site**

Update Props to include `portfolioSnapshots` and `livePortfolioValues`:

```typescript
interface Props {
  projection: Projection;
  snapshots: MonthlySnapshot[];
  currency: string;
  accounts: Account[];
  portfolioSnapshots: Record<string, number>;
  livePortfolioValues: Record<string, number>;
}
```

Update destructuring and the call site:

```typescript
export function TotalCard({ projection, snapshots, currency, accounts, portfolioSnapshots, livePortfolioValues }: Props) {
```

Update the `computeMonthlySummary` call:

```typescript
const summary = computeMonthlySummary(snapshots, accounts, projection.total_target, portfolioSnapshots, livePortfolioValues);
```

- [ ] **Step 3: Update App.tsx to pass new props to TotalCard**

In `src/App.tsx`, find the `<TotalCard>` usage and pass the new props. The `portfolios` state already contains live portfolio values — build a flat map from it. The `portfolio_snapshots` comes from the dashboard data.

First, add `portfolio_snapshots` to the state that comes from `get_all_data`. Find where dashboard data is destructured and add it:

```typescript
// In the loadData function, after setSnapshots etc:
const portfolioSnapshots = data.portfolio_snapshots ?? {};
```

Store it in state (add a new state variable):

```typescript
const [portfolioSnapshots, setPortfolioSnapshots] = useState<Record<string, number>>({});
```

Set it when data loads:

```typescript
setPortfolioSnapshots(data.portfolio_snapshots ?? {});
```

Build live portfolio values map:

```typescript
const livePortfolioValues: Record<string, number> = {};
for (const [accountId, portfolio] of Object.entries(portfolios)) {
  livePortfolioValues[accountId] = portfolio.total_value;
}
```

Pass to TotalCard:

```tsx
<TotalCard
  projection={projection}
  snapshots={snapshots}
  currency={currency}
  accounts={accounts}
  portfolioSnapshots={portfolioSnapshots}
  livePortfolioValues={livePortfolioValues}
/>
```

- [ ] **Step 4: Update dashboard.rs compute_monthly_summary**

In `src-tauri/src/dashboard.rs`, update the function to accept portfolio snapshots and live values:

```rust
fn compute_monthly_summary(
    snapshots: &[crate::aggregation::MonthlySnapshot],
    accounts: &[crate::storage::Account],
    total_target: f64,
    portfolio_snapshots: &std::collections::HashMap<String, f64>,
    live_portfolio_values: &std::collections::HashMap<String, f64>,
) -> Option<MonthlySummary> {
    let mut months: Vec<String> = snapshots.iter().map(|s| s.month.clone()).collect();
    months.sort();
    months.dedup();
    if months.len() < 2 { return None; }

    let current_month = &months[months.len() - 1];
    let prev_month = &months[months.len() - 2];

    let current_snaps: Vec<_> = snapshots.iter().filter(|s| &s.month == current_month).collect();

    let contributions: f64 = current_snaps.iter().map(|s| s.total_contributions).sum();
    let gains: f64 = current_snaps.iter().map(|s| s.capital_gain).sum();

    let total_at_month = |up_to: &str, is_current: bool| -> f64 {
        accounts.iter().map(|account| {
            let cash = snapshots.iter()
                .filter(|s| s.account_id == account.id && s.month.as_str() <= up_to)
                .max_by(|a, b| a.month.cmp(&b.month))
                .map(|s| s.balance)
                .unwrap_or(account.initial_balance);
            let portfolio = if is_current {
                live_portfolio_values.get(&account.id).copied().unwrap_or(0.0)
            } else {
                let key = format!("{}_{}", up_to, account.id);
                portfolio_snapshots.get(&key).copied().unwrap_or(0.0)
            };
            cash + portfolio
        }).sum()
    };

    let current_total = total_at_month(current_month, true);
    let prev_total = total_at_month(prev_month, false);

    let current_pct = if total_target > 0.0 { (current_total / total_target) * 100.0 } else { 100.0 };
    let prev_pct = if total_target > 0.0 { (prev_total / total_target) * 100.0 } else { 100.0 };
    let delta_pct = current_pct - prev_pct;

    let month_names = [
        "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
        "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
    ];
    let m: usize = current_month[5..7].parse().unwrap_or(1);
    let month_name = month_names[m - 1].to_string();

    Some(MonthlySummary { month_name, contributions, gains, delta_pct })
}
```

- [ ] **Step 5: Update call site in dashboard.rs**

Find the `compute_monthly_summary` call in `refresh_dashboard` and update it to pass portfolio values. The `portfolio_values` variable already exists in scope (from the function parameter `all_portfolio_values`):

```rust
        if let Some(summary) = compute_monthly_summary(&snapshots, &data.accounts, total_target, &data.portfolio_snapshots, portfolio_values) {
```

- [ ] **Step 6: Run cargo test and tsc**

Run: `cd src-tauri && cargo test`
Run: `npx tsc --noEmit`
Expected: all tests pass, no type errors.

- [ ] **Step 7: Commit**

```bash
git add src/components/TotalCard.tsx src/App.tsx src-tauri/src/dashboard.rs
git commit -m "feat: use portfolio snapshots in monthly summary delta calculation"
```
