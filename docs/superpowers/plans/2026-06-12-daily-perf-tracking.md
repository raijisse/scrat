# Daily Perf Tracking (sous-projet B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Daily net-worth curve as the dashboard hero background + period-sensitive perf KPI (1M/3M/1A/Tout), powered by dated share quantities + Yahoo daily price history with a persistent local cache.

**Architecture:** A new pure-Rust module `history.rs` (sibling of `projection.rs`/`net_worth.rs`) computes the daily series and per-period perf from `AppData` + a `PriceHistory` cache (new `price_history.rs`, persisted OUTSIDE iCloud). `DashboardData` gains `history` + `period_perf`; the web server inherits parity. Frontend: the area chart moves into the Hero as a background layer, one period selector drives chart + delta + perf KPI. A "funding nudge" in PositionForm keeps perf honest.

**Tech Stack:** Rust (chrono, yahoo_finance_api 2.4, rust_decimal, serde), React 19 TS, recharts, vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-06-12-daily-perf-tracking-design.md`

**Conventions:**
- Run Rust tests: `cd src-tauri && cargo test` (storage tests need `SCRAT_DATA_DIR` set to a temp dir — existing tests already handle this; new price-cache tests must set `SCRAT_CACHE_DIR`).
- Run TS tests: `npx vitest run` from repo root.
- Commit after each task. Branch: create `feature/daily-perf-tracking` from `main` first.

---

### Task 0: Branch

- [ ] **Step 1: Create feature branch**

```bash
cd ~/Documents/perso/scrat && git checkout -b feature/daily-perf-tracking
```

---

### Task 1: Dated share quantities (`shares_history`)

**Files:**
- Modify: `src-tauri/src/storage.rs` (Position struct ~line 147, add_position ~line 699, update_position ~line 715, tests module at end)

- [ ] **Step 1: Write failing tests** (in `#[cfg(test)] mod tests` of `storage.rs`, following existing test style there)

```rust
#[test]
fn position_without_shares_history_deserializes_with_empty_vec() {
    let json = r#"{"id":"p1","account_id":"pea","ticker":"BNP.PA","label":"BNP","shares":35.0,"avg_cost":60.0}"#;
    let pos: Position = serde_json::from_str(json).unwrap();
    assert!(pos.shares_history.is_empty());
}

#[test]
fn shares_at_returns_last_event_at_or_before_date() {
    let pos = Position {
        id: "p1".into(), account_id: "pea".into(), ticker: "BNP.PA".into(),
        label: "BNP".into(), shares: 42.0, avg_cost: 60.0,
        shares_history: vec![
            SharesAt { date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(), shares: 35.0 },
            SharesAt { date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(), shares: 42.0 },
        ],
    };
    assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 2, 1).unwrap()), None);
    assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 3, 1).unwrap()), Some(35.0));
    assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 5, 30).unwrap()), Some(35.0));
    assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 7, 1).unwrap()), Some(42.0));
}

#[test]
fn record_shares_event_appends_and_replaces_same_day() {
    let mut pos = Position {
        id: "p1".into(), account_id: "pea".into(), ticker: "BNP.PA".into(),
        label: "BNP".into(), shares: 35.0, avg_cost: 60.0, shares_history: vec![],
    };
    let d1 = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    let d2 = NaiveDate::from_ymd_opt(2026, 6, 12).unwrap();
    pos.record_shares_event(d1, 35.0);
    pos.record_shares_event(d2, 40.0);
    pos.record_shares_event(d2, 42.0); // same-day edit replaces, no duplicate
    assert_eq!(pos.shares_history.len(), 2);
    assert_eq!(pos.shares_at(d2), Some(42.0));
}
```

- [ ] **Step 2: Run tests, verify they fail** — `cd src-tauri && cargo test position_without_shares -- --nocapture` → compile error (`shares_history` unknown).

- [ ] **Step 3: Implement.** In `storage.rs`:

Add next to the `Position` struct:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharesAt {
    pub date: NaiveDate,
    pub shares: f64,
}
```

Add field to `Position`:

```rust
    /// Dated quantity events. Only what Yahoo can't know is historized:
    /// quantities change only when the user records an order. Past prices
    /// are refetched from Yahoo on demand.
    #[serde(default)]
    pub shares_history: Vec<SharesAt>,
```

Add impl:

```rust
impl Position {
    /// Shares held at `date`: last event at or before that date.
    /// None when the history doesn't cover the date (pre-feature past).
    pub fn shares_at(&self, date: NaiveDate) -> Option<f64> {
        self.shares_history.iter().rev().find(|s| s.date <= date).map(|s| s.shares)
    }

    /// Record a quantity change. Same-day events collapse to the latest value.
    pub fn record_shares_event(&mut self, date: NaiveDate, shares: f64) {
        if let Some(last) = self.shares_history.last_mut() {
            if last.date == date {
                last.shares = shares;
                return;
            }
        }
        self.shares_history.push(SharesAt { date, shares });
    }
}
```

In `add_position`, build the position with an initial event:

```rust
    let today = chrono::Local::now().date_naive();
    let position = Position {
        id: Uuid::new_v4().to_string(),
        account_id,
        ticker,
        label,
        shares,
        avg_cost,
        shares_history: vec![SharesAt { date: today, shares }],
    };
```

In `update_position`, record the event when shares change:

```rust
    if let Some(pos) = data.positions.iter_mut().find(|p| p.id == position_id) {
        if pos.shares != shares {
            pos.record_shares_event(chrono::Local::now().date_naive(), shares);
        }
        pos.shares = shares;
        pos.avg_cost = avg_cost;
```

Add the one-shot seeding function (near `insert_portfolio_snapshots`):

```rust
/// Seed an initial shares event for legacy positions (created before
/// shares_history existed). One-shot: no-op once every position has history.
pub fn seed_shares_history(profile: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let today = chrono::Local::now().date_naive();
    let mut changed = false;
    for pos in &mut data.positions {
        if pos.shares_history.is_empty() {
            pos.record_shares_event(today, pos.shares);
            changed = true;
        }
    }
    if changed {
        save_data(profile, &data)?;
    }
    Ok(changed)
}
```

Fix all compile errors from the new field: `default_data()` has no positions, but `net_worth.rs` tests and any other test constructing `Position` literals need `shares_history: vec![]` added.

- [ ] **Step 4: Run** `cargo test` → all green (including pre-existing suites).

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: dated share quantity events on Position"`

---

### Task 2: Persistent price/dividend cache (`price_history.rs`)

**Files:**
- Create: `src-tauri/src/price_history.rs`
- Modify: `src-tauri/src/lib.rs:1-10` (add `pub mod price_history;`)
- Modify: `src-tauri/Cargo.toml` (add `rust_decimal = "1"` — needed in Task 3, add now)

- [ ] **Step 1: Write failing tests** (bottom of new file):

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    #[test]
    fn missing_from_empty_ticker_is_earliest() {
        let h = PriceHistory::default();
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-01-01")));
    }

    #[test]
    fn missing_from_partial_is_day_after_last_cached() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-01"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-06-02")));
    }

    #[test]
    fn missing_from_complete_is_none() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-11"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), None);
    }

    #[test]
    fn close_on_forward_fills_weekends() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-05"), 71.0), (d("2026-06-08"), 72.0)].into_iter().collect());
        assert_eq!(h.close_on("BNP.PA", d("2026-06-07")), Some(71.0)); // sunday → friday close
        assert_eq!(h.close_on("BNP.PA", d("2026-06-04")), None);       // before first
        assert_eq!(h.close_on("BNP.PA", d("2026-06-09")), Some(72.0));
    }

    #[test]
    fn merge_dividends_dedups_by_date_and_sorts() {
        let mut h = PriceHistory::default();
        h.merge_dividends("BNP.PA", vec![DividendEvent { date: d("2026-05-20"), amount: 4.6 }]);
        h.merge_dividends("BNP.PA", vec![
            DividendEvent { date: d("2026-05-20"), amount: 4.6 },
            DividendEvent { date: d("2025-05-21"), amount: 4.3 },
        ]);
        let divs = h.dividends.get("BNP.PA").unwrap();
        assert_eq!(divs.len(), 2);
        assert_eq!(divs[0].date, d("2025-05-21"));
    }

    #[test]
    fn save_and_load_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("scrat-cache-test-{}", std::process::id()));
        std::env::set_var("SCRAT_CACHE_DIR", &tmp);
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-05"), 71.0)].into_iter().collect());
        save(&h);
        let loaded = load();
        assert_eq!(loaded.close_on("BNP.PA", d("2026-06-05")), Some(71.0));
        std::fs::remove_dir_all(&tmp).ok();
    }
}
```

- [ ] **Step 2: Run** `cargo test price_history` → fails to compile.

- [ ] **Step 3: Implement** `src-tauri/src/price_history.rs`:

```rust
//! Persistent cache of daily closing prices and dividend events.
//!
//! Lives OUTSIDE iCloud (it is public, immutable, reconstructible data):
//! past closes never change, so there is no invalidation and no TTL.
//! Today's live price stays in the in-memory 60s quote cache (quotes.rs).

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DividendEvent {
    /// Ex-dividend date (what Yahoo reports — NOT the payment date).
    pub date: NaiveDate,
    /// Gross amount per share.
    pub amount: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PriceHistory {
    #[serde(default)]
    pub prices: HashMap<String, BTreeMap<NaiveDate, f64>>,
    #[serde(default)]
    pub dividends: HashMap<String, Vec<DividendEvent>>,
}

fn cache_file_path() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("SCRAT_CACHE_DIR") {
        return Some(PathBuf::from(custom).join("price_history.json"));
    }
    dirs::cache_dir().map(|d| d.join("scrat").join("price_history.json"))
}

