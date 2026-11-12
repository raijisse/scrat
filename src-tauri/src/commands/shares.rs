use crate::storage::{self, ShareToken};

fn se(e: storage::StorageError) -> String { e.to_string() }

/// Un lien vise un profil ou un foyer (jamais « tous les profils »).
#[tauri::command]
pub fn create_share(
    label: String,
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
    profile_id: Option<String>,
    household_id: Option<String>,
) -> Result<ShareToken, String> {
    let target = crate::web_server::share_target(profile_id, household_id)?;
    storage::add_share(label, expires_at, target).map_err(se)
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
