use crate::storage::{self, Profile, StorageError};
use super::AppState;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

#[tauri::command]
pub fn get_profiles() -> Result<Vec<Profile>, String> {
    let config = storage::load_profiles().map_err(se)?;
    Ok(config.profiles)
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
pub fn add_profile(id: String, name: String, color: String) -> Result<Profile, String> {
    let mut config = storage::load_profiles().map_err(se)?;
    let profile = Profile { id, name, color };
    config.profiles.push(profile.clone());
    storage::save_profiles(&config).map_err(se)?;
    Ok(profile)
}