pub fn load() -> PriceHistory {
    let Some(path) = cache_file_path() else { return PriceHistory::default() };
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => PriceHistory::default(),
    }
}

/// Best-effort persist; a cache write failure must never break the dashboard.
pub fn save(history: &PriceHistory) {
    let Some(path) = cache_file_path() else { return };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() { return; }
    }
    let Ok(json) = serde_json::to_string(history) else { return };
    let tmp = path.with_extension("json.scrat-tmp");
    if fs::write(&tmp, json).is_ok() {
        let _ = fs::rename(&tmp, &path);
    }
}

impl PriceHistory {
    /// First date still needing a fetch for `ticker` to cover up to `until`.
    /// None when the cache already covers the range.
    pub fn missing_from(&self, ticker: &str, earliest: NaiveDate, until: NaiveDate) -> Option<NaiveDate> {
        match self.prices.get(ticker).and_then(|m| m.keys().next_back()) {
            Some(&last) if last >= until => None,
            Some(&last) => Some(last + chrono::Duration::days(1)),
            None => Some(earliest),
        }
    }

    pub fn merge_prices(&mut self, ticker: &str, points: BTreeMap<NaiveDate, f64>) {
        self.prices.entry(ticker.to_string()).or_default().extend(points);
    }

    pub fn merge_dividends(&mut self, ticker: &str, events: Vec<DividendEvent>) {
        let existing = self.dividends.entry(ticker.to_string()).or_default();
        for ev in events {
            if !existing.iter().any(|e| e.date == ev.date) {
                existing.push(ev);
            }
        }
        existing.sort_by_key(|e| e.date);
    }

    /// Close at `date`, forward-filling from the last known close (weekends, holidays).
    pub fn close_on(&self, ticker: &str, date: NaiveDate) -> Option<f64> {
        self.prices.get(ticker)?.range(..=date).next_back().map(|(_, &v)| v)
    }
}
```

In `lib.rs`, after `pub mod projection;`: add `pub mod price_history;`. In `Cargo.toml` dependencies: add `rust_decimal = "1"`.

- [ ] **Step 4: Run** `cargo test price_history` → green. **Step 5: Commit** `git add -A && git commit -m "feat: persistent daily price/dividend cache (price_history.rs)"`

---

### Task 3: Yahoo daily history fetch + incremental cache fill

**Files:**
- Modify: `src-tauri/src/quotes.rs` (after `fetch_historical_quotes`, ~line 211)
- Modify: `src-tauri/src/price_history.rs` (add `ensure_price_history`)

No unit test for the network function itself (network-free test policy); the merge/missing logic is already covered by Task 2. Verification is manual in Task 12.

- [ ] **Step 1: Add to `quotes.rs`:**

```rust
/// Fetch daily closes + dividend events for one ticker over [from, to] inclusive.
/// Returns None on network/provider failure (caller degrades gracefully).
pub async fn fetch_daily_history(
    ticker: &str,
    from: chrono::NaiveDate,
    to: chrono::NaiveDate,
) -> Option<(std::collections::BTreeMap<chrono::NaiveDate, f64>, Vec<crate::price_history::DividendEvent>)> {
    use rust_decimal::prelude::ToPrimitive;

    let provider = yahoo::YahooConnector::new().ok()?;
    let to_offset_dt = |d: chrono::NaiveDate| -> time::OffsetDateTime {
        let ts = d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
        time::OffsetDateTime::from_unix_timestamp(ts).unwrap()
    };
    let start = to_offset_dt(from);
    let end = to_offset_dt(to + chrono::Duration::days(1));

    let response = match provider.get_quote_history(ticker, start, end).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to fetch daily history for {}: {}", ticker, e);
            return None;
        }
    };

    let mut prices = std::collections::BTreeMap::new();
    if let Ok(quotes) = response.quotes() {
        for q in quotes {
            if let Some(dt) = chrono::DateTime::from_timestamp(q.timestamp as i64, 0) {
                prices.insert(dt.date_naive(), q.close);
            }
        }
    }
    let dividends = response
        .dividends()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|d| {
            let date = chrono::DateTime::from_timestamp(d.date as i64, 0)?.date_naive();
            let amount = d.amount.to_f64()?;
            Some(crate::price_history::DividendEvent { date, amount })
        })
        .collect();
    Some((prices, dividends))
}
```

- [ ] **Step 2: Add to `price_history.rs`** (free function, after `save`):

```rust
/// Fetch only the missing tail of each ticker's history, up to YESTERDAY
/// (today's price comes from the live quote cache). Returns true if the
/// cache changed (caller should persist).
pub async fn ensure_price_history(
    history: &mut PriceHistory,
    tickers: &[String],
    earliest: NaiveDate,
    today: NaiveDate,
) -> bool {
    let until = today - chrono::Duration::days(1);
    let mut changed = false;
    for ticker in tickers {
        let Some(from) = history.missing_from(ticker, earliest, until) else { continue };
        if from > until {
            continue;
        }
        if let Some((prices, dividends)) = crate::quotes::fetch_daily_history(ticker, from, until).await {
            if !prices.is_empty() {
                history.merge_prices(ticker, prices);
                changed = true;
            }
            if !dividends.is_empty() {
                history.merge_dividends(ticker, dividends);
                changed = true;
            }
        }
    }
    changed
}
```

Note: a ticker Yahoo doesn't know keeps an empty map and is re-attempted at most once per `get_all_data` call — acceptable (one cheap failed request/min while the app is open).

- [ ] **Step 3: Run** `cargo build` (compiles) + `cargo test` (still green). **Step 4: Commit** `git commit -am "feat: yahoo daily history fetch + incremental cache fill"`

---

### Task 4: `history.rs` — dated series interpolation (cash, property equity)

**Files:**
- Create: `src-tauri/src/history.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod history;`)

- [ ] **Step 1: Write failing tests** (in `history.rs` tests module):

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    #[test]
    fn dated_series_clamps_and_interpolates() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 100.0), (d("2026-01-11"), 200.0)]);
        assert_eq!(s.value_at(d("2025-12-25")), Some(100.0)); // clamp before
        assert_eq!(s.value_at(d("2026-01-06")), Some(150.0)); // linear inside
        assert_eq!(s.value_at(d("2026-02-01")), Some(200.0)); // clamp after
        assert_eq!(DatedSeries::from_points(vec![]).value_at(d("2026-01-01")), None);
    }

    #[test]
    fn dated_series_same_date_keeps_last() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 100.0), (d("2026-01-01"), 120.0)]);
        assert_eq!(s.value_at(d("2026-01-01")), Some(120.0));
    }
}
```

- [ ] **Step 2: Run** `cargo test dated_series` → compile failure.

- [ ] **Step 3: Implement** start of `src-tauri/src/history.rs`:

