//! Backend JSON : un dossier de données (`SCRAT_DATA_DIR`) avec `config.json`,
//! `profiles.json`, `households.json`, `shares.json` et `<profil>/data.json`.
//! Le format et le comportement sont ceux d'avant la frontière de stockage :
//! écriture tmp + rename, `.bak` quotidien, migration des enveloppes persistée
//! avec sa copie `.pre-envelope.bak`, corbeille `_trash/`.
//!
//! Seul module (avec les helpers de cache en bas de fichier) à toucher au
//! système de fichiers pour les données.

use super::model::{
    migrate_envelope_types, migrate_schema, validate_profile_id, AppData, Households, Profile, ProfilesConfig,
    ShareToken, ShareTokens, StorageError, WebConfig, SCHEMA_VERSION,
};
use super::store::{new_slot_in, Backend, Changes, Store, Uow};
use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use uuid::Uuid;

/// Dossier de données à partir de la valeur de `SCRAT_DATA_DIR` (lue par
/// l'appelant). Il n'y a pas de dossier par défaut : les apps sont des clients
/// HTTP. Absente ou vide → `Err` (`PathBuf::from("")` serait le dossier
/// courant du process, `/app` dans le conteneur, éphémère).
pub fn resolve_data_dir(value: Option<String>) -> Result<PathBuf, String> {
    match value {
        Some(custom) if !custom.is_empty() => Ok(PathBuf::from(custom)),
        _ => Err("SCRAT_DATA_DIR is not set: no data directory to use".to_string()),
    }
}

/// Fichiers globaux du dossier de données (hors `<profil>/data.json`).
pub const GLOBAL_FILES: [&str; 4] = ["config.json", "households.json", "profiles.json", "shares.json"];

fn lock(m: &Mutex<()>) -> MutexGuard<'_, ()> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub struct JsonStore {
    base: PathBuf,
    /// Lecture seule : aucune écriture, migrations faites en mémoire seulement.
    read_only: bool,
    /// Sérialise les écritures (charger → modifier → réécrire) : aucune mise à
    /// jour concurrente n'est perdue. Jamais pris par une lecture.
    write_lock: Mutex<()>,
    /// Sérialise la migration des enveloppes (copie + écriture) entre lectures
    /// concurrentes. Ordre de prise : write_lock puis migration_lock.
    migration_lock: Mutex<()>,
}

impl JsonStore {
    pub fn new(base: impl Into<PathBuf>) -> Self {
        JsonStore { base: base.into(), read_only: false, write_lock: Mutex::new(()), migration_lock: Mutex::new(()) }
    }

    /// Ouvre un dossier sans jamais y écrire (import vers un autre backend).
    pub fn open_read_only(base: impl Into<PathBuf>) -> Self {
        JsonStore { read_only: true, ..JsonStore::new(base) }
    }

    /// Les fichiers qui portent les données de l'instance, relatifs au
    /// dossier et triés : fichiers globaux présents, puis `<id>/data.json`
    /// des profils qui ont des données. Ni copies `.bak`, ni cache, ni
    /// corbeille. C'est ce que l'import SQLite lit et dont il prend l'empreinte.
    pub fn source_files(&self) -> Result<Vec<String>, StorageError> {
        let mut files: Vec<String> = GLOBAL_FILES
            .iter()
            .filter(|name| self.base.join(name).is_file())
            .map(|name| name.to_string())
            .collect();
        files.extend(self.data_profiles()?.into_iter().map(|id| format!("{id}/data.json")));
        files.sort();
        Ok(files)
    }

    /// Écrit la configuration (`config.json`, code d'accès).
    pub fn save_config(&self, config: &WebConfig) -> Result<(), StorageError> {
        write_json_pretty(&self.config_path(), config)
    }

    fn config_path(&self) -> PathBuf {
        self.base.join("config.json")
    }

    fn profiles_path(&self) -> PathBuf {
        self.base.join("profiles.json")
    }

    fn households_path(&self) -> PathBuf {
        self.base.join("households.json")
    }

    fn shares_path(&self) -> PathBuf {
        self.base.join("shares.json")
    }

