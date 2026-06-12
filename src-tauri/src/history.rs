//! Daily net-worth history + period-sensitive perf.
//!
//! Pure functions in the same family as compute_projection / compute_maturities:
//! computed inside get_all_data, consumed identically by Tauri and the web server.

use crate::price_history::PriceHistory;
use crate::storage::{Account, AppData, Position};
use chrono::NaiveDate;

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
        // Single-point series: value_at always clamps, so no date arithmetic ever touches the MIN sentinel.
        points.push((NaiveDate::MIN, prop.purchase_price * prop.share));
    }
    DatedSeries::from_points(points)
}

/// Direct valuation: Σ shares_at(d) × close(d). None when any position's
/// shares_history doesn't cover `d` (pre-feature past → use anchoring).
/// A position without price data values at shares × avg_cost (same fallback
/// as build_portfolio_from_cache).
///
/// NOTE for callers chaining `.or_else(anchored_invest_value)`: an unpriced
/// ticker still yields Some(avg_cost basis) in the covered zone, so the
/// anchored path is never consulted there — a step can appear at the zone
/// boundary if the boundary anchor differs from shares × avg_cost.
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
        // Relative epsilon: treat the index as flat when it moved < 1 ppm of
        // its level (magnitudes are ~10^3-10^6, an absolute guard misbehaves).
        if i1.abs() > 0.0 && ((i2 - i1) / i1).abs() > 1e-6 {
            return Some(v1 + (i_d - i1) * (v2 - v1) / (i2 - i1));
        }
    }
    // Linear fallback — exactly what we'd have drawn without Yahoo.
    let span = (d2 - d1).num_days() as f64;
    let pos = (date - d1).num_days() as f64;
    Some(v1 + (v2 - v1) * (pos / span))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType, Property, PropertyUpdate};
    use chrono::NaiveDate;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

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

    fn make_account(id: &str, initial_balance: f64) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance,
            target: 0.0,
            color: "#fff".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type: EnvelopeType::Other,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
        }
    }

    fn base_data() -> AppData {
        AppData {
            accounts: vec![],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
        }
    }

    // --- DatedSeries tests ---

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

    #[test]
    fn dated_series_single_point_clamps_everywhere() {
        let s = DatedSeries::from_points(vec![(d("2026-06-01"), 500.0)]);
        assert_eq!(s.value_at(d("2025-01-01")), Some(500.0));
        assert_eq!(s.value_at(d("2026-06-01")), Some(500.0));
        assert_eq!(s.value_at(d("2027-01-01")), Some(500.0));
    }

    #[test]
    fn dated_series_exact_endpoints() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 0.0), (d("2026-12-31"), 365.0)]);
        assert_eq!(s.value_at(d("2026-01-01")), Some(0.0));
        assert_eq!(s.value_at(d("2026-12-31")), Some(365.0));
    }

    #[test]
    fn dated_series_three_points_interpolates_each_segment() {
        // [Jan 1 = 0, Jan 11 = 100, Jan 21 = 50]
        let s = DatedSeries::from_points(vec![
            (d("2026-01-01"), 0.0),
            (d("2026-01-11"), 100.0),
            (d("2026-01-21"), 50.0),
        ]);
        // Midpoint of first segment: Jan 6 → 50
        assert_eq!(s.value_at(d("2026-01-06")), Some(50.0));
        // Midpoint of second segment: Jan 16 → 75
        assert_eq!(s.value_at(d("2026-01-16")), Some(75.0));
    }

    // --- cash_series tests ---

    #[test]
    fn cash_series_before_first_entry_returns_initial_balance() {
        let acc = make_account("livret-a", 18700.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "livret-a".into(),
            date: d("2026-03-01"),
            contribution: 500.0,
            balance: 19200.0,
            deductible: false,
        });
        let series_start = d("2026-01-01");
        let s = cash_series(&acc, &data, series_start);
        // Before the entry: anchored to initial_balance at series_start
        assert_eq!(s.value_at(d("2025-12-01")), Some(18700.0)); // clamp before
        assert_eq!(s.value_at(d("2026-01-01")), Some(18700.0)); // at series_start
        assert_eq!(s.value_at(d("2026-02-01")), Some(18700.0 + 500.0 * (31.0 / 59.0))); // linear between Jan-1 and Mar-1
    }

    #[test]
    fn cash_series_after_last_entry_clamps_to_latest_balance() {
        let acc = make_account("pea", 12500.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "pea".into(),
            date: d("2026-06-01"),
            contribution: 1000.0,
            balance: 15000.0,
            deductible: false,
        });
        let s = cash_series(&acc, &data, d("2026-01-01"));
        // After last entry: clamped to latest balance
        assert_eq!(s.value_at(d("2026-12-31")), Some(15000.0));
        assert_eq!(s.value_at(d("2026-06-01")), Some(15000.0));
    }

    #[test]
    fn cash_series_no_entries_is_flat_at_initial_balance() {
        let acc = make_account("per", 5000.0);
        let data = base_data();
        let s = cash_series(&acc, &data, d("2026-01-01"));
        assert_eq!(s.value_at(d("2025-01-01")), Some(5000.0));
        assert_eq!(s.value_at(d("2026-01-01")), Some(5000.0));
        assert_eq!(s.value_at(d("2027-01-01")), Some(5000.0));
    }

    #[test]
    fn cash_series_ignores_entries_from_other_accounts() {
        let acc = make_account("livret-a", 18700.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        // Entry for a different account — must be ignored
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "pea".into(),
            date: d("2026-06-01"),
            contribution: 5000.0,
            balance: 999999.0,
            deductible: false,
        });
        let s = cash_series(&acc, &data, d("2026-01-01"));
        assert_eq!(s.value_at(d("2026-12-31")), Some(18700.0));
    }

    // --- equity_series tests ---

    #[test]
    fn equity_series_no_updates_is_flat_purchase_price() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
        });
        let s = equity_series("prop-1", &data);
        // No updates: flat at purchase_price × share = 290000
        assert_eq!(s.value_at(d("2020-01-01")), Some(290000.0));
        assert_eq!(s.value_at(d("2026-06-12")), Some(290000.0));
    }

    #[test]
    fn equity_series_with_updates_interpolates_share_times_equity() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
        });
        // Update 1: Jan 1, value=300k, crd=250k → equity=50k
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: d("2026-01-01"),
            estimated_value: 300000.0,
            crd: 250000.0,
        });
        // Update 2: Jan 11, value=310k, crd=240k → equity=70k
        data.property_updates.push(PropertyUpdate {
            id: "u2".into(),
            property_id: "prop-1".into(),
            date: d("2026-01-11"),
            estimated_value: 310000.0,
            crd: 240000.0,
        });
        let s = equity_series("prop-1", &data);
        assert_eq!(s.value_at(d("2026-01-01")), Some(50000.0));  // exact first point
        assert_eq!(s.value_at(d("2026-01-06")), Some(60000.0));  // midpoint interpolation
        assert_eq!(s.value_at(d("2026-01-11")), Some(70000.0));  // exact second point
        assert_eq!(s.value_at(d("2026-06-01")), Some(70000.0));  // clamp after
    }

    #[test]
    fn equity_series_applies_share_fraction() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 200000.0,
            share: 0.5,
        });
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: d("2026-03-01"),
            estimated_value: 320000.0,
            crd: 220000.0,
        });
        let s = equity_series("prop-1", &data);
        // equity = (320000 - 220000) * 0.5 = 50000
        assert_eq!(s.value_at(d("2026-03-01")), Some(50000.0));
    }

    #[test]
    fn equity_series_unknown_property_returns_empty() {
        let data = base_data();
        let s = equity_series("nonexistent", &data);
        assert_eq!(s.value_at(d("2026-01-01")), None);
    }

    #[test]
    fn equity_series_no_updates_respects_share_fraction() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 200000.0,
            share: 0.5,
        });
        let s = equity_series("prop-1", &data);
        // flat at purchase_price * share = 200000 * 0.5 = 100000 (exact in f64)
        assert_eq!(s.value_at(d("2026-01-01")), Some(100000.0));
    }

    #[test]
    fn cash_series_series_start_same_as_entry_date_uses_entry_balance() {
        // build an account with initial_balance 12500 and one entry at the same
        // date as series_start with balance 15000; value_at(that date) == 15000
        let acc = make_account("livret-a", 12500.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        let series_start = d("2026-03-01");
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "livret-a".into(),
            date: series_start,
            contribution: 2500.0,
            balance: 15000.0,
            deductible: false,
        });
        let s = cash_series(&acc, &data, series_start);
        // dedup keeps the last value for duplicate dates: entry (15000) wins over initial_balance (12500)
        assert_eq!(s.value_at(series_start), Some(15000.0));
        // flat before and after (single effective point)
        assert_eq!(s.value_at(d("2026-01-01")), Some(15000.0));
        assert_eq!(s.value_at(d("2026-12-31")), Some(15000.0));
    }

    // --- direct_invest_value tests ---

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

    // --- anchored_invest_value tests ---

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

    #[test]
    fn anchored_value_affine_path_continuous_at_anchor_edges() {
        // closes on every day of the window so the affine path is exercised
        let prices = prices_with("BNP.PA", &[
            ("2026-01-31", 50.0), ("2026-02-01", 50.0), ("2026-02-27", 55.0), ("2026-02-28", 55.0),
        ]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0), (d("2026-02-28"), 1200.0)];
        let v = |day: &str| anchored_invest_value(&positions, &prices, &anchors, d(day)).unwrap();
        // I(01/02)=I(31/01)=1750 → affine gives exactly v1
        assert!((v("2026-02-01") - 1000.0).abs() < 1e-9);
        // I(27/02)=I(28/02)=1925 → affine gives exactly v2
        assert!((v("2026-02-27") - 1200.0).abs() < 1e-9);
    }

    #[test]
    fn anchored_value_empty_positions_falls_back_to_linear() {
        let prices = PriceHistory::default();
        let anchors = vec![(d("2026-01-01"), 1000.0), (d("2026-01-11"), 2000.0)];
        let v = anchored_invest_value(&[], &prices, &anchors, d("2026-01-06")).unwrap();
        assert!((v - 1500.0).abs() < 1e-9);
    }
}