```rust
//! Daily net-worth history + period-sensitive perf.
//!
//! Pure functions in the same family as compute_projection / compute_maturities:
//! computed inside get_all_data, consumed identically by Tauri and the web server.

use crate::price_history::PriceHistory;
use crate::storage::{Account, AppData, Position};
use chrono::NaiveDate;
use serde::Serialize;
use std::collections::HashMap;

/// Piecewise-linear series over dated points: clamped flat outside the
/// observed range, linear between points, same-date duplicates keep the last.
pub(crate) struct DatedSeries {
    points: Vec<(NaiveDate, f64)>,
}

impl DatedSeries {
    pub(crate) fn from_points(mut points: Vec<(NaiveDate, f64)>) -> Self {
        points.sort_by_key(|(d, _)| *d);
        points.dedup_by(|b, a| {
            if a.0 == b.0 {
                a.1 = b.1; // keep the later value for duplicate dates
                true
            } else {
                false
            }
        });
        DatedSeries { points }
    }

    pub(crate) fn value_at(&self, date: NaiveDate) -> Option<f64> {
        let pts = &self.points;
        if pts.is_empty() {
            return None;
        }
        if date <= pts[0].0 {
            return Some(pts[0].1);
        }
        if date >= pts[pts.len() - 1].0 {
            return Some(pts[pts.len() - 1].1);
        }
        let idx = pts.partition_point(|(d, _)| *d <= date);
        let (d1, v1) = pts[idx - 1];
        let (d2, v2) = pts[idx];
        let span = (d2 - d1).num_days() as f64;
        let pos = (date - d1).num_days() as f64;
        Some(v1 + (v2 - v1) * (pos / span))
    }
}

/// Cash series for one account: initial_balance anchored at the global series
/// start, then the account's dated Entry balances.
pub(crate) fn cash_series(account: &Account, data: &AppData, series_start: NaiveDate) -> DatedSeries {
    let mut points: Vec<(NaiveDate, f64)> = vec![(series_start, account.initial_balance)];
    for e in data.entries.iter().filter(|e| e.account_id == account.id) {
        points.push((e.date, e.balance));
    }
    DatedSeries::from_points(points)
}

/// Equity series for one property: share × (estimated_value − crd) per update.
/// No updates → flat purchase_price (mirrors compute_net_worth).
pub(crate) fn equity_series(property_id: &str, data: &AppData) -> DatedSeries {
    let prop = data.properties.iter().find(|p| p.id == property_id);
    let Some(prop) = prop else { return DatedSeries::from_points(vec![]) };
    let mut points: Vec<(NaiveDate, f64)> = data
        .property_updates
        .iter()
        .filter(|u| u.property_id == property_id)
        .map(|u| (u.date, (u.estimated_value - u.crd) * prop.share))
        .collect();
    if points.is_empty() {
        points.push((NaiveDate::MIN, prop.purchase_price * prop.share));
    }
    DatedSeries::from_points(points)
}
```

In `lib.rs`, add `pub mod history;` after `pub mod envelopes;`.

- [ ] **Step 4: Run** `cargo test dated_series` → green. **Step 5: Commit** `git commit -am "feat: dated series interpolation (history.rs)"`

---

### Task 5: `history.rs` — investment valuation (direct zone + anchored past)

**Files:**
- Modify: `src-tauri/src/history.rs`
- Modify: `src-tauri/src/storage.rs` (add `EnvelopeType::is_investment`)

- [ ] **Step 1: Write failing tests:**

```rust
    fn pos(ticker: &str, shares: f64, history: Vec<(NaiveDate, f64)>) -> Position {
        Position {
            id: format!("pos-{ticker}"), account_id: "pea".into(), ticker: ticker.into(),
            label: ticker.into(), shares, avg_cost: 10.0,
            shares_history: history.into_iter().map(|(date, shares)| crate::storage::SharesAt { date, shares }).collect(),
        }
    }

    fn prices_with(ticker: &str, points: &[(&str, f64)]) -> PriceHistory {
        let mut h = PriceHistory::default();
        h.merge_prices(ticker, points.iter().map(|(s, v)| (d(s), *v)).collect());
        h
    }

    #[test]
    fn direct_value_uses_dated_shares_times_close() {
        let prices = prices_with("BNP.PA", &[("2026-06-10", 70.0), ("2026-06-11", 72.0)]);
        let positions = vec![pos("BNP.PA", 42.0, vec![(d("2026-06-01"), 35.0), (d("2026-06-11"), 42.0)])];
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-10")), Some(35.0 * 70.0));
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-11")), Some(42.0 * 72.0));
    }

    #[test]
    fn direct_value_none_when_history_does_not_cover_date() {
        let prices = prices_with("BNP.PA", &[("2026-05-01", 70.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![(d("2026-06-01"), 35.0)])];
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-05-01")), None);
    }

    #[test]
    fn direct_value_falls_back_to_avg_cost_without_price() {
        let prices = PriceHistory::default();
        let positions = vec![pos("UNKNOWN", 10.0, vec![(d("2026-06-01"), 10.0)])];
        // 10 shares × avg_cost 10.0 (same fallback as build_portfolio_from_cache)
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-05")), Some(100.0));
    }

    #[test]
    fn anchored_value_passes_exactly_through_anchors() {
        let prices = prices_with("BNP.PA", &[("2026-01-31", 50.0), ("2026-02-15", 60.0), ("2026-02-28", 55.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0), (d("2026-02-28"), 1200.0)];
        let v = |day: &str| anchored_invest_value(&positions, &prices, &anchors, d(day)).unwrap();
        assert!((v("2026-01-31") - 1000.0).abs() < 1e-9);
        assert!((v("2026-02-28") - 1200.0).abs() < 1e-9);
        // index: I(31/01)=1750, I(15/02)=2100, I(28/02)=1925
        // affine: 1000 + (2100-1750) × (1200-1000)/(1925-1750) = 1400
        assert!((v("2026-02-15") - 1400.0).abs() < 1e-9);
    }

    #[test]
    fn anchored_value_degrades_to_linear_without_prices() {
        let prices = PriceHistory::default();
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-01"), 1000.0), (d("2026-01-11"), 2000.0)];
        let v = anchored_invest_value(&positions, &prices, &anchors, d("2026-01-06")).unwrap();
        assert!((v - 1500.0).abs() < 1e-9);
    }

    #[test]
    fn anchored_value_scales_by_index_before_first_anchor() {
        let prices = prices_with("BNP.PA", &[("2026-01-10", 50.0), ("2026-01-31", 100.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0)];
        // before the only anchor: scale by price index ratio 50/100
        let v = anchored_invest_value(&positions, &prices, &anchors, d("2026-01-10")).unwrap();
        assert!((v - 500.0).abs() < 1e-9);
    }
```

- [ ] **Step 2: Run** → compile failure.

- [ ] **Step 3: Implement.** In `storage.rs`, on `impl EnvelopeType` (next to `category()`):

```rust
    /// Mirrors the frontend sidebarSection(): accounts whose perf is tracked.
    pub fn is_investment(&self) -> bool {
        matches!(
            self,
            EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::Cto
                | EnvelopeType::AssuranceVie | EnvelopeType::Per | EnvelopeType::Pee
        )
    }
```

In `history.rs`:

