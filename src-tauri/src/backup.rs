//! Export and restore of a whole instance as ONE versioned JSON file.
//!
//! Contents: `profiles.json`, every profile's `data.json` and `households.json`.
//! Deliberately excluded:
//! - `config.json`: the instance's access code — restoring onto another
//!   server must not change (or leak) its code;
//! - `shares.json`: share links are secrets (capabilities), to recreate;
//! - the quote cache (`cache/`, recomputable), `_trash/`, `_backups/`, `*.bak`.
//!
//! A restore replaces the instance's profiles, data and households, after
//! copying the previous state to `_backups/<date>-avant-restauration/`.
//! Profiles absent from the file are moved to `_trash/` (never erased).
//! Duplicate ids refuse the file; orphans are dropped and listed in the
//! report — the same result on the JSON and SQLite backends.

use crate::storage::{
    self, audit, write_with, AppData, Households, Orphan, Profile, ShareToken, StorageError, Store, SCHEMA_VERSION,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

/// Value of the `format` key: identifies a Scrat export among other JSON files.
pub const EXPORT_FORMAT: &str = "scrat-export";

/// Folder (in the data dir) holding the automatic pre-restore copies.
pub const BACKUPS_DIR: &str = "_backups";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportBundle {
    pub format: String,
    /// Data format of the bundle and of every `data` entry (see SCHEMA_VERSION).
    #[serde(default)]
    pub schema_version: u32,
    /// Scrat version that wrote the file (informative).
    #[serde(default)]
    pub app_version: String,
    #[serde(default)]
    pub exported_at: Option<DateTime<Utc>>,
    pub profiles: Vec<Profile>,
    /// Profile id → its data.json.
    #[serde(default)]
    pub data: BTreeMap<String, AppData>,
    #[serde(default)]
    pub households: Households,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportReport {
    /// Number of profiles restored.
    pub profiles: usize,
    /// Copy of the previous state, relative to the data dir.
    pub backup: String,
    /// Left out of the restore, the same on both backends: entries, positions
    /// and property updates of a missing account or property (invisible in
    /// JSON, refused by SQLite's foreign keys), share links of a profile the
    /// restore removes.
    pub dropped: Vec<Orphan>,
}

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

/// Snapshot of the whole instance (profiles in their order, data, households).
pub fn export_bundle(store: &dyn Store) -> Result<ExportBundle, StorageError> {
    let profiles = store.profiles()?;
    let mut data = BTreeMap::new();
    for p in &profiles {
        data.insert(p.id.clone(), store.load_data(&p.id)?);
    }
    Ok(ExportBundle {
        format: EXPORT_FORMAT.into(),
        schema_version: SCHEMA_VERSION,
        app_version: env!("CARGO_PKG_VERSION").into(),
        exported_at: Some(Utc::now()),
        profiles,
        data,
        households: store.households()?,
    })
}

/// Parses an uploaded file. Checks `format` and `schema_version` BEFORE the
/// typed parse, so a file from a newer Scrat gets the clear "update Scrat"
/// error instead of a cryptic deserialization one.
pub fn parse_bundle(bytes: &[u8]) -> Result<ExportBundle, StorageError> {
    let not_scrat = || invalid("Fichier non reconnu : ce n'est pas une sauvegarde Scrat (.json exporté depuis Réglages › Données).");
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| not_scrat())?;
    if value.get("format").and_then(|f| f.as_str()) != Some(EXPORT_FORMAT) {
        return Err(not_scrat());
    }
    let version = value.get("schema_version").and_then(|v| v.as_u64()).unwrap_or(0);
    if version > SCHEMA_VERSION as u64 {
        return Err(StorageError::TooNew { found: version.min(u32::MAX as u64) as u32, supported: SCHEMA_VERSION });
    }
    serde_json::from_value(value).map_err(|e| invalid(format!("Sauvegarde Scrat illisible : {e}")))
}

/// Everything that can be checked without touching the disk; then every
/// profile's data is brought to the current format, duplicate ids refuse the
/// file (with their list) and orphans are dropped (and returned).
fn prepare(bundle: &mut ExportBundle) -> Result<Vec<Orphan>, StorageError> {
    validate(bundle)?;
    let mut duplicates = Vec::new();
    for (id, data) in &mut bundle.data {
        storage::migrate_schema(data)?;
        duplicates.extend(audit::data_duplicates(id, data));
    }
    audit::duplicates("sauvegarde", "foyer", bundle.households.households.iter().map(|h| h.id.as_str()), &mut duplicates);
    if !duplicates.is_empty() {
        return Err(invalid(format!(
            "Restauration refusée : identifiant(s) en double dans la sauvegarde (profil | type | id) :\n{}",
            audit::render_duplicates(&duplicates)
        )));
    }
    let mut dropped = Vec::new();
    for (id, data) in &mut bundle.data {
        dropped.extend(audit::data_orphans(id, data));
        audit::drop_data_orphans(data);
    }
    Ok(dropped)
}

/// Everything that can be checked without touching the disk.
fn validate(bundle: &ExportBundle) -> Result<(), StorageError> {
    if bundle.format != EXPORT_FORMAT {
        return Err(invalid("Fichier non reconnu : ce n'est pas une sauvegarde Scrat."));
    }
    if bundle.schema_version > SCHEMA_VERSION {
        return Err(StorageError::TooNew { found: bundle.schema_version, supported: SCHEMA_VERSION });
    }
    if bundle.profiles.is_empty() {
        return Err(invalid("La sauvegarde ne contient aucun profil."));
    }
    let mut ids = HashSet::new();
    for p in &bundle.profiles {
        storage::validate_profile_id(&p.id)?;
        storage::clean_profile_name(&p.name)?;
        if !ids.insert(p.id.as_str()) {
            return Err(invalid(format!("Profil en double dans la sauvegarde : « {} »", p.id)));
        }
    }
    for (id, data) in &bundle.data {
        if !ids.contains(id.as_str()) {
            return Err(invalid(format!("Données sans profil dans la sauvegarde : « {id} »")));
        }
        if data.schema_version > SCHEMA_VERSION {
            return Err(StorageError::TooNew { found: data.schema_version, supported: SCHEMA_VERSION });
        }
    }
    Ok(())
}

/// Replaces the instance's profiles, data and households with `bundle`, in
/// one write. Validates everything first; nothing is written if the file is
/// refused. The previous state is first copied raw (`Store::snapshot`) to
/// `_backups/<date>-avant-restauration/` (removed if the write then fails);
/// profiles the bundle no longer lists go to the trash (never erased).
pub fn import_bundle(store: &dyn Store, mut bundle: ExportBundle) -> Result<ImportReport, StorageError> {
    let mut dropped = prepare(&mut bundle)?;
    for p in &mut bundle.profiles {
        p.name = storage::clean_profile_name(&p.name)?;
    }
    let mut copy = None;
    let result = write_with(store, |uow| {
        let current = uow.profiles().cloned().unwrap_or_default();
        let dest = store.new_slot(BACKUPS_DIR, "avant-restauration");
        copy = Some(dest.clone());
        store.snapshot(&dest)?;
        let backup = storage::store::relative_to(store.data_dir(), &dest);

        // Profiles that the restored state no longer lists: out of the way, not erased.
        let keep: HashSet<&str> = bundle.profiles.iter().map(|p| p.id.as_str()).collect();
        let removed: HashSet<&str> =
            current.iter().map(|p| p.id.as_str()).filter(|id| !keep.contains(id)).collect();
        for id in &removed {
            uow.trash_profile(id, None);
        }

        // Share links of a profile that no longer exists: SQLite drops them
        // with the profile (cascade), JSON would keep them dangling.
        let data_only = store.data_profiles()?;
        let remaining: HashSet<&str> =
            keep.iter().copied().chain(data_only.iter().map(String::as_str).filter(|id| !removed.contains(id))).collect();
        let dead: Vec<ShareToken> = uow
            .shares()?
            .tokens
            .iter()
            .filter(|s| s.profile_id.as_deref().is_some_and(|p| !remaining.contains(p)))
            .cloned()
            .collect();
        if !dead.is_empty() {
            uow.shares_mut()?.tokens.retain(|s| !dead.iter().any(|d| d.id == s.id));
            dropped.extend(dead.iter().map(audit::share_orphan));
        }

        for p in &bundle.profiles {
            let data = bundle.data.remove(&p.id).unwrap_or_else(AppData::empty);
            uow.put_data(&p.id, data);
        }
        uow.put_households(std::mem::take(&mut bundle.households));
        // The profile list last: until here, clients still see the previous list.
        let restored = bundle.profiles.len();
        uow.put_profiles(std::mem::take(&mut bundle.profiles));

        Ok(ImportReport { profiles: restored, backup, dropped: std::mem::take(&mut dropped) })
    });
    if result.is_err() {
        if let Some(dest) = copy {
            let _ = store.remove_slot(&dest);
        }
    }
    result
}
