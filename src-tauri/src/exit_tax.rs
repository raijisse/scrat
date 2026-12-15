//! Impôt de sortie latent estimé : ce que coûterait un retrait total aujourd'hui,
//! compte par compte. Estimation assumée (affichée « estimé ») : taux
//! forfaitaires, pas d'option pour le barème, pas de CSG déductible.
//!
//! - CTO : plus-value latente des lignes × PFU.
//! - PEA / PEA-PME : (valeur − versé) × PFU avant 5 ans, × prélèvements sociaux après.
//! - Assurance-vie : avant 8 ans, 12,8 % + 17,2 % sur le gain ; après, abattement
//!   puis 7,5 % (12,8 % pour la part des primes au-delà de 150 000 €) + 17,2 %.
//! - PER, sortie en capital : versements déduits × TMI du foyer, gains × PFU ;
//!   versements non déduits exonérés.
//! - PEE : gain × prélèvements sociaux (exonéré d'impôt sur le revenu).
//! - Crypto : plus-value × PFU.
//!
//! Base inconnue (versé incomplet, PER déduit sans TMI) : compte non estimé,
//! plutôt qu'un chiffre faux. Miroir front : src/utils/exitTax.ts.
//! Spec : docs/superpowers/specs/2026-07-04-valeur-nette-sortie-titres-design.md

use crate::storage::{self, Account, AppData, AssetClass, EnvelopeType, PropertyUsage};
use chrono::{Datelike, NaiveDate};
use std::collections::{HashMap, HashSet};

// Taux 2026. La LFSS 2026 (loi 2025-1403, art. 12) porte la CSG sur les revenus
// du capital de 9,2 % à 10,6 % au 01/01/2026 : prélèvements sociaux 18,6 %, PFU
// 31,4 %. Les gains de PEA y sont soumis au taux en vigueur au retrait.
// Taux historiques des PEA d'avant 2018 non modélisés.
// Sources (consultées le 2026-11-11) :
// - https://www.impots.gouv.fr/particulier/lassurance-vie-et-le-pea-0
// - https://www.service-public.gouv.fr/particuliers/vosdroits/F34913
// - https://www.legifiscal.fr/actualites-fiscales/4369-janvier-2026-hausse-csg-appliquera-certains-placements-financiers.html (2025-12-29)

/// Part impôt sur le revenu du PFU.
pub const IR_FLAT_RATE: f64 = 0.128;
/// Prélèvements sociaux seuls (PEA mûr, PEE : exonérés d'IR, PS dus sur le gain).
pub const SOCIAL_RATE: f64 = 0.186;
/// PFU (« flat tax ») : 12,8 % IR + 18,6 % prélèvements sociaux.
pub const PFU_RATE: f64 = 0.314;

// Assurance-vie. Exclue de la hausse de CSG : prélèvements sociaux maintenus à
// 17,2 %. Rachat avant 8 ans (primes depuis le 27/09/2017) : 12,8 % ; après
// 8 ans : abattement annuel 4 600 € (9 200 € pour un couple), puis 7,5 % pour les
// gains des primes jusqu'à 150 000 € (tous contrats de l'assuré), 12,8 % au-delà.
// Sources :
// - https://www.service-public.gouv.fr/particuliers/vosdroits/F22414 (vérifiée le 2026-04-15, consultée le 2026-11-12)
// - https://www.lafinancepourtous.com/2025/12/17/csg-un-taux-a-double-vitesse-pour-2026/ (2025-12-17)
// Limites : les PS du fonds en euros sont prélevés chaque année ; les compter
// sur tout le gain surestime l'impôt (sens prudent). Primes d'avant 2017 non
// distinguées.

/// Prélèvements sociaux de l'assurance-vie (hors hausse 2026).
pub const AV_SOCIAL_RATE: f64 = 0.172;
/// Impôt sur le gain avant 8 ans, et après 8 ans pour les primes au-delà du seuil.
pub const AV_IR_RATE: f64 = 0.128;
/// Impôt après 8 ans, pour les primes jusqu'au seuil.
pub const AV_MATURE_IR_RATE: f64 = 0.075;
/// Seuil de primes par assuré, tous contrats.
pub const AV_PRIMES_THRESHOLD: f64 = 150_000.0;
/// Abattement après 8 ans, par profil : 4 600 € seul ; un couple a 9 200 €,
/// compté à moitié chacun pour que la vue foyer reste la somme des profils
/// (sens prudent si un seul des deux a des gains).
pub const AV_ALLOWANCE: f64 = 4_600.0;