```rust
/// Direct valuation: Σ shares_at(d) × close(d). None when any position's
/// shares_history doesn't cover `d` (pre-feature past → use anchoring).
/// A position without price data values at shares × avg_cost (same fallback
/// as build_portfolio_from_cache).
pub(crate) fn direct_invest_value(positions: &[Position], prices: &PriceHistory, date: NaiveDate) -> Option<f64> {
    let mut total = 0.0;
    for p in positions {
        let shares = p.shares_at(date)?;
        let unit = prices.close_on(&p.ticker, date).unwrap_or(p.avg_cost);
        total += shares * unit;
    }
    Some(total)
}

/// Price index shaped by CURRENT shares (the only quantities we know for the
/// pre-feature past). None when no position has any price data.
fn price_index(positions: &[Position], prices: &PriceHistory, date: NaiveDate) -> Option<f64> {
    let mut sum = 0.0;
    let mut any = false;
    for p in positions {
        if let Some(close) = prices.close_on(&p.ticker, date) {
            sum += p.shares * close;
            any = true;
        }
    }
    any.then_some(sum)
}

/// Anchored past valuation: between two anchors the curve follows the price
/// index, affinely rescaled to pass EXACTLY through both anchors. Degenerate
/// cases (flat/missing index) fall back to linear interpolation. Before the
/// first anchor, scale by index ratio; flat without index.
pub(crate) fn anchored_invest_value(
    positions: &[Position],
    prices: &PriceHistory,
    anchors: &[(NaiveDate, f64)],
    date: NaiveDate,
) -> Option<f64> {
    if anchors.is_empty() {
        return None;
    }
    let (d_first, v_first) = anchors[0];
    let (d_last, v_last) = anchors[anchors.len() - 1];

    if date <= d_first {
        if let (Some(i_d), Some(i_first)) = (price_index(positions, prices, date), price_index(positions, prices, d_first)) {
            if i_first > 0.0 {
                return Some(v_first * i_d / i_first);
            }
        }
        return Some(v_first);
    }
    if date >= d_last {
        return Some(v_last);
    }

    let idx = anchors.partition_point(|(d, _)| *d <= date);
    let (d1, v1) = anchors[idx - 1];
    let (d2, v2) = anchors[idx];

    if let (Some(i_d), Some(i1), Some(i2)) = (
        price_index(positions, prices, date),
        price_index(positions, prices, d1),
        price_index(positions, prices, d2),
    ) {
        if (i2 - i1).abs() > 1e-9 {
            return Some(v1 + (i_d - i1) * (v2 - v1) / (i2 - i1));
        }
    }
    // Linear fallback — exactly what we'd have drawn without Yahoo.
    let span = (d2 - d1).num_days() as f64;
    let pos = (date - d1).num_days() as f64;
    Some(v1 + (v2 - v1) * (pos / span))
}
```

- [ ] **Step 4: Run** `cargo test history` → green. **Step 5: Commit** `git commit -am "feat: investment daily valuation — direct zone + anchored past"`

---

### Task 6: `history.rs` — compute_history assembly + PeriodPerf

**Files:**
- Modify: `src-tauri/src/history.rs`

- [ ] **Step 1: Write failing tests:**

```rust
    fn base_data() -> AppData {
        // Reuse the shape of net_worth.rs::base_data(): one PEA account,
        // initial_balance 1000.0, EnvelopeType::Pea, no entries/properties.
        let mut data = crate::storage::AppData::default_data();
        data.accounts = vec![crate::storage::Account {
            id: "pea".into(), label: "PEA".into(), initial_balance: 1000.0, target: 0.0,
            color: "#fff".into(), target_history: HashMap::new(), total_deposits: None,
            envelope_type: crate::storage::EnvelopeType::Pea, opening_date: None,
            needs_typing: false, legacy_category: None,
        }];
        data.entries = vec![];
        data.positions = vec![];
        data.portfolio_snapshots = HashMap::new();
        data
    }

    #[test]
    fn history_spans_first_entry_to_today_and_ends_on_live_total() {
        let mut data = base_data();
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 1100.0, deductible: false,
        });
        let today = d("2026-06-11");
        let (points, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert_eq!(points.first().unwrap().date, d("2026-06-01"));
        assert_eq!(points.last().unwrap().date, today);
        assert!((points.last().unwrap().total - 1100.0).abs() < 1e-9);
    }

    #[test]
    fn period_perf_subtracts_window_contributions() {
        let mut data = base_data();
        // start: balance 1000 on 2026-05-01; versement 200 on 2026-06-01, balance 1300
        data.entries.push(crate::storage::Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2026-05-01"),
            contribution: 0.0, balance: 1000.0, deductible: false,
        });
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 200.0, balance: 1300.0, deductible: false,
        });
        let today = d("2026-06-11");
        let (_, perf) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let m1 = perf.m1.unwrap();
        // V_start (2026-05-11, interpolated) ≈ 1096.77 ; V_end 1300 ; versements fenêtre 200
        let v_start = 1000.0 + 300.0 * (10.0 / 31.0);
        assert!((m1.gain_eur - (1300.0 - v_start - 200.0)).abs() < 1e-6);
        assert!((m1.gain_pct.unwrap() - (m1.gain_eur / v_start * 100.0)).abs() < 1e-6);
    }

    #[test]
    fn period_perf_all_matches_lifetime_formula() {
        // INVARIANT: « Tout » = exactly the existing lifetime perf
        // (gain / lifetimeVersed, with lifetimeVersed = total_deposits
        //  ?? initial_balance + Σ contributions) — mirrors accountRows.ts.
        let mut data = base_data();
        data.accounts[0].total_deposits = Some(1200.0);
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 200.0, balance: 1500.0, deductible: false,
        });
        let (_, perf) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        let all = perf.all.unwrap();
        assert!((all.gain_eur - (1500.0 - 1200.0)).abs() < 1e-9);
        assert!((all.gain_pct.unwrap() - (300.0 / 1200.0 * 100.0)).abs() < 1e-9);
    }

    #[test]
    fn livret_accounts_are_in_total_but_not_in_perf() {
        let mut data = base_data();
        data.accounts[0].envelope_type = crate::storage::EnvelopeType::LivretA;
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 500.0, balance: 1500.0, deductible: false,
        });
        let (points, perf) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        assert!((points.last().unwrap().total - 1500.0).abs() < 1e-9);
        assert!(perf.all.is_none()); // no investment account → no perf
    }

    #[test]
    fn empty_data_yields_empty_history() {
        let data = base_data();
        let (points, perf) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        assert!(points.is_empty());
        assert!(perf.m1.is_none());
    }
```

- [ ] **Step 2: Run** → compile failure.

- [ ] **Step 3: Implement** in `history.rs`:

