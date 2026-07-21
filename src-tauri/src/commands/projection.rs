use super::AppState;
use crate::storage::{self, StorageError};
use tauri::State;

fn se(e: StorageError) -> String {
    e.to_string()
}

#[tauri::command]
pub fn set_pace_override(
    state: State<'_, AppState>,
    account_id: String,
    month: String,
    included: bool,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_pace_override(&profile, &account_id, &month, included).map_err(se)?;
    Ok(true)
}