    fn profile_dir(&self, profile: &str) -> PathBuf {
        self.base.join(profile)
    }

    fn data_path(&self, profile: &str) -> PathBuf {
        self.profile_dir(profile).join("data.json")
    }

    fn load_profiles(&self) -> Result<ProfilesConfig, StorageError> {
        let path = self.profiles_path();
        if path.exists() {
            let content = fs::read_to_string(&path)?;
            Ok(serde_json::from_str(&content)?)
        } else {
            Ok(ProfilesConfig { profiles: vec![] })
        }
    }

    /// Écrit `data.json` d'un profil : tmp + rename (jamais de fichier à moitié
    /// écrit), après une copie `.bak` de la version précédente rafraîchie au
    /// plus une fois par jour. Refuse un id dangereux et un format trop récent.
    pub fn save_data(&self, profile: &str, data: &AppData) -> Result<(), StorageError> {
        validate_profile_id(profile)?;
        if data.schema_version > SCHEMA_VERSION {
            return Err(StorageError::TooNew { found: data.schema_version, supported: SCHEMA_VERSION });
        }
        let path = self.data_path(profile);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(data)?;
        // Write to a temp file then atomically rename, so concurrent readers never
        // observe a half-written file. rename() is atomic on the same filesystem.
        let tmp = path.with_extension("json.scrat-tmp");
        fs::write(&tmp, json)?;
        // Keep a one-deep backup of the previous version before replacing it, so an
        // erroneous write (e.g. default data over real data) can be recovered.
        // Limitation: the backup refreshes at most once per calendar day (below), so a
        // bad write that is the FIRST write of a new day will overwrite the prior good
        // .bak. The primary safeguard against the 2026-05-30 incident is the data dir
        // guard; this backup is defense-in-depth, not a guarantee.
        if path.exists() {
            let bak = path.with_extension("json.bak");
            // Refresh the backup at most once per day, so a cascade of bad writes on
            // the same day cannot clobber the last good copy from before today.
            let refresh = match fs::metadata(&bak).and_then(|m| m.modified()) {
                Ok(modified) => {
                    let modified: chrono::DateTime<chrono::Local> = modified.into();
                    modified.date_naive() != chrono::Local::now().date_naive()
                }
                Err(_) => true, // no backup yet
            };
            if refresh {
                let _ = fs::copy(&path, &bak);
            }
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    /// Applique les changements d'une écriture, dans l'ordre : corbeille,
    /// données des profils, foyers, partages, liste des profils en dernier
    /// (jusque-là, les clients voient encore la liste précédente). Un profil
    /// supprimé (avec fiche) revient à sa place si la suite échoue.
    fn commit(&self, ch: Changes) -> Result<(), StorageError> {
        let mut undo: Vec<(PathBuf, PathBuf, bool)> = Vec::new();
        for t in &ch.trash {
            let source = self.profile_dir(&t.id);
            let moved = (|| -> Result<(), StorageError> {
                match &t.card {
                    Some(card) => {
                        let had_folder = source.exists();
                        if had_folder {
                            fs::create_dir_all(t.slot.parent().expect("trash slot has a parent"))?;
                            fs::rename(&source, &t.slot)?;
                        } else {
                            fs::create_dir_all(&t.slot)?;
                        }
                        undo.push((source.clone(), t.slot.clone(), had_folder));
                        fs::write(t.slot.join("profile.json"), serde_json::to_string_pretty(card)?)?;
                    }
                    None => {
                        if source.is_dir() {
                            fs::create_dir_all(t.slot.parent().expect("trash slot has a parent"))?;
                            fs::rename(&source, &t.slot)?;
                        }
                    }
                }
                Ok(())
            })();
            if let Err(e) = moved {
                undo_trash(&undo);
                return Err(e);
            }
        }
        let written = (|| -> Result<(), StorageError> {
            for (profile, data) in &ch.data {
                self.save_data(profile, data)?;
            }
            if let Some(households) = &ch.households {
                write_json_pretty(&self.households_path(), households)?;
            }
            if let Some(shares) = &ch.shares {
                write_json_pretty(&self.shares_path(), shares)?;
            }
            if let Some(profiles) = ch.profiles {
                write_json_pretty(&self.profiles_path(), &ProfilesConfig { profiles })?;
            }
            Ok(())
        })();
        if let Err(e) = written {
            undo_trash(&undo);
            return Err(e);
        }
        Ok(())
    }
}

/// Remet les profils supprimés à leur place (fiche retirée), du dernier au premier.
fn undo_trash(undo: &[(PathBuf, PathBuf, bool)]) {
    for (source, slot, had_folder) in undo.iter().rev() {
        let _ = fs::remove_file(slot.join("profile.json"));
        if *had_folder {
            let _ = fs::rename(slot, source);
        } else {
            let _ = fs::remove_dir(slot);
        }
    }
}

/// JSON indenté, écrit dans un fichier temporaire puis renommé (format des
/// fichiers de données : le retour en JSON, `--dump-json`, l'écrit aussi).
pub(crate) fn write_json_pretty<T: Serialize>(path: &Path, value: &T) -> Result<(), StorageError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(value)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, path)?;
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

impl Store for JsonStore {
    fn backend(&self) -> Backend {
        Backend::Json
    }

