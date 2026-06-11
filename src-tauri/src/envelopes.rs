use crate::storage::{self, AppData, EnvelopeType};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Plafonds réglementaires — update yearly by adding a new file
/// and switching this include (a data diff, not a code change).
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

pub fn compute_envelope_summaries(data: &AppData) -> Vec<EnvelopeSummary> {
    data.accounts
        .iter()
        .map(|account| {
            let rule = rule_for(account.envelope_type);
            let (basis_amount, remaining, pct, near_limit) = match (rule.plafond, rule.basis) {
                (Some(plafond), Some(basis)) => {
                    let amount = match basis {
                        Basis::Balance => storage::latest_balance(data, account),
                        Basis::Deposits => {
                            // Versements cumulés : les retraits ne les réduisent pas (règle PEA).
                            // total_deposits (entretenu par add_entry, inclut le pré-tracking)
                            // fait foi quand il est défini ; sinon reconstruction depuis les entries.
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
                    };
                    let raw_pct = (amount / plafond) * 100.0;
                    let pct = raw_pct.clamp(0.0, 100.0);
                    (amount, (plafond - amount).max(0.0), pct, raw_pct >= NEAR_LIMIT_PCT)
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
            needs_typing: false, legacy_category: None,
        }
    }

    fn data_with(acc: Account, entries: Vec<Entry>) -> AppData {
        let mut data = AppData::default_data();
        data.accounts = vec![acc];
        data.entries = entries;
        data
    }

    fn entry(date: (i32, u32, u32), contribution: f64, balance: f64) -> Entry {
        Entry {
            id: format!("e-{}-{}", date.1, date.2), account_id: "a1".into(),
            date: NaiveDate::from_ymd_opt(date.0, date.1, date.2).unwrap(),
            contribution, balance, deductible: false,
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
        assert_eq!(keys.len(), 9);
        for k in ["livret_a", "ldds", "lep", "pea", "pea_pme", "per", "pee", "other", "assurance_vie"] {
            assert!(keys.contains(&k), "missing key {k}");
        }
        assert_eq!(rules().len(), 9);
    }

    #[test]
    fn test_maturity_years_in_rules() {
        assert_eq!(rule_for(EnvelopeType::Pea).maturity_years, Some(5));
        assert_eq!(rule_for(EnvelopeType::PeaPme).maturity_years, Some(5));
        assert_eq!(rule_for(EnvelopeType::AssuranceVie).maturity_years, Some(8));
        assert_eq!(rule_for(EnvelopeType::LivretA).maturity_years, None);
    }

    #[test]
    fn test_rules_parse_and_cover_all_types() {
        let all = [
            EnvelopeType::LivretA, EnvelopeType::Ldds, EnvelopeType::Lep,
            EnvelopeType::Pea, EnvelopeType::PeaPme, EnvelopeType::Per,
            EnvelopeType::Pee, EnvelopeType::AssuranceVie, EnvelopeType::Other,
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
}
