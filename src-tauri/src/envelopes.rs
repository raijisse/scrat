use crate::storage::{self, AppData, EnvelopeType};
use chrono::{Datelike, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Plafonds réglementaires, figés à la compilation. Revérifier chaque année
/// (sources et `note` dans le JSON) ; un changement de plafond est un diff de
/// données, pas de code. Pas de sélection par année : un seul millésime embarqué.
const RULES_JSON: &str = include_str!("envelope_rules_2026.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Basis {
    Balance,
    Deposits,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EnvelopeRule {
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
    #[serde(default)]
    pub maturity_years: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct RulesFile {
    #[allow(dead_code)]
    year: u16,
    envelopes: HashMap<EnvelopeType, EnvelopeRule>,
}

fn rules() -> &'static HashMap<EnvelopeType, EnvelopeRule> {
    static RULES: OnceLock<HashMap<EnvelopeType, EnvelopeRule>> = OnceLock::new();
    RULES.get_or_init(|| {
        let parsed: RulesFile =
            serde_json::from_str(RULES_JSON).expect("invalid embedded envelope rules");
        parsed.envelopes
    })
}

pub fn rule_for(t: EnvelopeType) -> &'static EnvelopeRule {
    rules().get(&t).expect("envelope type missing from rules file")
}

pub const NEAR_LIMIT_PCT: f64 = 90.0;

#[derive(Debug, Clone, Serialize)]
pub struct EnvelopeSummary {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
    pub basis_amount: f64,
    pub remaining: f64,
    pub pct: f64,
    pub near_limit: bool,
}

/// Versements cumulés : les retraits ne les réduisent pas (règle PEA).
/// total_deposits (entretenu par add_entry, inclut le pré-tracking) fait foi
/// quand il est défini ; sinon reconstruction depuis les entries.
fn cumulated_deposits(data: &AppData, account: &storage::Account) -> f64 {
    account.total_deposits.unwrap_or_else(|| {
        account.initial_balance
            + data
                .entries
                .iter()
                .filter(|e| e.account_id == account.id && e.contribution > 0.0)
                .map(|e| e.contribution)
                .sum::<f64>()
    })
}

pub fn compute_envelope_summaries(data: &AppData) -> Vec<EnvelopeSummary> {
    // Loi PACTE (CMF L221-32-1) : le plafond PEA-PME (225 000 €) est commun aux
    // versements PEA + PEA-PME du même titulaire (un profil = un titulaire).
    // Le PEA garde en plus son propre plafond de 150 000 €.
    let deposits_of = |t: EnvelopeType| -> f64 {
        data.accounts
            .iter()
            .filter(|a| a.envelope_type == t)
            .map(|a| cumulated_deposits(data, a))
            .sum::<f64>()
    };
    let pea_deposits = deposits_of(EnvelopeType::Pea);
    let pme_deposits = deposits_of(EnvelopeType::PeaPme);
    let shared_plafond = rule_for(EnvelopeType::PeaPme).plafond;

    data.accounts
        .iter()
        .map(|account| {
            let rule = rule_for(account.envelope_type);
            let (basis_amount, remaining, pct, near_limit) = match (rule.plafond, rule.basis) {
                (Some(plafond), Some(basis)) => {
                    let own = match basis {
                        Basis::Balance => storage::latest_balance(data, account),
                        Basis::Deposits => cumulated_deposits(data, account),
                    };
                    // Le PEA-PME se jauge sur le cumul ; le PEA reste jaugé sur ses
                    // propres versements, mais sa marge est bornée par le plafond commun.
                    let amount = match account.envelope_type {
                        EnvelopeType::PeaPme => own + pea_deposits,
                        _ => own,
                    };
                    let mut remaining = (plafond - amount).max(0.0);
                    if account.envelope_type == EnvelopeType::Pea {
                        if let Some(shared) = shared_plafond {
                            remaining = remaining.min((shared - pea_deposits - pme_deposits).max(0.0));
                        }
                    }
                    let raw_pct = (amount / plafond) * 100.0;
                    let pct = raw_pct.clamp(0.0, 100.0);
                    (amount, remaining, pct, raw_pct >= NEAR_LIMIT_PCT)
                }
                _ => (0.0, 0.0, 0.0, false),
            };
            EnvelopeSummary {
                account_id: account.id.clone(),
                envelope_type: account.envelope_type,
                label: rule.label.clone(),
                plafond: rule.plafond,
                basis: rule.basis,
                basis_amount,
                remaining,
                pct,
                near_limit,
            }
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct MaturityStatus {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub maturity_years: u32,
    pub matured: bool,
    pub maturity_date: Option<String>,
    pub months_remaining: Option<i64>,
    pub opening_year: Option<i32>,
    pub needs_opening_date: bool,
}

/// Whole months from `from` up to `to` (>= 0); a partial final month counts
/// only once the day-of-month is reached.
fn months_between(from: NaiveDate, to: NaiveDate) -> i64 {
    let mut months = (to.year() - from.year()) as i64 * 12
        + (to.month() as i64 - from.month() as i64);
    if to.day() < from.day() {
        months -= 1;
    }
    months.max(0)
}

/// One MaturityStatus per account whose envelope has a `maturity_years`.
/// `today` is passed in (testable; the command will supply `Local::now().date_naive()`).
pub fn compute_maturities(data: &AppData, today: NaiveDate) -> Vec<MaturityStatus> {
    data.accounts
        .iter()
        .filter_map(|account| {
            let years = rule_for(account.envelope_type).maturity_years?;
            Some(match account.opening_date {
                None => MaturityStatus {
                    account_id: account.id.clone(),
                    envelope_type: account.envelope_type,
                    maturity_years: years,
                    matured: false,
                    maturity_date: None,
                    months_remaining: None,
                    opening_year: None,
                    needs_opening_date: true,
                },
                Some(opened) => {
                    let maturity = opened
                        .checked_add_months(Months::new(years * 12))
                        .unwrap_or(opened);
                    let matured = today >= maturity;
                    MaturityStatus {
                        account_id: account.id.clone(),
                        envelope_type: account.envelope_type,
                        maturity_years: years,
                        matured,
                        maturity_date: Some(maturity.format("%Y-%m-%d").to_string()),
                        months_remaining: if matured {
                            None
                        } else {
                            Some(months_between(today, maturity))
                        },
                        opening_year: Some(opened.year()),
                        needs_opening_date: false,
                    }
                }
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType};
    use chrono::NaiveDate;
    use std::collections::HashMap as StdHashMap;

    fn account(envelope: EnvelopeType, initial: f64) -> Account {
        Account {
            id: "a1".into(), label: "Test".into(), initial_balance: initial,
            target: 0.0, color: "#fff".into(), target_history: StdHashMap::new(),
            total_deposits: None, envelope_type: envelope, opening_date: None,
            needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn data_with(acc: Account, entries: Vec<Entry>) -> AppData {
        let mut data = AppData::sample_data();
        data.accounts = vec![acc];
        data.entries = entries;
        data
    }

    fn entry(date: (i32, u32, u32), contribution: f64, balance: f64) -> Entry {
        Entry {
            id: format!("e-{}-{}", date.1, date.2), account_id: "a1".into(),
            date: NaiveDate::from_ymd_opt(date.0, date.1, date.2).unwrap(),
            contribution, balance, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }
    }

    #[test]
    fn test_balance_basis_uses_latest_entry() {
        let data = data_with(account(EnvelopeType::LivretA, 1000.0), vec![
            entry((2026, 1, 10), 500.0, 1500.0),
            entry((2026, 3, 10), 500.0, 20000.0),
        ]);
        let s = &compute_envelope_summaries(&data)[0];
        assert_eq!(s.basis_amount, 20000.0);
        assert_eq!(s.remaining, 2950.0); // 22950 - 20000
        assert!(!s.near_limit); // 87.1%
    }

    #[test]
    fn test_balance_basis_empty_account_uses_initial() {
        let data = data_with(account(EnvelopeType::LivretA, 22950.0), vec![]);
        let s = &compute_envelope_summaries(&data)[0];
        assert_eq!(s.basis_amount, 22950.0);
        assert_eq!(s.pct, 100.0);
        assert!(s.near_limit);
    }

    #[test]
    fn test_deposits_basis_ignores_withdrawals() {
        let data = data_with(account(EnvelopeType::Pea, 10000.0), vec![
            entry((2026, 1, 10), 5000.0, 15000.0),
            entry((2026, 2, 10), -3000.0, 12500.0), // retrait: ne réduit pas les versements
        ]);
        let s = &compute_envelope_summaries(&data)[0];
        assert_eq!(s.basis_amount, 15000.0); // 10000 initial + 5000 versé
        assert_eq!(s.remaining, 135000.0);
    }

    #[test]
    fn test_deposits_basis_prefers_total_deposits() {
        // PEA ouvert avant le tracking : total_deposits capture les versements
        // pré-tracking, la reconstruction par entries serait fausse.
        let mut acc = account(EnvelopeType::Pea, 70000.0);
        acc.total_deposits = Some(50000.0);
        let data = data_with(acc, vec![
            entry((2026, 1, 10), 1000.0, 71500.0),
        ]);
        let s = &compute_envelope_summaries(&data)[0];
        // NOTE: add_entry already incremented total_deposits in real usage;
        // here total_deposits is the source of truth as-is.
        assert_eq!(s.basis_amount, 50000.0);
        assert_eq!(s.remaining, 100000.0);
    }

    fn deposits_account(id: &str, envelope: EnvelopeType, deposits: f64) -> Account {
        let mut a = account(envelope, 0.0);
        a.id = id.into();
        a.total_deposits = Some(deposits);
        a
    }

    fn summary<'a>(all: &'a [EnvelopeSummary], id: &str) -> &'a EnvelopeSummary {
        all.iter().find(|s| s.account_id == id).unwrap()
    }

    #[test]
    fn test_pea_pme_ceiling_is_shared_with_pea() {
        // Loi PACTE (CMF L221-32-1) : 225 000 € de versements cumulés PEA + PEA-PME.
        // PEA plein à 150 000 → il ne reste que 75 000 sur le PEA-PME.
        let mut data = AppData::sample_data();
        data.accounts = vec![
            deposits_account("pea", EnvelopeType::Pea, 150_000.0),
            deposits_account("pme", EnvelopeType::PeaPme, 0.0),
        ];
        data.entries = vec![];
        let all = compute_envelope_summaries(&data);
        let pme = summary(&all, "pme");
        assert_eq!(pme.basis_amount, 150_000.0);
        assert_eq!(pme.remaining, 75_000.0);
        assert!((pme.pct - 150_000.0 / 225_000.0 * 100.0).abs() < 1e-9);
        assert_eq!(summary(&all, "pea").remaining, 0.0);
    }

    #[test]
    fn test_pea_remaining_bounded_by_shared_ceiling() {
        // PEA-PME déjà à 200 000 : le PEA (10 000 versés) ne peut plus recevoir que
        // 15 000, pas 140 000.
        let mut data = AppData::sample_data();
        data.accounts = vec![
            deposits_account("pea", EnvelopeType::Pea, 10_000.0),
            deposits_account("pme", EnvelopeType::PeaPme, 200_000.0),
        ];
        data.entries = vec![];
        let all = compute_envelope_summaries(&data);
        let pea = summary(&all, "pea");
        assert_eq!(pea.basis_amount, 10_000.0);
        assert_eq!(pea.remaining, 15_000.0);
        assert_eq!(summary(&all, "pme").remaining, 15_000.0);
    }

    #[test]
    fn test_pea_pme_alone_keeps_its_own_ceiling() {
        let mut data = AppData::sample_data();
        data.accounts = vec![deposits_account("pme", EnvelopeType::PeaPme, 25_000.0)];
        data.entries = vec![];
        let all = compute_envelope_summaries(&data);
        assert_eq!(summary(&all, "pme").remaining, 200_000.0);
    }

    #[test]
    fn test_balance_over_plafond_clamps() {
        // Intérêts capitalisés au-delà du plafond : légal, pas une erreur
        let data = data_with(account(EnvelopeType::LivretA, 23400.0), vec![]);
        let s = &compute_envelope_summaries(&data)[0];
        assert_eq!(s.pct, 100.0);
        assert_eq!(s.remaining, 0.0);
    }

    #[test]
    fn test_no_plafond_envelope_has_no_gauge() {
        let data = data_with(account(EnvelopeType::Per, 5000.0), vec![]);
        let s = &compute_envelope_summaries(&data)[0];
        assert!(s.plafond.is_none());
        assert!(s.basis.is_none());
        assert_eq!(s.pct, 0.0);
        assert!(!s.near_limit);
    }

    #[test]
    fn test_near_limit_threshold() {
        // 22950 * 0.90 = 20655
        for (balance, expected) in [(20654.0, false), (20655.0, true), (22000.0, true)] {
            let data = data_with(account(EnvelopeType::LivretA, balance), vec![]);
            let s = &compute_envelope_summaries(&data)[0];
            assert_eq!(s.near_limit, expected, "balance: {balance}");
        }
    }

    #[test]
    fn test_rules_json_has_exactly_expected_keys() {
        // Guards the yearly-update workflow: a typo'd or unknown key in the JSON
        // would silently collapse into Other via #[serde(other)].
        let raw: serde_json::Value = serde_json::from_str(RULES_JSON).unwrap();
        assert_eq!(raw["year"], 2026);
        let keys: Vec<&str> = raw["envelopes"].as_object().unwrap().keys().map(|s| s.as_str()).collect();
        assert_eq!(keys.len(), 11);
        for k in ["livret_a", "ldds", "lep", "pea", "pea_pme", "per", "pee", "other", "assurance_vie", "cto", "pel"] {
            assert!(keys.contains(&k), "missing key {k}");
        }
        assert_eq!(rules().len(), 11);
    }

    #[test]
    fn test_rules_file_is_dated_and_sourced() {
        let raw: serde_json::Value = serde_json::from_str(RULES_JSON).unwrap();
        assert_eq!(raw["year"], 2026);
        let sources = raw["sources"].as_array().expect("sources[] attendu");
        assert!(!sources.is_empty());
        for s in sources {
            assert!(s["url"].as_str().is_some_and(|u| u.starts_with("https://")), "url manquante : {s}");
            assert!(s["date"].as_str().is_some_and(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()),
                "date AAAA-MM-JJ manquante : {s}");
        }
    }

    #[test]
    fn test_maturity_years_in_rules() {
        assert_eq!(rule_for(EnvelopeType::Pea).maturity_years, Some(5));
        assert_eq!(rule_for(EnvelopeType::PeaPme).maturity_years, Some(5));
        assert_eq!(rule_for(EnvelopeType::AssuranceVie).maturity_years, Some(8));
        assert_eq!(rule_for(EnvelopeType::LivretA).maturity_years, None);
    }

    fn dated_account(id: &str, env: EnvelopeType, opened: Option<chrono::NaiveDate>) -> Account {
        Account {
            id: id.into(), label: "X".into(), initial_balance: 0.0, target: 0.0,
            color: "#fff".into(), target_history: StdHashMap::new(),
            total_deposits: None, envelope_type: env, opening_date: opened,
            needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn data_with_account(acc: Account) -> AppData {
        let mut d = AppData::sample_data();
        d.accounts = vec![acc];
        d.entries = vec![];
        d
    }

    #[test]
    fn test_maturity_matured_pea() {
        let data = data_with_account(dated_account("p", EnvelopeType::Pea, chrono::NaiveDate::from_ymd_opt(2018, 3, 1)));
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let m = &compute_maturities(&data, today)[0];
        assert!(m.matured);
        assert_eq!(m.maturity_date.as_deref(), Some("2023-03-01"));
        assert_eq!(m.opening_year, Some(2018));
        assert_eq!(m.months_remaining, None);
        assert!(!m.needs_opening_date);
    }

    #[test]
    fn test_maturity_pending_av() {
        let data = data_with_account(dated_account("a", EnvelopeType::AssuranceVie, chrono::NaiveDate::from_ymd_opt(2024, 1, 1)));
        let today = chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        let m = &compute_maturities(&data, today)[0];
        assert!(!m.matured);
        assert_eq!(m.maturity_date.as_deref(), Some("2032-01-01"));
        assert_eq!(m.months_remaining, Some(72));
        assert_eq!(m.maturity_years, 8);
    }

    #[test]
    fn test_maturity_exact_on_date_is_matured() {
        let data = data_with_account(dated_account("p", EnvelopeType::Pea, chrono::NaiveDate::from_ymd_opt(2021, 6, 1)));
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let m = &compute_maturities(&data, today)[0];
        assert!(m.matured);
    }

    #[test]
    fn test_maturity_needs_opening_date() {
        let data = data_with_account(dated_account("p", EnvelopeType::Pea, None));
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let m = &compute_maturities(&data, today)[0];
        assert!(m.needs_opening_date);
        assert!(!m.matured);
        assert!(m.maturity_date.is_none());
    }

    #[test]
    fn test_maturity_absent_for_non_dated_envelope() {
        let data = data_with_account(dated_account("l", EnvelopeType::LivretA, chrono::NaiveDate::from_ymd_opt(2020, 1, 1)));
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        assert!(compute_maturities(&data, today).is_empty());
    }

    #[test]
    fn test_rules_parse_and_cover_all_types() {
        let all = [
            EnvelopeType::LivretA, EnvelopeType::Ldds, EnvelopeType::Lep,
            EnvelopeType::Pea, EnvelopeType::PeaPme, EnvelopeType::Per,
            EnvelopeType::Pee, EnvelopeType::AssuranceVie, EnvelopeType::Other,
            EnvelopeType::Cto, EnvelopeType::Pel,
        ];
        for t in all {
            let rule = rule_for(t);
            assert!(!rule.label.is_empty(), "{t:?} missing from rules file");
            // basis must be present iff plafond is present
            assert_eq!(rule.plafond.is_some(), rule.basis.is_some(), "{t:?}");
        }
        assert_eq!(rule_for(EnvelopeType::LivretA).plafond, Some(22950.0));
        assert_eq!(rule_for(EnvelopeType::Pea).basis, Some(Basis::Deposits));
    }

    #[test]
    fn test_cto_pel_rules() {
        assert_eq!(rule_for(EnvelopeType::Pel).plafond, Some(61200.0));
        assert!(rule_for(EnvelopeType::Cto).plafond.is_none());
        assert!(rule_for(EnvelopeType::Cto).maturity_years.is_none());
        assert!(rule_for(EnvelopeType::Pel).maturity_years.is_none());
    }
}
