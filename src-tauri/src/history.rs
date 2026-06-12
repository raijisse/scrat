//! Daily net-worth history + period-sensitive perf.
//!
//! Pure functions in the same family as compute_projection / compute_maturities:
//! computed inside get_all_data, consumed identically by Tauri and the web server.

use crate::storage::{Account, AppData};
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType, Property, PropertyUpdate};
    use chrono::NaiveDate;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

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
}
