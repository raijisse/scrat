//! Impôt de sortie latent estimé sur les comptes-titres (v1 : CTO/PEA/PEA-PME).
//! Estimation assumée : PFU plat, pas de CSG déductible ni d'abattements de durée.
//! Spec : docs/superpowers/specs/2026-07-04-valeur-nette-sortie-titres-design.md

use crate::storage::{self, Account, AppData, EnvelopeType};
use std::collections::{HashMap, HashSet};

// Taux 2026. La LFSS 2026 (loi 2025-1403, art. 12) porte la CSG sur les revenus
// du capital de 9,2 % à 10,6 % au 01/01/2026 : prélèvements sociaux 18,6 %, PFU
// 31,4 %. Les gains de PEA y sont soumis au taux en vigueur au retrait ;
// l'assurance-vie, le PEL et le CEL restent à 17,2 % (à reprendre s'ils sont un
// jour modélisés ici). Taux historiques des PEA d'avant 2018 non modélisés.
// Sources (consultées le 2026-11-11) :
// - https://www.impots.gouv.fr/particulier/lassurance-vie-et-le-pea-0
// - https://www.service-public.gouv.fr/particuliers/vosdroits/F34913
// - https://www.legifiscal.fr/actualites-fiscales/4369-janvier-2026-hausse-csg-appliquera-certains-placements-financiers.html (2025-12-29)

/// Part impôt sur le revenu du PFU.
pub const IR_FLAT_RATE: f64 = 0.128;
/// Prélèvements sociaux seuls (PEA mûr : exonéré d'IR, PS dus sur le gain).
pub const SOCIAL_RATE: f64 = 0.186;
/// PFU (« flat tax ») : 12,8 % IR + 18,6 % prélèvements sociaux.
pub const PFU_RATE: f64 = 0.314;

/// Base imposable estimée par compte titres, en cas de sortie totale.
/// - CTO : plus-value latente des lignes détenues (`line_gain_by_account`).
/// - PEA / PEA-PME : valeur totale du plan (cash + lignes) − versements. Le fisc
///   taxe le gain global du plan : plus-values réalisées et dividendes restés en
///   cash comptent, ce que la seule plus-value latente des lignes ignore.
/// « Versé » = même définition que la perf « Tout » (history::lifetime_only_perf,
/// accountRows.ts) pour que le Net* ne contredise pas le gain affiché.
pub fn taxable_gain_by_account(
    data: &AppData,
    portfolio_values: &HashMap<String, f64>,
    line_gain_by_account: &HashMap<String, f64>,
) -> HashMap<String, f64> {
    data.accounts
        .iter()
        .filter_map(|a| {
            let gain = match a.envelope_type {
                EnvelopeType::Cto => line_gain_by_account.get(&a.id).copied().unwrap_or(0.0),
                EnvelopeType::Pea | EnvelopeType::PeaPme => {
                    let value = storage::latest_balance(data, a)
                        + portfolio_values.get(&a.id).copied().unwrap_or(0.0);
                    value - versed(data, a)
                }
                _ => return None,
            };
            Some((a.id.clone(), gain))
        })
        .collect()
}

fn versed(data: &AppData, account: &Account) -> f64 {
    account.total_deposits.unwrap_or_else(|| {
        account.initial_balance
            + data
                .entries
                .iter()
                .filter(|e| e.account_id == account.id)
                .map(|e| e.contribution)
                .sum::<f64>()
    })
}