```rust
#[derive(Debug, Clone, Serialize)]
pub struct DailyPoint {
    pub date: NaiveDate,
    pub total: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PerfStat {
    pub gain_eur: f64,
    /// Percentage points (e.g. 5.2 = +5,2 %). None when the basis is ≤ 0.
    pub gain_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct PeriodPerf {
    pub m1: Option<PerfStat>,
    pub m3: Option<PerfStat>,
    pub y1: Option<PerfStat>,
    pub all: Option<PerfStat>,
}

/// Earliest date with any user data (entries, portfolio snapshots, property updates).
pub fn earliest_date(data: &AppData) -> Option<NaiveDate> {
    let entry_min = data.entries.iter().map(|e| e.date).min();
    let snap_min = data
        .portfolio_snapshots
        .keys()
        .filter_map(|k| NaiveDate::parse_from_str(&format!("{}-01", &k[..7]), "%Y-%m-%d").ok())
        .min();
    let prop_min = data.property_updates.iter().map(|u| u.date).min();
    [entry_min, snap_min, prop_min].into_iter().flatten().min()
}

/// Last day of the month encoded in a portfolio_snapshots key prefix "YYYY-MM".
fn month_end(prefix: &str) -> Option<NaiveDate> {
    let first = NaiveDate::parse_from_str(&format!("{prefix}-01"), "%Y-%m-%d").ok()?;
    let next = if first.month() == 12 {
        NaiveDate::from_ymd_opt(first.year() + 1, 1, 1)?
    } else {
        NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1)?
    };
    Some(next - chrono::Duration::days(1))
}

/// Anchors for one account's invest part: month-end portfolio snapshots,
/// capped at today, plus the live value as final anchor.
fn invest_anchors(
    account_id: &str,
    data: &AppData,
    portfolio_values: &HashMap<String, f64>,
    today: NaiveDate,
) -> Vec<(NaiveDate, f64)> {
    let suffix = format!("_{account_id}");
    let mut anchors: Vec<(NaiveDate, f64)> = data
        .portfolio_snapshots
        .iter()
        .filter(|(k, _)| k.ends_with(&suffix) && k.len() > 7)
        .filter_map(|(k, v)| month_end(&k[..7]).map(|d| (d, *v)))
        .filter(|(d, _)| *d < today)
        .collect();
    if let Some(live) = portfolio_values.get(account_id) {
        anchors.push((today, *live));
    }
    anchors.sort_by_key(|(d, _)| *d);
    anchors
}

pub fn compute_history(
    data: &AppData,
    prices: &PriceHistory,
    portfolio_values: &HashMap<String, f64>,
    today: NaiveDate,
) -> (Vec<DailyPoint>, PeriodPerf) {
    let Some(start) = earliest_date(data) else {
        return (vec![], lifetime_only_perf(data, portfolio_values));
    };

    // Pre-build per-account machinery.
    struct AccountCtx<'a> {
        account: &'a Account,
        cash: DatedSeries,
        positions: Vec<&'a Position>,
        anchors: Vec<(NaiveDate, f64)>,
    }
    let contexts: Vec<AccountCtx> = data
        .accounts
        .iter()
        .map(|account| AccountCtx {
            account,
            cash: cash_series(account, data, start),
            positions: data.positions.iter().filter(|p| p.account_id == account.id).collect(),
            anchors: invest_anchors(&account.id, data, portfolio_values, today),
        })
        .collect();
    let equity_seriess: Vec<DatedSeries> =
        data.properties.iter().map(|p| equity_series(&p.id, data)).collect();

    let mut points = Vec::new();
    let mut invest_by_date: HashMap<NaiveDate, f64> = HashMap::new();
    let mut date = start;
    while date <= today {
        let mut total = 0.0;
        let mut invest_total = 0.0;
        for ctx in &contexts {
            let cash = ctx.cash.value_at(date).unwrap_or(ctx.account.initial_balance);
            let positions_owned: Vec<Position> = ctx.positions.iter().map(|p| (*p).clone()).collect();
            let invest = if ctx.positions.is_empty() {
                0.0
            } else if date == today {
                // Today always uses the live value when available.
                portfolio_values.get(&ctx.account.id).copied().unwrap_or_else(|| {
                    direct_invest_value(&positions_owned, prices, date).unwrap_or(0.0)
                })
            } else {
                direct_invest_value(&positions_owned, prices, date)
                    .or_else(|| anchored_invest_value(&positions_owned, prices, &ctx.anchors, date))
                    .unwrap_or(0.0)
            };
            let value = cash + invest;
            total += value;
            if ctx.account.envelope_type.is_investment() {
                invest_total += value;
            }
        }
        for eq in &equity_seriess {
            total += eq.value_at(date).unwrap_or(0.0);
        }
        invest_by_date.insert(date, invest_total);
        points.push(DailyPoint { date, total });
        date += chrono::Duration::days(1);
    }

    // Per-window perf: gain = V_end − V_start − versements(fenêtre).
    let window_perf = |months: u32| -> Option<PerfStat> {
        let raw_start = today.checked_sub_months(chrono::Months::new(months))?;
        let w_start = raw_start.max(start); // clamp: window can't predate the data
        let v_start = *invest_by_date.get(&w_start)?;
        let v_end = *invest_by_date.get(&today)?;
        let versements: f64 = data
            .entries
            .iter()
            .filter(|e| {
                e.date > w_start
                    && e.date <= today
                    && data
                        .accounts
                        .iter()
                        .any(|a| a.id == e.account_id && a.envelope_type.is_investment())
            })
            .map(|e| e.contribution)
            .sum();
        let gain_eur = v_end - v_start - versements;
        let gain_pct = (v_start > 0.0).then(|| gain_eur / v_start * 100.0);
        Some(PerfStat { gain_eur, gain_pct })
    };

    let perf = PeriodPerf {
        m1: window_perf(1),
        m3: window_perf(3),
        y1: window_perf(12),
        all: lifetime_only_perf(data, portfolio_values).all,
    };
    (points, perf)
}

/// « Tout » replicates the existing lifetime perf EXACTLY (accountRows.ts):
/// per investment account, versed = total_deposits ?? initial_balance + Σ contributions,
/// current = latest cash balance + live portfolio value.
fn lifetime_only_perf(data: &AppData, portfolio_values: &HashMap<String, f64>) -> PeriodPerf {
    let mut gain = 0.0;
    let mut versed_total = 0.0;
    let mut any = false;
    for account in data.accounts.iter().filter(|a| a.envelope_type.is_investment()) {
        any = true;
        let contributions: f64 = data
            .entries
            .iter()
            .filter(|e| e.account_id == account.id)
            .map(|e| e.contribution)
            .sum();
        let versed = account.total_deposits.unwrap_or(account.initial_balance + contributions);
        let cash = crate::storage::latest_balance(data, account);
        let current = cash + portfolio_values.get(&account.id).copied().unwrap_or(0.0);
        gain += current - versed;
        versed_total += versed;
    }
    let all = (any && versed_total > 0.0).then(|| PerfStat {
        gain_eur: gain,
        gain_pct: Some(gain / versed_total * 100.0),
    });
    PeriodPerf { m1: None, m3: None, y1: None, all }
}
```

Note: check `storage::latest_balance(data, account)` signature (used by `net_worth.rs:29`) and match it. If `window_perf` can't find `w_start` in `invest_by_date` (clamped before first point), return None — the `?` handles it.

- [ ] **Step 4: Run** `cargo test history` → green; adjust the m1 expected value if the interpolation maths differ — work out the exact expectation, don't loosen the tolerance. **Step 5: Commit** `git commit -am "feat: compute_history daily series + period perf"`

---

### Task 7: Wire into DashboardData (Tauri + web server)

**Files:**
- Modify: `src-tauri/src/commands/mod.rs` (DashboardData struct, get_all_data)
- Modify: `src-tauri/src/web_server.rs:190-314` (same additions)

- [ ] **Step 1: Add fields to `DashboardData`** (commands/mod.rs:27-47):

```rust
    pub history: Vec<crate::history::DailyPoint>,
    pub period_perf: crate::history::PeriodPerf,
```

- [ ] **Step 2: In `get_all_data` (commands/mod.rs)**, right after the `let data = if snapshot_created {...}` reload block (~line 145), insert:

```rust
    // Seed shares_history for legacy positions (one-shot, cheap no-op after)
    let data = if data.positions.iter().any(|p| p.shares_history.is_empty()) {
        let _ = storage::seed_shares_history(&profile);
        storage::load_data(&profile).unwrap_or(data)
    } else {
        data
    };

    // Daily history: fill the price cache's missing tail, then compute
    let (history, period_perf) = {
        let mut price_hist = crate::price_history::load();
        if let Some(earliest) = crate::history::earliest_date(&data) {
            let mut hist_tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
            hist_tickers.sort();
            hist_tickers.dedup();
            if crate::price_history::ensure_price_history(&mut price_hist, &hist_tickers, earliest, today).await {
                crate::price_history::save(&price_hist);
            }
        }
        crate::history::compute_history(&data, &price_hist, &portfolio_values, today)
    };
```

And add to the final `Ok(DashboardData { ... })`: `history, period_perf,`.

- [ ] **Step 3: Same two insertions in `web_server.rs`** `get_all_data` (after its snapshot-reload block ~line 282, and `history, period_perf,` in the `DashboardData` literal at ~line 293). Note the web handler builds `profile` from the URL path — same variable name.

- [ ] **Step 4: Run** `cargo test` → all green; `cargo build` → clean. **Step 5: Commit** `git commit -am "feat: history + period_perf in DashboardData (tauri + web parity)"`

---

### Task 8: TS types + AppDataContext exposure

**Files:**
- Modify: `src/types.ts` (Position ~line 121, DashboardData ~line 220)
- Modify: `src/AppDataContext.tsx`

- [ ] **Step 1: types.ts** — extend `Position`:

```ts
export interface SharesAt {
  date: string;
  shares: number;
}

export interface Position {
  id: string;
  account_id: string;
  ticker: string;
  label: string;
  shares: number;
  avg_cost: number;
  shares_history: SharesAt[];
}
```

Add new types and extend `DashboardData`:

```ts
export interface DailyPoint {
  date: string; // YYYY-MM-DD
  total: number;
}

export interface PerfStat {
  gain_eur: number;
  gain_pct: number | null;
}

export interface PeriodPerf {
  m1: PerfStat | null;
  m3: PerfStat | null;
  y1: PerfStat | null;
  all: PerfStat | null;
}

export interface DashboardData {
  // ... existing fields unchanged ...
  history: DailyPoint[];
  period_perf: PeriodPerf;
}
```

- [ ] **Step 2: AppDataContext.tsx** — add to the `AppData` interface: `history: DailyPoint[]; periodPerf: PeriodPerf | null;`. Add state `const [history, setHistory] = useState<DailyPoint[]>([]);` and `const [periodPerf, setPeriodPerf] = useState<PeriodPerf | null>(null);`. In `reload()`: `setHistory(data.history ?? []); setPeriodPerf(data.period_perf ?? null);`. Add both to the `value` object. Import the types.

