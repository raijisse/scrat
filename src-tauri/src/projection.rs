use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::storage::AppData;
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProjection {
    pub account_id: String,
    pub current_balance: f64,
    pub target: f64,
    pub monthly_avg_contribution: f64,
    pub monthly_avg_gain: f64,
    pub estimated_target_date: Option<NaiveDate>,
    pub on_track: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Projection {
    pub per_account: Vec<AccountProjection>,
    pub total_current: f64,
    pub total_target: f64,
    pub estimated_target_date: Option<NaiveDate>,
}

fn add_months(date: NaiveDate, months: u32) -> NaiveDate {
    let total_months = date.month0() + months;
    let year = date.year() + (total_months / 12) as i32;
    let month = (total_months % 12) + 1;
    let day = date.day().min(days_in_month(year, month));
    NaiveDate::from_ymd_opt(year, month, day).unwrap()
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 { 29 } else { 28 },
        _ => 30,
    }
}

pub fn compute_projection(data: &AppData, today: NaiveDate, portfolio_values: &HashMap<String, f64>) -> Projection {
    let snapshots = compute_monthly_snapshots(data);
    let mut per_account = Vec::new();
    let mut total_current = 0.0;
    let mut total_target = 0.0;

    for account in &data.accounts {
        let account_snapshots: Vec<&MonthlySnapshot> = snapshots
            .iter()
            .filter(|s| s.account_id == account.id)
            .collect();

        let portfolio_value = portfolio_values.get(&account.id).copied().unwrap_or(0.0);

        let current_balance = account_snapshots
            .last()
            .map(|s| s.balance)
            .unwrap_or(account.initial_balance)
            + portfolio_value;

        let current_month = today.format("%Y-%m").to_string();
        let lookback = 3;
        let recent_snapshots: Vec<&&MonthlySnapshot> = account_snapshots
            .iter()
            .filter(|s| s.month != current_month)
            .rev()
            .take(lookback)
            .collect();
        let recent_count = recent_snapshots.len() as f64;

        let monthly_avg_contribution = if recent_count > 0.0 {
            recent_snapshots.iter().map(|s| s.total_contributions).sum::<f64>() / recent_count
        } else { 0.0 };

        // For accounts with positions, snapshot capital_gain is unreliable (cash used
        // to buy stocks appears as a loss). Use 0 for gains — projections are based
        // on contributions only, which is conservative but correct.
        let monthly_avg_gain = if portfolio_value > 0.0 {
            0.0
        } else if recent_count > 0.0 {
            recent_snapshots.iter().map(|s| s.capital_gain).sum::<f64>() / recent_count
        } else { 0.0 };

        let monthly_growth = monthly_avg_contribution + monthly_avg_gain;
        let remaining = account.target - current_balance;

        let estimated_target_date = if remaining <= 0.0 {
            Some(today)
        } else if monthly_growth > 0.0 {
            let months_needed = (remaining / monthly_growth).ceil() as u32;
            if months_needed > 120 { None } else { Some(add_months(today, months_needed)) }
        } else { None };

        let on_track = estimated_target_date
            .map(|d| d <= data.objective_deadline)
            .unwrap_or(false);

        total_current += current_balance;
        total_target += account.target;

        per_account.push(AccountProjection {
            account_id: account.id.clone(),
            current_balance,
            target: account.target,
            monthly_avg_contribution,
            monthly_avg_gain,
            estimated_target_date,
            on_track,
        });
    }

    let total_monthly_growth: f64 = per_account
        .iter()
        .map(|a| a.monthly_avg_contribution + a.monthly_avg_gain)
        .sum();
    let total_remaining = total_target - total_current;

    let estimated_target_date = if total_remaining <= 0.0 {
        Some(today)
    } else if total_monthly_growth > 0.0 {
        let months_needed = (total_remaining / total_monthly_growth).ceil() as u32;
        if months_needed > 120 { None } else { Some(add_months(today, months_needed)) }
    } else { None };

    Projection { per_account, total_current, total_target, estimated_target_date }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType};
    use std::collections::HashMap;

    fn make_data(entries: Vec<Entry>) -> AppData {
        AppData {
            accounts: vec![Account {
                id: "pea".into(), label: "PEA".into(),
                initial_balance: 12500.0, target: 23000.0, color: "#00d4ff".into(),
                target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::Pea, opening_date: None, needs_typing: false, legacy_category: None, asset_class: None,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            }],
            entries,
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    #[test]
    fn test_no_entries_projection() {
        let data = make_data(vec![]);
        let today = NaiveDate::from_ymd_opt(2026, 2, 25).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        assert_eq!(proj.total_current, 12500.0);
        assert_eq!(proj.per_account[0].current_balance, 12500.0);
        assert!(proj.per_account[0].estimated_target_date.is_none());
    }

    #[test]
    fn test_projection_with_entries() {
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
                contribution: 800.0, balance: 13500.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 800.0, balance: 14500.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        // today is in April so both Feb and Mar are complete months
        let today = NaiveDate::from_ymd_opt(2026, 4, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        assert_eq!(ap.current_balance, 14500.0);
        assert_eq!(ap.monthly_avg_contribution, 800.0);
        assert!((ap.monthly_avg_gain - 200.0).abs() < 0.01);
        assert!(ap.estimated_target_date.is_some());
    }

    #[test]
    fn test_already_reached() {
        let data = make_data(vec![Entry {
            id: "1".into(), account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
            contribution: 0.0, balance: 25000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }]);
        let today = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        assert_eq!(proj.per_account[0].estimated_target_date, Some(today));
        assert!(proj.per_account[0].on_track);
    }

    #[test]
    fn test_add_months() {
        let d = NaiveDate::from_ymd_opt(2026, 1, 31).unwrap();
        let result = add_months(d, 1);
        assert_eq!(result, NaiveDate::from_ymd_opt(2026, 2, 28).unwrap());
    }

    #[test]
    fn test_rolling_3month_avg() {
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(),
                contribution: 200.0, balance: 12900.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
                contribution: 200.0, balance: 13300.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 200.0, balance: 13700.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(),
                contribution: 800.0, balance: 14700.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(),
                contribution: 800.0, balance: 15700.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "6".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 6, 15).unwrap(),
                contribution: 800.0, balance: 16700.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        // today is in July so June is the last complete month
        let today = NaiveDate::from_ymd_opt(2026, 7, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // Last 3 complete months (Apr, May, Jun) have 800 contribution each
        assert_eq!(ap.monthly_avg_contribution, 800.0);
        // Capital gains each month: balance_diff - contribution
        // Apr: 14700 - 13700 - 800 = 200
        // May: 15700 - 14700 - 800 = 200
        // Jun: 16700 - 15700 - 800 = 200
        assert!((ap.monthly_avg_gain - 200.0).abs() < 0.01);
    }

    #[test]
    fn test_current_month_excluded_from_lookback() {
        // Simulates: Jan & Feb have real contributions, March has a balance-only update (contribution=0)
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 1, 25).unwrap(),
                contribution: 1382.0, balance: 14000.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
                contribution: 800.0, balance: 15000.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 10).unwrap(),
                contribution: 0.0, balance: 15200.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        // today is in March — March should be excluded from average
        let today = NaiveDate::from_ymd_opt(2026, 3, 15).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // Balance includes current month snapshot
        assert_eq!(ap.current_balance, 15200.0);
        // Average should only use Jan (1382) and Feb (800), not March (0)
        assert!((ap.monthly_avg_contribution - 1091.0).abs() < 1.0);
    }
}
