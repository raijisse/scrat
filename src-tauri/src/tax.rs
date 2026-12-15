use serde::Deserialize;
use std::sync::OnceLock;

/// Barème IR + PASS, figés à la compilation. Mise à jour annuelle (données, pas
/// de code) : nouvelles tranches à la promulgation de la loi de finances
/// (février en général), PASS en janvier ; mettre à jour `sources` en même temps.
/// Le champ `note` du JSON dit ce qui est attendu pour le millésime suivant.
const BRACKETS_JSON: &str = include_str!("tax_brackets_2026.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Bracket {
    pub up_to: Option<f64>, // exclusive upper bound; None = open-ended
    pub rate: f64,
}

#[derive(Debug, Deserialize)]
struct Decote {
    single: f64,
    couple: f64,
    rate: f64,
}

#[derive(Debug, Deserialize)]
struct BracketsFile {
    #[allow(dead_code)]
    year: u16,
    pass: f64,
    parts_per_child: Vec<f64>,
    /// Avantage maximal d'une demi-part au-delà des parts de base (BOI-IR-LIQ-20-20-20).
    quotient_cap_per_half_part: f64,
    decote: Decote,
    brackets: Vec<Bracket>,
}

fn file() -> &'static BracketsFile {
    static F: OnceLock<BracketsFile> = OnceLock::new();
    F.get_or_init(|| serde_json::from_str(BRACKETS_JSON).expect("invalid embedded tax brackets"))
}

pub fn brackets() -> &'static [Bracket] {
    &file().brackets
}

pub fn pass() -> f64 {
    file().pass
}

/// Progressive tax on a per-part quotient. Sums each bracket slice × its rate.
pub fn impot_par_part(quotient: f64) -> f64 {
    if quotient <= 0.0 {
        return 0.0;
    }
    let mut tax = 0.0;
    let mut lower = 0.0;
    for b in brackets() {
        let upper = b.up_to.unwrap_or(f64::INFINITY);
        if quotient <= lower {
            break;
        }
        let slice = quotient.min(upper) - lower;
        if slice > 0.0 {
            tax += slice * b.rate;
        }
        lower = upper;
    }
    tax
}

/// Impôt au barème seul : tax(income/parts) × parts, ni plafonnement ni décote.
pub fn impot_bareme(revenu_total: f64, parts: f64) -> f64 {
    if parts <= 0.0 {
        return 0.0;
    }
    impot_par_part(revenu_total / parts) * parts
}

/// Parts de base d'un foyer fiscal : 1 par déclarant, au plus 2 (imposition
/// commune), jamais plus que ses parts. Le reste (enfants, cas particuliers)
/// est ce que le plafonnement du quotient familial limite.
pub fn base_parts_of(h: &Household) -> f64 {
    (h.declarants.len().clamp(1, 2) as f64).min(h.parts.max(0.0))
}

/// Impôt avec `base_parts` seulement, moins l'avantage maximal des demi-parts
/// au-delà : le plancher du plafonnement. None quand il n'y a rien à plafonner.
fn quotient_floor(revenu_total: f64, parts: f64, base_parts: f64) -> Option<f64> {
    let extra_half_parts = 2.0 * (parts - base_parts);
    (base_parts > 0.0 && extra_half_parts > 0.0)
        .then(|| impot_bareme(revenu_total, base_parts) - extra_half_parts * file().quotient_cap_per_half_part)
}

/// Impôt d'un foyer fiscal, fonction pure de son revenu imposable, de ses parts
/// et de ses parts de base (1 seul, 2 en imposition commune) : barème par part,
/// plafonnement des effets du quotient familial (cas général : 1 807 € par
/// demi-part, sans les plafonds spéciaux parent isolé, invalidité, veuf), puis
/// décote. Hors réductions, crédits et contribution sur les hauts revenus.
pub fn impot_foyer(revenu_total: f64, parts: f64, base_parts: f64) -> f64 {
    if parts <= 0.0 {
        return 0.0;
    }
    let bareme = impot_bareme(revenu_total, parts);
    let brut = quotient_floor(revenu_total, parts, base_parts).map_or(bareme, |floor| bareme.max(floor));
    let d = &file().decote;
    let seuil = if base_parts >= 2.0 { d.couple } else { d.single };
    let decote = (seuil - d.rate * brut).max(0.0);
    (brut - decote).max(0.0)
}

/// Family-quotient parts from composition. declarants is 1 or 2; children use
/// the parts_per_child schedule (0.5, 0.5, then 1.0 each beyond the 2nd).
pub fn parts_for(declarants: u32, children: u32) -> f64 {
    let mut parts = declarants as f64;
    let schedule = &file().parts_per_child;
    for i in 0..children as usize {
        parts += *schedule.get(i).unwrap_or(schedule.last().unwrap_or(&1.0));
    }
    parts
}

use crate::storage::{AppData, CeilingMode, Declarant, Household, LEGACY_CEILING_YEAR};
use chrono::Datelike;
use serde::Serialize;
use std::collections::HashMap;

/// Ce que le calcul lit de chaque déclarant : ses données (versements PER) et,
/// s'il l'a donnée, son année de naissance. Une simple table de données suffit
/// (aucune année connue) : c'est ce que passent les tests.
pub trait DeclarantSource {
    fn data(&self, profile_id: &str) -> Option<&AppData>;
    fn birth_year(&self, _profile_id: &str) -> Option<i32> {
        None
    }
}

impl DeclarantSource for HashMap<String, AppData> {
    fn data(&self, profile_id: &str) -> Option<&AppData> {
        self.get(profile_id)
    }
}

/// Les déclarants chargés pour le calcul : données et années de naissance.
#[derive(Debug, Clone, Default)]
pub struct Declarants {
    pub data: HashMap<String, AppData>,
    pub birth_years: HashMap<String, i32>,
}

impl DeclarantSource for Declarants {
    fn data(&self, profile_id: &str) -> Option<&AppData> {
        self.data.get(profile_id)
    }
    fn birth_year(&self, profile_id: &str) -> Option<i32> {
        self.birth_years.get(profile_id).copied()
    }
}

/// PER après 70 ans (LF 2026, art. 9 ; BOFiP ACTU-2026-00106 du 10/08/2026) :
/// un versement fait à 70 ans ou plus n'est plus déductible. Sans la date de
/// naissance, toute l'année des 70 ans est exclue (on n'annonce jamais une
/// déduction qui n'aurait pas lieu).
pub fn per_deduction_closed(birth_year: Option<i32>, year: i32) -> bool {
    birth_year.is_some_and(|b| year - b >= 70)
}

