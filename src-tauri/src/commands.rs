use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::dashboard;
use crate::projection::{compute_projection, Projection};
use crate::net_worth::{compute_net_worth, NetWorth};
use crate::storage::{self, Account, Entry, Profile, Property, PropertyUpdate, BadgeUnlock, UltimateTarget};
use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
pub struct DashboardData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    pub projection: Projection,
    pub snapshots: Vec<MonthlySnapshot>,
    pub properties: Vec<Property>,
    pub net_worth: NetWorth,
    pub ultimate_target: Option<UltimateTarget>,
    pub currency: String,
    pub badges: HashMap<String, BadgeUnlock>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AccountTarget {
    pub account_id: String,
    pub target: f64,
}

pub struct AppState {
    pub current_profile: Mutex<String>,
}

// --- Profile commands ---

#[tauri::command]
pub fn get_profiles() -> Vec<Profile> {
    let config = storage::load_profiles();
    config.profiles
}

#[tauri::command]
pub fn get_current_profile(state: State<'_, AppState>) -> String {
    state.current_profile.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_current_profile(state: State<'_, AppState>, profile_id: String) -> String {
    let mut current = state.current_profile.lock().unwrap();
    *current = profile_id.clone();
    profile_id
}

#[tauri::command]
pub fn add_profile(id: String, name: String, color: String) -> Profile {
    let mut config = storage::load_profiles();
    let profile = Profile { id, name, color };
    config.profiles.push(profile.clone());
    storage::save_profiles(&config);
    profile
}

// --- Data commands (profile-aware) ---

#[tauri::command]
pub fn get_accounts(state: State<'_, AppState>) -> Vec<Account> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.accounts
}

#[tauri::command]
pub fn get_entries(state: State<'_, AppState>, account_id: Option<String>) -> Vec<Entry> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    match account_id {
        Some(id) => data.entries.into_iter().filter(|e| e.account_id == id).collect(),
        None => data.entries,
    }
}

#[tauri::command]
pub fn add_entry(state: State<'_, AppState>, account_id: String, date: String, contribution: f64, balance: f64) -> Result<Entry, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let entry = storage::add_entry(&profile, account_id, parsed_date, contribution, balance);
    dashboard::refresh_dashboard(&profile);
    Ok(entry)
}

#[tauri::command]
pub fn delete_entry(state: State<'_, AppState>, entry_id: String) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_entry(&profile, &entry_id);
    if deleted {
        dashboard::refresh_dashboard(&profile);
    }
    deleted
}

#[tauri::command]
pub fn get_monthly_snapshots(state: State<'_, AppState>) -> Vec<MonthlySnapshot> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    compute_monthly_snapshots(&data)
}

#[tauri::command]
pub fn get_projection(state: State<'_, AppState>) -> Projection {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile);
    let today = Local::now().date_naive();
    compute_projection(&data, today)
}

#[tauri::command]
pub fn get_properties(state: State<'_, AppState>) -> Vec<Property> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.properties
}

#[tauri::command]
pub fn add_property(state: State<'_, AppState>, label: String, purchase_price: f64, share: f64) -> Property {
    let profile = state.current_profile.lock().unwrap().clone();
    let prop = storage::add_property(&profile, label, purchase_price, share);
    dashboard::refresh_dashboard(&profile);
    prop
}

#[tauri::command]
pub fn delete_property(state: State<'_, AppState>, property_id: String) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_property(&profile, &property_id);
    if deleted {
        dashboard::refresh_dashboard(&profile);
    }
    deleted
}

#[tauri::command]
pub fn add_property_update(
    state: State<'_, AppState>,
    property_id: String,
    date: String,
    estimated_value: f64,
    crd: f64,
) -> Result<PropertyUpdate, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let update = storage::add_property_update(&profile, property_id, parsed_date, estimated_value, crd);
    dashboard::refresh_dashboard(&profile);
    Ok(update)
}

#[tauri::command]
pub fn get_net_worth(state: State<'_, AppState>) -> NetWorth {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    compute_net_worth(&data)
}

#[tauri::command]
pub fn get_badges(state: State<'_, AppState>) -> HashMap<String, BadgeUnlock> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.badges
}

#[tauri::command]
pub fn unlock_badge(state: State<'_, AppState>, badge_id: String, date: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    if data.badges.contains_key(&badge_id) {
        return Ok(false);
    }
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date: {}", e))?;
    data.badges.insert(badge_id, BadgeUnlock { unlocked_at: parsed_date });
    storage::save_data(&profile, &data);
    Ok(true)
}

#[tauri::command]
pub fn get_ultimate_target(state: State<'_, AppState>) -> Option<UltimateTarget> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.ultimate_target
}

#[tauri::command]
pub fn set_ultimate_target(state: State<'_, AppState>, amount: f64, target_date: Option<String>) -> Result<UltimateTarget, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    let parsed_date = match target_date {
        Some(d) => Some(NaiveDate::parse_from_str(&d, "%Y-%m-%d")
            .map_err(|e| format!("Invalid date: {}", e))?),
        None => None,
    };
    let ut = UltimateTarget { amount, target_date: parsed_date };
    data.ultimate_target = Some(ut.clone());
    storage::save_data(&profile, &data);
    Ok(ut)
}

#[tauri::command]
pub fn set_account_target(state: State<'_, AppState>, account_id: String, target: f64) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let updated = storage::set_account_target(&profile, &account_id, target);
    if updated {
        dashboard::refresh_dashboard(&profile);
    }
    updated
}

#[tauri::command]
pub fn set_yearly_targets(state: State<'_, AppState>, archive_year: u16, targets: Vec<AccountTarget>) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let pairs: Vec<(String, f64)> = targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, archive_year, &pairs);
    dashboard::refresh_dashboard(&profile);
    true
}

#[tauri::command]
pub fn get_currency(state: State<'_, AppState>) -> String {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.currency
}

#[tauri::command]
pub fn set_currency(state: State<'_, AppState>, currency: String) -> String {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    data.currency = currency.clone();
    storage::save_data(&profile, &data);
    dashboard::refresh_dashboard(&profile);
    currency
}

#[tauri::command]
pub fn get_all_data(state: State<'_, AppState>) -> DashboardData {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile);
    let today = Local::now().date_naive();
    DashboardData {
        accounts: data.accounts.clone(),
        entries: data.entries.clone(),
        projection: compute_projection(&data, today),
        snapshots: compute_monthly_snapshots(&data),
        properties: data.properties.clone(),
        net_worth: compute_net_worth(&data),
        ultimate_target: data.ultimate_target.clone(),
        currency: data.currency.clone(),
        badges: data.badges.clone(),
    }
}
