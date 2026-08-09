use crate::storage::{self, AppData, CeilingMode, Household, StorageError};
use crate::tax::{ceiling_status, compute_tax_saving, simulate, CeilingStatus, SimResult, TaxSaving};
#[cfg(feature = "tauri-app")]
use crate::commands::AppState;
use chrono::{Datelike, Local};
use std::collections::HashMap;
#[cfg(feature = "tauri-app")]
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

/// Load each declarant's AppData once, keyed by profile_id (deduplicated across households).
fn load_declarant_data(households: &[Household]) -> HashMap<String, AppData> {
    let mut map = HashMap::new();
    for h in households {
        for d in &h.declarants {
            if !map.contains_key(&d.profile_id) {
                match storage::load_data(&d.profile_id) {
                    Ok(data) => { map.insert(d.profile_id.clone(), data); }
                    Err(e) => eprintln!("[scrat] tax: failed to load profile '{}' for household '{}': {} — its deductible contributions will be omitted", d.profile_id, h.id, e),
                }
            }
        }
    }
    map
}

/// Free function (testable without a Tauri runtime): compute savings for all households.
pub fn compute_all_savings() -> Result<Vec<TaxSaving>, StorageError> {
    let households = storage::load_households()?.households;
    let data = load_declarant_data(&households);
    let year = Local::now().year();
    Ok(households.iter().map(|h| compute_tax_saving(h, &data, year)).collect())
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn get_tax_saving(_state: State<'_, AppState>) -> Result<Vec<TaxSaving>, String> {
    compute_all_savings().map_err(se)
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn get_households(_state: State<'_, AppState>) -> Result<Vec<Household>, String> {
    Ok(storage::load_households().map_err(se)?.households)
}

/// Validate a household before persistence. Enforces the spec error rule:
/// taxable_income negative or parts ≤ 0 → rejected at entry, and a household
/// must have at least one declarant. Pure (no I/O), so it is unit-testable
/// without a Tauri runtime or storage.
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

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn set_household(_state: State<'_, AppState>, household: Household) -> Result<(), String> {
    validate_household(&household)?;
    storage::set_household(household).map_err(se)
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn delete_household(_state: State<'_, AppState>, household_id: String) -> Result<(), String> {
    storage::delete_household(&household_id).map_err(se)
}

/// Shared impl (no Tauri State) so the desktop command AND the web HTTP handler
/// use one implementation. Households are global (not profile-scoped).
pub fn simulate_per(household_id: &str, extra: f64) -> Result<SimResult, String> {
    let households = storage::load_households().map_err(se)?.households;
    let h = households.iter().find(|h| h.id == household_id)
        .ok_or_else(|| "household not found".to_string())?;
    let data = load_declarant_data(std::slice::from_ref(h));
    let year = Local::now().year();
    Ok(simulate(h, &data, year, extra))
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn simulate_per_contribution(_state: State<'_, AppState>, household_id: String, extra: f64) -> Result<SimResult, String> {
    simulate_per(&household_id, extra)
}

/// Compute savings for the dashboard, degrading to empty (logged) on storage error
/// so a households.json problem never takes the whole dashboard down.
pub fn dashboard_savings() -> Vec<TaxSaving> {
    match compute_all_savings() {
        Ok(v) => v,
        Err(e) => { eprintln!("[scrat] tax: could not compute household savings: {e}"); Vec::new() }
    }
}

/// Free function (testable without a Tauri runtime): compute ceiling status for all households.
pub fn compute_all_ceilings() -> Result<Vec<CeilingStatus>, StorageError> {
    let households = storage::load_households()?.households;
    let data = load_declarant_data(&households);
    let year = Local::now().year();
    Ok(households.iter().map(|h| ceiling_status(h, &data, year)).collect())
}

/// Compute ceiling status for the dashboard, degrading to empty (logged) on storage error.
pub fn dashboard_ceilings() -> Vec<CeilingStatus> {
    match compute_all_ceilings() {
        Ok(v) => v,
        Err(e) => { eprintln!("[scrat] tax: could not compute household ceilings: {e}"); Vec::new() }
    }
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn get_ceiling_status(_state: State<'_, AppState>) -> Result<Vec<CeilingStatus>, String> {
    compute_all_ceilings().map_err(se)
}
