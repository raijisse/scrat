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
    let mut data = storage::load_data(&profile).map_err(se)?;
    if data.badges.contains_key(&badge_id) {
        return Ok(false);
    }
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date: {}", e))?;
    data.badges.insert(badge_id, BadgeUnlock { unlocked_at: parsed_date });
    storage::save_data(&profile, &data).map_err(se)?;
    Ok(true)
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
    let mut data = storage::load_data(&profile).map_err(se)?;
    let parsed_date = match target_date {
        Some(d) => Some(NaiveDate::parse_from_str(&d, "%Y-%m-%d")
            .map_err(|e| format!("Invalid date: {}", e))?),
        None => None,
    };
    let ut = UltimateTarget { amount, target_date: parsed_date };
    data.ultimate_target = Some(ut.clone());
    storage::save_data(&profile, &data).map_err(se)?;
    Ok(ut)
}
