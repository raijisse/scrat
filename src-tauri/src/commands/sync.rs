use crate::{storage, sync::Store};

#[derive(serde::Serialize)]
pub struct SyncResult {
    pub ok: bool,
    /// True if the merged store differs from what this device sent — i.e. the
    /// peer contributed changes the UI should reload to reflect.
    pub changed: bool,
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
    // Did the peer contribute anything? Compare the merged store against the one
    // we sent. serde_json::Value uses BTreeMap for objects (preserve_order is off),
    // so key order is canonical regardless of the source HashMap's iteration order.
    // The merge's Vec fields are id-sorted, so to_value comparison is fully
    // order-independent — unlike to_string, which reflects raw HashMap iteration.
    let changed = serde_json::to_value(&merged).ok() != serde_json::to_value(&local).ok();
    storage::save_store(&merged).map_err(|e| e.to_string())?;
    Ok(SyncResult {
        ok: true,
        changed,
        message: "synced".into(),
    })
}
