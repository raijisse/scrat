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

use crate::storage::{self, AppData, Households, Profile, StorageError, SCHEMA_VERSION};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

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
}

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

/// Snapshot of the whole instance (profiles in their order, data, households).
pub fn export_bundle() -> Result<ExportBundle, StorageError> {
    let profiles = storage::load_profiles()?.profiles;
    let mut data = BTreeMap::new();
    for p in &profiles {
        data.insert(p.id.clone(), storage::load_data(&p.id)?);
    }
    Ok(ExportBundle {
        format: EXPORT_FORMAT.into(),
        schema_version: SCHEMA_VERSION,
        app_version: env!("CARGO_PKG_VERSION").into(),
        exported_at: Some(Utc::now()),
        profiles,
        data,
        households: storage::load_households()?,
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

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Copies the current profiles.json, households.json and listed profile
/// folders, raw (works even if a data.json no longer parses).
fn snapshot_current_state(current: &[Profile]) -> Result<String, StorageError> {
    let base = storage::base_dir();
    let stamp = chrono::Local::now().format("%Y-%m-%d_%H%M%S");
    let mut dest = base.join(BACKUPS_DIR).join(format!("{stamp}-avant-restauration"));
    let mut n = 2;
    while dest.exists() {
        dest = base.join(BACKUPS_DIR).join(format!("{stamp}-avant-restauration-{n}"));
        n += 1;
    }
    fs::create_dir_all(&dest)?;
    for file in ["profiles.json", "households.json"] {
        let src = base.join(file);
        if src.exists() {
            fs::copy(&src, dest.join(file))?;
        }
    }
    for p in current {
        let src = storage::profile_dir(&p.id);
        if src.is_dir() {
            copy_dir(&src, &dest.join(&p.id))?;
        }
    }
    Ok(dest.strip_prefix(&base).unwrap_or(&dest).to_string_lossy().replace('\\', "/"))
}

/// Replaces the instance's profiles, data and households with `bundle`.
/// Validates everything first; nothing is written if the file is refused.
pub fn import_bundle(mut bundle: ExportBundle) -> Result<ImportReport, StorageError> {
    validate(&bundle)?;
    for p in &mut bundle.profiles {
        p.name = storage::clean_profile_name(&p.name)?;
    }
    let _guard = storage::write_lock();

    let current = storage::load_profiles().map(|c| c.profiles).unwrap_or_default();
    let backup = snapshot_current_state(&current)?;

    // Profiles that the restored state no longer lists: out of the way, not erased.
    let keep: HashSet<&str> = bundle.profiles.iter().map(|p| p.id.as_str()).collect();
    for p in current.iter().filter(|p| !keep.contains(p.id.as_str())) {
        let src = storage::profile_dir(&p.id);
        if src.is_dir() {
            let slot = storage::new_trash_slot(&p.id);
            fs::create_dir_all(slot.parent().expect("trash slot has a parent"))?;
            fs::rename(&src, &slot)?;
        }
    }

    for p in &bundle.profiles {
        let mut data = bundle.data.remove(&p.id).unwrap_or_else(AppData::empty);
        storage::migrate_schema(&mut data)?;
        storage::save_data(&p.id, &data)?;
    }
    storage::save_households(&bundle.households)?;
    // The profile list last: until here, clients still see the previous list.
    storage::save_profiles(&storage::ProfilesConfig { profiles: bundle.profiles.clone() })?;

    Ok(ImportReport { profiles: bundle.profiles.len(), backup })
}