// PER, sortie en capital : versements déduits au barème de l'IR (sans abattement
// de 10 %, sans prélèvements sociaux), versements non déduits exonérés, gains au
// PFU de 31,4 % depuis le 01/01/2026 (tous les PER sont concernés par la hausse).
// Le barème est approché par la TMI actuelle du foyer.
// - https://www.service-public.gouv.fr/particuliers/vosdroits/F34982 (vérifiée le 2026-10-12)
// - https://www.moneyvox.fr/placement/actualites/107068/c-est-confirme-tous-les-per-sont-concernes-par-la-hausse-de-la-csg (2026-01-13)
//
// PEE : gains exonérés d'IR, prélèvements sociaux 18,6 % en 2026.
// - https://www.lafinancepourtous.com/pratique/impots/fiscalite-de-l-epargne-2/la-fiscalite-de-l-epargne-salariale/ (mise à jour 2026-01-23)
// - https://epargne-entreprise.societegenerale.com/fileadmin/user_upload/ede/PDF/Fiches/Fiscalit%C3%A9_2026/Fiche_pratique_-_Salari%C3%A9_-_Fiscalit%C3%A9_PEE_-_2026_01.pdf (2026-01)
//
// Crypto : PFU 31,4 % sur la plus-value. Exonération si les cessions de l'année
// du foyer ne dépassent pas 305 € (non modélisée : elle dépend de tout le foyer).
// - https://www.impots.gouv.fr/particulier/questions/comment-declarer-les-plus-ou-moins-values-sur-cessions-dactifs-numeriques (consultée le 2026-11-12)
// - https://www.moneyvox.fr/impot/actualites/108257/impots-2026-une-hausse-de-la-csg-retroactive-qui-va-alourdir-la-revente-de-vos-cryptos (2026-04-06)

/// Compte crypto hors enveloppe : une crypto logée dans un CTO, un PEA ou une
/// AV suit la fiscalité de l'enveloppe.
pub fn is_crypto(a: &Account) -> bool {
    a.asset_class == Some(AssetClass::Crypto)
        && !matches!(
            a.envelope_type,
            EnvelopeType::Cto
                | EnvelopeType::Pea
                | EnvelopeType::PeaPme
                | EnvelopeType::AssuranceVie
                | EnvelopeType::Per
                | EnvelopeType::Pee
        )
}

/// Enveloppes dont la base est « valeur − versé ».
fn is_plan(t: EnvelopeType) -> bool {
    matches!(
        t,
        EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::AssuranceVie | EnvelopeType::Per | EnvelopeType::Pee
    )
}