    fn data_dir(&self) -> &Path {
        &self.base
    }

    /// Reads config.json, creating it (with a fresh access code) on the very
    /// first start. The bool is true when it was just created — the server then
    /// prints the first-login link once.
    fn config_or_init(&self) -> Result<(WebConfig, bool), StorageError> {
        let path = self.config_path();
        if path.exists() {
            let content = fs::read_to_string(&path)?;
            Ok((serde_json::from_str(&content)?, false))
        } else if self.read_only {
            Err(StorageError::NotFound(format!("config.json absent de {}", self.base.display())))
        } else {
            let config = WebConfig { web_token: Uuid::new_v4().to_string().replace("-", ""), port: 3001 };
            write_json_pretty(&path, &config)?;
            Ok((config, true))
        }
    }

    fn config(&self) -> Result<Option<WebConfig>, StorageError> {
        let path = self.config_path();
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(serde_json::from_str(&fs::read_to_string(&path)?)?))
    }

    /// Profiles of this instance. A fresh install has none (and nothing is
    /// written here): the first profile is created by the onboarding.
    fn profiles(&self) -> Result<Vec<Profile>, StorageError> {
        Ok(self.load_profiles()?.profiles)
    }

    /// Les sous-dossiers `<id>/data.json` dont le nom est un id valide (ni
    /// `_trash`, ni `_backups`, ni `cache`, ni fichiers parasites).
    fn data_profiles(&self) -> Result<Vec<String>, StorageError> {
        let entries = match fs::read_dir(&self.base) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        let mut ids = Vec::new();
        for entry in entries {
            let entry = entry?;
            let Ok(id) = entry.file_name().into_string() else { continue };
            if validate_profile_id(&id).is_ok() && entry.path().is_dir() && self.data_path(&id).is_file() {
                ids.push(id);
            }
        }
        ids.sort();
        Ok(ids)
    }

    /// A profile exists if profiles.json lists it, or if it already has a
    /// data.json (legacy profile missing from the list). No profile is implied:
    /// a fresh install has none. Pure read.
    fn profile_exists(&self, id: &str) -> Result<bool, StorageError> {
        validate_profile_id(id)?;
        if self.data_path(id).exists() {
            return Ok(true);
        }
        Ok(self.load_profiles()?.profiles.iter().any(|p| p.id == id))
    }

