use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::storage::{AppData, PaceRule};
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
/// « Chaque année » deviné : un pic de même sens 11 à 13 mois plus tôt.
const YEARLY_LAG: std::ops::RangeInclusive<i32> = 11..=13;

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

/// Un RETRAIT hors norme (lot D, P3) : négatif, et aussi loin sous la médiane
/// qu'un pic au-dessus. MAD nul : sous la médiane d'au moins deux fois sa
/// valeur absolue (médiane nulle : tout retrait). Un mois sans versement
/// (zéro) n'est jamais repéré : il ne doit pas gonfler le rythme.
fn is_low_outlier(value: f64, med: f64, mad_val: f64, k: f64) -> bool {
    if value >= 0.0 {
        return false;
    }
    if mad_val > 0.0 {
        (med - value) / (1.4826 * mad_val) > k
    } else {
        value < med - OUTLIER_RELATIVE * med.abs()
    }
}

/// Le mois repéré : un pic, un retrait hors norme, ou le seul versement d'une
/// fenêtre où l'on ne verse rien d'habitude (une prime annuelle sur un PEE).
fn is_spotted(value: f64, med: f64, mad_val: f64, positives: usize) -> bool {
    if value > 0.0 {
        is_high_outlier(value, med, mad_val, OUTLIER_K) || (med == 0.0 && mad_val == 0.0 && positives == 1)
    } else {
        is_low_outlier(value, med, mad_val, OUTLIER_K)
    }
}

/// Un mois d'avant qui fait écho au mois repéré `value` : même sens, au moins
/// la moitié de son ampleur, et hors norme lui aussi par rapport à la fenêtre
/// (sur un compte où l'on ne verse rien d'habitude, tout versement l'est).
fn echoes(earlier: f64, value: f64, med: f64, mad_val: f64) -> bool {
    if earlier == 0.0 || earlier.signum() != value.signum() || earlier.abs() < value.abs() / 2.0 {
        return false;
    }
    if earlier > 0.0 {
        (med == 0.0 && mad_val == 0.0) || is_high_outlier(earlier, med, mad_val, OUTLIER_K)
    } else {
        is_low_outlier(earlier, med, mad_val, OUTLIER_K)
    }
}

/// Rang d'un mois « AAAA-MM » (année × 12 + mois − 1).
fn month_index(month: &str) -> i32 {
    let y: i32 = month.get(0..4).and_then(|x| x.parse().ok()).unwrap_or(0);
    let m: i32 = month.get(5..7).and_then(|x| x.parse().ok()).unwrap_or(1);
    y * 12 + m - 1
}