/// Mutualisation des plafonds : « sans objet » pour les revenus de l'année qui
/// suit les 70 ans d'un conjoint (BOI-IR-BASE-20-50-30 du 10/08/2026, doctrine
/// contestée mais en vigueur au 25/11/2026).
pub fn mutualisation_closed(birth_year: Option<i32>, year: i32) -> bool {
    birth_year.is_some_and(|b| year - b >= 71)
}

/// Resolved deductibility ceiling for a declarant, for the payments of `year`.
/// None when tracking is off. `exact` is the amount of the tax notice, valid
/// for the year it was entered for only (`ceiling_year`, 2026 before it was
/// stored): a ceiling from last year's notice says nothing about this year's.
/// `estimated` uses taxable_income as a proxy for professional income (an
/// approximation, labelled "estimation" in the UI), clamped between 10% of PASS
/// and 10% of 8 PASS. No carryforward (that's captured by `exact`).
pub fn resolve_ceiling(d: &Declarant, year: i32) -> Option<f64> {
    match d.ceiling_mode {
        CeilingMode::Disabled => None,
        CeilingMode::Exact => d.ceiling_amount.filter(|_| d.ceiling_year.unwrap_or(LEGACY_CEILING_YEAR) == year),
        CeilingMode::Estimated => {
            let p = pass();
            Some((0.10 * d.taxable_income).clamp(0.10 * p, 0.10 * 8.0 * p))
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DeclarantCeiling {
    pub profile_id: String,
    pub mode: CeilingMode,
    pub ceiling: Option<f64>,
    pub used: f64,
    pub remaining: Option<f64>,
    pub estimated: bool,
    /// 70 ans ou plus cette année : ses versements ne se déduisent plus, il
    /// sort du plafond restant et du pot mutualisé.
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CeilingStatus {
    pub household_id: String,
    pub mutualized: bool,
    pub per_declarant: Vec<DeclarantCeiling>,
    pub pool_ceiling: Option<f64>,
    pub pool_remaining: Option<f64>,
}

/// Versements PER déductibles d'un déclarant pour `year` : 0 s'il a 70 ans ou plus.
fn declarant_deductible(d: &Declarant, per_profile: &(impl DeclarantSource + ?Sized), year: i32) -> f64 {
    if per_deduction_closed(per_profile.birth_year(&d.profile_id), year) {
        return 0.0;
    }
    per_profile.data(&d.profile_id).map(|ad| deductible_per_total(ad, year)).unwrap_or(0.0)
}

/// Mutualisation effective : choisie, en imposition commune, et pas close par l'âge.
fn mutualized_in(h: &Household, per_profile: &(impl DeclarantSource + ?Sized), year: i32) -> bool {
    h.mutualize_ceilings
        && h.declarants.len() >= 2
        && !h.declarants.iter().any(|d| mutualisation_closed(per_profile.birth_year(&d.profile_id), year))
}

pub fn ceiling_status(h: &Household, per_profile: &(impl DeclarantSource + ?Sized), year: i32) -> CeilingStatus {
    let per_declarant: Vec<DeclarantCeiling> = h.declarants.iter().map(|d| {
        let closed = per_deduction_closed(per_profile.birth_year(&d.profile_id), year);
        let ceiling = if closed { None } else { resolve_ceiling(d, year) };
        let used = declarant_deductible(d, per_profile, year);
        let remaining = ceiling.map(|c| (c - used).max(0.0));
        DeclarantCeiling {
            profile_id: d.profile_id.clone(),
            mode: d.ceiling_mode,
            ceiling,
            used,
            remaining,
            estimated: d.ceiling_mode == CeilingMode::Estimated,
            closed,
        }
    }).collect();

    let mutualized = mutualized_in(h, per_profile, year);
    let (pool_ceiling, pool_remaining) = if mutualized {
        let tracked: Vec<&DeclarantCeiling> = per_declarant.iter().filter(|d| d.ceiling.is_some()).collect();
        if tracked.is_empty() {
            (None, None)
        } else {
            let pc: f64 = tracked.iter().map(|d| d.ceiling.unwrap()).sum();
            let pu: f64 = tracked.iter().map(|d| d.used).sum();
            (Some(pc), Some((pc - pu).max(0.0)))
        }
    } else {
        (None, None)
    };

    CeilingStatus {
        household_id: h.id.clone(),
        mutualized,
        per_declarant,
        pool_ceiling,
        pool_remaining,
    }
}

/// Household-level remaining deductible capacity for the simulator.
/// Nobody under 70 → 0 (nothing is deductible any more); mutualized →
/// pool_remaining; else Σ remaining over tracked declarants; None when no
/// declarant is tracked (no cap → V2a behaviour).
pub fn deductible_capacity(h: &Household, per_profile: &(impl DeclarantSource + ?Sized), year: i32) -> Option<f64> {
    let st = ceiling_status(h, per_profile, year);
    if !st.per_declarant.is_empty() && st.per_declarant.iter().all(|d| d.closed) {
        return Some(0.0);
    }
    if st.mutualized {
        return st.pool_remaining;
    }
    let tracked: Vec<f64> = st.per_declarant.iter().filter_map(|d| d.remaining).collect();
    if tracked.is_empty() { None } else { Some(tracked.iter().sum()) }
}

#[derive(Debug, Clone, Serialize)]
pub struct DeclarantSaving {
    pub profile_id: String,
    pub deductible: f64,
    pub saving: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TaxSaving {
    pub household_id: String,
    pub total_deductible: f64,
    pub total_saving: f64,
    pub per_declarant: Vec<DeclarantSaving>,
    pub marginal_rate: f64,
    pub complete: bool,
    /// Déclaration du printemps : les cases PER des revenus de l'an passé.
    pub declaration: PerDeclaration,
}

/// Versements PER déductibles d'un déclarant, l'année des revenus déclarés.
#[derive(Debug, Clone, Serialize)]
pub struct DeclaredPer {
    pub profile_id: String,
    pub deductible: f64,
}

/// Les cases PER de la déclaration de printemps (formulaire 2042, campagne
/// 2026 : 6NS, 6NT, 6NU pour les déclarants dans leur ordre ; 6QR pour
/// mutualiser). Formulaire 2027 pas encore publié au 25/11/2026.
#[derive(Debug, Clone, Serialize)]
pub struct PerDeclaration {
    /// Année des revenus déclarés : l'année d'avant.
    pub income_year: i32,
    pub per_declarant: Vec<DeclaredPer>,
    /// 6QR à cocher : imposition commune, mutualisation choisie, et un
    /// déclarant a versé au-delà de son plafond (ou plafond inconnu) quand
    /// l'autre en garde.
    pub mutualize: bool,
}

/// La déclaration des revenus de `year − 1`, faite au printemps de `year`.
pub fn per_declaration(h: &Household, per_profile: &(impl DeclarantSource + ?Sized), year: i32) -> PerDeclaration {
    let income_year = year - 1;
    let paid: Vec<(f64, Option<f64>, bool)> = h
        .declarants
        .iter()
        .map(|d| {
            let closed = per_deduction_closed(per_profile.birth_year(&d.profile_id), income_year);
            let ceiling = if closed { Some(0.0) } else { resolve_ceiling(d, income_year) };
            (declarant_deductible(d, per_profile, income_year), ceiling, closed)
        })
        .collect();
    let over = |&(p, c, _): &(f64, Option<f64>, bool)| p > 0.0 && c.is_none_or(|c| p > c);
    let room = |&(p, c, closed): &(f64, Option<f64>, bool)| !closed && c.is_none_or(|c| c > p);
    let serves = paid.iter().enumerate().any(|(i, x)| over(x) && paid.iter().enumerate().any(|(j, y)| j != i && room(y)));
    PerDeclaration {
        income_year,
        per_declarant: h
            .declarants
            .iter()
            .zip(&paid)
            .map(|(d, (p, _, _))| DeclaredPer { profile_id: d.profile_id.clone(), deductible: *p })
            .collect(),
        mutualize: mutualized_in(h, per_profile, income_year) && serves,
    }
}

/// Sum of current-year deductible contributions on a declarant's PER accounts.
fn deductible_per_total(data: &AppData, year: i32) -> f64 {
    let per_ids: std::collections::HashSet<&str> = data
        .accounts
        .iter()
        .filter(|a| a.envelope_type == crate::storage::EnvelopeType::Per)
        .map(|a| a.id.as_str())
        .collect();
    data.entries
        .iter()
        .filter(|e| {
            e.deductible
                && e.contribution > 0.0
                && e.date.year() == year
                && per_ids.contains(e.account_id.as_str())
        })
        .map(|e| e.contribution)
        .sum::<f64>()
        // Somme vide = -0.0 en Rust : la fiche PER affichait « Eva · -0 € ».
        + 0.0
}

/// Marginal bracket rate at a given household income (for display).
/// Returns the pre-deduction marginal bracket rate, by design — the headline
/// "TMI" is the rate of the last euro of income, matching impots.gouv convention.
/// Plafonné, l'impôt suit le barème des seules parts de base : la TMI est
/// celle de ce quotient (un couple avec deux enfants à 180 000 € : 41 %, pas 30 %).
pub fn marginal_rate_at(revenu_total: f64, parts: f64, base_parts: f64) -> f64 {
    if parts <= 0.0 {
        return 0.0;
    }
    let capped = quotient_floor(revenu_total, parts, base_parts)
        .is_some_and(|floor| floor > impot_bareme(revenu_total, parts));
    let q = revenu_total / if capped { base_parts } else { parts };
    let mut rate = 0.0;
    let mut lower = 0.0;
    for b in brackets() {
        if q > lower {
            rate = b.rate;
        }
        lower = b.up_to.unwrap_or(f64::INFINITY);
    }
    rate
}

/// Compute the tax saving for ONE household. `per_profile` maps each declarant's
/// profile_id to its loaded AppData. Per-declarant split is a marginal cascade in
/// declarant order; the cascade sums exactly to IR(R) − IR(R − Σ deductible).
///
/// Note: the per-declarant `saving` rows are an order-dependent marginal attribution
/// (declarant Vec order) — the TOTAL is order-invariant, but individual rows can
/// shift across a bracket edge if declarants have unequal deductions.
pub fn compute_tax_saving(
    household: &Household,
    per_profile: &(impl DeclarantSource + ?Sized),
    year: i32,
) -> TaxSaving {
    let parts = household.parts;
    let base_parts = base_parts_of(household);
    let revenu: f64 = household.declarants.iter().map(|d| d.taxable_income).sum();
    // Gate at the FOYER level on total income, not per-declarant: a non-working
    // spouse with taxable_income == 0 must not suppress the saving for the couple.
    // A brand-new household where ALL incomes are 0 → revenu == 0 → still incomplete.
    let complete = parts > 0.0 && !household.declarants.is_empty() && revenu > 0.0;

    let mut per_declarant = Vec::new();
    let mut consumed = 0.0;
    for d in &household.declarants {
        let ded = declarant_deductible(d, per_profile, year);
        let before = impot_foyer(revenu - consumed, parts, base_parts);
        let after = impot_foyer(revenu - consumed - ded, parts, base_parts);
        per_declarant.push(DeclarantSaving {
            profile_id: d.profile_id.clone(),
            deductible: ded,
            saving: if complete { before - after } else { 0.0 },
        });
        consumed += ded;
    }

    let total_deductible = consumed;
    let total_saving = if complete {
        impot_foyer(revenu, parts, base_parts) - impot_foyer(revenu - total_deductible, parts, base_parts)
    } else {
        0.0
    };

    TaxSaving {
        household_id: household.id.clone(),
        total_deductible,
        total_saving,
        per_declarant,
        marginal_rate: marginal_rate_at(revenu, parts, base_parts),
        complete,
        declaration: per_declaration(household, per_profile, year),
    }
}

/// Result of the deductible simulator: the saving from `extra` more euros plus
/// the marginal bracket the last simulated euro lands in (for "reste tranche X%").
/// `deductible_capped` is true when the requested `extra` exceeded the household's
/// remaining deductible capacity and was silently reduced to that capacity.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct SimResult {
    pub saving: f64,
    pub marginal_rate: f64,
    pub deductible_capped: bool,
}

/// Simulator: saving if `extra` more deductible euros are paid by the household
/// this year, on top of what's already recorded, along with the marginal bracket
/// reached after the simulated deduction.
///
/// Uses the same completeness predicate as `compute_tax_saving` (foyer-level
/// total income > 0) so the slider is always consistent with the headline saving.
/// When incomplete, returns zero saving AND zero rate.
pub fn simulate(
    household: &Household,
    per_profile: &(impl DeclarantSource + ?Sized),
    year: i32,
    extra: f64,
) -> SimResult {
    let parts = household.parts;
    let base_parts = base_parts_of(household);
    let revenu: f64 = household.declarants.iter().map(|d| d.taxable_income).sum();
    // Mirror the completeness gate from compute_tax_saving.
    let complete = parts > 0.0 && !household.declarants.is_empty() && revenu > 0.0;
    if !complete {
        return SimResult { saving: 0.0, marginal_rate: 0.0, deductible_capped: false };
    }
    let already: f64 = household.declarants.iter().map(|d| declarant_deductible(d, per_profile, year)).sum();
    let base = revenu - already;

    let capacity = deductible_capacity(household, per_profile, year);
    let deductible = match capacity {
        Some(r) => extra.min(r),
        None => extra,
    };
    let deductible_capped = capacity.map_or(false, |r| extra > r);

    SimResult {
        saving: impot_foyer(base, parts, base_parts) - impot_foyer(base - deductible, parts, base_parts),
        // Bracket the last simulated euro lands in: taxable income after the
        // effective (possibly capped) deduction.
        marginal_rate: marginal_rate_at(base - deductible, parts, base_parts),
        deductible_capped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_brackets_parse_ordered() {
        let b = brackets();
        assert_eq!(b.len(), 5);
        assert_eq!(b[0].rate, 0.0);
        assert!(b.last().unwrap().up_to.is_none());
        assert_eq!(b.last().unwrap().rate, 0.45);
    }

    #[test]
    fn test_impot_par_part_zero_below_first_threshold() {
        assert_eq!(impot_par_part(10_000.0), 0.0);
    }

    #[test]
    fn test_impot_par_part_progressive() {
        let expected = 0.11 * (29_579.0 - 11_600.0) + 0.30 * (40_000.0 - 29_579.0);
        assert!((impot_par_part(40_000.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_brackets_are_lf_2026() {
        // Barème LF 2026 (loi 2026-103, revenus 2025) : 11 600 / 29 579 / 84 577 / 181 917.
        let finite: Vec<f64> = brackets().iter().filter_map(|b| b.up_to).collect();
        assert_eq!(finite, vec![11_600.0, 29_579.0, 84_577.0, 181_917.0]);
        let rates: Vec<f64> = brackets().iter().map(|b| b.rate).collect();
        assert_eq!(rates, vec![0.0, 0.11, 0.30, 0.41, 0.45]);
    }

    #[test]
    fn test_brackets_file_is_dated_and_sourced() {
        // Chaque fichier de règles dit son millésime et d'où viennent ses chiffres,
        // pour qu'une mise à jour annuelle se fasse en vérifiant des sources.
        let raw: serde_json::Value = serde_json::from_str(BRACKETS_JSON).unwrap();
        assert_eq!(raw["year"], 2026);
        let sources = raw["sources"].as_array().expect("sources[] attendu");
        assert!(!sources.is_empty());
        for s in sources {
            assert!(s["url"].as_str().is_some_and(|u| u.starts_with("https://")), "url manquante : {s}");
            assert!(s["date"].as_str().is_some_and(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()),
                "date AAAA-MM-JJ manquante : {s}");
        }
    }

    #[test]
    fn test_impot_foyer_applies_quotient() {
        let expected = 2.0 * impot_par_part(40_000.0);
        assert!((impot_foyer(80_000.0, 2.0, 2.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_parts_from_household_composition() {
        assert_eq!(parts_for(1, 0), 1.0);
        assert_eq!(parts_for(2, 0), 2.0);
        assert_eq!(parts_for(2, 2), 3.0);
        assert_eq!(parts_for(2, 3), 4.0);
    }

    #[test]
    fn test_brackets_json_invariants() {
        // Guards the yearly-update workflow: thresholds must be strictly ascending,
        // and exactly one bracket (the last) is open-ended. A transposed or
        // mis-shaped row would otherwise produce silently-wrong tax numbers.
        let b = brackets();
        // exactly one open-ended bracket, and it is the last
        let open_count = b.iter().filter(|x| x.up_to.is_none()).count();
        assert_eq!(open_count, 1, "exactly one open-ended bracket expected");
        assert!(b.last().unwrap().up_to.is_none(), "the last bracket must be open-ended");
        // finite thresholds strictly ascending
        let finite: Vec<f64> = b.iter().filter_map(|x| x.up_to).collect();
        for w in finite.windows(2) {
            assert!(w[0] < w[1], "bracket thresholds must be strictly ascending: {} !< {}", w[0], w[1]);
        }
        // rates in [0,1], non-decreasing (progressive scale)
        for w in b.windows(2) {
            assert!(w[0].rate <= w[1].rate, "rates must be non-decreasing");
        }
        for x in b {
            assert!((0.0..=1.0).contains(&x.rate), "rate out of [0,1]: {}", x.rate);
        }
    }

    #[test]
    fn test_impot_par_part_top_brackets_golden() {
        // Pins the 41% and 45% bands so the downstream IR(R)-IR(R-v) differential
        // is anchored at the high end, not just the 30% band.
        // 250 000 €: full slices of the 4 lower bands + 45% on the remainder.
        let expected = 0.11 * (29_579.0 - 11_600.0)
            + 0.30 * (84_577.0 - 29_579.0)
            + 0.41 * (181_917.0 - 84_577.0)
            + 0.45 * (250_000.0 - 181_917.0);
        assert!((impot_par_part(250_000.0) - expected).abs() < 0.01);
    }

    // ── Plafonnement du quotient familial et décote (revenus 2025) ──────────
    // Cas recalculés à la main : tranche à 11 % pleine = 0,11 × 17 979 = 1 977,69.

    fn hh_parts(parts: f64, incomes: &[f64]) -> Household {
        Household {
            id: "h".into(),
            label: "F".into(),
            parts,
            declarants: incomes.iter().enumerate().map(|(i, r)| Declarant {
                profile_id: format!("p{i}"), taxable_income: *r,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None,
                ceiling_year: None,
                ..Default::default()
            }).collect(),
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        }
    }

    #[test]
    fn test_quotient_cap_couple_two_children_180k() {
        // 3 parts : 60 000 €/part → 3 × (1 977,69 + 0,30 × 30 421) = 33 311,97.
        // 2 parts : 90 000 €/part → 2 × (1 977,69 + 0,30 × 54 998 + 0,41 × 5 423) = 41 401,04.
        // Avantage 8 089,07 > 2 demi-parts × 1 807 = 3 614 → impôt 37 787,04.
        assert!((impot_bareme(180_000.0, 3.0) - 33_311.97).abs() < 0.01);
        assert!((impot_bareme(180_000.0, 2.0) - 41_401.04).abs() < 0.01);
        assert!((impot_foyer(180_000.0, 3.0, 2.0) - 37_787.04).abs() < 0.01);
        // Plafonné, l'impôt suit les 2 parts : TMI 41 %, et 1 000 € déduits rapportent 410 €.
        assert_eq!(marginal_rate_at(180_000.0, 3.0, 2.0), 0.41);
        let saved = impot_foyer(180_000.0, 3.0, 2.0) - impot_foyer(179_000.0, 3.0, 2.0);
        assert!((saved - 410.0).abs() < 0.01, "{saved}");

        let hh = hh_parts(3.0, &[100_000.0, 80_000.0]);
        let m: Map<String, AppData> = Map::new();
        let s = compute_tax_saving(&hh, &m, 2026);
        assert_eq!(s.marginal_rate, 0.41);
        assert!((simulate(&hh, &m, 2026, 1000.0).saving - 410.0).abs() < 0.01);
    }

    #[test]
    fn test_quotient_cap_not_reached_keeps_family_quotient() {
        // Couple, 2,5 parts, 60 000 € : 24 000 €/part → 2,5 × 0,11 × 12 400 = 3 410.
        // 2 parts : 30 000 €/part → 2 × (1 977,69 + 0,30 × 421) = 4 208,98 ; avantage
        // 798,98 < 1 807 : pas de plafonnement ; 3 410 > 3 277, pas de décote.
        assert!((impot_foyer(60_000.0, 2.5, 2.0) - 3_410.0).abs() < 0.01);
        assert_eq!(marginal_rate_at(60_000.0, 2.5, 2.0), 0.11);
    }

    #[test]
    fn test_quotient_cap_demo_household() {
        // Foyer de la démo : 84 500 €, 2,5 parts, deux déclarants.
        // 2,5 parts : 2,5 × (1 977,69 + 0,30 × 4 221) = 8 109,98.
        // 2 parts : 2 × (1 977,69 + 0,30 × 12 671) = 11 557,98 ; − 1 807 = 9 750,98 > 8 109,98.
        assert!((impot_foyer(84_500.0, 2.5, 2.0) - 9_750.98).abs() < 0.01);
        assert_eq!(marginal_rate_at(84_500.0, 2.5, 2.0), 0.30);
        // 600 € versés sur le PER : 180 € d'impôt en moins, comme à l'écran.
        let saved = impot_foyer(84_500.0, 2.5, 2.0) - impot_foyer(83_900.0, 2.5, 2.0);
        assert!((saved - 180.0).abs() < 0.01, "{saved}");
    }

    #[test]
    fn test_decote_single_and_couple() {
        // Seul, 20 000 € : barème 0,11 × 8 400 = 924 ; décote 897 − 45,25 % × 924 = 478,89 → 445,11.
        assert!((impot_foyer(20_000.0, 1.0, 1.0) - 445.11).abs() < 0.01);
        // Couple, 40 000 € : barème 1 848 ; décote 1 483 − 836,22 = 646,78 → 1 201,22.
        assert!((impot_foyer(40_000.0, 2.0, 2.0) - 1_201.22).abs() < 0.01);
        // Au-delà du seuil (1 982 € seul), plus de décote.
        assert!((impot_foyer(40_000.0, 1.0, 1.0) - impot_par_part(40_000.0)).abs() < 0.01);
        // Une décote plus grande que l'impôt l'annule, sans impôt négatif.
        assert_eq!(impot_foyer(12_000.0, 1.0, 1.0), 0.0);
    }

    #[test]
    fn test_decote_raises_the_saving_of_a_deduction() {
        // Seul, 22 000 € → 20 000 € : barème 1 144 → 924, décote 379,34 → 478,89.
        // Impôt 764,66 → 445,11 : 2 000 € déduits rapportent 319,55 €, pas 220 €.
        let saved = impot_foyer(22_000.0, 1.0, 1.0) - impot_foyer(20_000.0, 1.0, 1.0);
        assert!((saved - 319.55).abs() < 0.01, "{saved}");
    }

    #[test]
    fn test_base_parts_of_household() {
        assert_eq!(base_parts_of(&hh_parts(1.0, &[30_000.0])), 1.0);
        assert_eq!(base_parts_of(&hh_parts(2.0, &[30_000.0])), 1.0);
        assert_eq!(base_parts_of(&hh_parts(3.0, &[30_000.0, 20_000.0])), 2.0);
        // Des parts saisies sous les parts de base ne créent pas d'avantage à plafonner.
        assert_eq!(base_parts_of(&hh_parts(1.5, &[30_000.0, 20_000.0])), 1.5);
    }

    #[test]
    fn test_brackets_file_has_quotient_cap_and_decote() {
        assert_eq!(file().quotient_cap_per_half_part, 1807.0);
        assert_eq!((file().decote.single, file().decote.couple, file().decote.rate), (897.0, 1483.0, 0.4525));
    }

    // ── Task 4: cross-profile PER tax-saving computation + simulator ─────────

    use crate::storage::{Account, AppData, CeilingMode, Declarant, Entry, EnvelopeType, Household};
    use std::collections::HashMap as Map;

    #[test]
    fn test_pass_present_and_positive() {
        assert!(pass() > 0.0);
    }

    #[test]
    fn test_resolve_ceiling_disabled_is_none() {
        let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
            ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() };
        assert!(resolve_ceiling(&d, 2026).is_none());
    }

    #[test]
    fn test_resolve_ceiling_exact_returns_amount() {
        let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
            ceiling_mode: CeilingMode::Exact, ceiling_amount: Some(8000.0), ..Default::default() };
        assert_eq!(resolve_ceiling(&d, 2026), Some(8000.0));
    }

    #[test]
    fn test_resolve_ceiling_estimated_clamps() {
        let p = pass();
        let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
            ceiling_mode: CeilingMode::Estimated, ceiling_amount: None, ..Default::default() };
        assert!((resolve_ceiling(&d, 2026).unwrap() - 5000.0).abs() < 0.01);
        let low = Declarant { profile_id: "p".into(), taxable_income: 1000.0,
            ceiling_mode: CeilingMode::Estimated, ceiling_amount: None, ..Default::default() };
        assert!((resolve_ceiling(&low, 2026).unwrap() - 0.10 * p).abs() < 0.01);
        let high = Declarant { profile_id: "p".into(), taxable_income: 5_000_000.0,
            ceiling_mode: CeilingMode::Estimated, ceiling_amount: None, ..Default::default() };
        assert!((resolve_ceiling(&high, 2026).unwrap() - 0.10 * 8.0 * p).abs() < 0.01);
    }

    fn per_account(id: &str) -> Account {
        Account {
            id: id.into(),
            label: "PER".into(),
            initial_balance: 0.0,
            target: 0.0,
            color: "#fff".into(),
            target_history: std::collections::HashMap::new(),
            total_deposits: None,
            envelope_type: EnvelopeType::Per,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn deductible_entry(account_id: &str, year: i32, amount: f64) -> Entry {
        Entry {
            id: format!("e-{account_id}-{amount}"),
            account_id: account_id.into(),
            date: chrono::NaiveDate::from_ymd_opt(year, 6, 1).unwrap(),
            contribution: amount,
            balance: amount,
            deductible: true,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }
    }

    #[test]
    fn test_saving_captures_bracket_crossing() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 31_000.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let mut data = AppData::sample_data();
        data.accounts = vec![per_account("per1")];
        data.entries = vec![deductible_entry("per1", 2026, 2000.0)];
        let mut per_profile: Map<String, AppData> = Map::new();
        per_profile.insert("p".into(), data);

        let s = compute_tax_saving(&hh, &per_profile, 2026);
        let expected = impot_foyer(31_000.0, 1.0, 1.0) - impot_foyer(29_000.0, 1.0, 1.0);
        assert!((s.total_saving - expected).abs() < 0.01);
        assert_eq!(s.total_deductible, 2000.0);
        assert!((s.per_declarant[0].saving - s.total_saving).abs() < 0.01);
    }

    #[test]
    fn test_per_declarant_sums_to_total() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 2.0,
            declarants: vec![
                Declarant { profile_id: "a".into(), taxable_income: 50_000.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                Declarant { profile_id: "b".into(), taxable_income: 40_000.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
            ],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let mut da = AppData::sample_data();
        da.accounts = vec![per_account("pa")];
        da.entries = vec![deductible_entry("pa", 2026, 3000.0)];
        let mut db = AppData::sample_data();
        db.accounts = vec![per_account("pb")];
        db.entries = vec![deductible_entry("pb", 2026, 1000.0)];
        let mut m: Map<String, AppData> = Map::new();
        m.insert("a".into(), da);
        m.insert("b".into(), db);

        let s = compute_tax_saving(&hh, &m, 2026);
        let sum: f64 = s.per_declarant.iter().map(|d| d.saving).sum();
        assert!((sum - s.total_saving).abs() < 0.01);
        assert_eq!(s.total_deductible, 4000.0);
    }

    #[test]
    fn test_only_current_year_deductible_per_counted() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let mut data = AppData::sample_data();
        data.accounts = vec![per_account("per1")];
        data.entries = vec![
            deductible_entry("per1", 2026, 2000.0),
            deductible_entry("per1", 2025, 5000.0),
            Entry { deductible: false, ..deductible_entry("per1", 2026, 9000.0) },
        ];
        let mut m: Map<String, AppData> = Map::new();
        m.insert("p".into(), data);
        let s = compute_tax_saving(&hh, &m, 2026);
        assert_eq!(s.total_deductible, 2000.0);
    }

    #[test]
    fn test_incomplete_household_no_saving() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 0.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let m: Map<String, AppData> = Map::new();
        let s = compute_tax_saving(&hh, &m, 2026);
        assert!(!s.complete);
        assert_eq!(s.total_saving, 0.0);
    }

    #[test]
    fn test_simulate_adds_extra() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let m: Map<String, AppData> = Map::new();
        let sim = simulate(&hh, &m, 2026, 3000.0);
        let expected = impot_foyer(50_000.0, 1.0, 1.0) - impot_foyer(47_000.0, 1.0, 1.0);
        assert!((sim.saving - expected).abs() < 0.01);
    }

    #[test]
    fn test_simulate_reports_reached_marginal_bracket() {
        // 50k income / 1 part, +3000 deductible → taxable lands at 47 000,
        // which is in the 30% band (29 579 < 47 000 < 84 577).
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let m: Map<String, AppData> = Map::new();
        let sim = simulate(&hh, &m, 2026, 3000.0);
        let expected = impot_foyer(50_000.0, 1.0, 1.0) - impot_foyer(47_000.0, 1.0, 1.0);
        assert!((sim.saving - expected).abs() < 0.01);
        assert_eq!(sim.marginal_rate, 0.30, "last simulated euro lands in the 30% band");
    }

    #[test]
    fn test_deductible_only_counts_per_envelope() {
        // a deductible entry on a NON-per account must not count
        use crate::storage::EnvelopeType;
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 1.0,
            declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let mut data = AppData::sample_data();
        let mut livret = per_account("liv");
        livret.envelope_type = EnvelopeType::LivretA;
        data.accounts = vec![livret];
        data.entries = vec![deductible_entry("liv", 2026, 2000.0)];
        let mut m: Map<String, AppData> = Map::new();
        m.insert("p".into(), data);
        let s = compute_tax_saving(&hh, &m, 2026);
        assert_eq!(s.total_deductible, 0.0);
    }

    #[test]
    fn test_single_income_couple_has_saving() {
        // Non-working spouse (income 0) must NOT suppress the foyer saving.
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 2.0,
            declarants: vec![
                Declarant { profile_id: "work".into(), taxable_income: 50_000.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                Declarant { profile_id: "home".into(), taxable_income: 0.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
            ],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let mut data = AppData::sample_data();
        data.accounts = vec![per_account("per1")];
        data.entries = vec![deductible_entry("per1", 2026, 4000.0)];
        let mut m: Map<String, AppData> = Map::new();
        m.insert("work".into(), data);
        let s = compute_tax_saving(&hh, &m, 2026);
        assert!(s.complete, "single-income couple must be complete");
        let expected = impot_foyer(50_000.0, 2.0, 2.0) - impot_foyer(46_000.0, 2.0, 2.0);
        assert!((s.total_saving - expected).abs() < 0.01);
        assert!(s.total_saving > 0.0);
    }

    #[test]
    fn test_truly_empty_household_incomplete() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 2.0,
            declarants: vec![
                Declarant { profile_id: "a".into(), taxable_income: 0.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                Declarant { profile_id: "b".into(), taxable_income: 0.0,
                    ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
            ],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let m: Map<String, AppData> = Map::new();
        let s = compute_tax_saving(&hh, &m, 2026);
        assert!(!s.complete);
        assert_eq!(s.total_saving, 0.0);
    }

    #[test]
    fn test_simulate_returns_zero_when_incomplete() {
        let hh = Household {
            id: "h".into(),
            label: "F".into(),
            parts: 2.0,
            declarants: vec![Declarant { profile_id: "a".into(), taxable_income: 0.0,
                ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        };
        let m: Map<String, AppData> = Map::new();
        let sim = simulate(&hh, &m, 2026, 3000.0);
        assert_eq!(sim.saving, 0.0);
        assert_eq!(sim.marginal_rate, 0.0);
    }

    // ── Task 2: ceiling_status + deductible_capacity ──────────────────────────

    fn declarant(profile: &str, income: f64, mode: CeilingMode, amount: Option<f64>) -> Declarant {
        Declarant { profile_id: profile.into(), taxable_income: income,
            ceiling_mode: mode, ceiling_amount: amount, ..Default::default() }
    }

    #[test]
    fn test_declarant_without_per_payment_is_positive_zero() {
        // Somme f64 vide = -0.0 en Rust : la fiche PER affichait « Eva · -0 € ».
        let hh = Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: true,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![
                declarant("a", 50_000.0, CeilingMode::Exact, Some(8000.0)),
                declarant("b", 30_000.0, CeilingMode::Exact, Some(4000.0)),
            ], ..Default::default() };
        let mut da = AppData::sample_data();
        da.accounts = vec![per_account("pa")];
        da.entries = vec![];
        let mut m: Map<String, AppData> = Map::new();
        m.insert("a".into(), da);

        let s = compute_tax_saving(&hh, &m, 2026);
        for d in &s.per_declarant {
            assert!(d.deductible.is_sign_positive(), "{}: deductible = {:?}", d.profile_id, d.deductible);
            assert!(d.saving.is_sign_positive(), "{}: saving = {:?}", d.profile_id, d.saving);
        }
        let st = ceiling_status(&hh, &m, 2026);
        for d in &st.per_declarant {
            assert!(d.used.is_sign_positive(), "{}: used = {:?}", d.profile_id, d.used);
        }
        let json = serde_json::to_string(&(&s, &st)).unwrap();
        assert!(!json.contains("-0.0"), "{json}");
    }

    #[test]
    fn test_ceiling_status_per_declarant_remaining() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(8000.0))], ..Default::default() };
        let mut data = AppData::sample_data();
        data.accounts = vec![per_account("per1")];
        data.entries = vec![deductible_entry("per1", 2026, 3000.0)];
        let mut m: Map<String, AppData> = Map::new(); m.insert("p".into(), data);

        let st = ceiling_status(&hh, &m, 2026);
        let d0 = &st.per_declarant[0];
        assert_eq!(d0.ceiling, Some(8000.0));
        assert_eq!(d0.used, 3000.0);
        assert_eq!(d0.remaining, Some(5000.0));
        assert!(!st.mutualized);
        assert!(st.pool_remaining.is_none());
    }

    #[test]
    fn test_ceiling_status_mutualized_pool() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: true,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![
                declarant("a", 50_000.0, CeilingMode::Exact, Some(8000.0)),
                declarant("b", 40_000.0, CeilingMode::Exact, Some(4000.0)),
            ], ..Default::default() };
        let mut da = AppData::sample_data(); da.accounts = vec![per_account("pa")];
        da.entries = vec![deductible_entry("pa", 2026, 9000.0)];
        let mut db = AppData::sample_data(); db.accounts = vec![per_account("pb")];
        db.entries = vec![];
        let mut m: Map<String, AppData> = Map::new(); m.insert("a".into(), da); m.insert("b".into(), db);

        let st = ceiling_status(&hh, &m, 2026);
        assert!(st.mutualized);
        assert_eq!(st.pool_ceiling, Some(12000.0));
        assert_eq!(st.pool_remaining, Some(3000.0));
    }

    #[test]
    fn test_deductible_capacity_rules() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![
                declarant("a", 50_000.0, CeilingMode::Exact, Some(8000.0)),
                declarant("b", 40_000.0, CeilingMode::Disabled, None),
            ], ..Default::default() };
        let m: Map<String, AppData> = Map::new();
        assert_eq!(deductible_capacity(&hh, &m, 2026), Some(8000.0));

        let off = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![declarant("a", 50_000.0, CeilingMode::Disabled, None)], ..Default::default() };
        assert_eq!(deductible_capacity(&off, &m, 2026), None);
    }

    // ── Plafond PER daté, PER après 70 ans, cases de la déclaration ─────────

    fn exact(profile: &str, amount: f64, year: Option<i32>) -> Declarant {
        Declarant { profile_id: profile.into(), taxable_income: 50_000.0, ceiling_mode: CeilingMode::Exact,
            ceiling_amount: Some(amount), ceiling_year: year, ..Default::default() }
    }

    fn couple(a: Declarant, b: Declarant, mutualize: bool) -> Household {
        Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: mutualize,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(), declarants: vec![a, b], ..Default::default() }
    }

    fn with_per(year: i32, amount: f64) -> AppData {
        let mut d = AppData::sample_data();
        d.accounts = vec![per_account("per")];
        d.entries = if amount > 0.0 { vec![deductible_entry("per", year, amount)] } else { vec![] };
        d
    }

    fn sources(data: &[(&str, AppData)], births: &[(&str, i32)]) -> Declarants {
        Declarants {
            data: data.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
            birth_years: births.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
        }
    }

    #[test]
    fn test_exact_ceiling_only_counts_for_its_year() {
        assert_eq!(resolve_ceiling(&exact("p", 8000.0, Some(2027)), 2027), Some(8000.0));
        assert_eq!(resolve_ceiling(&exact("p", 8000.0, Some(2026)), 2027), None, "l'avis de l'an passé ne vaut plus");
        // Saisi avant que l'année soit gardée : 2026.
        assert_eq!(resolve_ceiling(&exact("p", 8000.0, None), 2026), Some(8000.0));
        assert_eq!(resolve_ceiling(&exact("p", 8000.0, None), 2027), None);

        let hh = Household { declarants: vec![exact("p", 8000.0, Some(2026))], ..couple(exact("p", 0.0, None), exact("q", 0.0, None), false) };
        let m: Map<String, AppData> = Map::new();
        let st = ceiling_status(&hh, &m, 2027);
        assert_eq!((st.per_declarant[0].ceiling, st.per_declarant[0].remaining), (None, None));
        assert_eq!(deductible_capacity(&hh, &m, 2027), None, "plafond inconnu : le simulateur ne plafonne pas");
    }

    #[test]
    fn test_age_rules() {
        assert!(!per_deduction_closed(None, 2026));
        assert!(!per_deduction_closed(Some(1957), 2026), "69 ans");
        assert!(per_deduction_closed(Some(1956), 2026), "l'année des 70 ans");
        assert!(!mutualisation_closed(Some(1956), 2026), "mutualisation gardée l'année des 70 ans");
        assert!(mutualisation_closed(Some(1955), 2026), "perdue l'année d'après");
    }

    #[test]
    fn test_per_after_70_is_not_deductible() {
        let hh = Household { declarants: vec![exact("old", 6000.0, Some(2026))], parts: 1.0, ..couple(exact("a", 0.0, None), exact("b", 0.0, None), false) };
        let src = sources(&[("old", with_per(2026, 2000.0))], &[("old", 1950)]);
        let s = compute_tax_saving(&hh, &src, 2026);
        assert_eq!((s.total_deductible, s.total_saving), (0.0, 0.0));
        let st = ceiling_status(&hh, &src, 2026);
        assert!(st.per_declarant[0].closed);
        assert_eq!((st.per_declarant[0].ceiling, st.per_declarant[0].remaining), (None, None));
        let sim = simulate(&hh, &src, 2026, 1000.0);
        assert_eq!(sim.saving, 0.0);
        assert!(sim.deductible_capped);
        // Sans année de naissance, rien ne change.
        let unknown = sources(&[("old", with_per(2026, 2000.0))], &[]);
        assert_eq!(compute_tax_saving(&hh, &unknown, 2026).total_deductible, 2000.0);
    }

    #[test]
    fn test_spouse_over_70_leaves_the_pool() {
        let hh = couple(exact("a", 8000.0, Some(2026)), exact("b", 4000.0, Some(2026)), true);
        let src = sources(&[("a", with_per(2026, 1000.0)), ("b", with_per(2026, 0.0))], &[("a", 1980), ("b", 1950)]);
        let st = ceiling_status(&hh, &src, 2026);
        assert!(!st.mutualized, "conjoint de plus de 71 ans : plus de mutualisation");
        assert_eq!(st.pool_remaining, None);
        assert_eq!(deductible_capacity(&hh, &src, 2026), Some(7000.0), "seul le plafond restant de a");
        // L'année des 70 ans, la mutualisation tient, sans le plafond du conjoint.
        let turning = sources(&[("a", with_per(2026, 1000.0)), ("b", with_per(2026, 0.0))], &[("a", 1980), ("b", 1956)]);
        let st = ceiling_status(&hh, &turning, 2026);
        assert!(st.mutualized);
        assert_eq!((st.pool_ceiling, st.pool_remaining), (Some(8000.0), Some(7000.0)));
    }

    #[test]
    fn test_declaration_boxes_for_last_year() {
        // Printemps 2027 : revenus 2026. Camille a versé 600 €, Sam rien, plafonds non suivis.
        let hh = couple(declarant("camille", 46_000.0, CeilingMode::Disabled, None), declarant("sam", 38_500.0, CeilingMode::Disabled, None), true);
        let src = sources(&[("camille", with_per(2026, 600.0)), ("sam", with_per(2026, 0.0))], &[]);
        let d = per_declaration(&hh, &src, 2027);
        assert_eq!(d.income_year, 2026);
        let rows: Vec<_> = d.per_declarant.iter().map(|x| (x.profile_id.as_str(), x.deductible)).collect();
        assert_eq!(rows, [("camille", 600.0), ("sam", 0.0)]);
        assert!(d.mutualize, "plafonds inconnus : 6QR à cocher, une omission coûte la déduction");
        // Un versement de cette année n'est pas de la déclaration.
        let now = sources(&[("camille", with_per(2027, 600.0))], &[]);
        assert_eq!(per_declaration(&hh, &now, 2027).per_declarant[0].deductible, 0.0);
    }

    #[test]
    fn test_declaration_ticks_6qr_only_when_it_serves() {
        let src = |a: f64, b: f64| sources(&[("a", with_per(2026, a)), ("b", with_per(2026, b))], &[]);
        let known = couple(exact("a", 5000.0, Some(2026)), exact("b", 4000.0, Some(2026)), true);
        assert!(!per_declaration(&known, &src(600.0, 0.0), 2027).mutualize, "dans son plafond");
        assert!(per_declaration(&known, &src(6000.0, 0.0), 2027).mutualize, "au-delà, l'autre a de la marge");
        assert!(!per_declaration(&known, &src(6000.0, 4500.0), 2027).mutualize, "plus de marge chez l'autre");
        let apart = couple(exact("a", 5000.0, Some(2026)), exact("b", 4000.0, Some(2026)), false);
        assert!(!per_declaration(&apart, &src(6000.0, 0.0), 2027).mutualize, "mutualisation non choisie");
        let alone = Household { declarants: vec![exact("a", 5000.0, Some(2026))], ..known.clone() };
        assert!(!per_declaration(&alone, &src(6000.0, 0.0), 2027).mutualize, "seul : pas d'imposition commune");
        // Le plafond de l'avis 2027 ne dit rien des versements 2026 : inconnu → 6QR.
        let next = couple(exact("a", 5000.0, Some(2027)), exact("b", 4000.0, Some(2027)), true);
        assert!(per_declaration(&next, &src(600.0, 0.0), 2027).mutualize);
    }

    // ── Task 3: ceiling-capped simulator ────────────────────────────────────

    #[test]
    fn test_simulate_uncapped_when_tracking_off() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![declarant("p", 50_000.0, CeilingMode::Disabled, None)], ..Default::default() };
        let m: Map<String, AppData> = Map::new();
        let r = simulate(&hh, &m, 2026, 3000.0);
        let expected = impot_foyer(50_000.0, 1.0, 1.0) - impot_foyer(47_000.0, 1.0, 1.0);
        assert!((r.saving - expected).abs() < 0.01);
        assert!(!r.deductible_capped);
    }

    #[test]
    fn test_simulate_caps_deductible_at_remaining() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(2000.0))], ..Default::default() };
        let m: Map<String, AppData> = Map::new(); // nothing used -> remaining 2000
        let r = simulate(&hh, &m, 2026, 5000.0); // ask 5000, only 2000 deductible
        let expected = impot_foyer(50_000.0, 1.0, 1.0) - impot_foyer(48_000.0, 1.0, 1.0); // on 2000 only
        assert!((r.saving - expected).abs() < 0.01);
        assert!(r.deductible_capped);
    }

    #[test]
    fn test_simulate_not_capped_when_within_remaining() {
        let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(8000.0))], ..Default::default() };
        let m: Map<String, AppData> = Map::new();
        let r = simulate(&hh, &m, 2026, 3000.0);
        assert!(!r.deductible_capped);
    }
}