    fn load_data(&self, profile: &str) -> Result<AppData, StorageError> {
        validate_profile_id(profile)?;
        let path = self.data_path(profile);
        if path.exists() {
            let content = fs::read_to_string(&path)?;

            // Cheap in-memory probe: does this file need migration at all?
            // If not, skip the lock entirely (common fast path after first migration).
            let mut probe: AppData = serde_json::from_str(&content)?;
            migrate_schema(&mut probe)?;
            if !migrate_envelope_types(&mut probe) || self.read_only {
                return Ok(probe);
            }

            // Migration is needed. Acquire the lock so that concurrent unlocked
            // readers (web server, quote loop, UI startup) cannot race:
            //   - two threads must not both see bak.exists()==false and then
            //     race to copy the file; the second would snapshot post-migration
            //     content into the backup.
            let _mig = lock(&self.migration_lock);

            // Re-read under the lock: another thread may have already migrated and
            // persisted. Re-parse from disk to get the authoritative state.
            let content = fs::read_to_string(&path)?;
            let mut data: AppData = serde_json::from_str(&content)?;
            migrate_schema(&mut data)?;
            if !migrate_envelope_types(&mut data) {
                // Another thread beat us here; file is already migrated.
                return Ok(data);
            }

            // We are the thread responsible for this migration. Attempt backup.
            // Never persist a migration without a successful backup of the
            // pre-migration file (one-shot: an existing .bak is not refreshed).
            let bak = path.with_extension("pre-envelope.bak");
            if bak.exists() || fs::copy(&path, &bak).is_ok() {
                self.save_data(profile, &data)?;
                Ok(data)
            } else {
                eprintln!(
                    "[scrat] envelope migration: backup failed for {path:?}, \
                     migration not persisted — returning unmigrated data"
                );
                // Return the pristine (unmigrated) parse. The `legacy_category` field
                // round-trips (skip_serializing_if = None), so any intermediate save
                // keeps the `category` key intact on disk. The migration will retry on
                // the next load that successfully creates the backup.
                let mut pristine: AppData = serde_json::from_str(&content)?;
                migrate_schema(&mut pristine)?;
                Ok(pristine)
            }
        } else {
            // Unknown or never-written profile: blank data, and NOTHING is written
            // on a read — not even with a read-only share link (the first mutation
            // creates the file). Over HTTP, unknown profiles are already refused
            // upstream (web_server::profile_guard → 404).
            Ok(AppData::empty())
        }
    }

    fn households(&self) -> Result<Households, StorageError> {
        let path = self.households_path();
        if path.exists() {
            let content = fs::read_to_string(&path)?;
            Ok(serde_json::from_str(&content)?)
        } else {
            Ok(Households::default())
        }
    }

    fn shares(&self) -> Result<ShareTokens, StorageError> {
        let path = self.shares_path();
        if !path.exists() {
            return Ok(ShareTokens::default());
        }
        let content = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&content)?)
    }

    fn find_share(&self, token: &str, now: DateTime<Utc>) -> Result<Option<ShareToken>, StorageError> {
        Ok(self.shares()?.find_valid(token, now).cloned())
    }

    fn write(&self, f: &mut dyn FnMut(&mut Uow<'_>) -> Result<(), StorageError>) -> Result<(), StorageError> {
        if self.read_only {
            return Err(StorageError::Invalid("Stockage ouvert en lecture seule".into()));
        }
        let _guard = lock(&self.write_lock);
        let mut uow = Uow::new(self);
        f(&mut uow)?;
        self.commit(uow.into_changes())
    }

    /// Copies the current profiles.json, households.json and listed profile
    /// folders, raw (works even if a data.json no longer parses).
    fn snapshot(&self, dest: &Path) -> Result<(), StorageError> {
        let current = self.profiles().unwrap_or_default();
        fs::create_dir_all(dest)?;
        for file in ["profiles.json", "households.json"] {
            let src = self.base.join(file);
            if src.exists() {
                fs::copy(&src, dest.join(file))?;
            }
        }
        for p in &current {
            let src = self.profile_dir(&p.id);
            if src.is_dir() {
                copy_dir(&src, &dest.join(&p.id))?;
            }
        }
        Ok(())
    }

    fn new_slot(&self, dir: &str, name: &str) -> PathBuf {
        new_slot_in(&self.base, dir, name)
    }
}

// ---------------------------------------------------------------------------
// Fichiers de cache (hors données) : JSON compact, perte tolérée.
// ---------------------------------------------------------------------------

/// Lit un cache JSON ; absent ou illisible → valeur par défaut.
pub fn read_cache_file<T: DeserializeOwned + Default>(path: &Path) -> T {
    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => T::default(),
    }
}

