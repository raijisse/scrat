use crate::storage::{self, ShareToken};

fn se(e: storage::StorageError) -> String { e.to_string() }

#[tauri::command]
pub fn create_share(label: String, expires_at: Option<chrono::DateTime<chrono::Utc>>) -> Result<ShareToken, String> {
    storage::add_share(label, expires_at).map_err(se)
}

#[tauri::command]
pub fn list_shares() -> Result<Vec<ShareToken>, String> {
    Ok(storage::load_shares().map_err(se)?.tokens)
}

#[tauri::command]
pub fn revoke_share(id: String) -> Result<(), String> {
    storage::remove_share(&id).map_err(se)?;
    Ok(())
}