/// Base imposable estimée par compte, en cas de sortie totale.
/// - CTO : plus-value latente des lignes (`line_gain_by_account`), sinon
///   valeur − versé (compte suivi au solde, saisi à l'accueil).
/// - PEA, PEA-PME, AV, PER, PEE : valeur totale (cash + lignes) − versements. Le
///   fisc taxe le gain global : plus-values réalisées et dividendes restés en
///   cash comptent, ce que la seule plus-value latente des lignes ignore.
/// - Crypto : plus-value latente des lignes, sinon valeur − versé.
/// Un compte au versé inconnu (cf. `versed_unknown`) est absent : non estimé.
/// « Versé » = même définition que la perf « Tout » (history::lifetime_only_perf,
/// accountRows.ts) pour que le Net* ne contredise pas le gain affiché.
pub fn taxable_gain_by_account(
    data: &AppData,
    portfolio_values: &HashMap<String, f64>,
    line_gain_by_account: &HashMap<String, f64>,
) -> HashMap<String, f64> {
    let plan_gain = |a: &Account| -> Option<f64> {
        let value = storage::latest_balance(data, a) + portfolio_values.get(&a.id).copied().unwrap_or(0.0);
        if versed_unknown(data, a, value) {
            return None;
        }
        Some(value - versed(data, a))
    };
    data.accounts
        .iter()
        .filter_map(|a| {
            let line = line_gain_by_account.get(&a.id).copied();
            let gain = if is_plan(a.envelope_type) {
                plan_gain(a)?
            } else if a.envelope_type == EnvelopeType::Cto || is_crypto(a) {
                match line {
                    Some(g) => g,
                    None => plan_gain(a)?,
                }
            } else {
                return None;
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

/// Versé inconnu : compte d'une enveloppe fiscale (PEA, PEA-PME, AV, PER, PEE,
/// CTO, crypto), de valeur `value` > 0, sans aucun versé enregistré — ni total
/// versé déclaré, ni solde d'ouverture, ni versement —, ou dont le premier
/// relevé reprend un solde d'ailleurs (sans versement, sur un compte parti de
/// 0). « Valeur − versé » serait alors faux : impôt « — », jamais 0 €.
/// Miroir : src/utils/exitTax.ts::versedUnknown.
pub fn versed_unknown(data: &AppData, account: &Account, value: f64) -> bool {
    let wrapper = matches!(
        account.envelope_type,
        EnvelopeType::Cto
            | EnvelopeType::Pea
            | EnvelopeType::PeaPme
            | EnvelopeType::AssuranceVie
            | EnvelopeType::Per
            | EnvelopeType::Pee
    ) || is_crypto(account);
    if !wrapper || value <= 0.5 || account.total_deposits.is_some() || account.initial_balance != 0.0 {
        return false;
    }
    let own = || data.entries.iter().filter(|e| e.account_id == account.id);
    let no_contribution = own().all(|e| e.contribution == 0.0);
    let imported = own().min_by_key(|e| e.date).is_some_and(|e| e.balance - e.contribution > 0.5);
    no_contribution || imported
}

/// Versements d'un PER réputés déduits : tout le versé, sauf les versements
/// saisis comme non déductibles. Un solde d'ouverture ou un total déclaré compte
/// comme déduit, le régime par défaut du PER (sens prudent).
fn per_deducted(data: &AppData, account: &Account) -> f64 {
    let non_deductible: f64 = data
        .entries
        .iter()
        .filter(|e| e.account_id == account.id && e.contribution > 0.0 && !e.deductible)
        .map(|e| e.contribution)
        .sum();
    (versed(data, account) - non_deductible).max(0.0)
}

/// IR d'un rachat d'AV de plus de 8 ans. `low_share` : part des gains rattachée
/// aux primes sous le seuil (7,5 %). L'abattement s'impute d'abord sur cette part.
fn av_mature_ir(gain: f64, allowance: f64, low_share: f64) -> f64 {
    let low = gain * low_share;
    let high = gain - low;
    let on_low = allowance.min(low);
    let on_high = (allowance - on_low).min(high);
    (low - on_low) * AV_MATURE_IR_RATE + (high - on_high) * AV_IR_RATE
}

/// Impôt estimé par compte, si tout était retiré aujourd'hui. Un compte absent de
/// `gain_by_account` (non concerné ou base inconnue) est absent du résultat ;
/// un PER avec des versements déduits l'est aussi quand `tmi` est inconnue.
/// `matured` : ids des PEA/PEA-PME de plus de 5 ans et AV de plus de 8 ans
/// (cf. envelopes::compute_maturities). `tmi` : taux marginal du foyer.
/// Les moins-values sont bornées à 0 par compte (pas d'impôt négatif).
pub fn exit_tax_by_account(
    data: &AppData,
    gain_by_account: &HashMap<String, f64>,
    matured: &HashSet<String>,
    tmi: Option<f64>,
) -> HashMap<String, f64> {
    let is_av = |a: &&Account| a.envelope_type == EnvelopeType::AssuranceVie;
    let primes: f64 = data.accounts.iter().filter(is_av).map(|a| versed(data, a).max(0.0)).sum();
    let low_share = if primes > AV_PRIMES_THRESHOLD { AV_PRIMES_THRESHOLD / primes } else { 1.0 };
    let gain_of = |a: &Account| gain_by_account.get(&a.id).copied().unwrap_or(0.0).max(0.0);
    // L'abattement se partage entre les contrats de plus de 8 ans, au prorata des gains.
    let mature_av_gain: f64 = data
        .accounts
        .iter()
        .filter(|a| is_av(a) && matured.contains(&a.id))
        .map(gain_of)
        .sum();

    let mut out = HashMap::new();
    for a in &data.accounts {
        let Some(&raw) = gain_by_account.get(&a.id) else { continue };
        let gain = raw.max(0.0);
        let tax = match a.envelope_type {
            EnvelopeType::Cto => gain * PFU_RATE,
            EnvelopeType::Pea | EnvelopeType::PeaPme => {
                gain * if matured.contains(&a.id) { SOCIAL_RATE } else { PFU_RATE }
            }
            EnvelopeType::AssuranceVie if matured.contains(&a.id) => {
                let allowance = if mature_av_gain > 0.0 { AV_ALLOWANCE * gain / mature_av_gain } else { 0.0 };
                av_mature_ir(gain, allowance, low_share) + gain * AV_SOCIAL_RATE
            }
            EnvelopeType::AssuranceVie => gain * (AV_IR_RATE + AV_SOCIAL_RATE),
            EnvelopeType::Per => {
                let paid = versed(data, a);
                let value = paid + raw;
                // Une moins-value réduit d'autant le capital déduit qui ressort.
                let deducted = if paid > 0.0 { per_deducted(data, a) * (value / paid).clamp(0.0, 1.0) } else { 0.0 };
                let on_deducted = if deducted > 0.0 {
                    match tmi {
                        Some(rate) => deducted * rate,
                        None => continue,
                    }
                } else {
                    0.0
                };
                on_deducted + gain * PFU_RATE
            }
            EnvelopeType::Pee => gain * SOCIAL_RATE,
            _ if is_crypto(a) => gain * PFU_RATE,
            _ => continue,
        };
        out.insert(a.id.clone(), tax);
    }
    out
}

// ── Plus-value immobilière des particuliers ─────────────────────────────────
// Résidence secondaire ou bien locatif vendu aujourd'hui (art. 150 U à 150 VH
// et 1609 nonies G du CGI). Résidence principale exonérée. Taux 2026 :
// - IR 19 %, prélèvements sociaux 17,2 % : la hausse de CSG de la LFSS 2026
//   (PS 18,6 %) ne vise pas les plus-values immobilières.
// - Prix d'acquisition majoré des forfaits : frais d'acquisition 7,5 %, travaux
//   15 % au-delà de 5 ans de détention.
// - Abattement pour durée de détention, IR : 6 % par an de la 6e à la 21e
//   année, 4 % la 22e (exonéré après 22 ans) ; PS : 1,65 % par an de la 6e à
//   la 21e, 1,60 % la 22e, 9 % par an de la 23e à la 30e (exonéré après 30 ans).
// - Surtaxe sur la plus-value imposable à l'IR au-delà de 50 000 €, appréciée
//   par cédant (sa quote-part) : 2 % à 6 % avec lissage.
// Sources :
// - https://www.service-public.gouv.fr/particuliers/vosdroits/F10864 (vérifiée le 2026-04-15, consultée le 2026-11-25)
// - https://bofip.impots.gouv.fr/doctrine/BOI-RFPI-TPVIE-20 (barème de la surtaxe, seuil par cédant ; consultée le 2026-11-25)
// - https://finary.com/fr/blog/epargne/ou-placer/comment-investir/plus-value-immobiliere-prelevements-sociaux-2026 (PS 17,2 % maintenus en 2026)
// Non modélisés : frais réels, frais de cession, exonération de la première
// cession d'une résidence secondaire (remploi), amortissements LMNP réintégrés.

/// Impôt sur le revenu de la plus-value immobilière.
pub const PROPERTY_IR_RATE: f64 = 0.19;
/// Prélèvements sociaux de la plus-value immobilière (hors hausse 2026).
pub const PROPERTY_SOCIAL_RATE: f64 = 0.172;
/// Forfait de frais d'acquisition, en part du prix d'achat.
pub const PROPERTY_ACQUISITION_FLAT: f64 = 0.075;
/// Forfait de travaux, en part du prix d'achat, au-delà de 5 ans de détention.
pub const PROPERTY_WORKS_FLAT: f64 = 0.15;

/// Années pleines de détention entre l'achat et la vente.
pub fn holding_years(purchase: NaiveDate, sale: NaiveDate) -> u32 {
    if sale <= purchase {
        return 0;
    }
    let mut years = sale.year() - purchase.year();
    if (sale.month(), sale.day()) < (purchase.month(), purchase.day()) {
        years -= 1;
    }
    years.max(0) as u32
}

/// Abattement pour durée de détention, impôt sur le revenu (0 à 1).
pub fn property_ir_allowance(years: u32) -> f64 {
    match years {
        0..=5 => 0.0,
        6..=21 => (years - 5) as f64 * 0.06,
        _ => 1.0,
    }
}

/// Abattement pour durée de détention, prélèvements sociaux (0 à 1).
pub fn property_social_allowance(years: u32) -> f64 {
    match years {
        0..=5 => 0.0,
        6..=21 => (years - 5) as f64 * 0.0165,
        22..=29 => 16.0 * 0.0165 + 0.016 + (years - 22) as f64 * 0.09,
        _ => 1.0,
    }
}

/// Surtaxe sur les plus-values immobilières élevées (art. 1609 nonies G), sur
/// la plus-value imposable à l'IR d'un cédant.
pub fn high_gain_surtax(pv: f64) -> f64 {
    let smooth = |rate: f64, top: f64, k: f64| rate * pv - (top - pv) * k;
    match pv {
        x if x <= 50_000.0 => 0.0,
        x if x <= 60_000.0 => smooth(0.02, 60_000.0, 1.0 / 20.0),
        x if x <= 100_000.0 => 0.02 * x,
        x if x <= 110_000.0 => smooth(0.03, 110_000.0, 1.0 / 10.0),
        x if x <= 150_000.0 => 0.03 * x,
        x if x <= 160_000.0 => smooth(0.04, 160_000.0, 0.15),
        x if x <= 200_000.0 => 0.04 * x,
        x if x <= 210_000.0 => smooth(0.05, 210_000.0, 0.20),
        x if x <= 250_000.0 => 0.05 * x,
        x if x <= 260_000.0 => smooth(0.06, 260_000.0, 0.25),
        x => 0.06 * x,
    }
}

/// Plus-value d'un bien vendu aujourd'hui, pour la quote-part `share` du
/// cédant : (plus-value brute de sa part, impôt). Une moins-value ne coûte rien.
pub fn property_gain_tax(purchase_price: f64, purchase_date: NaiveDate, value: f64, share: f64, today: NaiveDate) -> (f64, f64) {
    let years = holding_years(purchase_date, today);
    let five_years = purchase_date.checked_add_months(chrono::Months::new(60)).unwrap_or(purchase_date);
    let works = if today > five_years { PROPERTY_WORKS_FLAT } else { 0.0 };
    let gain = share * (value - purchase_price * (1.0 + PROPERTY_ACQUISITION_FLAT + works));
    if gain <= 0.0 {
        return (gain, 0.0);
    }
    let ir_base = gain * (1.0 - property_ir_allowance(years));
    let ps_base = gain * (1.0 - property_social_allowance(years));
    (gain, ir_base * PROPERTY_IR_RATE + high_gain_surtax(ir_base) + ps_base * PROPERTY_SOCIAL_RATE)
}

/// Impôt de plus-value de chaque bien du profil (sa quote-part), s'il était
/// vendu aujourd'hui. Absent : résidence principale (exonérée), usage ou date
/// d'achat inconnus.
pub fn property_exit_tax(data: &AppData, today: NaiveDate) -> HashMap<String, f64> {
    data.properties
        .iter()
        .filter(|p| matches!(p.usage, Some(PropertyUsage::Secondaire | PropertyUsage::Locatif)))
        .filter_map(|p| {
            let bought = p.purchase_date?;
            let (value, _, _) = crate::property_equity::current(data, p, today);
            Some((p.id.clone(), property_gain_tax(p.purchase_price, bought, value, p.share, today).1))
        })
        .collect()
}

/// Impôt de sortie latent estimé, sommé sur les comptes estimés.
pub fn latent_exit_tax(
    data: &AppData,
    gain_by_account: &HashMap<String, f64>,
    matured: &HashSet<String>,
    tmi: Option<f64>,
) -> f64 {
    exit_tax_by_account(data, gain_by_account, matured, tmi).values().sum::<f64>()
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
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn gains(pairs: &[(&str, f64)]) -> HashMap<String, f64> {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    fn set(ids: &[&str]) -> HashSet<String> {
        ids.iter().map(|s| s.to_string()).collect()
    }

    fn entry(account_id: &str, day: u32, contribution: f64, balance: f64) -> Entry {
        Entry {
            id: format!("e-{account_id}-{day}"),
            account_id: account_id.into(),
            date: chrono::NaiveDate::from_ymd_opt(2026, 3, day).unwrap(),
            contribution,
            balance,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }
    }

    fn deductible(mut e: Entry) -> Entry {
        e.deductible = true;
        e
    }

    fn data(accounts: Vec<Account>, entries: Vec<Entry>) -> AppData {
        let mut d = AppData::sample_data();
        d.accounts = accounts;
        d.entries = entries;
        d
    }

    fn only(accounts: Vec<Account>) -> AppData {
        data(accounts, vec![])
    }

    fn tax_of(d: &AppData, g: &[(&str, f64)], matured: &[&str], tmi: Option<f64>, id: &str) -> Option<f64> {
        exit_tax_by_account(d, &gains(g), &set(matured), tmi).get(id).copied()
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
        let d = only(vec![acc("cto", EnvelopeType::Cto)]);
        let tax = latent_exit_tax(&d, &gains(&[("cto", 10_000.0)]), &HashSet::new(), None);
        assert!((tax - 3_140.0).abs() < 1e-9);
    }

    #[test]
    fn matured_pea_pays_social_only() {
        let d = only(vec![acc("pea", EnvelopeType::Pea)]);
        let tax = latent_exit_tax(&d, &gains(&[("pea", 10_000.0)]), &set(&["pea"]), None);
        assert!((tax - 1_860.0).abs() < 1e-9);
    }

    #[test]
    fn young_pea_pays_pfu() {
        let d = only(vec![acc("pea", EnvelopeType::Pea)]);
        let tax = latent_exit_tax(&d, &gains(&[("pea", 10_000.0)]), &HashSet::new(), None);
        assert!((tax - 3_140.0).abs() < 1e-9);
    }

    #[test]
    fn losses_produce_no_tax() {
        let d = only(vec![acc("cto", EnvelopeType::Cto)]);
        let tax = latent_exit_tax(&d, &gains(&[("cto", -5_000.0)]), &HashSet::new(), None);
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn livrets_and_pel_are_not_estimated() {
        let d = only(vec![acc("la", EnvelopeType::LivretA), acc("pel", EnvelopeType::Pel), acc("x", EnvelopeType::Other)]);
        let t = exit_tax_by_account(&d, &gains(&[("la", 1_000.0), ("pel", 900.0), ("x", 800.0)]), &HashSet::new(), Some(0.3));
        assert!(t.is_empty());
    }

    #[test]
    fn no_account_gives_positive_zero() {
        // Somme f64 vide = -0.0 en Rust, affichée « -0 € » côté front.
        let d = only(vec![]);
        assert!(latent_exit_tax(&d, &HashMap::new(), &HashSet::new(), None).is_sign_positive());
    }

    #[test]
    fn account_missing_from_gain_map_is_not_estimated() {
        let d = only(vec![acc("cto", EnvelopeType::Cto)]);
        assert!(tax_of(&d, &[], &[], None, "cto").is_none());
        assert_eq!(latent_exit_tax(&d, &HashMap::new(), &HashSet::new(), None), 0.0);
    }

    #[test]
    fn sums_across_accounts() {
        let d = only(vec![
            acc("cto", EnvelopeType::Cto),    // 1000 × 0.314 = 314
            acc("pea", EnvelopeType::Pea),    // 2000 × 0.186 = 372 (mûr)
            acc("la", EnvelopeType::LivretA), // ignoré
        ]);
        let tax = latent_exit_tax(&d, &gains(&[("cto", 1_000.0), ("pea", 2_000.0), ("la", 500.0)]), &set(&["pea"]), None);
        assert!((tax - 686.0).abs() < 1e-9);
    }

    // ── Assurance-vie ───────────────────────────────────────────────────────

    #[test]
    fn av_rates_2026() {
        // Hors hausse de CSG : 17,2 % ; 12,8 % avant 8 ans ; 7,5 % après.
        assert!((AV_SOCIAL_RATE - 0.172).abs() < 1e-12);
        assert!((AV_IR_RATE - 0.128).abs() < 1e-12);
        assert!((AV_MATURE_IR_RATE - 0.075).abs() < 1e-12);
    }

    #[test]
    fn young_av_pays_ir_and_av_social_rate() {
        let d = only(vec![acc("av", EnvelopeType::AssuranceVie)]);
        let t = tax_of(&d, &[("av", 1_000.0)], &[], None, "av").unwrap();
        assert!((t - 300.0).abs() < 1e-9, "12,8 % + 17,2 % = 30 % : {t}");
    }

    #[test]
    fn mature_av_gets_allowance_then_7_5() {
        // Gain 10 000 : PS 1 720 ; IR (10 000 − 4 600) × 7,5 % = 405.
        let d = only(vec![acc("av", EnvelopeType::AssuranceVie)]);
        let t = tax_of(&d, &[("av", 10_000.0)], &["av"], None, "av").unwrap();
        assert!((t - 2_125.0).abs() < 1e-9, "{t}");
    }

    #[test]
    fn mature_av_below_allowance_pays_social_only() {
        let d = only(vec![acc("av", EnvelopeType::AssuranceVie)]);
        let t = tax_of(&d, &[("av", 3_000.0)], &["av"], None, "av").unwrap();
        assert!((t - 516.0).abs() < 1e-9, "{t}");
    }

    #[test]
    fn allowance_is_shared_between_mature_contracts() {
        // Gains 6 000 + 3 000 : abattement 4 600 réparti 2/3 – 1/3.
        let d = only(vec![acc("a", EnvelopeType::AssuranceVie), acc("b", EnvelopeType::AssuranceVie)]);
        let t = exit_tax_by_account(&d, &gains(&[("a", 6_000.0), ("b", 3_000.0)]), &set(&["a", "b"]), None);
        let ir = (9_000.0 - 4_600.0) * 0.075;
        let total = t["a"] + t["b"];
        assert!((total - (ir + 9_000.0 * 0.172)).abs() < 1e-9, "{total}");
        assert!((t["a"] - (6_000.0 - 4_600.0 * 2.0 / 3.0) * 0.075 - 6_000.0 * 0.172).abs() < 1e-9);
    }

    #[test]
    fn young_contract_does_not_use_allowance() {
        let d = only(vec![acc("old", EnvelopeType::AssuranceVie), acc("new", EnvelopeType::AssuranceVie)]);
        let t = exit_tax_by_account(&d, &gains(&[("old", 4_000.0), ("new", 1_000.0)]), &set(&["old"]), None);
        assert!((t["old"] - 4_000.0 * 0.172).abs() < 1e-9);
        assert!((t["new"] - 300.0).abs() < 1e-9);
    }

    #[test]
    fn primes_above_150k_pay_12_8_on_their_share() {
        // 300 000 versés : la moitié des gains à 7,5 %, l'autre à 12,8 %.
        // Gain 20 000 : abattement sur la part à 7,5 % (10 000 − 4 600).
        let mut av = acc("av", EnvelopeType::AssuranceVie);
        av.total_deposits = Some(300_000.0);
        let d = only(vec![av]);
        let t = tax_of(&d, &[("av", 20_000.0)], &["av"], None, "av").unwrap();
        let expected = 5_400.0 * 0.075 + 10_000.0 * 0.128 + 20_000.0 * 0.172;
        assert!((t - expected).abs() < 1e-9, "{t} vs {expected}");
    }

    #[test]
    fn av_loss_pays_nothing() {
        let d = only(vec![acc("av", EnvelopeType::AssuranceVie)]);
        assert_eq!(tax_of(&d, &[("av", -800.0)], &["av"], None, "av"), Some(0.0));
    }

    // ── PER ─────────────────────────────────────────────────────────────────

    #[test]
    fn per_deducted_versements_pay_tmi_and_gains_pfu() {
        // Versé 5 000 (initial 3 600 réputé déduit + 1 400 déduits), valeur 5 500.
        let mut per = acc("per", EnvelopeType::Per);
        per.initial_balance = 3_600.0;
        let d = data(vec![per], vec![deductible(entry("per", 1, 1_400.0, 5_500.0))]);
        let t = tax_of(&d, &[("per", 500.0)], &[], Some(0.30), "per").unwrap();
        assert!((t - (5_000.0 * 0.30 + 500.0 * 0.314)).abs() < 1e-9, "{t}");
    }

    #[test]
    fn per_non_deductible_versements_pay_only_on_gains() {
        let per = acc("per", EnvelopeType::Per);
        let d = data(vec![per], vec![entry("per", 1, 2_000.0, 2_000.0)]);
        let t = tax_of(&d, &[("per", 400.0)], &[], None, "per").unwrap();
        assert!((t - 400.0 * 0.314).abs() < 1e-9, "TMI inutile : {t}");
    }

    #[test]
    fn per_mixed_versements() {
        let per = acc("per", EnvelopeType::Per);
        let d = data(vec![per], vec![
            deductible(entry("per", 1, 3_000.0, 3_000.0)),
            entry("per", 2, 1_000.0, 4_000.0),
        ]);
        let t = tax_of(&d, &[("per", 0.0)], &[], Some(0.11), "per").unwrap();
        assert!((t - 330.0).abs() < 1e-9, "{t}");
    }

    #[test]
    fn per_with_deducted_versements_needs_tmi() {
        let d = data(vec![acc("per", EnvelopeType::Per)], vec![deductible(entry("per", 1, 1_000.0, 1_000.0))]);
        assert!(tax_of(&d, &[("per", 100.0)], &[], None, "per").is_none());
    }

    #[test]
    fn per_loss_shrinks_deducted_capital() {
        // Versé 10 000 déduits, valeur 8 000 : 8 000 ressortent au barème.
        let mut per = acc("per", EnvelopeType::Per);
        per.total_deposits = Some(10_000.0);
        let d = only(vec![per]);
        let t = tax_of(&d, &[("per", -2_000.0)], &[], Some(0.30), "per").unwrap();
        assert!((t - 2_400.0).abs() < 1e-9, "{t}");
    }

    // ── PEE, crypto ─────────────────────────────────────────────────────────

    #[test]
    fn pee_pays_social_only() {
        let d = only(vec![acc("pee", EnvelopeType::Pee)]);
        let t = tax_of(&d, &[("pee", 1_000.0)], &[], None, "pee").unwrap();
        assert!((t - 186.0).abs() < 1e-9);
    }

    #[test]
    fn crypto_pays_pfu() {
        let mut c = acc("btc", EnvelopeType::Other);
        c.asset_class = Some(AssetClass::Crypto);
        let d = only(vec![c]);
        let t = tax_of(&d, &[("btc", 1_000.0)], &[], None, "btc").unwrap();
        assert!((t - 314.0).abs() < 1e-9);
    }

    // ── Base imposable par compte (calc06) ──────────────────────────────────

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
    fn av_per_pee_bases_are_value_minus_versed() {
        let mut av = acc("av", EnvelopeType::AssuranceVie);
        av.initial_balance = 10_000.0;
        let mut per = acc("per", EnvelopeType::Per);
        per.total_deposits = Some(4_000.0);
        let mut pee = acc("pee", EnvelopeType::Pee);
        pee.initial_balance = 2_000.0;
        let d = data(vec![av, per, pee], vec![
            entry("av", 1, 1_000.0, 11_800.0),
            entry("per", 1, 0.0, 1_000.0),
            entry("pee", 1, 500.0, 2_400.0),
        ]);
        let base = taxable_gain_by_account(&d, &gains(&[("per", 3_500.0)]), &HashMap::new());
        assert!((base["av"] - 800.0).abs() < 1e-9);
        assert!((base["per"] - 500.0).abs() < 1e-9);
        assert!((base["pee"] - -100.0).abs() < 1e-9);
    }

    #[test]
    fn crypto_base_is_line_gain_else_value_minus_versed() {
        let mut with_lines = acc("btc", EnvelopeType::Other);
        with_lines.asset_class = Some(AssetClass::Crypto);
        let mut balance_only = acc("eth", EnvelopeType::Other);
        balance_only.asset_class = Some(AssetClass::Crypto);
        balance_only.initial_balance = 1_000.0;
        let d = data(vec![with_lines, balance_only], vec![entry("eth", 1, 0.0, 1_300.0)]);
        let base = taxable_gain_by_account(&d, &gains(&[("btc", 900.0)]), &gains(&[("btc", -120.0)]));
        assert!((base["btc"] - -120.0).abs() < 1e-9);
        assert!((base["eth"] - 300.0).abs() < 1e-9);
    }

    #[test]
    fn unknown_versed_is_not_estimated() {
        // Solde repris d'ailleurs : premier relevé à 5 000 sans versement.
        let d = data(vec![acc("av", EnvelopeType::AssuranceVie), acc("pea", EnvelopeType::Pea)], vec![
            entry("av", 1, 0.0, 5_000.0),
            entry("pea", 1, 1_000.0, 1_000.0),
        ]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!(!base.contains_key("av"));
        assert!(base.contains_key("pea"));
    }

    #[test]
    fn onboarding_without_versed_is_not_estimated() {
        // Accueil : solde du jour saisi comme relevé, versé laissé vide. Un PEA
        // de 2019, une AV de 2015 et un CTO sans ligne : impôt « — », pas 0 €.
        let mut pea = acc("pea", EnvelopeType::Pea);
        pea.opening_date = chrono::NaiveDate::from_ymd_opt(2019, 3, 1);
        let d = data(vec![pea, acc("av", EnvelopeType::AssuranceVie), acc("cto", EnvelopeType::Cto)], vec![
            entry("pea", 25, 0.0, 20_000.0),
            entry("av", 25, 0.0, 30_000.0),
            entry("cto", 25, 0.0, 8_000.0),
        ]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!(base.is_empty(), "{base:?}");
    }

    #[test]
    fn lines_without_any_versed_are_unknown_for_plans_only() {
        // Lignes saisies, aucun versé : le PEA est inconnu ; le CTO garde la
        // plus-value de ses lignes.
        let d = data(vec![acc("pea", EnvelopeType::Pea), acc("cto", EnvelopeType::Cto)], vec![]);
        let base = taxable_gain_by_account(
            &d,
            &gains(&[("pea", 5_000.0), ("cto", 5_000.0)]),
            &gains(&[("pea", 400.0), ("cto", 400.0)]),
        );
        assert!(!base.contains_key("pea"));
        assert!((base["cto"] - 400.0).abs() < 1e-9);
    }

    #[test]
    fn cto_without_lines_uses_value_minus_versed() {
        let mut cto = acc("cto", EnvelopeType::Cto);
        cto.total_deposits = Some(6_000.0);
        let d = data(vec![cto], vec![entry("cto", 25, 0.0, 8_000.0)]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!((base["cto"] - 2_000.0).abs() < 1e-9);
    }

    #[test]
    fn versed_unknown_rule() {
        let d = data(vec![], vec![entry("pea", 1, 0.0, 1_000.0), entry("la", 1, 0.0, 1_000.0)]);
        assert!(versed_unknown(&d, &acc("pea", EnvelopeType::Pea), 1_000.0));
        assert!(!versed_unknown(&d, &acc("pea", EnvelopeType::Pea), 0.0), "valeur nulle");
        assert!(!versed_unknown(&d, &acc("la", EnvelopeType::LivretA), 1_000.0), "livret");
        let mut opened = acc("pea", EnvelopeType::Pea);
        opened.initial_balance = 900.0;
        assert!(!versed_unknown(&d, &opened, 1_000.0), "solde d'ouverture = versé");
        let mut declared = acc("pea", EnvelopeType::Pea);
        declared.total_deposits = Some(800.0);
        assert!(!versed_unknown(&d, &declared, 1_000.0), "total versé déclaré");
    }

    // ── Plus-value immobilière ──────────────────────────────────────────────

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn holding_years_count_full_years() {
        assert_eq!(holding_years(day(2012, 6, 1), day(2026, 11, 25)), 14);
        assert_eq!(holding_years(day(2012, 11, 26), day(2026, 11, 25)), 13);
        assert_eq!(holding_years(day(2026, 12, 1), day(2026, 11, 25)), 0);
    }

    #[test]
    fn allowances_free_ir_after_22_years_and_ps_after_30() {
        assert_eq!(property_ir_allowance(5), 0.0);
        assert!((property_ir_allowance(6) - 0.06).abs() < 1e-12);
        assert!((property_ir_allowance(21) - 0.96).abs() < 1e-12);
        assert_eq!(property_ir_allowance(22), 1.0);
        assert_eq!(property_social_allowance(5), 0.0);
        assert!((property_social_allowance(21) - 0.264).abs() < 1e-12);
        assert!((property_social_allowance(22) - 0.28).abs() < 1e-12);
        assert!((property_social_allowance(29) - 0.91).abs() < 1e-12);
        assert_eq!(property_social_allowance(30), 1.0);
    }

    #[test]
    fn surtax_starts_above_50k_with_smoothing() {
        assert_eq!(high_gain_surtax(50_000.0), 0.0);
        assert!((high_gain_surtax(55_000.0) - 850.0).abs() < 1e-9);
        assert!((high_gain_surtax(60_000.0) - 1_200.0).abs() < 1e-9);
        assert!((high_gain_surtax(192_500.0) - 7_700.0).abs() < 1e-9);
        assert!((high_gain_surtax(300_000.0) - 18_000.0).abs() < 1e-9);
    }

    #[test]
    fn second_home_gain_after_14_years() {
        // 200 000 € en 2012, 350 000 € aujourd'hui : prix majoré 245 000 (7,5 % + 15 %),
        // plus-value 105 000 ; IR 19 % après 54 % d'abattement, PS 17,2 % après 14,85 %.
        let (gain, tax) = property_gain_tax(200_000.0, day(2012, 6, 1), 350_000.0, 1.0, day(2026, 11, 25));
        assert!((gain - 105_000.0).abs() < 1e-6);
        assert!((tax - (48_300.0 * 0.19 + 89_407.5 * 0.172)).abs() < 1e-6, "tax = {tax}");
        // Quote-part de 50 % : la moitié (sous le seuil de la surtaxe).
        let (_, half) = property_gain_tax(200_000.0, day(2012, 6, 1), 350_000.0, 0.5, day(2026, 11, 25));
        assert!((half - tax / 2.0).abs() < 1e-6);
    }

    #[test]
    fn recent_large_gain_pays_the_surtax_and_a_loss_pays_nothing() {
        let (gain, tax) = property_gain_tax(100_000.0, day(2024, 1, 1), 300_000.0, 1.0, day(2026, 11, 25));
        assert!((gain - 192_500.0).abs() < 1e-6, "pas de forfait travaux avant 5 ans");
        assert!((tax - (192_500.0 * (0.19 + 0.172) + 7_700.0)).abs() < 1e-6);
        assert_eq!(property_gain_tax(300_000.0, day(2024, 1, 1), 250_000.0, 1.0, day(2026, 11, 25)).1, 0.0);
        let (_, after_30) = property_gain_tax(100_000.0, day(1990, 1, 1), 500_000.0, 1.0, day(2026, 11, 25));
        assert_eq!(after_30, 0.0, "exonéré après 30 ans");
    }

    #[test]
    fn property_exit_tax_skips_main_home_and_unknowns() {
        use crate::storage::Property;
        let prop = |id: &str, usage: Option<PropertyUsage>, date: Option<NaiveDate>| Property {
            id: id.into(),
            label: id.into(),
            purchase_price: 200_000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: date,
            usage,
        };
        let mut d = only(vec![]);
        d.properties = vec![
            prop("rp", Some(PropertyUsage::Principale), Some(day(2012, 6, 1))),
            prop("rs", Some(PropertyUsage::Secondaire), Some(day(2012, 6, 1))),
            prop("loc", Some(PropertyUsage::Locatif), None),
            prop("old", None, Some(day(2012, 6, 1))),
        ];
        d.property_updates = vec![crate::storage::PropertyUpdate {
            id: "u".into(),
            property_id: "rs".into(),
            date: day(2026, 1, 1),
            estimated_value: 350_000.0,
            crd: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }];
        let taxes = property_exit_tax(&d, day(2026, 11, 25));
        assert_eq!(taxes.keys().collect::<Vec<_>>(), vec!["rs"]);
        assert!((taxes["rs"] - (48_300.0 * 0.19 + 89_407.5 * 0.172)).abs() < 1e-6);
    }

    #[test]
    fn non_title_accounts_have_no_base() {
        let d = data(vec![acc("la", EnvelopeType::LivretA)], vec![entry("la", 1, 0.0, 5_000.0)]);
        let base = taxable_gain_by_account(&d, &HashMap::new(), &HashMap::new());
        assert!(!base.contains_key("la"));
    }
}