/// Écrit un cache JSON compact (tmp + rename), sans jamais échouer : une
/// écriture de cache ratée ne doit rien casser.
pub fn write_cache_file<T: Serialize>(path: &Path, value: &T) {
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let Ok(json) = serde_json::to_string(value) else { return };
    let tmp = path.with_extension("json.scrat-tmp");
    if fs::write(&tmp, json).is_ok() {
        let _ = fs::rename(&tmp, path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{ops, Store};
    use crate::testutil::TempDir;

    #[test]
    fn resolve_data_dir_treats_empty_as_unset() {
        // A set-but-empty SCRAT_DATA_DIR must NOT be treated as "set": it used to
        // resolve to `PathBuf::from("")` (the process cwd — `/app` in the headless
        // Docker image, ephemeral) instead of failing loudly.
        assert!(resolve_data_dir(None).is_err(), "absente → refus");
        assert!(resolve_data_dir(Some(String::new())).is_err(), "vide → refus");
        assert_eq!(resolve_data_dir(Some("/var/lib/scrat".into())).unwrap(), PathBuf::from("/var/lib/scrat"));
    }

    #[test]
    fn load_data_never_writes_and_rejects_unsafe_ids() {
        let dir = TempDir::new("json-load-no-write");
        let s = JsonStore::new(dir.path());
        let base = dir.path();
        // Profil sans fichier : données vides (premier lancement neutre) en
        // mémoire, rien sur disque.
        let data = s.load_data("zzz").unwrap();
        assert!(data.accounts.is_empty(), "aucun compte semé");
        assert!(!base.join("zzz").exists(), "une lecture ne doit pas créer de dossier");
        assert!(matches!(s.load_data("../escaped"), Err(StorageError::InvalidProfile(_))));
        assert!(!base.join("../escaped").exists());
        assert!(matches!(s.save_data("../escaped", &data), Err(StorageError::InvalidProfile(_))));
        assert!(!base.join("../escaped").exists());
    }

    #[test]
    fn profile_exists_reads_without_writing() {
        let dir = TempDir::new("json-profile-exists");
        let s = JsonStore::new(dir.path());
        let base = dir.path();
        // Sans profiles.json, aucun profil n'est implicite (premier lancement
        // neutre : pas de « regis » par défaut), et rien n'est écrit.
        assert!(!s.profile_exists("regis").unwrap());
        assert!(!s.profile_exists("zzz").unwrap());
        assert!(!base.join("profiles.json").exists());
        // Listé dans profiles.json, sans data.json : existe.
        ops::add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();
        assert!(s.profile_exists("eva").unwrap());
        assert!(!base.join("eva").exists());
        // Un dossier de données existant suffit (profil hérité absent de profiles.json).
        s.save_data("legacy", &AppData::empty()).unwrap();
        assert!(s.profile_exists("legacy").unwrap());
        assert!(matches!(s.profile_exists("../x"), Err(StorageError::InvalidProfile(_))));
    }

    #[test]
    fn read_only_store_never_writes() {
        let dir = TempDir::new("json-read-only");
        std::fs::create_dir_all(dir.path().join("eva")).unwrap();
        let legacy = r##"{"accounts":[{"id":"a1","label":"Livret A","initial_balance":1.0,"target":0.0,"color":"#fff","category":"safe"}],"entries":[],"objective_deadline":"2026-12-31"}"##;
        std::fs::write(dir.path().join("eva").join("data.json"), legacy).unwrap();
        let s = JsonStore::open_read_only(dir.path());

        // Migration faite en mémoire, jamais persistée (ni .bak).
        let data = s.load_data("eva").unwrap();
        assert_eq!(data.accounts[0].envelope_type, crate::storage::EnvelopeType::LivretA);
        assert_eq!(std::fs::read_to_string(dir.path().join("eva").join("data.json")).unwrap(), legacy);
        assert!(!dir.path().join("eva").join("data.pre-envelope.bak").exists());

        assert!(ops::set_currency(&s, "eva", "USD".into()).is_err(), "écriture refusée");
        assert!(s.config_or_init().is_err(), "pas de code d'accès créé");
        assert!(!dir.path().join("config.json").exists());
    }

    #[test]
    fn a_v1_data_file_reads_as_v2_and_is_written_as_v2_on_the_next_write() {
        let dir = TempDir::new("json-v1-to-v2");
        std::fs::create_dir_all(dir.path().join("eva")).unwrap();
        let v1 = r##"{
  "schema_version": 1,
  "accounts": [{"id": "pea", "label": "PEA", "initial_balance": 0.0, "target": 0.0, "color": "#fff",
    "envelope_type": "pea", "total_deposits": 100.0, "modified_at": "2026-01-31T10:00:00Z"}],
  "entries": [{"id": "e0", "account_id": "pea", "date": "2026-01-31", "contribution": 100.0, "balance": 100.0,
    "deductible": false, "modified_at": "2026-01-31T10:00:00Z"}],
  "property_updates": [],
  "objective_deadline": "2026-12-31"
}"##;
        let file = dir.path().join("eva").join("data.json");
        std::fs::write(&file, v1).unwrap();
        let s = JsonStore::new(dir.path());
        let data = s.load_data("eva").unwrap();
        assert_eq!(data.schema_version, SCHEMA_VERSION);
        assert!(data.operations.is_empty() && data.entries[0].operation_id.is_none());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), v1, "une lecture n'écrit rien");

        // La première écriture (ici une opération) écrit le format 2.
        let day = chrono::NaiveDate::from_ymd_opt(2026, 2, 1).unwrap();
        let deposit = crate::storage::operations::Op::Deposit { account_id: "pea".into(), date: day, amount: 50.0, deductible: false };
        let batch = crate::storage::operations::Batch { ops: vec![deposit], replaces: vec![], expected_cash: None };
        crate::storage::operations::apply_batch(&s, "eva", batch, day).unwrap();
        let written: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let original: serde_json::Value = serde_json::from_str(v1).unwrap();
        assert_eq!(written["schema_version"], SCHEMA_VERSION);
        assert_eq!(written["operations"].as_array().unwrap().len(), 1);
        assert_eq!(written["entries"][0], original["entries"][0], "saisie d'avant inchangée, sans operation_id");
        assert_eq!(written["entries"][1]["balance"], 150.0);
        assert_eq!(written["accounts"][0]["total_deposits"], 150.0);
        assert!(dir.path().join("eva").join("data.json.bak").exists(), "copie du fichier v1 avant réécriture");
    }

    #[test]
    fn a_v2_data_file_reads_as_v3_and_keeps_its_crds_when_written_as_v3() {
        let dir = TempDir::new("json-v2-to-v3");
        std::fs::create_dir_all(dir.path().join("eva")).unwrap();
        let v2 = r##"{
  "schema_version": 2,
  "accounts": [],
  "entries": [],
  "properties": [{"id": "maison", "label": "Maison", "purchase_price": 300000.0, "share": 0.5,
    "modified_at": "2026-01-31T10:00:00Z"}],
  "property_updates": [
    {"id": "u1", "property_id": "maison", "date": "2025-06-01", "estimated_value": 305000.0, "crd": -0.0,
      "modified_at": "1970-01-01T00:00:00Z"},
    {"id": "u2", "property_id": "maison", "date": "2026-06-01", "estimated_value": 310000.0, "crd": 180000.12,
      "modified_at": "1970-01-01T00:00:00Z", "operation_id": "op1"}
  ],
  "objective_deadline": "2026-12-31",
  "operations": []
}"##;
        let file = dir.path().join("eva").join("data.json");
        std::fs::write(&file, v2).unwrap();
        let s = JsonStore::new(dir.path());
        let data = s.load_data("eva").unwrap();
        assert_eq!(data.schema_version, SCHEMA_VERSION);
        assert_eq!(data.property_updates.iter().map(|u| u.crd).collect::<Vec<_>>(), [Some(-0.0), Some(180_000.12)]);
        assert!(data.loans.is_empty());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), v2, "une lecture n'écrit rien");

        ops::set_currency(&s, "eva", "EUR".into()).unwrap();
        let written: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let original: serde_json::Value = serde_json::from_str(v2).unwrap();
        assert_eq!(written["schema_version"], SCHEMA_VERSION);
        assert_eq!(written["property_updates"], original["property_updates"], "relevés et CRD inchangés");
        assert_eq!(written["loans"], serde_json::json!([]));
        assert_eq!(written["loan_adjustments"], serde_json::json!([]));
        assert_eq!(written["loan_insurance_periods"], serde_json::json!([]));
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"crd\": -0.0"), "zéro négatif écrit tel quel");
    }

    /// La prod d'après D en json (format 3) : relue au format 4 sans plan,
    /// réécrite au format 4 à la première écriture, le reste à l'identique.
    #[test]
    fn a_v3_data_file_reads_as_v4_and_is_written_as_v4_unchanged_otherwise() {
        let dir = TempDir::new("json-v3-to-v4");
        std::fs::create_dir_all(dir.path().join("eva")).unwrap();
        let v3 = r##"{
  "schema_version": 3,
  "accounts": [{"id": "pea", "label": "PEA", "initial_balance": 0.0, "target": 0.0, "color": "#000",
    "envelope_type": "pea", "modified_at": "2026-01-31T10:00:00Z"}],
  "entries": [{"id": "e1", "account_id": "pea", "date": "2026-01-01", "contribution": 100.0, "balance": 100.0,
    "modified_at": "1970-01-01T00:00:00Z", "operation_id": "op1"}],
  "objective_deadline": "2026-12-31",
  "operations": [],
  "loans": [],
  "loan_adjustments": [],
  "loan_insurance_periods": []
}"##;
        let file = dir.path().join("eva").join("data.json");
        std::fs::write(&file, v3).unwrap();
        let s = JsonStore::new(dir.path());
        let data = s.load_data("eva").unwrap();
        assert_eq!(data.schema_version, SCHEMA_VERSION);
        assert!(data.plans.is_empty() && data.plan_occurrences.is_empty());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), v3, "une lecture n'écrit rien");

        ops::set_currency(&s, "eva", "EUR".into()).unwrap();
        let written: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(written["schema_version"], SCHEMA_VERSION);
        assert_eq!(written["ticker_zones"], serde_json::json!({}));
        assert_eq!(written["seen_insights"], serde_json::json!({}));
        assert_eq!(written["plans"], serde_json::json!([]));
        assert_eq!(written["plan_occurrences"], serde_json::json!([]));
        let mut again = s.load_data("eva").unwrap();
        again.modified_at = data.modified_at;
        assert_eq!(serde_json::to_value(&again).unwrap(), serde_json::to_value(&data).unwrap(), "relu à l'identique");
        assert!(dir.path().join("eva").join("data.json.bak").exists(), "copie du fichier v3 avant réécriture");
    }

    #[test]
    fn config_is_created_once_then_reused() {
        let dir = TempDir::new("json-config-once");
        let s = JsonStore::new(dir.path());
        let (first, created) = s.config_or_init().unwrap();
        assert!(created, "1er démarrage : code d'accès généré (→ lien imprimé)");
        let (again, created_again) = s.config_or_init().unwrap();
        assert!(!created_again, "démarrages suivants : rien n'est réimprimé");
        assert_eq!(first.web_token, again.web_token);
    }

    #[test]
    fn cache_files_tolerate_absence_and_garbage() {
        let dir = TempDir::new("json-cache-file");
        let path = dir.path().join("sub").join("cache.json");
        let empty: std::collections::BTreeMap<String, f64> = read_cache_file(&path);
        assert!(empty.is_empty(), "absent → défaut");
        let value: std::collections::BTreeMap<String, f64> = [("a".to_string(), 1.5)].into_iter().collect();
        write_cache_file(&path, &value);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), r#"{"a":1.5}"#, "JSON compact");
        assert_eq!(read_cache_file::<std::collections::BTreeMap<String, f64>>(&path), value);
        std::fs::write(&path, "pas du json").unwrap();
        assert!(read_cache_file::<std::collections::BTreeMap<String, f64>>(&path).is_empty(), "illisible → défaut");
    }
}