fn month_key(index: i32) -> String {
    format!("{}-{:02}", index.div_euclid(12), index.rem_euclid(12) + 1)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceMonth {
    pub month: String,       // "2026-05"
    pub contribution: f64,
    pub excluded: bool,      // état effectif : hors moyenne mensuelle (règle ≠ chaque mois)
    pub auto: bool,          // repéré par la détection seule (pic ou retrait hors norme)
    /// Règle effective : le choix fait à la main, sinon `guess` (lot D, P3).
    pub rule: PaceRule,
    /// Règle devinée : chaque mois s'il n'est pas repéré ; repéré, chaque année
    /// si un pic semblable tombe 11 à 13 mois plus tôt, sinon une fois.
    pub guess: PaceRule,
    /// La règle a été choisie à la main (et stockée).
    pub manual: bool,
}

/// Versement mensuel des mois de la fenêtre (lot D, P3) : la moyenne des mois
/// « chaque mois », plus, pour chaque mois « chaque année », son excédent sur
/// cette moyenne réparti sur 12 mois (le mois de la prime porte aussi le
/// versement habituel : 11 × moyenne + prime = l'année réelle). Deux mois
/// « chaque année » distants de 11 à 13 mois sont la même prime : seule la
/// plus récente compte. Les mois « une fois » ne comptent pas.
fn pace_of(months: &[PaceMonth]) -> f64 {
    let monthly: Vec<f64> = months.iter().filter(|p| p.rule == PaceRule::Monthly).map(|p| p.contribution).collect();
    let base = if monthly.is_empty() { 0.0 } else { monthly.iter().sum::<f64>() / monthly.len() as f64 };
    let mut kept: Vec<i32> = Vec::new();
    let mut yearly = 0.0;
    for p in months.iter().rev().filter(|p| p.rule == PaceRule::Yearly) {
        let i = month_index(&p.month);
        if kept.iter().any(|k| YEARLY_LAG.contains(&(k - i))) {
            continue;
        }
        kept.push(i);
        yearly += (p.contribution - base) / 12.0;
    }
    base + yearly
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

/// Les PACE_WINDOW mois CALENDAIRES complets avant `today` (mois courant partiel
/// exclu), sans remonter avant `first_month` (1er mois observé du compte), du
/// plus ancien au plus récent. Un mois sans saisie y compte pour 0 versé : les
/// saisies sont espacées, une moyenne sur les seuls mois saisis surestime le rythme.
fn pace_window(today: NaiveDate, first_month: &str) -> Vec<String> {
    let mut months = Vec::with_capacity(PACE_WINDOW);
    let (mut year, mut month) = (today.year(), today.month());
    for _ in 0..PACE_WINDOW {
        if month == 1 {
            year -= 1;
            month = 12;
        } else {
            month -= 1;
        }
        let key = format!("{year}-{month:02}");
        if key.as_str() < first_month {
            break;
        }
        months.push(key);
    }
    months.reverse();
    months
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

        // Fenêtre calendaire (cf. pace_window) ; les mois sans saisie valent 0.
        let first_month = account_snapshots.first().map(|s| s.month.as_str());
        let window: Vec<String> = first_month.map(|f| pace_window(today, f)).unwrap_or_default();
        let by_month: HashMap<&str, &MonthlySnapshot> =
            account_snapshots.iter().map(|s| (s.month.as_str(), *s)).collect();
        let contribution_of = |month: &str| by_month.get(month).map_or(0.0, |s| s.total_contributions);

        let contribs: Vec<f64> = window.iter().map(|m| contribution_of(m)).collect();
        let detect = contribs.len() >= MIN_PACE_SAMPLE;
        let (med, mad_val) = if detect {
            let m = median(&contribs);
            (m, mad(&contribs, m))
        } else {
            (0.0, 0.0)
        };
        let positives = contribs.iter().filter(|c| **c > 0.0).count();
        let first_index = first_month.map(month_index).unwrap_or(i32::MAX);

        // Métadonnée par mois : repéré (`auto`), règle devinée, règle effective
        // (le choix fait à la main gagne). Deviner « chaque année » demande
        // l'historique de 11 à 13 mois plus tôt ; sans lui, « une fois ».
        let mut pace_months: Vec<PaceMonth> = window
            .iter()
            .map(|month| {
                let contribution = contribution_of(month);
                let auto = detect && is_spotted(contribution, med, mad_val, positives);
                let guess = if !auto {
                    PaceRule::Monthly
                } else {
                    let i = month_index(month);
                    let yearly = YEARLY_LAG.clone().any(|lag| {
                        i - lag >= first_index && echoes(contribution_of(&month_key(i - lag)), contribution, med, mad_val)
                    });
                    if yearly { PaceRule::Yearly } else { PaceRule::Once }
                };
                let chosen = data
                    .pace_overrides
                    .iter()
                    .find(|o| o.account_id == account.id && &o.month == month)
                    .map(|o| o.effective_rule());
                let rule = chosen.unwrap_or(guess);
                PaceMonth {
                    month: month.clone(),
                    contribution,
                    excluded: rule != PaceRule::Monthly,
                    auto,
                    rule,
                    guess,
                    manual: chosen.is_some(),
                }
            })
            .collect();

        // Garde-fou : si tout est écarté une fois, on n'écarte rien (évite un rythme nul).
        if !pace_months.is_empty() && pace_months.iter().all(|p| p.rule == PaceRule::Once) {
            for p in pace_months.iter_mut() {
                p.excluded = false;
                p.rule = PaceRule::Monthly;
            }
        }

        let retained: Vec<&String> = pace_months.iter().filter(|p| p.rule == PaceRule::Monthly).map(|p| &p.month).collect();

        let monthly_avg_contribution = pace_of(&pace_months);

        // Gain moyen sur les mois où il est observé : le 1er snapshot mesure l'écart
        // à initial_balance, non daté (durée inconnue) — pas un gain mensuel (PER
        // d'Eva : +250 € « par mois » à perpétuité).
        let gain_months: Vec<&&String> =
            retained.iter().filter(|m| Some(m.as_str()) != first_month).collect();
        // Pour les comptes titres, capital_gain n'est pas fiable → 0 (conservateur).
        let monthly_avg_gain = if portfolio_value > 0.0 || gain_months.is_empty() {
            0.0
        } else {
            gain_months.iter().map(|m| by_month.get(m.as_str()).map_or(0.0, |s| s.capital_gain)).sum::<f64>()
                / gain_months.len() as f64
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
                target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::Pea, opening_date: None, needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                abroad: false, for_projects: None,
            }],
            entries,
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            pinned_project: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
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
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 800.0, balance: 14500.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None },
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
            operation_id: None,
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
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 200.0, balance: 12900.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 200.0, balance: 13300.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 200.0, balance: 13700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 800.0, balance: 14700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 800.0, balance: 15700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "6".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 6, 15).unwrap(), contribution: 800.0, balance: 16700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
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
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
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
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
        ]);
        data.pace_overrides = vec![crate::storage::PaceOverride {
            account_id: "pea".into(), month: "2026-04".into(), included: true, rule: None,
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
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 25).unwrap(), contribution: 1382.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(), contribution: 800.0, balance: 15000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), operation_id: None },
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
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None },
            Entry { id: "2".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
                contribution: 800.0, balance: 15000.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None },
            Entry { id: "3".into(), account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 10).unwrap(),
                contribution: 0.0, balance: 15200.0, deductible: false,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None },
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

    // --- rythme sur mois calendaires (audit calc00, 2026-11-11) ---

    fn ymd(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    fn entry(id: &str, acc: &str, date: &str, contribution: f64, balance: f64) -> Entry {
        Entry {
            id: id.into(), account_id: acc.into(), date: ymd(date), contribution, balance, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }
    }

    fn account(id: &str, envelope_type: EnvelopeType, initial_balance: f64) -> Account {
        Account {
            id: id.into(), label: id.into(), initial_balance, target: 0.0, color: "#fff".into(),
            target_history: HashMap::new(), total_deposits: None, envelope_type, opening_date: None,
            needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn pace_of<'a>(proj: &'a Projection, id: &str) -> &'a AccountProjection {
        proj.per_account.iter().find(|a| a.account_id == id).unwrap()
    }

    #[test]
    fn pace_counts_calendar_months_without_entry_as_zero() {
        // Eva's Livret A: saisies en février, avril et août seulement. 1 460 € versés
        // sur 9 mois complets = 162 €/mois, pas 487 (moyenne des 3 mois saisis).
        let mut data = make_data(vec![
            entry("1", "livret", "2026-02-28", 130.0, 21_620.0),
            entry("2", "livret", "2026-04-30", 1_330.0, 22_950.0),
            entry("3", "livret", "2026-08-31", 0.0, 22_950.0),
        ]);
        data.accounts = vec![account("livret", EnvelopeType::LivretA, 21_490.0)];
        let proj = compute_projection(&data, ymd("2026-11-11"), &HashMap::new());
        let ap = pace_of(&proj, "livret");
        assert!((ap.monthly_avg_contribution - 1_460.0 / 9.0).abs() < 1e-9, "{}", ap.monthly_avg_contribution);
        // One PaceMonth per calendar month of the window, zeros included…
        let months: Vec<&str> = ap.pace_months.iter().map(|p| p.month.as_str()).collect();
        assert_eq!(months, ["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
        assert_eq!(ap.pace_months[1].contribution, 0.0);
        // …so the pace is exactly the mean of the retained months.
        let kept: Vec<f64> = ap.pace_months.iter().filter(|p| !p.excluded).map(|p| p.contribution).collect();
        assert!((ap.monthly_avg_contribution - kept.iter().sum::<f64>() / kept.len() as f64).abs() < 1e-9);
    }

    #[test]
    fn pace_window_starts_at_first_observed_month() {
        // Régis's Livret A: −900 en mai, −300 en juin, rien après. La fenêtre
        // part du 1er mois observé : 6 mois (mai → octobre), pas 12.
        let mut data = make_data(vec![
            entry("1", "livret", "2026-05-30", -900.0, 17_800.0),
            entry("2", "livret", "2026-06-23", -300.0, 17_500.0),
            entry("3", "livret", "2026-08-31", 0.0, 17_500.0),
        ]);
        data.accounts = vec![account("livret", EnvelopeType::LivretA, 18_700.0)];
        let proj = compute_projection(&data, ymd("2026-11-11"), &HashMap::new());
        let ap = pace_of(&proj, "livret");
        assert_eq!(ap.pace_months.first().unwrap().month, "2026-05");
        assert_eq!(ap.pace_months.len(), 6);
        // Lot D (P3) : deux retraits sur un livret où l'on ne verse rien
        // d'habitude sont repérés, « une fois » par défaut (pas d'historique
        // un an plus tôt) : ils ne se prolongent plus à −200 €/mois.
        assert!(ap.pace_months[..2].iter().all(|p| p.auto && p.rule == PaceRule::Once));
        assert_eq!(ap.monthly_avg_contribution, 0.0);
        // « Chaque mois », choisi à la main : −1 200 € sur 6 mois calendaires = −200 €/mois.
        for month in ["2026-05", "2026-06"] {
            data.pace_overrides.push(crate::storage::PaceOverride {
                account_id: "livret".into(), month: month.into(), included: true, rule: Some(PaceRule::Monthly),
            });
        }
        let proj = compute_projection(&data, ymd("2026-11-11"), &HashMap::new());
        assert!((pace_of(&proj, "livret").monthly_avg_contribution - (-200.0)).abs() < 1e-9);
    }

    #[test]
    fn pace_window_is_the_last_twelve_calendar_months() {
        // Sparse saisies over 18 months: the window is the 12 complete calendar
        // months (2025-06 → 2026-05), not the 12 last months that had a saisie.
        let data = make_data(vec![
            entry("1", "pea", "2025-01-15", 1_200.0, 13_700.0),
            entry("2", "pea", "2025-09-15", 600.0, 14_300.0),
            entry("3", "pea", "2026-03-15", 600.0, 14_900.0),
        ]);
        let proj = compute_projection(&data, ymd("2026-06-10"), &HashMap::new());
        let ap = pace_of(&proj, "pea");
        assert!((ap.monthly_avg_contribution - 1_200.0 / 12.0).abs() < 1e-9, "{}", ap.monthly_avg_contribution);
        assert_eq!(ap.pace_months.len(), 12);
        assert_eq!(ap.pace_months.first().unwrap().month, "2025-06");
    }

    #[test]
    fn pace_eva_profile_calendar_total() {
        // Eva 2026-11 (audit calc.out.json) : rythme affiché 1 507 €/mois, rythme
        // calendaire ≈ 636 €/mois (Livret A 162 + PEA 240 + PEE 233 + PER 0).
        let mut data = make_data(vec![
            entry("l1", "livret", "2026-02-28", 130.0, 21_620.0),
            entry("l2", "livret", "2026-04-30", 1_330.0, 22_950.0),
            entry("l3", "livret", "2026-08-31", 0.0, 22_950.0),
            entry("a1", "pea", "2026-02-28", 275.0, 2_290.0),
            entry("a2", "pea", "2026-04-30", 960.0, 3_250.0),
            entry("a3", "pea", "2026-05-31", -115.0, 3_800.0),
            entry("a4", "pea", "2026-06-15", 450.0, 583.91),
            entry("a5", "pea", "2026-07-04", 2_650.0, 1_183.91),
            entry("a6", "pea", "2026-08-01", 0.0, 1_000.0),
            entry("a7", "pea", "2026-10-03", 350.0, 1_100.0),
            entry("a8", "pea", "2026-11-02", 1_000.0, 1_154.96),
            entry("e1", "pee", "2026-05-07", 1_400.0, 9_480.0),
            entry("e2", "pee", "2026-10-03", 0.0, 9_533.65),
            entry("p1", "per", "2026-05-31", 0.0, 3_000.0),
        ]);
        data.accounts = vec![
            account("livret", EnvelopeType::LivretA, 21_490.0),
            account("pea", EnvelopeType::Pea, 2_015.0),
            account("pee", EnvelopeType::Pee, 8_080.0),
            account("per", EnvelopeType::Per, 2_750.0),
        ];
        let live: HashMap<String, f64> = [("pea".to_string(), 7_050.52)].into();
        let proj = compute_projection(&data, ymd("2026-11-11"), &live);
        let c = |id: &str| pace_of(&proj, id).monthly_avg_contribution;
        assert!((c("livret") - 1_460.0 / 9.0).abs() < 1e-9);
        assert!((c("pea") - 1_920.0 / 8.0).abs() < 1e-9, "PEA {}", c("pea")); // juillet exclu (pic)
        assert!(pace_of(&proj, "pea").pace_months.iter().any(|p| p.month == "2026-07" && p.excluded));
        // Lot D (P3) : la prime PEE de mai, seul versement de la fenêtre, est
        // repérée ; sans historique un an plus tôt, « une fois » (plus 1 400 / 6).
        let pee = pace_of(&proj, "pee");
        assert!(pee.pace_months.iter().any(|p| p.month == "2026-05" && p.auto && p.rule == PaceRule::Once));
        assert_eq!(c("pee"), 0.0);
        assert_eq!(c("per"), 0.0);
        let total: f64 = proj.per_account.iter().map(|a| a.monthly_avg_contribution).sum();
        assert!((total - 402.22).abs() < 0.01, "total {total}");
    }

    // --- versements annuels et ponctuels (lot D, P3) ---

    fn override_rule(account_id: &str, month: &str, rule: PaceRule) -> crate::storage::PaceOverride {
        crate::storage::PaceOverride { account_id: account_id.into(), month: month.into(), included: rule == PaceRule::Monthly, rule: Some(rule) }
    }

    /// Un compte PEE : rien chaque mois, une prime chaque avril depuis `from`.
    fn pee_with_primes(from: &str, primes: &[(&str, f64)]) -> AppData {
        let mut entries = vec![entry("start", "pee", from, 0.0, 5_000.0)];
        let mut balance = 5_000.0;
        for (i, (date, amount)) in primes.iter().enumerate() {
            balance += amount;
            entries.push(entry(&format!("p{i}"), "pee", date, *amount, balance));
        }
        let mut data = make_data(entries);
        data.accounts = vec![account("pee", EnvelopeType::Pee, 5_000.0)];
        data
    }

    #[test]
    fn a_prime_seen_a_year_earlier_counts_once_a_year() {
        // Sam's PEE: 1 800 € each April. April 2026 is the only deposit of the
        // window; April 2025 echoes it → « chaque année » → 1 800 / 12.
        let data = pee_with_primes("2025-01-10", &[("2025-04-20", 1_800.0), ("2026-04-20", 1_800.0)]);
        let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
        let ap = pace_of(&proj, "pee");
        let april = ap.pace_months.iter().find(|p| p.month == "2026-04").unwrap();
        assert!(april.auto && !april.manual);
        assert_eq!((april.guess, april.rule), (PaceRule::Yearly, PaceRule::Yearly));
        assert!(april.excluded, "hors de la moyenne mensuelle");
        assert!((ap.monthly_avg_contribution - 150.0).abs() < 1e-9, "{}", ap.monthly_avg_contribution);
    }

    #[test]
    fn a_yearly_prime_no_longer_depends_on_the_tracking_start() {
        // Entered in tracking in March 2025 or in February 2026 (window of 12
        // or 9 months): same prime, same pace once it is « chaque année »
        // (was 1 800 / 12 or 1 800 / 9).
        let paces: Vec<f64> = ["2025-03-01", "2026-02-01"]
            .iter()
            .map(|from| {
                let mut data = pee_with_primes(from, &[("2026-04-20", 1_800.0)]);
                let guessed = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
                let april = pace_of(&guessed, "pee").pace_months.iter().find(|p| p.month == "2026-04").cloned().unwrap();
                // Sans historique un an plus tôt : « une fois », rien au rythme.
                assert_eq!(april.rule, PaceRule::Once);
                assert_eq!(pace_of(&guessed, "pee").monthly_avg_contribution, 0.0);
                data.pace_overrides.push(override_rule("pee", "2026-04", PaceRule::Yearly));
                let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
                let april = pace_of(&proj, "pee").pace_months.iter().find(|p| p.month == "2026-04").cloned().unwrap();
                assert!(april.manual && april.rule == PaceRule::Yearly && april.guess == PaceRule::Once);
                pace_of(&proj, "pee").monthly_avg_contribution
            })
            .collect();
        assert!((paces[0] - 150.0).abs() < 1e-9 && (paces[1] - 150.0).abs() < 1e-9, "{paces:?}");
    }

    #[test]
    fn a_one_off_withdrawal_is_not_projected_forever() {
        // 300 €/mois, and a 6 000 € withdrawal in June: −500 €/mois forever
        // before; now spotted, « une fois », the pace stays 300 €/mois.
        let mut entries = Vec::new();
        let mut balance = 10_000.0;
        for m in 1..=10 {
            let c = if m == 6 { -6_000.0 } else { 300.0 };
            balance += c;
            entries.push(entry(&format!("{m}"), "livret", &format!("2026-{m:02}-15"), c, balance));
        }
        let mut data = make_data(entries);
        data.accounts = vec![account("livret", EnvelopeType::LivretA, 10_000.0)];
        let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
        let ap = pace_of(&proj, "livret");
        let june = ap.pace_months.iter().find(|p| p.month == "2026-06").unwrap();
        assert!(june.auto && june.rule == PaceRule::Once);
        assert!((ap.monthly_avg_contribution - 300.0).abs() < 1e-9, "{}", ap.monthly_avg_contribution);
        // Chaque année : 11 × 300 − 6 000 = −2 700 € par an.
        data.pace_overrides.push(override_rule("livret", "2026-06", PaceRule::Yearly));
        let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
        assert!((pace_of(&proj, "livret").monthly_avg_contribution * 12.0 - (-2_700.0)).abs() < 1e-6);
    }

    #[test]
    fn a_yearly_month_adds_only_its_excess_over_the_monthly_pace() {
        // 500 €/mois, 2 300 € en avril (500 + une prime de 1 800) : l'année
        // réelle fait 11 × 500 + 2 300 = 7 800 €, soit 650 €/mois.
        let mut entries = Vec::new();
        let mut balance = 10_000.0;
        for (i, m) in (1..=12).enumerate() {
            let c = if m == 4 { 2_300.0 } else { 500.0 };
            balance += c;
            entries.push(entry(&format!("{i}"), "pea", &format!("2025-{m:02}-15"), c, balance));
        }
        let mut data = make_data(entries);
        data.pace_overrides.push(override_rule("pea", "2025-04", PaceRule::Yearly));
        let proj = compute_projection(&data, ymd("2026-01-10"), &HashMap::new());
        let ap = pace_of(&proj, "pea");
        assert!(ap.pace_months.iter().any(|p| p.month == "2025-04" && p.auto));
        assert!((ap.monthly_avg_contribution - 650.0).abs() < 1e-9, "{}", ap.monthly_avg_contribution);
    }

    #[test]
    fn two_yearly_months_a_year_apart_are_one_prime() {
        // Prime in Nov. 2025 and again in Oct. 2026 (11 months apart), both in
        // the window, both « chaque année » : counted once (the latest).
        let mut data = pee_with_primes("2024-01-10", &[("2024-11-20", 1_200.0), ("2025-11-20", 1_200.0), ("2026-10-20", 1_200.0)]);
        data.pace_overrides.push(override_rule("pee", "2025-11", PaceRule::Yearly));
        data.pace_overrides.push(override_rule("pee", "2026-10", PaceRule::Yearly));
        let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
        assert!((pace_of(&proj, "pee").monthly_avg_contribution - 100.0).abs() < 1e-9);
    }

    #[test]
    fn a_quarterly_deposit_is_a_rhythm_not_a_spike() {
        // Camille's PER: 200 € every quarter, nothing in between → not spotted.
        let mut data = make_data(
            ["2025-03-15", "2025-06-15", "2025-09-15", "2025-12-15", "2026-03-15", "2026-06-15", "2026-09-15"]
                .iter()
                .enumerate()
                .map(|(i, d)| entry(&format!("{i}"), "per", d, 200.0, 3_600.0 + 200.0 * (i as f64 + 1.0)))
                .collect(),
        );
        data.accounts = vec![account("per", EnvelopeType::Per, 3_600.0)];
        let proj = compute_projection(&data, ymd("2026-11-25"), &HashMap::new());
        let ap = pace_of(&proj, "per");
        assert!(ap.pace_months.iter().all(|p| !p.auto && p.rule == PaceRule::Monthly));
        assert!((ap.monthly_avg_contribution - 800.0 / 12.0).abs() < 1e-9);
    }

    #[test]
    fn pace_gain_ignores_the_first_snapshot_against_initial_balance() {
        // Eva's PER: initial_balance 2 750 (undated), one saisie at 3 000 on 05-31.
        // That +250 covers an unknown duration: it is not a monthly gain.
        let mut data = make_data(vec![entry("1", "per", "2026-05-31", 0.0, 3_000.0)]);
        data.accounts = vec![account("per", EnvelopeType::Per, 2_750.0)];
        let proj = compute_projection(&data, ymd("2026-11-11"), &HashMap::new());
        assert_eq!(pace_of(&proj, "per").monthly_avg_gain, 0.0);
        // Re-observed in August: +60 over the 5 months observed since (juin → oct.).
        data.entries.push(entry("2", "per", "2026-08-31", 0.0, 3_060.0));
        let proj = compute_projection(&data, ymd("2026-11-11"), &HashMap::new());
        assert!((pace_of(&proj, "per").monthly_avg_gain - 12.0).abs() < 1e-9);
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
