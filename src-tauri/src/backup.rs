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

use crate::storage::{self, write_with, AppData, Households, Profile, StorageError, Store, SCHEMA_VERSION};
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
/// `_backups/<date>-avant-restauration/`; profiles the bundle no longer lists
/// go to the trash (never erased).
pub fn import_bundle(store: &dyn Store, mut bundle: ExportBundle) -> Result<ImportReport, StorageError> {
    validate(&bundle)?;
    for p in &mut bundle.profiles {
        p.name = storage::clean_profile_name(&p.name)?;
    }
    write_with(store, |uow| {
        let current = uow.profiles().cloned().unwrap_or_default();
        let dest = store.new_slot(BACKUPS_DIR, "avant-restauration");
        store.snapshot(&dest)?;
        let backup = storage::store::relative_to(store.data_dir(), &dest);

        // Profiles that the restored state no longer lists: out of the way, not erased.
        let keep: HashSet<&str> = bundle.profiles.iter().map(|p| p.id.as_str()).collect();
        for p in current.iter().filter(|p| !keep.contains(p.id.as_str())) {
            uow.trash_profile(&p.id, None);
        }

        for p in &bundle.profiles {
            let mut data = bundle.data.remove(&p.id).unwrap_or_else(AppData::empty);
            storage::migrate_schema(&mut data)?;
            uow.put_data(&p.id, data);
        }
        uow.put_households(std::mem::take(&mut bundle.households));
        // The profile list last: until here, clients still see the previous list.
        let restored = bundle.profiles.len();
        uow.put_profiles(std::mem::take(&mut bundle.profiles));

        Ok(ImportReport { profiles: restored, backup })
    })
}
