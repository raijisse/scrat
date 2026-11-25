use crate::foyer_fiscal::{find_unit, tax_units};
use crate::storage::{CeilingMode, Household, StorageError, Store};
use crate::tax::{ceiling_status, compute_tax_saving, simulate, CeilingStatus, Declarants, SimResult, TaxSaving};
use chrono::{Datelike, Local};
use std::collections::HashMap;

fn se(e: StorageError) -> String { e.to_string() }

/// Load each declarant's AppData once, keyed by profile_id (deduplicated across
/// households), with the birth years entered in Réglages › Profils.
pub fn load_declarant_data(store: &dyn Store, households: &[Household]) -> Declarants {
    let mut map = HashMap::new();
    for h in households {
        for d in &h.declarants {
            if !map.contains_key(&d.profile_id) {
                match store.load_data(&d.profile_id) {
                    Ok(data) => { map.insert(d.profile_id.clone(), data); }
                    Err(e) => eprintln!("[scrat] tax: failed to load profile '{}' for household '{}': {} — its deductible contributions will be omitted", d.profile_id, h.id, e),
                }
            }
        }
    }
    let birth_years = match store.profiles() {
        Ok(profiles) => profiles
            .into_iter()
            .filter(|p| map.contains_key(&p.id))
            .filter_map(|p| p.birth_year.map(|y| (p.id, y)))
            .collect(),
        Err(e) => {
            eprintln!("[scrat] tax: failed to read profiles: {e} — ages unknown");
            HashMap::new()
        }
    };
    Declarants { data: map, birth_years }
}

/// Compute savings for all tax households (one per couple « en couple » member).
pub fn compute_all_savings(store: &dyn Store) -> Result<Vec<TaxSaving>, StorageError> {
    let households = store.households()?.households;
    let data = load_declarant_data(store, &households);
    let year = Local::now().year();
    Ok(households.iter().flat_map(tax_units).map(|u| compute_tax_saving(&u, &data, year)).collect())
}

/// Validate a household before persistence. Enforces the spec error rule:
/// taxable_income negative or parts ≤ 0 → rejected at entry, and a household
/// must have at least one declarant. Pure (no I/O), so it is unit-testable
/// without storage.
pub fn validate_household(h: &Household) -> Result<(), String> {
    if h.declarants.is_empty() {
        return Err("foyer sans déclarant".to_string());
    }
    if h.parts <= 0.0 {
        return Err("parts invalides".to_string());
    }
    if h.declarants.iter().any(|d| d.taxable_income < 0.0) {
        return Err("revenu imposable négatif".to_string());
    }
    for d in &h.declarants {
        if d.ceiling_mode == CeilingMode::Exact {
            if let Some(amount) = d.ceiling_amount {
                if amount < 0.0 {
                    return Err("plafond négatif".to_string());
                }
            }
        }
    }
    Ok(())
}

/// PER simulation for one tax household (`GET /api/simulate-per`): a married
/// household's id, or `"<foyer>/<profil>"` for a member of a couple « en
/// couple » (foyer_fiscal.rs). Households are global (not profile-scoped).
pub fn simulate_per(store: &dyn Store, household_id: &str, extra: f64) -> Result<SimResult, String> {
    let households = store.households().map_err(se)?.households;
    let unit = find_unit(&households, household_id).ok_or_else(|| "household not found".to_string())?;
    let data = load_declarant_data(store, std::slice::from_ref(&unit));
    let year = Local::now().year();
    Ok(simulate(&unit, &data, year, extra))
}

/// Compute ceiling status for all tax households.
pub fn compute_all_ceilings(store: &dyn Store) -> Result<Vec<CeilingStatus>, StorageError> {
    let households = store.households()?.households;
    let data = load_declarant_data(store, &households);
    let year = Local::now().year();
    Ok(households.iter().flat_map(tax_units).map(|u| ceiling_status(&u, &data, year)).collect())
}