- [ ] **Step 3: Run** `npx vitest run` → green (additive change). `npx tsc --noEmit` if a typecheck script exists, else `npm run build`. **Step 4: Commit** `git commit -am "feat: history + period_perf types and context plumbing"`

---

### Task 9: Chart series utils (date slicing, downsample, perf formatting)

**Files:**
- Create: `src/utils/chartSeries.ts`
- Create: `src/utils/__tests__/chartSeries.test.ts`

- [ ] **Step 1: Write failing tests** (`src/utils/__tests__/chartSeries.test.ts`):

```ts
import { describe, expect, it } from "vitest";
import { buildChartPoints, downsample, formatPerfStat, PERIOD_DELTA_LABEL, periodKey, sliceByDate } from "../chartSeries";
import type { DailyPoint, PerfStat } from "../../types";

const mkHistory = (n: number, start = "2026-01-01"): DailyPoint[] => {
  const out: DailyPoint[] = [];
  const d = new Date(start);
  for (let i = 0; i < n; i++) {
    out.push({ date: d.toISOString().slice(0, 10), total: 1000 + i });
    d.setDate(d.getDate() + 1);
  }
  return out;
};

describe("chartSeries", () => {
  it("buildChartPoints maps date → fr label", () => {
    const pts = buildChartPoints([{ date: "2026-06-12", total: 50000 }]);
    expect(pts[0].value).toBe(50000);
    expect(pts[0].label).toMatch(/12/);
  });

  it("sliceByDate keeps only the period window", () => {
    const pts = buildChartPoints(mkHistory(400));
    const today = new Date("2027-02-04");
    expect(sliceByDate(pts, "1M", today).length).toBeLessThanOrEqual(32);
    expect(sliceByDate(pts, "1A", today).length).toBeLessThanOrEqual(367);
    expect(sliceByDate(pts, "Tout", today).length).toBe(400);
  });

  it("downsample caps point count and keeps last point", () => {
    const pts = buildChartPoints(mkHistory(3000));
    const ds = downsample(pts, 1500);
    expect(ds.length).toBeLessThanOrEqual(1500);
    expect(ds[ds.length - 1]).toEqual(pts[pts.length - 1]);
  });

  it("periodKey maps tabs to PeriodPerf keys", () => {
    expect(periodKey("1M")).toBe("m1");
    expect(periodKey("3M")).toBe("m3");
    expect(periodKey("1A")).toBe("y1");
    expect(periodKey("Tout")).toBe("all");
  });

  it("formatPerfStat renders both units and handles null", () => {
    const money = (n: number) => `${n.toFixed(0)} €`;
    const stat: PerfStat = { gain_eur: 250, gain_pct: 5.25 };
    expect(formatPerfStat(stat, "eur", money, "EUR")).toBe("+250 €");
    expect(formatPerfStat(stat, "pct", money, "EUR")).toBe("+5,3 %");
    expect(formatPerfStat(null, "pct", money, "EUR")).toBeUndefined();
    expect(formatPerfStat({ gain_eur: 250, gain_pct: null }, "pct", money, "EUR")).toBe("+250 €");
  });

  it("PERIOD_DELTA_LABEL covers every period", () => {
    expect(Object.keys(PERIOD_DELTA_LABEL)).toEqual(["1M", "3M", "1A", "Tout"]);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run chartSeries` → fails (module missing).

- [ ] **Step 3: Implement** `src/utils/chartSeries.ts`:

```ts
import type { DailyPoint, PerfStat, PeriodPerf } from "../types";
import type { Period } from "../components/PeriodTabs";

export interface ChartPoint {
  date: string;
  label: string;
  value: number;
}

export function buildChartPoints(history: DailyPoint[]): ChartPoint[] {
  return history.map((p) => ({
    date: p.date,
    label: new Date(p.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
    value: p.total,
  }));
}

const WINDOW_MONTHS: Record<Period, number | null> = { "1M": 1, "3M": 3, "1A": 12, Tout: null };

export function sliceByDate(points: ChartPoint[], period: Period, today = new Date()): ChartPoint[] {
  const months = WINDOW_MONTHS[period];
  if (months == null) return points;
  const cutoff = new Date(today);
  cutoff.setMonth(cutoff.getMonth() - months);
  const iso = cutoff.toISOString().slice(0, 10);
  return points.filter((p) => p.date >= iso);
}

/** Keep recharts fluid on multi-year ranges; always keeps the last point. */
export function downsample(points: ChartPoint[], maxPoints = 1500): ChartPoint[] {
  if (points.length <= maxPoints) return points;
  const step = Math.ceil(points.length / maxPoints);
  const out = points.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

export function periodKey(period: Period): keyof PeriodPerf {
  return ({ "1M": "m1", "3M": "m3", "1A": "y1", Tout: "all" } as const)[period];
}

export const PERIOD_DELTA_LABEL: Record<Period, string> = {
  "1M": "sur 1 mois",
  "3M": "sur 3 mois",
  "1A": "sur 1 an",
  Tout: "depuis le début",
};

export function formatPerfStat(
  stat: PerfStat | null | undefined,
  unit: "pct" | "eur",
  money: (n: number, c?: string) => string,
  currency: string,
): string | undefined {
  if (!stat) return undefined;
  if (unit === "eur" || stat.gain_pct == null) {
    return `${stat.gain_eur >= 0 ? "+" : ""}${money(stat.gain_eur, currency)}`;
  }
  return `${stat.gain_pct >= 0 ? "+" : ""}${stat.gain_pct.toFixed(1).replace(".", ",")} %`;
}
```

- [ ] **Step 4: Run** `npx vitest run chartSeries` → green. **Step 5: Commit** `git commit -am "feat: chart series utils — date slicing, downsample, perf formatting"`

---

### Task 10: Hero with chart background + DashboardPage rewiring + remove doublon

**Files:**
- Modify: `src/components/Hero.tsx`, `src/components/Hero.css`
- Modify: `src/components/NetWorthAreaChart.tsx`
- Modify: `src/pages/DashboardPage.tsx`, `src/pages/DashboardPage.css`
- Modify existing tests: `src/components/__tests__/NetWorthAreaChart.test.tsx`, `src/components/__tests__/DashboardPage.test.tsx` (and any test referencing « Projections au rythme actuel »)

- [ ] **Step 1: NetWorthAreaChart** — add `height` and `background` props:

```tsx
interface Props {
  data: NetWorthPoint[];
  currency: string;
  height?: number;
  /** Background mode: no axis, fills its container (hero usage). */
  background?: boolean;
}

export function NetWorthAreaChart({ data, currency, height = 160, background = false }: Props) {
  if (data.length === 0) {
    return background ? null : <div className="nwchart-empty">Pas encore d'historique</div>;
  }
  return (
    <div className={background ? "nwchart nwchart-bg" : "nwchart"}>
      <ResponsiveContainer width="100%" height={background ? "100%" : height}>
        <AreaChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
          {/* defs unchanged */}
          {!background && (
            <XAxis dataKey="label" stroke="var(--text-secondary)" fontSize={10} tickLine={false} axisLine={false} />
          )}
          {/* Tooltip + Area unchanged */}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
```

- [ ] **Step 2: Hero** — accept the chart + tabs as slots, generalize the delta:

```tsx
import type { ReactNode } from "react";

interface Props {
  netWorth: number;
  currency: string;
  annualPctText: string;
  objectiveLabel?: string;
  periodDelta?: number;
  periodDeltaLabel?: string;
  perfText?: string;
  onPerfClick?: () => void;
  chart?: ReactNode;
  periodTabs?: ReactNode;
}

export function Hero({ netWorth, currency, annualPctText, objectiveLabel, periodDelta, periodDeltaLabel, perfText, onPerfClick, chart, periodTabs }: Props) {
  const money = useMoney();
  return (
    <section className={chart ? "hero hero-with-chart" : "hero"}>
      {chart && <div className="hero-chart-bg">{chart}</div>}
      {periodTabs && <div className="hero-period-tabs">{periodTabs}</div>}
      <div className="hero-content">
        <div className="hero-block hero-primary">
          <div className="hero-label">Patrimoine net</div>
          <div className="hero-num">{money(netWorth, currency)}</div>
          {periodDelta !== undefined && (
            <div className="hero-sub">
              <b className={periodDelta >= 0 ? "positive" : "negative"}>
                {periodDelta >= 0 ? "+" : ""}{money(periodDelta, currency)}
              </b> {periodDeltaLabel ?? "sur la période"}
            </div>
          )}
        </div>
        {/* Progression annuelle, Performance, Objectif blocks unchanged */}
      </div>
    </section>
  );
}
```

