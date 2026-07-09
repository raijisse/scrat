//! Impôt de sortie latent estimé sur les comptes-titres (v1 : CTO/PEA/PEA-PME).
//! Estimation assumée : PFU plat, pas de CSG déductible ni d'abattements de durée.
//! Spec : docs/superpowers/specs/2026-07-04-valeur-nette-sortie-titres-design.md

use crate::storage::{Account, EnvelopeType};
use std::collections::{HashMap, HashSet};

/// PFU (« flat tax ») : 12,8 % IR + 17,2 % prélèvements sociaux.
pub const PFU_RATE: f64 = 0.30;
/// Prélèvements sociaux seuls (PEA mûr : exonéré d'IR, PS dus sur le gain).
pub const SOCIAL_RATE: f64 = 0.172;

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
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn cto_pays_pfu_on_gain() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &gains(&[("cto", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_000.0).abs() < 1e-9);
    }

    #[test]
    fn matured_pea_pays_social_only() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &matured);
        assert!((tax - 1_720.0).abs() < 1e-9);
    }

    #[test]
    fn young_pea_pays_pfu() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_000.0).abs() < 1e-9);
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
    fn account_missing_from_gain_map_counts_zero() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &HashMap::new(), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn sums_across_accounts() {
        let accounts = vec![
            acc("cto", EnvelopeType::Cto),      // 1000 × 0.30 = 300
            acc("pea", EnvelopeType::Pea),      // 2000 × 0.172 = 344 (mûr)
            acc("la", EnvelopeType::LivretA),   // ignoré
        ];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(
            &accounts,
            &gains(&[("cto", 1_000.0), ("pea", 2_000.0), ("la", 500.0)]),
            &matured,
        );
        assert!((tax - 644.0).abs() < 1e-9);
    }
}
