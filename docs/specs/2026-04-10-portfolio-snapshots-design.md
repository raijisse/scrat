# Portfolio Monthly Snapshots — Design Spec

Store end-of-month portfolio market values so the monthly summary delta accurately reflects position gains/losses, not just cash movements.

## Problem

The monthly summary computes delta from snapshot balances only. For accounts with stock positions (PEA), the snapshot balance is cash-only — it doesn't include the market value of positions. So the delta ignores portfolio performance entirely.

## Solution

### Data Model

Add to `AppData`:

```rust
#[serde(default)]
pub portfolio_snapshots: HashMap<String, f64>,
```

Key format: `"{YYYY-MM}_{account_id}"` (e.g. `"2026-03_pea"`).
Value: total market value of positions in that account at end of month.

Backward compatible via `#[serde(default)]`.

TypeScript mirror in `DashboardData`:

```typescript
portfolio_snapshots: Record<string, number>;
```

### Historical Quote Fetching

New function in `quotes.rs`:

```rust
pub async fn fetch_historical_quotes(tickers: &[String], date: NaiveDate) -> HashMap<String, f64>
```

Uses the existing `yahoo_finance_api` crate to fetch closing prices for a given date. Returns ticker → price mapping. Handles weekends/holidays by looking back up to 5 days for the nearest trading day.

### Snapshot Creation Flow

In `get_all_data` (both Tauri command and Axum handler):

1. After fetching live quotes and building portfolio values, check: for each account with positions, does a snapshot exist for the previous month?
2. If not, fetch historical closing prices for the last day of the previous month for all relevant tickers.
3. Compute portfolio value per account: `sum(position.shares * historical_price)`.
4. Store in `data.portfolio_snapshots` and persist via `save_data`.
5. This happens once per month per account, then the snapshot is cached.

### Monthly Summary Integration

`compute_monthly_summary` gains a `portfolio_snapshots: &HashMap<String, f64>` parameter.

When computing `totalAtMonth(month)`, for each account:
- Snapshot balance (cash) from `MonthlySnapshot`
- Plus portfolio snapshot value from `portfolio_snapshots["{month}_{account_id}"]` if it exists

This applies to both current month total and previous month total. For the current month, we use live portfolio values (already available). For previous months, we use stored snapshots.

### Files Changed

| File | Change |
|------|--------|
| `src-tauri/src/storage.rs` | Add `portfolio_snapshots` to `AppData` |
| `src-tauri/src/quotes.rs` | Add `fetch_historical_quotes` |
| `src-tauri/src/commands/mod.rs` | Snapshot creation in `get_all_data` |
| `src-tauri/src/web_server.rs` | Snapshot creation in `get_all_data` handler |
| `src-tauri/src/dashboard.rs` | Pass snapshots to `compute_monthly_summary` |
| `src/types.ts` | Add `portfolio_snapshots` to `DashboardData` |
| `src/components/TotalCard.tsx` | Pass snapshots to `computeMonthlySummary` |

### Out of Scope

- Historical portfolio value chart (showing position value over time)
- Manual snapshot editing
- Backfilling snapshots for months before this feature existed
