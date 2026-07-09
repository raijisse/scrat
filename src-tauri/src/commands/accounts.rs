use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::envelopes::{compute_envelope_summaries, compute_maturities, EnvelopeSummary, MaturityStatus};
use crate::projection::{compute_projection, Projection};
use crate::storage::{self, Account, Entry, EnvelopeType, StorageError};
use chrono::{Local, NaiveDate};
use serde::Deserialize;
use std::collections::HashMap;
use super::AppState;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

#[derive(Debug, Clone, Deserialize)]
pub struct AccountTarget {
    pub account_id: String,
    pub target: f64,
}

#[tauri::command]
pub fn get_accounts(state: State<'_, AppState>) -> Result<Vec<Account>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(data.accounts)
}

#[tauri::command]
pub fn get_entries(state: State<'_, AppState>, account_id: Option<String>) -> Result<Vec<Entry>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(match account_id {
        Some(id) => data.entries.into_iter().filter(|e| e.account_id == id).collect(),
        None => data.entries,
    })
}

#[tauri::command]
pub fn add_entry(state: State<'_, AppState>, account_id: String, date: String, contribution: f64, balance: f64, deductible: Option<bool>) -> Result<Entry, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let entry = storage::add_entry(&profile, account_id, parsed_date, contribution, balance, deductible.unwrap_or(false)).map_err(se)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(entry)
}

#[tauri::command]
pub fn delete_entry(state: State<'_, AppState>, entry_id: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_entry(&profile, &entry_id).map_err(se)?;
    if deleted {
        // Dashboard will be refreshed on next get_all_data with full portfolio values
    }
    Ok(deleted)
}

#[tauri::command]
pub fn delete_account(state: State<'_, AppState>, account_id: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::delete_account(&profile, &account_id).map_err(se)
}

#[tauri::command]
pub fn add_account(
    state: State<'_, AppState>,
    label: String,
    envelope_type: EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<String>,
    total_deposits: Option<f64>,
) -> Result<Account, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse::<NaiveDate>().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::add_account(&profile, label, envelope_type, initial_balance, target, date, total_deposits).map_err(se)
}

#[tauri::command]
pub fn update_account(
    state: State<'_, AppState>,
    account_id: String,
    label: String,
    envelope_type: EnvelopeType,
    opening_date: Option<String>,
    initial_balance: f64,
    total_deposits: Option<f64>,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse::<NaiveDate>().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::update_account(&profile, &account_id, label, envelope_type, date, initial_balance, total_deposits).map_err(se)
}

#[tauri::command]
pub fn get_monthly_snapshots(state: State<'_, AppState>) -> Result<Vec<MonthlySnapshot>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_monthly_snapshots(&data))
}

#[tauri::command]
pub fn get_projection(state: State<'_, AppState>) -> Result<Projection, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    let today = Local::now().date_naive();
    Ok(compute_projection(&data, today, &HashMap::new()))
}

#[tauri::command]
pub fn set_account_target(state: State<'_, AppState>, account_id: String, target: f64) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let updated = storage::set_account_target(&profile, &account_id, target).map_err(se)?;
    if updated {
        // Dashboard will be refreshed on next get_all_data with full portfolio values
    }
    Ok(updated)
}

#[tauri::command]
pub fn set_yearly_targets(state: State<'_, AppState>, archive_year: u16, targets: Vec<AccountTarget>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let pairs: Vec<(String, f64)> = targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, archive_year, &pairs).map_err(se)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(true)
}

#[tauri::command]
pub fn get_currency(state: State<'_, AppState>) -> Result<String, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(data.currency)
}

#[tauri::command]
pub fn set_currency(state: State<'_, AppState>, currency: String) -> Result<String, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_currency(&profile, currency.clone()).map_err(se)?;
    Ok(currency)
}

#[tauri::command]
pub fn get_envelope_summaries(state: State<'_, AppState>) -> Result<Vec<EnvelopeSummary>, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_envelope_summaries(&data))
}

#[tauri::command]
pub fn get_maturities(state: State<'_, AppState>) -> Result<Vec<MaturityStatus>, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_maturities(&data, Local::now().date_naive()))
}

#[tauri::command]
pub fn set_account_envelope(
    state: State<'_, AppState>,
    account_id: String,
    envelope_type: EnvelopeType,
    opening_date: Option<String>,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse::<NaiveDate>().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::set_account_envelope(&profile, &account_id, envelope_type, date).map_err(se)
}

#[tauri::command]
pub fn set_account_asset_class(state: State<'_, AppState>, account_id: String, asset_class: Option<storage::AssetClass>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_account_asset_class(&profile, &account_id, asset_class).map_err(se)
}
