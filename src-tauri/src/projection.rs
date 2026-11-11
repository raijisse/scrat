use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::storage::AppData;
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const PACE_WINDOW: usize = 12;
const MIN_PACE_SAMPLE: usize = 4;
const OUTLIER_K: f64 = 3.5;
/// Fallback quand le MAD est nul (≥ moitié des mois identiques) : on flague un
/// mois qui dépasse ce multiple de la médiane. Couvre le cas « épargne stable
/// + prime annuelle ».
const OUTLIER_RELATIVE: f64 = 2.0;

/// Médiane d'une tranche (n'a pas besoin d'être pré-triée).
fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut v: Vec<f64> = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Median absolute deviation autour d'une médiane donnée.
fn mad(values: &[f64], med: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let deviations: Vec<f64> = values.iter().map(|x| (x - med).abs()).collect();
    median(&deviations)
}

/// Un mois est un outlier HAUT (pic) si son score robuste dépasse `k`.
/// Score robuste = (x − médiane) / (1.4826 · MAD). Si MAD = 0, on retombe sur
/// un seuil relatif à la médiane. Jamais vrai pour un mois anormalement bas.
fn is_high_outlier(value: f64, med: f64, mad_val: f64, k: f64) -> bool {
    if mad_val > 0.0 {
        (value - med) / (1.4826 * mad_val) > k
    } else {
        med > 0.0 && value > med * OUTLIER_RELATIVE
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceMonth {
    pub month: String,       // "2026-05"
    pub contribution: f64,
    pub excluded: bool,      // état effectif (auto ∪ override utilisateur)
    pub auto: bool,          // ce que l'auto-détection seule a décidé
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProjection {
    pub account_id: String,
    pub current_balance: f64,
    pub target: f64,
    pub monthly_avg_contribution: f64,
    pub monthly_avg_gain: f64,
    pub estimated_target_date: Option<NaiveDate>,
    pub on_track: bool,
    pub pace_months: Vec<PaceMonth>,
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

        // Fenêtre : les PACE_WINDOW derniers mois complets (mois courant partiel exclu).
        let window: Vec<&&MonthlySnapshot> = account_snapshots
            .iter()
            .filter(|s| s.month != current_month)
            .rev()
            .take(PACE_WINDOW)
            .collect();

        let contribs: Vec<f64> = window.iter().map(|s| s.total_contributions).collect();
        let detect = contribs.len() >= MIN_PACE_SAMPLE;
        let (med, mad_val) = if detect {
            let m = median(&contribs);
            (m, mad(&contribs, m))
        } else {
            (0.0, 0.0)
        };

        // Métadonnée par mois. `excluded` = override utilisateur si présent, sinon `auto`.
        let mut pace_months: Vec<PaceMonth> = window
            .iter()
            .map(|s| {
                let auto = detect && is_high_outlier(s.total_contributions, med, mad_val, OUTLIER_K);
                let override_incl = data
                    .pace_overrides
                    .iter()
                    .find(|o| o.account_id == account.id && o.month == s.month)
                    .map(|o| o.included);
                let excluded = match override_incl {
                    Some(included) => !included, // l'override gagne
                    None => auto,
                };
                PaceMonth {
                    month: s.month.clone(),
                    contribution: s.total_contributions,
                    excluded,
                    auto,
                }
            })
            .collect();

        // Garde-fou : si tout est exclu, on n'exclut rien (évite un rythme nul).
        if !pace_months.is_empty() && pace_months.iter().all(|p| p.excluded) {
            for p in pace_months.iter_mut() {
                p.excluded = false;
            }
        }

        let excluded_set: std::collections::HashSet<String> = pace_months
            .iter()
            .filter(|p| p.excluded)
            .map(|p| p.month.clone())
            .collect();

        let retained: Vec<&&MonthlySnapshot> = window
            .iter()
            .filter(|s| !excluded_set.contains(&s.month))
            .cloned()
            .collect();
        let recent_count = retained.len() as f64;

        let monthly_avg_contribution = if recent_count > 0.0 {
            retained.iter().map(|s| s.total_contributions).sum::<f64>() / recent_count
        } else {
            0.0
        };

        // Pour les comptes titres, capital_gain n'est pas fiable → 0 (conservateur).
        let monthly_avg_gain = if portfolio_value > 0.0 {
            0.0
        } else if recent_count > 0.0 {
            retained.iter().map(|s| s.capital_gain).sum::<f64>() / recent_count
        } else {
            0.0
        };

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
            pace_months,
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
            schema_version: 0,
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
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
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
    fn test_pace_12month_window_no_outliers() {
        // 6 mois complets, contributions 200/200/200/800/800/800 (aucun pic net)
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 200.0, balance: 12900.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 200.0, balance: 13300.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 200.0, balance: 13700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 800.0, balance: 14700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 800.0, balance: 15700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "6".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 6, 15).unwrap(), contribution: 800.0, balance: 16700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 7, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // médiane 500, MAD 300 → aucun outlier → moyenne des 6 mois = 500
        assert_eq!(ap.monthly_avg_contribution, 500.0);
        assert_eq!(ap.pace_months.len(), 6);
        assert!(ap.pace_months.iter().all(|p| !p.excluded));
    }

    #[test]
    fn test_pace_excludes_high_outlier() {
        // 5 mois : 500 partout sauf un pic à 5000 (prime) en avril
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // avril exclu → moyenne des 4 mois restants = 500
        assert_eq!(ap.monthly_avg_contribution, 500.0);
        let april = ap.pace_months.iter().find(|p| p.month == "2026-04").unwrap();
        assert!(april.excluded);
        assert!(april.auto);
    }

    #[test]
    fn test_pace_override_forces_include() {
        let mut data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        data.pace_overrides = vec![crate::storage::PaceOverride {
            account_id: "pea".into(), month: "2026-04".into(), included: true,
        }];
        let today = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // avril ré-inclus par l'override → moyenne (500*4 + 5000)/5 = 1400
        assert!((ap.monthly_avg_contribution - 1400.0).abs() < 0.01);
        let april = ap.pace_months.iter().find(|p| p.month == "2026-04").unwrap();
        assert!(!april.excluded); // effectif = inclus
        assert!(april.auto);      // mais l'algo l'aurait exclu
    }

    #[test]
    fn test_pace_fallback_below_min_sample() {
        // 2 mois complets seulement → pas de détection, moyenne simple, aucun flag
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 25).unwrap(), contribution: 1382.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(), contribution: 800.0, balance: 15000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 3, 15).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        assert!((ap.monthly_avg_contribution - 1091.0).abs() < 1.0);
        assert!(ap.pace_months.iter().all(|p| !p.excluded && !p.auto));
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

    #[test]
    fn test_median_odd_even() {
        assert_eq!(median(&[3.0, 1.0, 2.0]), 2.0);
        assert_eq!(median(&[4.0, 1.0, 3.0, 2.0]), 2.5);
        assert_eq!(median(&[]), 0.0);
    }

    #[test]
    fn test_mad_basic() {
        // values [1,2,3,4,5], median 3, deviations [2,1,0,1,2], median-of-dev = 1
        assert_eq!(mad(&[1.0, 2.0, 3.0, 4.0, 5.0], 3.0), 1.0);
    }

    #[test]
    fn test_is_high_outlier_mad_path() {
        // steady 500s with some spread → a 5000 is a high outlier, a 500 is not
        let vals = [400.0, 500.0, 600.0, 550.0, 5000.0];
        let m = median(&vals);
        let d = mad(&vals, m);
        assert!(is_high_outlier(5000.0, m, d, OUTLIER_K));
        assert!(!is_high_outlier(500.0, m, d, OUTLIER_K));
    }

    #[test]
    fn test_is_high_outlier_zero_mad_relative_fallback() {
        // identical months → MAD = 0 → relative fallback flags a value > 2× median
        let vals = [500.0, 500.0, 500.0, 500.0, 5000.0];
        let m = median(&vals); // 500
        let d = mad(&vals, m); // 0
        assert_eq!(d, 0.0);
        assert!(is_high_outlier(5000.0, m, d, OUTLIER_K)); // 5000 > 500*2
        assert!(!is_high_outlier(500.0, m, d, OUTLIER_K));
    }
}