(Keep the existing « Progression annuelle » / « Performance » / « Objectif » blocks verbatim, just nested inside `.hero-content`.)

- [ ] **Step 3: Hero.css** — append:

```css
.hero-with-chart {
  position: relative;
  min-height: 280px;
  overflow: hidden;
  align-items: flex-start;
}
.hero-chart-bg {
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 62%;
  opacity: 0.9;
  -webkit-mask-image: linear-gradient(to top, black 70%, transparent 100%);
  mask-image: linear-gradient(to top, black 70%, transparent 100%);
}
.hero-chart-bg .nwchart-bg { height: 100%; }
.hero-period-tabs {
  position: absolute;
  top: 16px; right: 16px;
  z-index: 2;
}
.hero-content {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 32px;
  pointer-events: none;       /* let chart hover-tooltips work under the KPIs */
}
.hero-content .hero-perf-btn { pointer-events: auto; }
```

Adapt to the existing `.hero` flex rules when appending (read Hero.css first; if `.hero` already defines `display:flex; gap`, move those onto `.hero-content` for the with-chart variant).

- [ ] **Step 4: DashboardPage** — replace the monthly series + separate chart section + standalone projections section:

Remove: the whole `fullMonthData` IIFE (lines 57-79), `monthDelta` block (81-87), `chartData` (90), the `<section>` with `<PeriodTabs>+<NetWorthAreaChart>` (160-166), and the « Projections au rythme actuel » section (189-201, the doublon — `UltimateTargetCard` already renders the same checkpoints). Also remove the now-unused imports (`YearlyCheckpoints`, `computeYearlyCheckpoints`, `computeUltimateMonthlyGrowth`, `slicePeriod` if unused) and the `ultimateCheckpoints`/`monthlyGrowth` computation if only used by the removed section (check: `monthlyGrowth` is NOT used elsewhere in this file after removal).

Add:

```tsx
import { buildChartPoints, downsample, formatPerfStat, PERIOD_DELTA_LABEL, periodKey, sliceByDate } from "../utils/chartSeries";
// in the component:
const { history, periodPerf } = useAppData(); // add to the destructuring

const chartData = (() => {
  const pts = sliceByDate(buildChartPoints(history), period);
  return period === "Tout" ? downsample(pts) : pts;
})();

const periodDelta = chartData.length >= 2
  ? chartData[chartData.length - 1].value - chartData[0].value
  : undefined;

const perfText = formatPerfStat(periodPerf?.[periodKey(period)], unit, money, currency);
```

Hero usage:

```tsx
<Hero
  netWorth={netWorthValue}
  currency={currency}
  annualPctText={annualPctText}
  periodDelta={periodDelta}
  periodDeltaLabel={PERIOD_DELTA_LABEL[period]}
  perfText={perfText}
  onPerfClick={toggleUnit}
  chart={<NetWorthAreaChart data={chartData} currency={currency} background />}
  periodTabs={<PeriodTabs value={period} onChange={setPeriod} />}
/>
```

The old `invRows`-based `perfText` computation (lines 96-104) is replaced by `formatPerfStat`; keep `invRows`/`livretRows` (still used by the répartition section). Delete `slicePeriod` from `PeriodTabs.tsx` only if no other file imports it (`grep -rn "slicePeriod" src/`).

- [ ] **Step 5: Update tests.** Run `npx vitest run` — fix the failures this refactor causes, which are legitimate spec changes:
  - `DashboardPage.test.tsx`: provide `history`/`period_perf` in the mocked `DashboardData`; assertions on « Projections au rythme actuel » must be removed; perf KPI assertions now follow `period_perf`.
  - `NetWorthAreaChart.test.tsx`: existing default-mode tests stay green; add one test that `background` mode renders no axis and returns null on empty data.
  - Any snapshot of Hero: update for the new wrapper.

  Add a regression test (in `DashboardPage.test.tsx`) that the checkpoints appear ONCE: `expect(screen.queryAllByText(/2027/).length)` consistent with a single YearlyCheckpoints render — adapt to the existing test fixtures.

- [ ] **Step 6: Run** `npx vitest run` → green, `npm run build` → clean. **Step 7: Commit** `git commit -am "feat: hero with daily chart background, period-driven KPIs, remove duplicate projections"`

---

### Task 11: Funding nudge in PositionForm

**Files:**
- Modify: `src/components/PositionForm.tsx`, `src/components/PositionForm.css`
- Create: `src/components/__tests__/PositionForm.test.tsx`

The nudge fires when adding a position (shares go 0 → N, i.e. a buy). `update_position` has no UI today, so add-time is the only entry point.

- [ ] **Step 1: Write failing tests:**

```tsx
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PositionForm } from "../PositionForm";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    entries: [
      { id: "e1", account_id: "pea", date: "2026-06-01", contribution: 0, balance: 2000, deductible: false },
    ],
  }),
}));

const accounts = [{ id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0 }] as never;

async function fillAndSubmit() {
  invokeMock.mockResolvedValue([]);
  render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={vi.fn()} />);
  // bypass ticker search: set via search result selection is heavy — type then pick
  fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "BNP" } });
  invokeMock.mockResolvedValueOnce([{ symbol: "BNP.PA", name: "BNP Paribas", exchange: "PAR", quote_type: "EQUITY" }]);
  await waitFor(() => screen.getByText("BNP.PA"));
  fireEvent.click(screen.getByText("BNP.PA"));
  fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "10" } });
  fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "50" } });
  fireEvent.click(screen.getByText("AJOUTER"));
}

describe("PositionForm funding nudge", () => {
  beforeEach(() => invokeMock.mockReset());

  it("shows the funding question instead of submitting directly", async () => {
    await fillAndSubmit();
    expect(await screen.findByText(/Financé comment/)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("add_position", expect.anything());
  });

  it("versement: adds position then a contribution entry at unchanged cash", async () => {
    await fillAndSubmit();
    await screen.findByText(/Financé comment/);
    fireEvent.click(screen.getByLabelText(/Nouveau versement/));
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_position", expect.objectContaining({ shares: 10 })));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({
      accountId: "pea", contribution: 500, balance: 2000, deductible: false,
    }));
  });

  it("cash du compte: adds position then lowers the cash balance", async () => {
    await fillAndSubmit();
    await screen.findByText(/Financé comment/);
    fireEvent.click(screen.getByLabelText(/Cash déjà sur le compte/));
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({
      contribution: 0, balance: 1500,
    })));
  });

  it("rien: adds the position without any entry", async () => {
    await fillAndSubmit();
    await screen.findByText(/Financé comment/);
    fireEvent.click(screen.getByLabelText(/Dividendes réinvestis/));
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_position", expect.anything()));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });
});
```