/// Impôt de sortie latent estimé (titres uniquement), sommé sur les comptes.
/// `gain_by_account` : plus-value latente agrégée par compte (market_value − coût) ;
/// un compte absent de la map compte pour 0. `matured_pea` : ids des comptes
/// PEA/PEA-PME arrivés à maturité (≥ 5 ans, cf. envelopes::compute_maturities).
/// Les moins-values sont bornées à 0 par compte (pas d'impôt négatif).
pub fn latent_exit_tax(
    accounts: &[Account],
    gain_by_account: &HashMap<String, f64>,
    matured_pea: &HashSet<String>,
) -> f64 {
    accounts
        .iter()
        .map(|a| {
            let gain = gain_by_account.get(&a.id).copied().unwrap_or(0.0).max(0.0);
            match a.envelope_type {
                EnvelopeType::Cto => gain * PFU_RATE,
                EnvelopeType::Pea | EnvelopeType::PeaPme => {
                    gain * if matured_pea.contains(&a.id) { SOCIAL_RATE } else { PFU_RATE }
                }
                _ => 0.0,
            }
        })
        .sum::<f64>()
        // Somme vide = -0.0 en Rust, que le front affiche « -0 € ».
        + 0.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{AppData, Entry};
    use std::collections::HashMap;

    fn acc(id: &str, envelope_type: EnvelopeType) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance: 0.0,
            target: 0.0,
            color: "#000".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    fn gains(pairs: &[(&str, f64)]) -> HashMap<String, f64> {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    #[test]
    fn pfu_2026_is_ir_plus_social() {
        // LFSS 2026 : 12,8 % d'IR + 18,6 % de prélèvements sociaux.
        assert!((PFU_RATE - 0.314).abs() < 1e-12);
        assert!((SOCIAL_RATE - 0.186).abs() < 1e-12);
        assert!((PFU_RATE - (IR_FLAT_RATE + SOCIAL_RATE)).abs() < 1e-12);
    }

    #[test]
    fn cto_pays_pfu_on_gain() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &gains(&[("cto", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_140.0).abs() < 1e-9);
    }

    #[test]
    fn matured_pea_pays_social_only() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &matured);
        assert!((tax - 1_860.0).abs() < 1e-9);
    }

    #[test]
    fn young_pea_pays_pfu() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_140.0).abs() < 1e-9);
    }

    #[test]
    fn losses_produce_no_tax() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &gains(&[("cto", -5_000.0)]), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn non_title_envelopes_are_ignored() {
        let accounts = vec![acc("la", EnvelopeType::LivretA), acc("av", EnvelopeType::AssuranceVie)];
        let tax = latent_exit_tax(&accounts, &gains(&[("la", 1_000.0), ("av", 9_999.0)]), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn no_account_gives_positive_zero() {
        // Somme f64 vide = -0.0 en Rust, affichée « -0 € » côté front.
        assert!(latent_exit_tax(&[], &HashMap::new(), &HashSet::new()).is_sign_positive());
    }

    #[test]
    fn account_missing_from_gain_map_counts_zero() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &HashMap::new(), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn sums_across_accounts() {
        let accounts = vec![
            acc("cto", EnvelopeType::Cto),      // 1000 × 0.314 = 314
            acc("pea", EnvelopeType::Pea),      // 2000 × 0.186 = 372 (mûr)
            acc("la", EnvelopeType::LivretA),   // ignoré
        ];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(
            &accounts,
            &gains(&[("cto", 1_000.0), ("pea", 2_000.0), ("la", 500.0)]),
            &matured,
        );
        assert!((tax - 686.0).abs() < 1e-9);
    }

    // ── Base imposable par compte (calc06) ──────────────────────────────────

    fn entry(account_id: &str, day: u32, contribution: f64, balance: f64) -> Entry {
        Entry {
            id: format!("e-{account_id}-{day}"),
            account_id: account_id.into(),
            date: chrono::NaiveDate::from_ymd_opt(2026, 3, day).unwrap(),
            contribution,
            balance,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    fn data(accounts: Vec<Account>, entries: Vec<Entry>) -> AppData {
        let mut d = AppData::default_data();
        d.accounts = accounts;
        d.entries = entries;
        d
    }

    #[test]
    fn pea_base_is_total_value_minus_deposits() {
        // Cas du PEA de la fixture regis : versé 19 400, cash 2 000 + lignes
        // 20 328 = 22 328. Les lignes seules ne montrent que 1 840 de latent
        // (plus-values réalisées et dividendes restés en cash ignorés).
        let mut pea = acc("pea", EnvelopeType::Pea);
        pea.total_deposits = Some(19_400.0);
        let d = data(vec![pea], vec![entry("pea", 1, 0.0, 2_000.0)]);
        let base = taxable_gain_by_account(&d, &gains(&[("pea", 20_328.0)]), &gains(&[("pea", 1_840.0)]));
        assert!((base["pea"] - 2_928.0).abs() < 1e-9, "base = {}", base["pea"]);
    }

    #[test]
    fn pea_without_total_deposits_uses_initial_plus_contributions() {
        // Même « versé » que la perf affichée : initial + Σ versements nets.
        let mut pea = acc("pea", EnvelopeType::PeaPme);
        pea.initial_balance = 1_000.0;
        let d = data(vec![pea], vec![
            entry("pea", 1, 500.0, 1_500.0),
            entry("pea", 2, -200.0, 300.0),
        ]);
        let base = taxable_gain_by_account(&d, &gains(&[("pea", 1_500.0)]), &HashMap::new());
        // valeur 300 + 1 500 = 1 800 ; versé 1 000 + 500 − 200 = 1 300
        assert!((base["pea"] - 500.0).abs() < 1e-9, "base = {}", base["pea"]);
    }

    #[test]
    fn pea_cash_only_gain_is_taxed() {
        // PEA suivi au solde, sans lignes : le gain existe quand même.
        let mut pea = acc("pea", EnvelopeType::Pea);
        pea.total_deposits = Some(10_000.0);
        let d = data(vec![pea], vec![entry("pea", 1, 0.0, 12_000.0)]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!((base["pea"] - 2_000.0).abs() < 1e-9);
    }

    #[test]
    fn cto_base_stays_latent_gain_of_lines() {
        let mut cto = acc("cto", EnvelopeType::Cto);
        cto.total_deposits = Some(1_000.0);
        let d = data(vec![cto], vec![entry("cto", 1, 0.0, 5_000.0)]);
        let base = taxable_gain_by_account(&d, &gains(&[("cto", 9_000.0)]), &gains(&[("cto", 700.0)]));
        assert!((base["cto"] - 700.0).abs() < 1e-9);
    }

    #[test]
    fn non_title_accounts_have_no_base() {
        let d = data(vec![acc("la", EnvelopeType::LivretA)], vec![entry("la", 1, 0.0, 5_000.0)]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!(!base.contains_key("la"));
    }
}
