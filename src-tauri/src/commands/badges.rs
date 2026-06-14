use crate::storage::{self, BadgeUnlock, StorageError, UltimateTarget};
use chrono::NaiveDate;
use std::collections::HashMap;
use super::AppState;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

#[tauri::command]
pub fn get_badges(state: State<'_, AppState>) -> Result<HashMap<String, BadgeUnlock>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(data.badges)
}

#[tauri::command]
pub fn unlock_badge(state: State<'_, AppState>, badge_id: String, date: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d").map_err(|e| format!("Invalid date: {}", e))?;
    storage::unlock_badge(&profile, badge_id, parsed_date).map_err(se)
}

#[tauri::command]
pub fn get_ultimate_target(state: State<'_, AppState>) -> Result<Option<UltimateTarget>, String> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(data.ultimate_target)
}

#[tauri::command]
pub fn set_ultimate_target(state: State<'_, AppState>, amount: f64, target_date: Option<String>) -> Result<UltimateTarget, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = match target_date {
        Some(d) => Some(NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|e| format!("Invalid date: {}", e))?),
        None => None,
    };
    let ut = UltimateTarget { amount, target_date: parsed_date };
    storage::set_ultimate_target(&profile, ut.amount, ut.target_date).map_err(se)?;
    Ok(ut)
}

#[tauri::command]
pub fn clear_ultimate_target(state: State<'_, AppState>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::clear_ultimate_target(&profile).map_err(se)?;
    Ok(true)
}
