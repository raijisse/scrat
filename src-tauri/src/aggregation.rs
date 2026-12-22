use crate::storage::{AppData, Entry};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonthlySnapshot {
    pub month: String,              // "2026-02"
    pub account_id: String,
    pub balance: f64,
    pub total_contributions: f64,
    pub capital_gain: f64,
    pub progress_pct: f64,
}

/// Compute monthly snapshots from app data.
/// For each account, for each month that has entries:
/// - balance = last entry's balance in that month
/// - total_contributions = sum of contributions in that month
/// - capital_gain = balance - previous_balance - total_contributions
///   where previous_balance is the last known balance before this month
///   (or initial_balance if no prior entries)
/// - progress_pct = (balance / target) * 100
pub fn compute_monthly_snapshots(data: &AppData) -> Vec<MonthlySnapshot> {
    let mut snapshots = Vec::new();

    for account in &data.accounts {
        let mut account_entries: Vec<&Entry> = data
            .entries
            .iter()
            .filter(|e| e.account_id == account.id)
            .collect();
        account_entries.sort_by_key(|e| e.date);

        // Group by month
        let mut by_month: BTreeMap<String, Vec<&Entry>> = BTreeMap::new();
        for entry in &account_entries {
            let month = entry.date.format("%Y-%m").to_string();
            by_month.entry(month).or_default().push(entry);
        }

        let mut prev_balance = account.initial_balance;

        for (month, entries) in &by_month {
            let balance = entries.last().unwrap().balance;
            let total_contributions: f64 = entries.iter().map(|e| e.contribution).sum();
            let capital_gain = balance - prev_balance - total_contributions;
            let progress_pct = if account.target > 0.0 {
                (balance / account.target) * 100.0
            } else {
                100.0
            };

            snapshots.push(MonthlySnapshot {
                month: month.clone(),
                account_id: account.id.clone(),
                balance,
                total_contributions,
                capital_gain,
                progress_pct,
            });

            prev_balance = balance;
        }
    }

    snapshots
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType};
    use chrono::NaiveDate;
    use std::collections::HashMap;

    fn test_account() -> Account {
        Account {
            id: "pea".into(),
            label: "PEA".into(),
            initial_balance: 12500.0,
            target: 23000.0,
            color: "#00d4ff".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type: EnvelopeType::Pea,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn test_data(entries: Vec<Entry>) -> AppData {
        AppData {
            schema_version: 0,
            accounts: vec![test_account()],
            entries,
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: std::collections::HashMap::new(),
            ultimate_target: None,
            pinned_project: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: std::collections::HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operations: vec![],
            loans: vec![],
            loan_adjustments: vec![],
            loan_insurance_periods: vec![],
            plans: vec![],
            plan_occurrences: vec![],
            imports: vec![],
            ticker_zones: Default::default(),
            seen_insights: Default::default(),
            allocation_targets: Default::default(),
            subscriptions: Default::default(),
            projects: Default::default(),
            project_reserve: 0.0,
            project_parts: Default::default(),
            watchlist: Default::default(),
            price_alerts: Default::default(),
            manual_quotes: Default::default(),
        }
    }

    #[test]
    fn test_no_entries_gives_no_snapshots() {
        let data = test_data(vec![]);
        let snapshots = compute_monthly_snapshots(&data);
        assert!(snapshots.is_empty());
    }

    #[test]
    fn test_single_entry() {
        let data = test_data(vec![Entry {
            id: "1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
            contribution: 500.0,
            balance: 13200.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].month, "2026-02");
        assert_eq!(snapshots[0].balance, 13200.0);
        assert_eq!(snapshots[0].total_contributions, 500.0);
        // capital_gain = 13200 - 12500 (initial) - 500 = 200
        assert!((snapshots[0].capital_gain - 200.0).abs() < 0.01);
    }

    #[test]
    fn test_two_entries_same_month() {
        let data = test_data(vec![
            Entry {
                id: "1".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 5).unwrap(),
                contribution: 400.0,
                balance: 13100.0,
                deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            },
            Entry {
                id: "2".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 20).unwrap(),
                contribution: 300.0,
                balance: 13500.0,
                deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            },
        ]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].balance, 13500.0);
        assert_eq!(snapshots[0].total_contributions, 700.0);
        assert!((snapshots[0].capital_gain - 300.0).abs() < 0.01);
    }

    #[test]
    fn test_two_months_chain() {
        let data = test_data(vec![
            Entry {
                id: "1".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
                contribution: 500.0,
                balance: 13200.0,
                deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            },
            Entry {
                id: "2".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 600.0,
                balance: 14000.0,
                deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            },
        ]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 2);
        assert!((snapshots[1].capital_gain - 200.0).abs() < 0.01);
    }

    #[test]
    fn test_progress_pct() {
        let data = test_data(vec![Entry {
            id: "1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
            contribution: 0.0,
            balance: 11500.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }]);
        let snapshots = compute_monthly_snapshots(&data);
        assert!((snapshots[0].progress_pct - 50.0).abs() < 0.01);
    }
}
