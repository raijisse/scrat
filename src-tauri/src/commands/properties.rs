use crate::dashboard;
use crate::net_worth::{compute_net_worth, NetWorth};
use crate::storage::{self, Property, PropertyUpdate, StorageError};
use chrono::NaiveDate;
use std::collections::HashMap;
use super::AppState;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

#[tauri::command]
pub fn get_properties(state: State<'_, AppState>) -> Result<Vec<Property>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(data.properties)
}

#[tauri::command]
pub fn add_property(state: State<'_, AppState>, label: String, purchase_price: f64, share: f64) -> Result<Property, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let prop = storage::add_property(&profile, label, purchase_price, share).map_err(se)?;
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    Ok(prop)
}

#[tauri::command]
pub fn delete_property(state: State<'_, AppState>, property_id: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_property(&profile, &property_id).map_err(se)?;
    if deleted {
        dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    }
    Ok(deleted)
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
    let update = storage::add_property_update(&profile, property_id, parsed_date, estimated_value, crd).map_err(se)?;
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    Ok(update)
}

#[tauri::command]
pub fn get_net_worth(state: State<'_, AppState>) -> Result<NetWorth, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_net_worth(&data, &HashMap::new()))
}