(Adapt render/selectors to the project's existing testing-library setup — see `EntryFormModal.test.tsx` for the established mocking pattern, reuse it.)

- [ ] **Step 2: Run** → fails.

- [ ] **Step 3: Implement.** In `PositionForm.tsx`:

```tsx
import { useAppData } from "../AppDataContext";

type Funding = "versement" | "cash" | "rien";

// inside the component:
const { entries } = useAppData();
const [step, setStep] = useState<"form" | "funding">("form");
const [funding, setFunding] = useState<Funding>("versement");
const [fundingAmount, setFundingAmount] = useState("");

const lastCash = (acctId: string): number => {
  const accountEntries = entries
    .filter((e) => e.account_id === acctId)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === acctId)?.initial_balance ?? 0;
};
```

`handleSubmit` becomes a two-step flow:

```tsx
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!ticker || !shares || !avgCost) return;
  const cost = parseFloat(shares) * parseFloat(avgCost);
  setFundingAmount(cost.toFixed(2));
  setStep("funding");
};

const confirmAdd = async () => {
  await invoke("add_position", {
    accountId, ticker, label,
    shares: parseFloat(shares),
    avgCost: parseFloat(avgCost),
  });
  const amount = parseFloat(fundingAmount) || 0;
  const today = new Date().toISOString().slice(0, 10);
  if (funding === "versement" && amount > 0) {
    await invoke("add_entry", {
      accountId, date: today, contribution: amount,
      balance: lastCash(accountId), deductible: false,
    });
  } else if (funding === "cash" && amount > 0) {
    await invoke("add_entry", {
      accountId, date: today, contribution: 0,
      balance: lastCash(accountId) - amount, deductible: false,
    });
  }
  setQuery(""); setTicker(""); setLabel(""); setShares(""); setAvgCost("");
  setStep("form"); setFunding("versement");
  onPositionAdded();
};
```

Funding step JSX (rendered instead of the add form when `step === "funding"`):

```tsx
<div className="pf-funding">
  <p className="pf-funding-title">
    {shares} parts de {ticker} (~{fundingAmount} €). Financé comment ?
  </p>
  <label className="pf-funding-option">
    <input type="radio" name="funding" checked={funding === "versement"} onChange={() => setFunding("versement")} />
    Nouveau versement — crée le versement automatiquement
  </label>
  <label className="pf-funding-option">
    <input type="radio" name="funding" checked={funding === "cash"} onChange={() => setFunding("cash")} />
    Cash déjà sur le compte — ajuste le solde (−{fundingAmount} €)
  </label>
  <label className="pf-funding-option">
    <input type="radio" name="funding" checked={funding === "rien"} onChange={() => setFunding("rien")} />
    Dividendes réinvestis / rien à faire
  </label>
  <div className="pf-funding-amount">
    <label className="form-label">Montant</label>
    <input className="form-input" type="number" step="any" value={fundingAmount}
      onChange={(e) => setFundingAmount(e.target.value)} disabled={funding === "rien"} />
  </div>
  <div className="pf-funding-actions">
    <button type="button" className="form-submit" onClick={confirmAdd}>CONFIRMER</button>
    <button type="button" className="form-cancel" onClick={() => setStep("form")}>Retour</button>
  </div>
</div>
```

CSS: append `.pf-funding { display:flex; flex-direction:column; gap:10px; }`, `.pf-funding-option { display:flex; gap:8px; align-items:center; font-size:13px; }`, `.pf-funding-actions { display:flex; gap:8px; }` to `PositionForm.css` (match existing form styles).

- [ ] **Step 4: Run** `npx vitest run PositionForm` → green; full `npx vitest run` → green. **Step 5: Commit** `git commit -am "feat: funding nudge on position add (versement / cash / dividendes)"`

---

### Task 12: Optional brick — « Dividendes reçus (est.) » display

**Files:**
- Modify: `src-tauri/src/history.rs` (+ tests), `src-tauri/src/commands/mod.rs`, `src-tauri/src/web_server.rs`
- Modify: `src/types.ts`, `src/AppDataContext.tsx`, `src/pages/InvestissementsPage.tsx`

Display-only, NEVER fed into valuation/perf (spec §Décisions 7). Droppable if the schedule slips.

- [ ] **Step 1: Rust test:**

```rust
    #[test]
    fn dividends_received_uses_shares_at_ex_date() {
        let mut data = base_data();
        data.positions = vec![pos("BNP.PA", 42.0, vec![(d("2026-01-01"), 35.0), (d("2026-06-01"), 42.0)])];
        let mut prices = PriceHistory::default();
        prices.merge_dividends("BNP.PA", vec![
            crate::price_history::DividendEvent { date: d("2026-05-20"), amount: 4.6 },  // 35 shares
            crate::price_history::DividendEvent { date: d("2025-05-20"), amount: 4.0 },  // history doesn't cover → skipped
        ]);
        let received = compute_dividends(&data, &prices);
        assert_eq!(received.len(), 1);
        assert!((received[0].amount - 35.0 * 4.6).abs() < 1e-9);
        assert_eq!(received[0].account_id, "pea");
    }
```

- [ ] **Step 2: Implement** in `history.rs`:

```rust
#[derive(Debug, Clone, Serialize)]
pub struct DividendReceived {
    pub account_id: String,
    pub ticker: String,
    /// Ex-dividend date (gross estimate — display only).
    pub date: NaiveDate,
    pub amount: f64,
}

/// Estimated dividends: shares held at the ex-date × gross amount per share.
/// Skips dates the shares_history doesn't cover (no invented quantities).
pub fn compute_dividends(data: &AppData, prices: &PriceHistory) -> Vec<DividendReceived> {
    let mut out = Vec::new();
    for position in &data.positions {
        let Some(events) = prices.dividends.get(&position.ticker) else { continue };
        for ev in events {
            if let Some(shares) = position.shares_at(ev.date) {
                if shares > 0.0 {
                    out.push(DividendReceived {
                        account_id: position.account_id.clone(),
                        ticker: position.ticker.clone(),
                        date: ev.date,
                        amount: shares * ev.amount,
                    });
                }
            }
        }
    }
    out.sort_by_key(|r| r.date);
    out
}
```

Wire: `DashboardData` += `pub dividends_received: Vec<crate::history::DividendReceived>,`; in both `get_all_data`s, compute inside the same block that loads `price_hist`: `let dividends_received = crate::history::compute_dividends(&data, &price_hist);` (return it alongside `(history, period_perf)` — change the block to yield a 3-tuple).

- [ ] **Step 3: Frontend.** types.ts: `export interface DividendReceived { account_id: string; ticker: string; date: string; amount: number; }`, DashboardData += `dividends_received: DividendReceived[]`. AppDataContext: expose `dividendsReceived: DividendReceived[]` (same pattern as Task 8). InvestissementsPage, under the header:

```tsx
const { dividendsReceived } = useAppData();
const money = useMoney(); // import { useMoney } from "../utils/money";
const cutoff = new Date();
cutoff.setFullYear(cutoff.getFullYear() - 1);
const iso = cutoff.toISOString().slice(0, 10);
const divs12m = dividendsReceived.filter((d) => d.date >= iso).reduce((s, d) => s + d.amount, 0);
```

```tsx
{divs12m > 0 && (
  <p className="section-page-dividends">
    Dividendes reçus (est., 12 mois) : <b>{money(divs12m, currency)}</b>
  </p>
)}
```

Add `currency` to the `useAppData()` destructuring; style `.section-page-dividends` in `section-page.css` (muted secondary text, 13px).

- [ ] **Step 4: Run** `cargo test && npx vitest run && npm run build` → green. **Step 5: Commit** `git commit -am "feat: estimated dividends received (display only)"`

---

### Task 13: Full verification + merge prep

- [ ] **Step 1:** `cd src-tauri && cargo test` → all green. `cd .. && npx vitest run` → all green. `npm run build` → clean.
- [ ] **Step 2: Manual smoke** (needs network): `SCRAT_DATA_DIR=$(mktemp -d) SCRAT_CACHE_DIR=$(mktemp -d) cargo run` is NOT how this app launches — instead run `npm run tauri dev` if a visual check is wanted, otherwise leave the visual pass to Régis (the standing "vérif visuelle" backlog item covers it). At minimum, verify the cache file appears at `~/Library/Caches/scrat/price_history.json` after one real launch and that the curve covers day-level dates.
- [ ] **Step 3:** Verify the feature branch tip contains all commits (`git log --oneline main..HEAD`), then merge: `git checkout main && git merge feature/daily-perf-tracking` — **check the merge output for "leaving N commits behind" anomalies and confirm `git log` shows every task commit** (lesson from the phase-2 detached-HEAD incident).

---

## Self-review notes (already applied)

- Spec coverage: §1→Task 1, §2→Tasks 4-6, §3→Tasks 2-3, §4→Tasks 7-10, nudge→Task 11, dividends→Task 12, invariants→Tasks 6/10 tests.
- « Tout » invariant locked by `period_perf_all_matches_lifetime_formula` (Rust) and the DashboardPage test update (TS).
- Type consistency: `DailyPoint{date,total}`, `PerfStat{gain_eur,gain_pct}`, `PeriodPerf{m1,m3,y1,all}` used identically in Rust (serde) and TS.
- Known accepted limits (per spec): EUR-only tickers; un-saisi versement counts as perf; dividends are gross/ex-date estimates; cash dividend lands at next balance entry.
