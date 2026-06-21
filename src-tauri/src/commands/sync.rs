use crate::{storage, sync::Store};

#[derive(serde::Serialize)]
pub struct SyncResult {
    pub ok: bool,
    pub message: String,
}

#[tauri::command]
pub async fn sync_now(peer_url: String, token: String) -> Result<SyncResult, String> {
    let local = storage::load_store().map_err(|e| e.to_string())?;
    let url = format!("{}/api/sync", peer_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&url)
        .bearer_auth(&token)
        .json(&local)
        .send()
        .await
        .map_err(|e| format!("peer unreachable: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("peer returned {}", resp.status()));
    }
    let merged: Store = resp
        .json()
        .await
        .map_err(|e| format!("bad response: {e}"))?;
    storage::save_store(&merged).map_err(|e| e.to_string())?;
    Ok(SyncResult {
        ok: true,
        message: "synced".into(),
    })
}
