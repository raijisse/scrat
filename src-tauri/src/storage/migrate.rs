//! Passage du dossier JSON à `scrat.db`, et retour (plan 2026-11-12 §3).
//!
//! - `Instance` : tout l'état persistant d'une instance, lu d'un store
//!   quelconque — la même forme pour l'import, la comparaison et le retour.
//! - Point de synchronisation dans `meta` : empreinte sha256 des JSON et
//!   compteur d'écritures de la base au moment où les deux étaient identiques
//!   (import, `--dump-json` dans le dossier, ou contenus comparés). Chaque
//!   mode refuse de démarrer sur des données périmées : json si la base a des
//!   écritures absentes des JSON, sqlite si les JSON ont changé depuis.
//! - Audit : saisies, lignes ou relevés qui visent un compte ou un bien
//!   absent, liens de partage d'un profil disparu, identifiants en double.
//!   La migration est refusée avec la liste ; `purge_orphans` les retire des
//!   JSON, après en avoir copié les fichiers (jamais automatiquement).
//! - `migrate` : JSON lus en lecture seule (migrations en mémoire, aucun
//!   `.bak`), import dans `scrat.db.tmp` en une transaction, relecture et
//!   comparaison agrégat par agrégat (le moindre écart = échec), contrôle
//!   d'intégrité, `meta`, fsync, renommage. Les JSON ne sont jamais modifiés.
//! - `open_for_server` : l'ouverture du serveur en mode sqlite, sans jamais
//!   importer (`--migrate-storage` seulement) ; `-wal`/`-shm` orphelins mis
//!   de côté.
//! - `dump_json` / `dump_json_in_place` : la base réécrite en dossier JSON
//!   complet (retour arrière sans perte), relu et comparé avant de rendre la
//!   main ; `restore_db` : une copie de la base remise en service.

pub use super::audit::{data_orphans, Duplicate, Orphan};
use super::audit::{data_duplicates, duplicates, render_duplicates, share_orphan};
use super::json::{write_json_pretty, JsonStore};
use super::model::{AppData, Households, Profile, ShareTokens, StorageError, WebConfig};
use super::sqlite::{
    check_copy, db_files, has_scrat_schema, open_unchanged, restrict_permissions, sync_dir, SqliteStore, DAILY_DIR, DAILY_KEEP, DB_FILE,
};
use super::store::{new_slot_in, relative_to, write_with, Store};
use crate::backup::BACKUPS_DIR;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// Base en cours d'import : renommée en `scrat.db` seulement si tout concorde.
pub const TMP_DB_FILE: &str = "scrat.db.tmp";

// ---------------------------------------------------------------------------
// Instance
// ---------------------------------------------------------------------------

/// Tout l'état persistant d'une instance (hors cache, corbeille, copies).
#[derive(Debug, Clone, Serialize)]
pub struct Instance {
    /// Code d'accès et port ; None avant le premier démarrage.
    pub config: Option<WebConfig>,
    /// Profils listés, dans leur ordre.
    pub profiles: Vec<Profile>,
    /// Données de chaque profil qui en a (listé ou « dossier seul »), au
    /// format à jour (migrations faites en mémoire), par id.
    pub data: BTreeMap<String, AppData>,
    pub households: Households,
    pub shares: ShareTokens,
}

impl Instance {
    /// Lit tout l'état d'un store, sans rien écrire.
    pub fn read(store: &dyn Store) -> Result<Self, StorageError> {
        let mut data = BTreeMap::new();
        for id in store.data_profiles()? {
            let d = store.load_data(&id).map_err(|e| match e {
                StorageError::Json(j) => StorageError::Invalid(format!("Données du profil « {id} » illisibles : {j}")),
                other => other,
            })?;
            data.insert(id, d);
        }
        Ok(Instance {
            config: store.config()?,
            profiles: store.profiles()?,
            data,
            households: store.households()?,
            shares: store.shares()?,
        })
    }

    /// Ids listés, puis ceux qui n'ont que des données, sans doublon.
    pub fn all_profile_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.profiles.iter().map(|p| p.id.clone()).collect();
        for id in self.data.keys() {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        ids
    }
}

// ---------------------------------------------------------------------------
// Comparaison
// ---------------------------------------------------------------------------

/// Un écart entre deux états.
#[derive(Debug, Clone, Serialize)]
pub struct Diff {
    /// Agrégat (`config`, `profils`, `données de eva`, `tableau de bord de eva`…).
    pub what: String,
    /// Chemin dans l'agrégat (`$.entries[3].balance`).
    pub path: String,
    pub left: String,
    pub right: String,
}

impl fmt::Display for Diff {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {} : {} ≠ {}", self.what, self.path, self.left, self.right)
    }
}

/// Écarts listés au plus par agrégat (le décompte, lui, est complet).
const MAX_DIFFS_PER_AGGREGATE: usize = 20;

fn short(v: Option<&Value>) -> String {
    match v {
        None => "(absent)".into(),
        Some(v) => {
            let s = v.to_string();
            if s.chars().count() > 120 {
                format!("{}…", s.chars().take(120).collect::<String>())
            } else {
                s
            }
        }
    }
}

/// Compare deux valeurs JSON feuille à feuille. `tolerance` : écart relatif
/// admis entre deux nombres (0 = égalité exacte) ; les nombres admis à ce
/// titre sont listés dans `tolerated`. Les objets sont comparés par clé
/// (l'ordre des clés d'un HashMap n'a pas de sens), les tableaux dans l'ordre.
pub fn diff_values(
    what: &str,
    left: &Value,
    right: &Value,
    tolerance: f64,
    out: &mut Vec<Diff>,
    tolerated: &mut Vec<String>,
) -> usize {
    fn walk(
        what: &str,
        path: &str,
        a: Option<&Value>,
        b: Option<&Value>,
        tol: f64,
        found: &mut Vec<Diff>,
        count: &mut usize,
        tolerated: &mut Vec<String>,
    ) {
        match (a, b) {
            (Some(Value::Object(x)), Some(Value::Object(y))) => {
                let keys: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
                for k in keys {
                    walk(what, &format!("{path}.{k}"), x.get(k), y.get(k), tol, found, count, tolerated);
                }
            }
            (Some(Value::Array(x)), Some(Value::Array(y))) if x.len() == y.len() => {
                for (i, (u, v)) in x.iter().zip(y).enumerate() {
                    walk(what, &format!("{path}[{i}]"), Some(u), Some(v), tol, found, count, tolerated);
                }
            }
            (Some(Value::Number(x)), Some(Value::Number(y))) if x != y => {
                let (u, v) = (x.as_f64().unwrap_or(f64::NAN), y.as_f64().unwrap_or(f64::NAN));
                let scale = u.abs().max(v.abs());
                if tol > 0.0 && (u - v).abs() <= tol * scale {
                    tolerated.push(format!("{what} {path}"));
                } else {
                    *count += 1;
                    if found.len() < MAX_DIFFS_PER_AGGREGATE {
                        found.push(Diff { what: what.into(), path: path.into(), left: short(a), right: short(b) });
                    }
                }
            }
            (a, b) if a == b => {}
            (a, b) => {
                *count += 1;
                if found.len() < MAX_DIFFS_PER_AGGREGATE {
                    let (left, right) = match (a, b) {
                        (Some(Value::Array(x)), Some(Value::Array(y))) => {
                            (format!("{} élément(s)", x.len()), format!("{} élément(s)", y.len()))
                        }
                        _ => (short(a), short(b)),
                    };
                    found.push(Diff { what: what.into(), path: path.into(), left, right });
                }
            }
        }
    }
    let mut found = Vec::new();
    let mut count = 0;
    walk(what, "$", Some(left), Some(right), tolerance, &mut found, &mut count, tolerated);
    out.extend(found);
    count
}

fn to_value<T: Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("sérialisation d'un état en mémoire")
}

/// Écarts entre deux états, agrégat par agrégat, égalité exacte (ordre des
/// tableaux, nombres, chaînes). Rend (écarts listés, nombre total d'écarts).
pub fn diff_instances(left: &Instance, right: &Instance) -> (Vec<Diff>, usize) {
    let mut out = Vec::new();
    let mut total = 0;
    let mut none = Vec::new();
    let mut cmp = |what: &str, a: Value, b: Value| {
        total += diff_values(what, &a, &b, 0.0, &mut out, &mut none);
    };
    cmp("config", to_value(&left.config), to_value(&right.config));
    cmp("profils", to_value(&left.profiles), to_value(&right.profiles));
    cmp(
        "profils avec données",
        to_value(&left.data.keys().collect::<Vec<_>>()),
        to_value(&right.data.keys().collect::<Vec<_>>()),
    );
    cmp("foyers", to_value(&left.households), to_value(&right.households));
    cmp("liens de partage", to_value(&left.shares), to_value(&right.shares));
    let ids: BTreeSet<&String> = left.data.keys().chain(right.data.keys()).collect();
    for id in ids {
        cmp(&format!("données de {id}"), to_value(&left.data.get(id)), to_value(&right.data.get(id)));
    }
    (out, total)
}

// ---------------------------------------------------------------------------
// Empreinte des fichiers JSON
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileHash {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

/// Empreinte des fichiers de données JSON (`JsonStore::source_files`) :
/// sha256 de chaque fichier, puis de la liste (chemin, empreinte).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fingerprint {
    pub digest: String,
    pub files: Vec<FileHash>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn json_fingerprint(base: &Path) -> Result<Fingerprint, StorageError> {
    let store = JsonStore::open_read_only(base);
    let mut total = Sha256::new();
    let mut files = Vec::new();
    for rel in store.source_files()? {
        let content = fs::read(base.join(&rel))?;
        let sha256 = hex(&Sha256::digest(&content));
        total.update(rel.as_bytes());
        total.update([0u8]);
        total.update(sha256.as_bytes());
        total.update([b'\n']);
        files.push(FileHash { path: rel, bytes: content.len() as u64, sha256 });
    }
    Ok(Fingerprint { digest: hex(&total.finalize()), files })
}

/// Les fichiers qui diffèrent entre deux empreintes (« modifié : eva/data.json »).
pub fn fingerprint_changes(before: &[FileHash], after: &[FileHash]) -> Vec<String> {
    let old: HashMap<&str, &FileHash> = before.iter().map(|f| (f.path.as_str(), f)).collect();
    let new: HashMap<&str, &FileHash> = after.iter().map(|f| (f.path.as_str(), f)).collect();
    let paths: BTreeSet<&str> = old.keys().chain(new.keys()).copied().collect();
    paths
        .into_iter()
        .filter_map(|p| match (old.get(p), new.get(p)) {
            (Some(a), Some(b)) if a.sha256 != b.sha256 => Some(format!("modifié : {p}")),
            (Some(_), None) => Some(format!("disparu : {p}")),
            (None, Some(_)) => Some(format!("nouveau : {p}")),
            _ => None,
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Audit : orphelins et doublons
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Serialize)]
pub struct Audit {
    pub orphans: Vec<Orphan>,
    pub duplicates: Vec<Duplicate>,
    /// Ids de profils invalides dans la liste des profils.
    pub invalid_profiles: Vec<String>,
}

impl Audit {
    pub fn is_clean(&self) -> bool {
        self.orphans.is_empty() && self.duplicates.is_empty() && self.invalid_profiles.is_empty()
    }

    /// Tableau lisible, une ligne par donnée.
    pub fn render(&self) -> String {
        let mut out = String::new();
        if !self.orphans.is_empty() {
            out.push_str(&format!("{} orphelin(s) (profil | type | id | date | montant | cible absente | détail) :\n", self.orphans.len()));
            for o in &self.orphans {
                out.push_str(&format!(
                    "  {} | {} | {} | {} | {} | {} | {}\n",
                    o.profile, o.kind, o.id, o.date, o.amount, o.missing, o.detail
                ));
            }
        }
        if !self.duplicates.is_empty() {
            out.push_str(&format!("{} identifiant(s) en double (à corriger à la main) :\n", self.duplicates.len()));
            out.push_str(&render_duplicates(&self.duplicates));
        }
        if !self.invalid_profiles.is_empty() {
            out.push_str(&format!("Ids de profils invalides dans profiles.json : {}\n", self.invalid_profiles.join(", ")));
        }
        out
    }
}

/// Les liens de partage qui visent un profil ni listé ni avec des données.
pub fn share_orphans(inst: &Instance) -> Vec<Orphan> {
    let known: HashSet<&str> =
        inst.profiles.iter().map(|p| p.id.as_str()).chain(inst.data.keys().map(String::as_str)).collect();
    inst.shares
        .tokens
        .iter()
        .filter(|s| s.profile_id.as_deref().is_some_and(|p| !known.contains(p)))
        .map(share_orphan)
        .collect()
}

/// Tout ce qu'une migration refuserait (clés étrangères, clés primaires).
pub fn audit(inst: &Instance) -> Audit {
    let mut a = Audit::default();
    for p in &inst.profiles {
        if super::model::validate_profile_id(&p.id).is_err() {
            a.invalid_profiles.push(p.id.clone());
        }
    }
    duplicates("instance", "profil", inst.profiles.iter().map(|p| p.id.as_str()), &mut a.duplicates);
    for (id, d) in &inst.data {
        a.duplicates.extend(data_duplicates(id, d));
        a.orphans.extend(data_orphans(id, d));
    }
    duplicates("instance", "foyer", inst.households.households.iter().map(|h| h.id.as_str()), &mut a.duplicates);
    duplicates("instance", "lien de partage", inst.shares.tokens.iter().map(|s| s.id.as_str()), &mut a.duplicates);
    duplicates("instance", "secret de lien", inst.shares.tokens.iter().map(|s| s.token.as_str()), &mut a.duplicates);
    a.orphans.extend(share_orphans(inst));
    a
}

// ---------------------------------------------------------------------------
// Erreurs
// ---------------------------------------------------------------------------

#[derive(Debug)]
pub enum MigrationError {
    /// Orphelins ou doublons : migration refusée, liste à trancher.
    Audit(Audit),
    /// La base relue ne redonne pas les JSON.
    Mismatch { diffs: Vec<Diff>, total: usize },
    /// Refus motivé (base existante, périmée, dossier iCloud…).
    Refused(String),
    Storage(StorageError),
}

impl From<StorageError> for MigrationError {
    fn from(e: StorageError) -> Self {
        MigrationError::Storage(e)
    }
}

impl From<std::io::Error> for MigrationError {
    fn from(e: std::io::Error) -> Self {
        MigrationError::Storage(e.into())
    }
}

impl fmt::Display for MigrationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MigrationError::Audit(a) => write!(
                f,
                "migration refusée : données orphelines ou en double dans les JSON (rien n'a été écrit).\n{}\
                 Aperçu et purge (avec copie des JSON) : scrat-server --purge-orphans [--apply]",
                a.render()
            ),
            MigrationError::Mismatch { diffs, total } => {
                writeln!(f, "migration refusée : la base relue diffère des JSON ({total} écart(s)) :")?;
                for d in diffs {
                    writeln!(f, "  {d}")?;
                }
                Ok(())
            }
            MigrationError::Refused(msg) => write!(f, "{msg}"),
            MigrationError::Storage(e) => write!(f, "{e}"),
        }
    }
}

// ---------------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------------

/// Refuse un dossier de données sous iCloud Drive : la synchronisation de
/// fichiers corrompt une base SQLite ouverte (WAL).
pub fn refuse_icloud(base: &Path) -> Result<(), MigrationError> {
    let resolved = base.canonicalize().unwrap_or_else(|_| base.to_path_buf());
    let s = resolved.to_string_lossy();
    if s.contains("/Library/Mobile Documents/") || s.contains("com~apple~CloudDocs") {
        return Err(MigrationError::Refused(format!(
            "mode sqlite refusé : {} est sous iCloud Drive (la synchronisation corromprait la base)",
            base.display()
        )));
    }
    Ok(())
}

/// Ce qu'une migration a importé.
#[derive(Debug, Clone, Serialize)]
pub struct MigrationReport {
    pub db: PathBuf,
    pub fingerprint: String,
    pub files: Vec<FileHash>,
    pub profiles: Vec<ProfileCount>,
    pub households: usize,
    pub shares: usize,
    pub seconds: f64,
    /// `scrat.db-wal`/`-shm` trouvés sans base, mis de côté avant l'import.
    pub orphan_wal: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProfileCount {
    pub id: String,
    pub listed: bool,
    pub accounts: usize,
    pub entries: usize,
    pub positions: usize,
    pub properties: usize,
    pub property_updates: usize,
}

impl MigrationReport {
    pub fn render(&self) -> String {
        let mut out = format!(
            "Import JSON → SQLite : {} ({} fichier(s) JSON, empreinte {}), {:.2} s\n",
            self.db.display(),
            self.files.len(),
            &self.fingerprint[..16.min(self.fingerprint.len())],
            self.seconds
        );
        if let Some(slot) = &self.orphan_wal {
            out.push_str(&format!("  journal WAL sans base mis de côté avant l'import : {}\n", slot.display()));
        }
        for p in &self.profiles {
            out.push_str(&format!(
                "  {}{} : {} compte(s), {} saisie(s), {} ligne(s), {} bien(s), {} relevé(s)\n",
                p.id,
                if p.listed { "" } else { " (dossier seul)" },
                p.accounts,
                p.entries,
                p.positions,
                p.properties,
                p.property_updates
            ));
        }
        out.push_str(&format!("  {} foyer(s), {} lien(s) de partage\n", self.households, self.shares));
        out
    }
}

/// Clés de `meta` qui relient la base aux JSON du dossier.
pub const META_IMPORTED_AT: &str = "json_imported_at";
pub const META_FINGERPRINT: &str = "json_fingerprint";
pub const META_FILES: &str = "json_files";
/// Dernière synchronisation base ↔ JSON (import, `--dump-json` dans le
/// dossier de données, ou contenus constatés identiques) ; avec
/// `json_fingerprint` et `json_files`, l'empreinte des JSON à cet instant.
pub const META_SYNCED_AT: &str = "json_synced_at";
/// Compteur d'écritures de la base (`meta.writes`) à cette synchronisation.
pub const META_SYNCED_WRITES: &str = "json_synced_writes";

fn now_text() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn remove_db_files(db: &Path) {
    for f in db_files(db) {
        let _ = fs::remove_file(f);
    }
}

/// Le dossier contient-il des données JSON à importer ?
pub fn has_json_source(base: &Path) -> Result<bool, StorageError> {
    Ok(!JsonStore::open_read_only(base).source_files()?.is_empty())
}

/// Met de côté (`_backups/<date>-wal-orphelin/`) un `scrat.db-wal` ou
/// `scrat.db-shm` présent sans `scrat.db` : SQLite rejouerait ses pages dans
/// la prochaine base créée ou renommée sous ce nom.
pub fn set_orphan_wal_aside(base: &Path) -> Result<Option<PathBuf>, MigrationError> {
    let [db, wal, shm] = db_files(&base.join(DB_FILE));
    if db.exists() || !(wal.exists() || shm.exists()) {
        return Ok(None);
    }
    let slot = new_slot_in(base, BACKUPS_DIR, "wal-orphelin");
    fs::create_dir_all(&slot)?;
    for f in [wal, shm].iter().filter(|f| f.exists()) {
        fs::rename(f, slot.join(f.file_name().expect("fichier de base")))?;
    }
    sync_dir(&slot);
    sync_dir(base);
    Ok(Some(slot))
}

/// Ce qui montre qu'une base a déjà existé dans ce dossier : copies
/// quotidiennes, copie hors site, copies `_backups/*.db` ou
/// `_backups/<…>/scrat.db`, journaux WAL orphelins mis de côté.
pub fn previous_base_traces(base: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let daily = fs::read_dir(base.join(DAILY_DIR))
        .map(|r| {
            r.flatten()
                .filter(|e| {
                    let n = e.file_name().to_string_lossy().to_string();
                    n.starts_with("scrat-") && n.ends_with(".db")
                })
                .count()
        })
        .unwrap_or(0);
    if daily > 0 {
        out.push(format!("{DAILY_DIR}/ : {daily} copie(s) quotidienne(s)"));
    }
    let mut others: Vec<String> = fs::read_dir(base.join(BACKUPS_DIR))
        .map(|r| {
            r.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                    if p.is_dir() {
                        name != "daily" && (p.join(DB_FILE).is_file() || name.ends_with("-wal-orphelin"))
                    } else {
                        name.ends_with(".db")
                    }
                })
                .map(|p| {
                    let rel = relative_to(base, &p);
                    if p.is_dir() && p.join(DB_FILE).is_file() {
                        format!("{rel}/{DB_FILE}")
                    } else {
                        rel
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    others.sort();
    out.extend(others);
    out
}

/// Refus d'un démarrage en sqlite sans `scrat.db` quand le dossier n'est pas
/// neuf : JSON présents (jamais importés automatiquement : ils peuvent être
/// figés depuis une bascule) ou traces d'une base précédente.
fn refuse_missing_db(base: &Path, orphan_wal: Option<&Path>) -> Result<(), MigrationError> {
    let json = has_json_source(base)?;
    let traces = previous_base_traces(base);
    if !json && traces.is_empty() {
        return Ok(());
    }
    let mut msg = String::from(
        "scrat.db est absente : démarrage en sqlite refusé (aucune base n'est créée ni importée automatiquement).\n",
    );
    if let Some(slot) = orphan_wal {
        msg.push_str(&format!("Journal WAL sans base mis de côté : {}.\n", relative_to(base, slot)));
    }
    if !traces.is_empty() {
        msg.push_str(&format!(
            "Une base a déjà existé dans ce dossier ({}). La restaurer, serveur arrêté : \
             scrat-server --restore-db <copie> (copie quotidienne {DAILY_DIR}/scrat-AAAA-MM-JJ.db, \
             ou {BACKUPS_DIR}/offsite/{DB_FILE} récupérée du stockage hors site).\n",
            traces.join(", ")
        ));
        if json {
            msg.push_str(
                "Les JSON du dossier peuvent dater d'avant la bascule (figés, donc périmés) : \
                 --migrate-storage (première bascule) ne les importe ici qu'avec --force.",
            );
        } else {
            msg.push_str(&format!("Pour repartir sciemment d'une base vide : sortir {BACKUPS_DIR}/ du dossier de données."));
        }
    } else {
        msg.push_str(&format!(
            "Des JSON sont présents :\n\
             - première bascule : serveur arrêté, scrat-server --migrate-storage, puis redémarrer ;\n\
             - base perdue : scrat-server --restore-db <copie> ({BACKUPS_DIR}/offsite/{DB_FILE} récupérée du \
             stockage hors site, ou une copie quotidienne) ;\n\
             - sinon : SCRAT_STORAGE=json."
        ));
    }
    Err(MigrationError::Refused(msg))
}

/// Importe le dossier JSON `base` dans `base/scrat.db` (qui ne doit pas
/// exister). Les JSON ne sont jamais modifiés. Un `-wal`/`-shm` orphelin est
/// d'abord mis de côté (il serait rejoué dans la nouvelle base).
pub fn migrate(base: &Path) -> Result<MigrationReport, MigrationError> {
    let start = Instant::now();
    refuse_icloud(base)?;
    let db = base.join(DB_FILE);
    if db.exists() {
        return Err(MigrationError::Refused(format!("{} existe déjà : rien à importer", db.display())));
    }
    let before = json_fingerprint(base)?;
    if before.files.is_empty() {
        return Err(MigrationError::Refused(format!("aucun fichier de données JSON dans {}", base.display())));
    }
    let source = JsonStore::open_read_only(base);
    let inst = Instance::read(&source)?;
    let found = audit(&inst);
    if !found.is_clean() {
        return Err(MigrationError::Audit(found));
    }
    let orphan_wal = set_orphan_wal_aside(base)?;

    let tmp = base.join(TMP_DB_FILE);
    remove_db_files(&tmp); // reste d'une migration interrompue
    let imported = (|| -> Result<(), MigrationError> {
        let store = SqliteStore::open_file(base, &tmp)?;
        store.import_instance(&inst)?;
        let back = Instance::read(&store)?;
        let (diffs, total) = diff_instances(&inst, &back);
        if total > 0 {
            return Err(MigrationError::Mismatch { diffs, total });
        }
        store.integrity_check()?;
        let after = json_fingerprint(base)?;
        if after != before {
            return Err(MigrationError::Refused(format!(
                "les JSON ont changé pendant l'import ({}) : serveur arrêté ? Relancer la migration.",
                fingerprint_changes(&before.files, &after.files).join(", ")
            )));
        }
        let at = now_text();
        store.set_meta(&[
            (META_IMPORTED_AT, at.clone()),
            (META_FINGERPRINT, before.digest.clone()),
            (META_FILES, serde_json::to_string(&before.files).map_err(StorageError::from)?),
            (META_SYNCED_AT, at),
            (META_SYNCED_WRITES, store.writes()?.0.to_string()),
            ("imported_by_version", env!("CARGO_PKG_VERSION").to_string()),
        ])?;
        drop(store); // reporte le WAL dans la base et efface -wal et -shm
        let [_, wal, shm] = db_files(&tmp);
        if wal.exists() || shm.exists() {
            return Err(MigrationError::Refused(format!("{} encore ouverte ailleurs : import abandonné", tmp.display())));
        }
        restrict_permissions(&tmp)?;
        fs::File::open(&tmp)?.sync_all()?;
        Ok(())
    })();
    if let Err(e) = imported {
        remove_db_files(&tmp);
        return Err(e);
    }
    // Un journal apparu pendant l'import serait rejoué dans la base renommée.
    let late_wal = set_orphan_wal_aside(base)?;
    fs::rename(&tmp, &db)?;
    sync_dir(base);

    Ok(MigrationReport {
        db,
        fingerprint: before.digest,
        files: before.files,
        profiles: inst
            .all_profile_ids()
            .into_iter()
            .map(|id| {
                let d = inst.data.get(&id);
                ProfileCount {
                    listed: inst.profiles.iter().any(|p| p.id == id),
                    accounts: d.map_or(0, |d| d.accounts.len()),
                    entries: d.map_or(0, |d| d.entries.len()),
                    positions: d.map_or(0, |d| d.positions.len()),
                    properties: d.map_or(0, |d| d.properties.len()),
                    property_updates: d.map_or(0, |d| d.property_updates.len()),
                    id,
                }
            })
            .collect(),
        households: inst.households.households.len(),
        shares: inst.shares.tokens.len(),
        seconds: start.elapsed().as_secs_f64(),
        orphan_wal: orphan_wal.or(late_wal),
    })
}

/// Écritures de la base, au total et depuis sa synchronisation avec les JSON.
#[derive(Debug, Clone, PartialEq)]
pub struct DbWrites {
    pub total: u64,
    pub since_sync: u64,
    pub last_write_at: Option<String>,
}

impl DbWrites {
    fn describe(&self) -> String {
        format!(
            "{} écriture(s){}",
            self.since_sync,
            self.last_write_at.as_deref().map(|at| format!(" (dernière le {at})")).unwrap_or_default()
        )
    }
}

/// État d'une base existante face aux JSON du dossier, d'après `meta`
/// (empreinte et compteur d'écritures à la dernière synchronisation).
#[derive(Debug, Clone, PartialEq)]
pub enum DbState {
    /// JSON inchangés depuis la synchronisation (la base a pu écrire depuis).
    UpToDate { synced_at: String, writes: DbWrites },
    /// JSON modifiés depuis la synchronisation (liste des fichiers).
    Stale { synced_at: String, changes: Vec<String>, writes: DbWrites },
    /// Créée en mode sqlite, sans JSON à côté (installation neuve).
    Native { writes: DbWrites },
    /// Jamais synchronisée avec les JSON présents.
    Unrelated { writes: DbWrites },
}

/// Compare la base `base/scrat.db` (qui doit exister) aux JSON du dossier.
pub fn db_state(base: &Path) -> Result<DbState, MigrationError> {
    db_state_of(&SqliteStore::open(base)?, base)
}

/// `db_state` sur une base déjà ouverte (ou sa copie, voir `open_unchanged`).
fn db_state_of(store: &SqliteStore, base: &Path) -> Result<DbState, MigrationError> {
    let synced_at = match store.meta(META_SYNCED_AT)? {
        Some(at) => Some(at),
        None => store.meta(META_IMPORTED_AT)?,
    };
    let stored_digest = store.meta(META_FINGERPRINT)?;
    let stored_files: Vec<FileHash> = match store.meta(META_FILES)? {
        Some(s) => serde_json::from_str(&s).map_err(StorageError::from)?,
        None => Vec::new(),
    };
    let at_sync: u64 = store.meta(META_SYNCED_WRITES)?.and_then(|v| v.parse().ok()).unwrap_or(0);
    let (total, last_write_at) = store.writes()?;
    let writes = DbWrites { total, since_sync: total.saturating_sub(at_sync), last_write_at };
    let current = json_fingerprint(base)?;
    Ok(match stored_digest {
        Some(d) if d == current.digest => DbState::UpToDate { synced_at: synced_at.unwrap_or_default(), writes },
        Some(_) => {
            let mut changes = fingerprint_changes(&stored_files, &current.files);
            if changes.is_empty() {
                changes.push("empreinte différente".into());
            }
            DbState::Stale { synced_at: synced_at.unwrap_or_default(), changes, writes }
        }
        None if current.files.is_empty() => DbState::Native { writes },
        None => DbState::Unrelated { writes },
    })
}

/// Qui, de la base ou des JSON, a des données que l'autre n'a pas.
#[derive(Debug, Clone, PartialEq)]
pub enum SyncState {
    /// Identiques : rien écrit d'un côté ni de l'autre depuis la
    /// synchronisation, ou contenus comparés à l'instant (`resynced` : le
    /// nouveau point de synchronisation est enregistré).
    InSync { resynced: bool },
    /// JSON inchangés, la base a écrit depuis (marche normale en sqlite).
    DbAhead { writes: DbWrites },
    /// JSON modifiés, la base n'a rien écrit depuis : réimport sans perte.
    JsonAhead { synced_at: Option<String>, changes: Vec<String> },
    /// Les deux ont changé.
    Diverged { synced_at: Option<String>, changes: Vec<String>, writes: DbWrites, diffs: usize },
    /// Base créée en mode sqlite, sans JSON.
    Native { writes: DbWrites },
}

/// Enregistre que les JSON (empreinte `fp`) et la base sont identiques, si
/// la base n'a pas écrit depuis qu'on a compté `writes` écritures.
fn record_sync(store: &SqliteStore, fp: &Fingerprint, writes: u64) -> Result<bool, MigrationError> {
    Ok(store.set_meta_if_writes(
        Some(writes),
        &[
            (META_FINGERPRINT, fp.digest.clone()),
            (META_FILES, serde_json::to_string(&fp.files).map_err(StorageError::from)?),
            (META_SYNCED_AT, now_text()),
            (META_SYNCED_WRITES, writes.to_string()),
        ],
    )?)
}

/// La base `base/scrat.db` (qui doit exister) face aux JSON. Quand un côté
/// a changé depuis la synchronisation, les contenus sont comparés (données
/// exactes) : identiques, le nouveau point est enregistré. `compare_db_writes`
/// : comparer aussi quand seule la base a écrit (retour en json, où une
/// saisie de test supprimée aussitôt ne doit pas bloquer).
pub fn sync_state(base: &Path, compare_db_writes: bool) -> Result<SyncState, MigrationError> {
    sync_state_of(&SqliteStore::open(base)?, base, compare_db_writes, true)
}

/// `sync_state` sur une base déjà ouverte. `record` : enregistrer le nouveau
/// point de synchronisation (jamais sur une copie).
fn sync_state_of(
    store: &SqliteStore,
    base: &Path,
    compare_db_writes: bool,
    record: bool,
) -> Result<SyncState, MigrationError> {
    let (synced_at, changes, writes) = match db_state_of(store, base)? {
        DbState::Native { writes } => return Ok(SyncState::Native { writes }),
        DbState::UpToDate { writes, .. } if writes.since_sync == 0 => return Ok(SyncState::InSync { resynced: false }),
        DbState::UpToDate { writes, .. } if !compare_db_writes => return Ok(SyncState::DbAhead { writes }),
        DbState::UpToDate { synced_at, writes } => (Some(synced_at), Vec::new(), writes),
        DbState::Stale { synced_at, changes, writes } => (Some(synced_at), changes, writes),
        DbState::Unrelated { writes } => (None, vec!["aucune synchronisation enregistrée avec ces JSON".into()], writes),
    };
    let before = json_fingerprint(base)?;
    let total = store.writes()?.0;
    let json = Instance::read(&JsonStore::open_read_only(base))?;
    let (_, diffs) = diff_instances(&json, &Instance::read(store)?);
    if diffs == 0 && json_fingerprint(base)? == before {
        if !record {
            return Ok(SyncState::InSync { resynced: false });
        }
        if record_sync(store, &before, total)? {
            return Ok(SyncState::InSync { resynced: true });
        }
    }
    Ok(if changes.is_empty() {
        SyncState::DbAhead { writes }
    } else if writes.since_sync == 0 {
        SyncState::JsonAhead { synced_at, changes }
    } else {
        SyncState::Diverged { synced_at, changes, writes, diffs }
    })
}

fn since(synced_at: &Option<String>) -> String {
    synced_at.as_deref().map(|at| format!("depuis leur synchronisation ({at})")).unwrap_or_else(|| "sans synchronisation enregistrée".into())
}

/// JSON modifiés, base sans écriture propre : les JSON ont tout.
fn json_ahead_refusal(synced_at: &Option<String>, changes: &[String]) -> String {
    format!(
        "scrat.db n'a reçu aucune écriture {}, mais les JSON ont changé : {}.\n\
         Pour servir ces JSON en sqlite, les réimporter, serveur arrêté : scrat-server --migrate-storage --reimport \
         (la base actuelle part dans _backups/). Ou repasser en SCRAT_STORAGE=json.",
        since(synced_at),
        changes.join(", ")
    )
}

/// Base et JSON ont chacun des données que l'autre n'a pas.
fn diverged_refusal(base: &Path, synced_at: &Option<String>, changes: &[String], writes: &DbWrites, diffs: usize) -> String {
    format!(
        "scrat.db et les JSON ont divergé {} : la base a reçu {} et les JSON ont changé ({}) — {diffs} écart(s). \
         Démarrage refusé : rien n'est écarté automatiquement.\n\
         - Voir les écarts : scrat-server --verify-storage --against-db.\n\
         - Garder la base (cas courant : JSON touchés par erreur) : serveur arrêté, scrat-server --dump-json {} \
         (réécrit les JSON depuis la base ; ceux d'avant partent dans _backups/), puis redémarrer.\n\
         - Garder les JSON : scrat-server --migrate-storage --reimport --force (la base part dans _backups/ ; \
         ses écritures ne sont plus servies).",
        since(synced_at),
        writes.describe(),
        changes.join(", "),
        base.display()
    )
}

/// Le démarrage en mode json face à une `scrat.db` présente : la note du
/// journal, ou le refus si la base a des écritures que les JSON n'ont pas.
pub fn check_json_mode(base: &Path) -> Result<String, MigrationError> {
    let ignored = "scrat.db présent, ignoré en mode json";
    if !has_scrat_schema(&base.join(DB_FILE))? {
        return Ok(format!("{ignored} (aucune donnée Scrat dedans)."));
    }
    // Une base d'un format plus ancien reste telle quelle : l'image d'avant
    // doit pouvoir la relire (retour arrière).
    let view = open_unchanged(base)?;
    let writes = match sync_state_of(&view.store, base, true, view.is_live())? {
        SyncState::InSync { resynced } => {
            return Ok(format!(
                "{ignored} : la base n'a aucune écriture que les JSON n'aient pas{}.",
                if resynced { " (contenus comparés, identiques)" } else { "" }
            ))
        }
        SyncState::JsonAhead { .. } => {
            return Ok(format!(
                "{ignored} : les JSON ont changé depuis, la base n'a rien en propre \
                 (rebasculer en sqlite : --migrate-storage --reimport)."
            ))
        }
        SyncState::Native { writes } if writes.total == 0 => return Ok(format!("{ignored} (base vide).")),
        SyncState::DbAhead { writes } | SyncState::Native { writes } | SyncState::Diverged { writes, .. } => writes,
    };
    Err(MigrationError::Refused(format!(
        "mode json refusé : scrat.db a reçu {} que les JSON du dossier n'ont pas ; démarrer en json servirait des \
         données périmées.\n\
         - Rester en sqlite : SCRAT_STORAGE=sqlite.\n\
         - Revenir en json sans perte, serveur arrêté : scrat-server --dump-json {} (réécrit les JSON depuis la \
         base ; ceux d'avant partent dans _backups/), puis redémarrer en json.\n\
         - Démarrer quand même sur ces JSON : SCRAT_JSON_IGNORE_DB=1.",
        writes.describe(),
        base.display()
    )))
}

/// Refuse si `scrat.db` est ouverte ailleurs (serveur en marche) : la
/// dernière connexion fermée replie le WAL et efface `-wal` et `-shm` ; s'ils
/// restent après la nôtre, un autre processus tient la base.
pub fn ensure_closed(base: &Path) -> Result<(), MigrationError> {
    let db = base.join(DB_FILE);
    if !db.exists() {
        return Ok(());
    }
    drop(SqliteStore::open(base)?);
    let [_, wal, shm] = db_files(&db);
    if wal.exists() || shm.exists() {
        return Err(MigrationError::Refused(
            "scrat.db est ouverte par un autre processus (serveur en marche ?) : l'arrêter d'abord \
             (docker compose stop scrat)."
                .into(),
        ));
    }
    Ok(())
}

/// Met la base de côté (`_backups/<date>-<label>/scrat.db*`), connexions fermées.
pub fn set_db_aside(base: &Path, label: &str) -> Result<PathBuf, MigrationError> {
    let slot = new_slot_in(base, BACKUPS_DIR, label);
    fs::create_dir_all(&slot)?;
    for f in db_files(&base.join(DB_FILE)) {
        if f.exists() {
            fs::rename(&f, slot.join(f.file_name().expect("fichier de base")))?;
        }
    }
    sync_dir(&slot);
    sync_dir(base);
    Ok(slot)
}

/// Ce que `--migrate-storage` a fait.
#[derive(Debug)]
pub enum MigrateOutcome {
    /// Base déjà importée et à jour (ou identique aux JSON) : le pourquoi.
    NothingToDo(String),
    /// JSON importés (`set_aside` : ancienne base mise de côté, `--reimport`).
    Migrated { report: MigrationReport, set_aside: Option<PathBuf> },
}

/// `--migrate-storage [--reimport [--force]]`, serveur arrêté. Sans base :
/// import (refusé sans `force` si une base a déjà existé ici : les JSON sont
/// alors figés, périmés). Avec base : rien à faire si elle est à jour ;
/// `reimport` la met de côté et réimporte les JSON, refusé sans `force` si
/// elle a des écritures que les JSON n'ont pas.
pub fn migrate_storage(base: &Path, reimport: bool, force: bool) -> Result<MigrateOutcome, MigrationError> {
    refuse_icloud(base)?;
    if !base.join(DB_FILE).exists() {
        let traces = previous_base_traces(base);
        if !traces.is_empty() && !force {
            return Err(MigrationError::Refused(format!(
                "une base a déjà existé dans ce dossier ({}) : les JSON peuvent dater d'avant la bascule (figés, \
                 donc périmés). Restaurer la base : scrat-server --restore-db <copie>. Importer ces JSON (s'ils sont \
                 sciemment les plus récents) : --migrate-storage --force.",
                traces.join(", ")
            )));
        }
        return Ok(MigrateOutcome::Migrated { report: migrate(base)?, set_aside: None });
    }
    ensure_closed(base)?;
    let state = sync_state(base, reimport)?;
    if !reimport {
        return match state {
            SyncState::InSync { .. } => Ok(MigrateOutcome::NothingToDo("scrat.db déjà importée, JSON inchangés".into())),
            SyncState::DbAhead { writes } => Ok(MigrateOutcome::NothingToDo(format!(
                "scrat.db déjà importée, JSON inchangés ; la base a reçu {} depuis",
                writes.describe()
            ))),
            SyncState::Native { .. } => {
                Err(MigrationError::Refused("scrat.db a été créée en mode sqlite, sans JSON à importer : rien à migrer".into()))
            }
            SyncState::JsonAhead { synced_at, changes } => Err(MigrationError::Refused(json_ahead_refusal(&synced_at, &changes))),
            SyncState::Diverged { synced_at, changes, writes, diffs } => {
                Err(MigrationError::Refused(diverged_refusal(base, &synced_at, &changes, &writes, diffs)))
            }
        };
    }
    let own_writes = match &state {
        SyncState::InSync { .. } => {
            return Ok(MigrateOutcome::NothingToDo("scrat.db et les JSON sont identiques : rien à réimporter".into()))
        }
        SyncState::JsonAhead { .. } => None,
        SyncState::Native { writes } if writes.total == 0 => None,
        SyncState::DbAhead { writes } | SyncState::Native { writes } | SyncState::Diverged { writes, .. } => Some(writes.clone()),
    };
    if let Some(writes) = own_writes.filter(|_| !force) {
        return Err(MigrationError::Refused(format!(
            "réimport refusé : scrat.db a reçu {} que les JSON n'ont pas, et le réimport ne les servirait plus. \
             Les garder : scrat-server --dump-json {} (réécrit les JSON depuis la base). Réimporter quand même \
             (la base part dans _backups/) : --migrate-storage --reimport --force.",
            writes.describe(),
            base.display()
        )));
    }
    let slot = set_db_aside(base, "avant-reimport")?;
    match migrate(base) {
        Ok(report) => Ok(MigrateOutcome::Migrated { report, set_aside: Some(slot) }),
        Err(e) => {
            // Rien d'importé : la base revient à sa place.
            for f in db_files(&slot.join(DB_FILE)) {
                if f.exists() && !base.join(f.file_name().expect("fichier de base")).exists() {
                    let _ = fs::rename(&f, base.join(f.file_name().expect("fichier de base")));
                }
            }
            Err(e)
        }
    }
}

/// Ce que le démarrage en mode sqlite a fait.
#[derive(Debug)]
pub enum Opening {
    /// Base existante, à jour face aux JSON (ou native).
    Existing,
    /// Base et JSON comparés, identiques : nouveau point de synchronisation.
    Resynced,
    /// Base neuve : dossier sans JSON ni trace d'une base précédente.
    Fresh,
}

/// Ouvre la base du serveur en mode sqlite. Jamais d'import au démarrage
/// (seulement `--migrate-storage`) : sans `scrat.db`, une base vide n'est
/// créée que dans un dossier neuf. Refuse une base dont les JSON ont changé
/// depuis la synchronisation (JSON en avance, ou divergence). Copies
/// quotidiennes actives, droits 600.
pub fn open_for_server(base: &Path) -> Result<(SqliteStore, Opening), MigrationError> {
    refuse_icloud(base)?;
    let db = base.join(DB_FILE);
    let opening = if db.exists() {
        match sync_state(base, false)? {
            SyncState::InSync { resynced: false } | SyncState::DbAhead { .. } | SyncState::Native { .. } => Opening::Existing,
            SyncState::InSync { resynced: true } => Opening::Resynced,
            SyncState::JsonAhead { synced_at, changes } => {
                return Err(MigrationError::Refused(json_ahead_refusal(&synced_at, &changes)))
            }
            SyncState::Diverged { synced_at, changes, writes, diffs } => {
                return Err(MigrationError::Refused(diverged_refusal(base, &synced_at, &changes, &writes, diffs)))
            }
        }
    } else {
        let orphan_wal = set_orphan_wal_aside(base)?;
        refuse_missing_db(base, orphan_wal.as_deref())?;
        Opening::Fresh
    };
    let store = SqliteStore::open(base)?.with_daily_copies(DAILY_KEEP);
    // La base et son journal WAL (une base neuve vient d'être créée avec
    // les droits par défaut ; SQLite crée ensuite -wal et -shm comme la base).
    for f in db_files(&db).iter().filter(|f| f.exists()) {
        restrict_permissions(f)?;
    }
    if let Err(e) = store.daily_copy_if_due() {
        eprintln!("[scrat] copie quotidienne de la base impossible : {e}");
    }
    Ok((store, opening))
}

// ---------------------------------------------------------------------------
// Restauration d'une copie de la base
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct RestoreDbReport {
    /// Résumé du contrôle de la copie (`check_copy`).
    pub summary: String,
    /// Trio `scrat.db`, `-wal`, `-shm` d'avant, mis de côté.
    pub set_aside: Option<PathBuf>,
    /// La base restaurée face aux JSON : démarrera-t-elle en sqlite ?
    pub next: Result<(), String>,
}

/// `--restore-db <copie>`, serveur arrêté : contrôle la copie (intégrité,
/// clés étrangères, version), met de côté le trio actuel (`scrat.db`, `-wal`,
/// `-shm` : jamais l'un sans les autres) dans `_backups/<date>-avant-restore-db/`,
/// puis copie, fsync, droits 600 et renommage en `scrat.db`.
pub fn restore_db(base: &Path, copy: &Path) -> Result<RestoreDbReport, MigrationError> {
    refuse_icloud(base)?;
    let db = base.join(DB_FILE);
    if !copy.is_file() {
        return Err(MigrationError::Refused(format!("{} introuvable", copy.display())));
    }
    if db.exists() && copy.canonicalize()? == db.canonicalize()? {
        return Err(MigrationError::Refused(format!("{} est la base en service", copy.display())));
    }
    let [_, copy_wal, _] = db_files(copy);
    if copy_wal.exists() {
        return Err(MigrationError::Refused(format!(
            "{} a un journal {} à côté : sans lui la copie est incomplète. Copier plutôt avec --backup-db.",
            copy.display(),
            copy_wal.display()
        )));
    }
    let summary = check_copy(copy).map_err(|e| MigrationError::Refused(format!("copie refusée ({}) : {e}", copy.display())))?;
    ensure_closed(base)?;

    // Version et schéma vérifiés sur une copie voisine, avant de toucher à la base en service.
    // Sous `scrat.db.tmp*` : exclu de rclone par backup.sh.
    let tmp = base.join(format!("{TMP_DB_FILE}-restore"));
    remove_db_files(&tmp);
    let staged = (|| -> Result<(), MigrationError> {
        fs::copy(copy, &tmp)?;
        let store = SqliteStore::open_file(base, &tmp)?;
        store.integrity_check()?;
        drop(store);
        let [_, wal, shm] = db_files(&tmp);
        if wal.exists() || shm.exists() {
            return Err(MigrationError::Refused(format!("{} encore ouverte ailleurs", tmp.display())));
        }
        restrict_permissions(&tmp)?;
        fs::File::open(&tmp)?.sync_all()?;
        Ok(())
    })();
    if let Err(e) = staged {
        remove_db_files(&tmp);
        return Err(e);
    }
    let set_aside = if db_files(&db).iter().any(|f| f.exists()) { Some(set_db_aside(base, "avant-restore-db")?) } else { None };
    fs::rename(&tmp, &db)?;
    sync_dir(base);
    let next = match sync_state(base, false) {
        Ok(SyncState::JsonAhead { synced_at, changes }) => Err(json_ahead_refusal(&synced_at, &changes)),
        Ok(SyncState::Diverged { synced_at, changes, writes, diffs }) => {
            Err(diverged_refusal(base, &synced_at, &changes, &writes, diffs))
        }
        Ok(_) => Ok(()),
        Err(e) => Err(e.to_string()),
    };
    Ok(RestoreDbReport { summary, set_aside, next })
}

// ---------------------------------------------------------------------------
// Retour arrière : la base en dossier JSON
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct DumpReport {
    pub dest: PathBuf,
    pub files: Vec<String>,
    /// Dump dans le dossier de données : les JSON d'avant, mis de côté.
    pub set_aside: Option<PathBuf>,
}

/// Écrit `inst` en dossier JSON complet dans `dest`, le relit et le compare.
fn write_json_tree(inst: &Instance, dest: &Path) -> Result<(), MigrationError> {
    fs::create_dir_all(dest)?;
    let out = JsonStore::new(dest);
    if let Some(config) = &inst.config {
        out.save_config(config)?;
        restrict_permissions(&dest.join("config.json"))?;
    }
    for (id, data) in &inst.data {
        out.save_data(id, data)?;
    }
    write_json_pretty(&dest.join("households.json"), &inst.households)?;
    write_json_pretty(&dest.join("shares.json"), &inst.shares)?;
    restrict_permissions(&dest.join("shares.json"))?;
    write_json_pretty(&dest.join("profiles.json"), &super::model::ProfilesConfig { profiles: inst.profiles.clone() })?;
    for id in inst.data.keys() {
        sync_dir(&dest.join(id));
    }
    sync_dir(dest);

    let back = Instance::read(&JsonStore::open_read_only(dest))?;
    let (diffs, total) = diff_instances(inst, &back);
    if total > 0 {
        return Err(MigrationError::Mismatch { diffs, total });
    }
    Ok(())
}

/// Écrit tout l'état de `store` en dossier JSON complet dans `dest`
/// (inexistant ou vide) : `config.json`, `profiles.json`, `households.json`,
/// `shares.json` et `<profil>/data.json` de chaque profil qui a des données.
/// Le dossier écrit est relu et comparé à la base avant de rendre la main.
pub fn dump_json(store: &dyn Store, dest: &Path) -> Result<DumpReport, MigrationError> {
    if dest.exists() && fs::read_dir(dest)?.next().is_some() {
        return Err(MigrationError::Refused(format!("{} n'est pas vide : choisir un dossier neuf", dest.display())));
    }
    let inst = Instance::read(store)?;
    write_json_tree(&inst, dest)?;
    Ok(DumpReport { dest: dest.to_path_buf(), files: JsonStore::open_read_only(dest).source_files()?, set_aside: None })
}

/// Retour arrière en place (serveur arrêté) : les JSON du dossier de données
/// partent dans `_backups/<date>-json-figes/`, la base est réécrite à leur
/// place, relue et comparée, puis la base enregistre que ces JSON sont les
/// siens (le mode json démarre, le mode sqlite aussi). Les JSON d'avant
/// reviennent si l'écriture échoue.
pub fn dump_json_in_place(store: &SqliteStore) -> Result<DumpReport, MigrationError> {
    let base = store.data_dir().to_path_buf();
    let writes = store.writes()?.0;
    let inst = Instance::read(store)?;
    let frozen = JsonStore::open_read_only(&base).source_files()?;
    let slot = if frozen.is_empty() {
        None
    } else {
        let slot = new_slot_in(&base, BACKUPS_DIR, "json-figes");
        let mut moved = Vec::new();
        for rel in &frozen {
            let target = slot.join(rel);
            let step = fs::create_dir_all(target.parent().expect("chemin relatif"))
                .and_then(|()| fs::rename(base.join(rel), &target));
            if let Err(e) = step {
                for rel in &moved {
                    let _ = fs::rename(slot.join(rel), base.join(rel));
                }
                return Err(e.into());
            }
            moved.push(rel);
        }
        sync_dir(&slot);
        sync_dir(&base);
        Some(slot)
    };
    let written = write_json_tree(&inst, &base).and_then(|()| {
        let fp = json_fingerprint(&base)?;
        if record_sync(store, &fp, writes)? {
            Ok(())
        } else {
            Err(MigrationError::Refused("la base a été écrite pendant le dump : serveur arrêté ? Relancer --dump-json.".into()))
        }
    });
    if let Err(e) = written {
        for rel in JsonStore::open_read_only(&base).source_files().unwrap_or_default() {
            let _ = fs::remove_file(base.join(rel));
        }
        if let Some(slot) = &slot {
            for rel in &frozen {
                let _ = fs::rename(slot.join(rel), base.join(rel));
            }
        }
        return Err(e);
    }
    Ok(DumpReport { dest: base.clone(), files: JsonStore::open_read_only(&base).source_files()?, set_aside: slot })
}

// ---------------------------------------------------------------------------
// Purge des orphelins (dans les JSON, avant la migration)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct PurgeReport {
    pub audit: Audit,
    /// Copie des JSON d'avant la purge, relative au dossier (si appliquée).
    pub backup: Option<String>,
    pub applied: bool,
}

/// Retire des JSON les orphelins de l'audit (saisies, lignes, relevés, liens
/// de partage) — `apply = false` : aperçu seulement. Avant d'écrire : copie
/// des fichiers JSON dans `_backups/<date>-avant-purge-orphelins/` avec la
/// liste (`orphelins.json`). Refusée si une base existe déjà (la purge se
/// fait avant la migration) ou s'il y a des doublons (à trancher à la main).
/// Serveur arrêté : la purge écrit les JSON comme le serveur en mode json.
pub fn purge_orphans(base: &Path, apply: bool) -> Result<PurgeReport, MigrationError> {
    let found = audit(&Instance::read(&JsonStore::open_read_only(base))?);
    if !apply || found.orphans.is_empty() {
        return Ok(PurgeReport { audit: found, backup: None, applied: false });
    }
    if base.join(DB_FILE).exists() {
        return Err(MigrationError::Refused(
            "scrat.db existe déjà : la purge se fait sur les JSON, avant la migration".into(),
        ));
    }
    if !found.duplicates.is_empty() || !found.invalid_profiles.is_empty() {
        return Err(MigrationError::Refused(format!(
            "purge refusée : des doublons ou des ids invalides sont à corriger à la main d'abord.\n{}",
            found.render()
        )));
    }
    let source = JsonStore::open_read_only(base);
    let slot = new_slot_in(base, BACKUPS_DIR, "avant-purge-orphelins");
    for rel in source.source_files()? {
        let target = slot.join(&rel);
        fs::create_dir_all(target.parent().expect("chemin relatif"))?;
        fs::copy(base.join(&rel), &target)?;
    }
    fs::write(slot.join("orphelins.json"), serde_json::to_vec_pretty(&found).map_err(StorageError::from)?)?;
    sync_dir(&slot);

    let profiles: BTreeSet<&str> =
        found.orphans.iter().filter(|o| o.kind != "lien de partage").map(|o| o.profile.as_str()).collect();
    let dead_shares: HashSet<&str> =
        found.orphans.iter().filter(|o| o.kind == "lien de partage").map(|o| o.id.as_str()).collect();
    let writer = JsonStore::new(base);
    write_with(&writer, |uow| {
        for p in &profiles {
            super::audit::drop_data_orphans(uow.data_mut(p)?);
        }
        if !dead_shares.is_empty() {
            uow.shares_mut()?.tokens.retain(|s| !dead_shares.contains(s.id.as_str()));
        }
        Ok(())
    })?;
    let left = audit(&Instance::read(&JsonStore::open_read_only(base))?);
    if !left.orphans.is_empty() {
        return Err(MigrationError::Refused(format!("orphelins restants après la purge :\n{}", left.render())));
    }
    Ok(PurgeReport { audit: found, backup: Some(relative_to(base, &slot)), applied: true })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::{households_fixture, rich_data, small_data};
    use crate::storage::model::{EnvelopeType, Entry, Position, PropertyUpdate, ShareKind, ShareTarget, ShareToken};
    use crate::storage::ops;
    use crate::testutil::TempDir;
    use chrono::NaiveDate;

    fn profile(id: &str) -> Profile {
        Profile { id: id.into(), name: id.to_uppercase(), color: "#7c6fd8".into(), birth_year: None }
    }

    /// Un dossier JSON réaliste : trois profils listés (dont un sans données),
    /// un profil « dossier seul », un fichier ancien (sans `schema_version`,
    /// avec `category`), foyers, lien de partage, code d'accès — et les
    /// fichiers parasites d'un vrai dossier (copies `.bak`, AppleDouble `._*`,
    /// `.DS_Store`, cache, corbeille, sauvegardes).
    fn json_tree(dir: &Path) {
        let s = JsonStore::new(dir);
        for id in ["eva", "regis", "bianca"] {
            ops::add_profile(&s, profile(id)).unwrap();
        }
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        ops::replace_data(&s, "regis", small_data()).unwrap();
        ops::replace_data(&s, "legacy", small_data()).unwrap();
        write_with(&s, |uow| {
            uow.put_households(households_fixture());
            Ok(())
        })
        .unwrap();
        ops::add_share(&s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
        s.config_or_init().unwrap();
        fs::create_dir_all(dir.join("ancien")).unwrap();
        fs::write(
            dir.join("ancien").join("data.json"),
            r##"{"accounts":[{"id":"a1","label":"Livret A","initial_balance":1.0,"target":0.0,"color":"#fff","category":"safe"}],"entries":[],"objective_deadline":"2026-12-31"}"##,
        )
        .unwrap();
        fs::write(dir.join("._profiles.json"), b"\x00\x05\x16\x07 AppleDouble").unwrap();
        fs::write(dir.join(".DS_Store"), b"\x00\x00\x00\x01Bud1").unwrap();
        fs::write(dir.join("dashboard.html"), "<html></html>").unwrap();
        fs::write(dir.join("eva").join("._data.json"), b"\x00\x05\x16\x07").unwrap();
        fs::write(dir.join("eva").join("data.json.pre-repair-20261112"), "{}").unwrap();
        fs::create_dir_all(dir.join("cache")).unwrap();
        fs::write(dir.join("cache").join("price_history.json"), "{}").unwrap();
        fs::create_dir_all(dir.join("_trash").join("2026-01-01_000000-vieux")).unwrap();
        fs::write(dir.join("_trash").join("2026-01-01_000000-vieux").join("data.json"), "pas du json").unwrap();
    }

    /// Tous les fichiers du dossier (chemin relatif → contenu), hors base.
    fn files(dir: &Path) -> BTreeMap<String, Vec<u8>> {
        fn walk(base: &Path, cur: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
            for e in fs::read_dir(cur).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(base, &p, out);
                } else {
                    let rel = relative_to(base, &p);
                    if !rel.starts_with("scrat.db") {
                        out.insert(rel, fs::read(&p).unwrap());
                    }
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(dir, dir, &mut out);
        out
    }

    fn assert_same_instance(a: &Instance, b: &Instance) {
        let (diffs, total) = diff_instances(a, b);
        assert_eq!(total, 0, "écarts : {diffs:#?}");
    }

    #[test]
    fn migration_roundtrips_exactly_and_never_touches_the_json() {
        let dir = TempDir::new("migrate-roundtrip");
        json_tree(dir.path());
        let before = files(dir.path());
        let json = Instance::read(&JsonStore::open_read_only(dir.path())).unwrap();
        assert_eq!(json.data.keys().collect::<Vec<_>>(), ["ancien", "eva", "legacy", "regis"]);

        let report = migrate(dir.path()).unwrap();
        assert_eq!(files(dir.path()), before, "JSON et fichiers voisins intacts, aucun .bak créé");
        assert!(dir.path().join(DB_FILE).is_file());
        for leftover in db_files(&dir.path().join(TMP_DB_FILE)).iter().chain(&db_files(&dir.path().join(DB_FILE))[1..]) {
            assert!(!leftover.exists(), "{} ne doit pas rester", leftover.display());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.path().join(DB_FILE)).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "la base contient le code d'accès");
        }
        let listed: Vec<(&str, bool)> = report.profiles.iter().map(|p| (p.id.as_str(), p.listed)).collect();
        assert_eq!(listed, [("eva", true), ("regis", true), ("bianca", true), ("ancien", false), ("legacy", false)]);
        assert_eq!((report.households, report.shares), (3, 1));

        let db = SqliteStore::open(dir.path()).unwrap();
        assert_same_instance(&json, &Instance::read(&db).unwrap());
        assert!(db.profile_exists("legacy").unwrap() && db.profile_exists("bianca").unwrap());
        assert!(!db.profile_exists("vieux").unwrap(), "la corbeille n'est pas importée");
        let ancien = db.load_data("ancien").unwrap();
        assert_eq!(ancien.accounts[0].envelope_type, EnvelopeType::LivretA, "migration des enveloppes en mémoire");
        assert_eq!(db.config().unwrap().unwrap().web_token, json.config.unwrap().web_token, "même code d'accès");
        let fingerprint = json_fingerprint(dir.path()).unwrap();
        assert_eq!(db.meta("json_fingerprint").unwrap().as_deref(), Some(fingerprint.digest.as_str()));
        assert!(db.meta("json_imported_at").unwrap().is_some());
        assert_eq!(db.meta("imported_by_version").unwrap().as_deref(), Some(env!("CARGO_PKG_VERSION")));
        let files: Vec<FileHash> = serde_json::from_str(&db.meta("json_files").unwrap().unwrap()).unwrap();
        assert_eq!(files, fingerprint.files);
        assert_eq!(
            files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
            [
                "ancien/data.json",
                "config.json",
                "eva/data.json",
                "households.json",
                "legacy/data.json",
                "profiles.json",
                "regis/data.json",
                "shares.json"
            ]
        );
    }

    #[test]
    fn a_second_migration_does_nothing_and_changed_json_makes_the_base_stale() {
        let dir = TempDir::new("migrate-stale");
        json_tree(dir.path());
        migrate(dir.path()).unwrap();
        assert!(matches!(db_state(dir.path()).unwrap(), DbState::UpToDate { .. }));
        assert!(matches!(migrate(dir.path()), Err(MigrationError::Refused(_))), "base existante : pas de second import");
        let (store, opening) = open_for_server(dir.path()).unwrap();
        assert!(matches!(opening, Opening::Existing));
        drop(store);

        // Retour temporaire en json, avec une écriture : la base est périmée.
        ops::set_currency(&JsonStore::new(dir.path()), "eva", "CHF".into()).unwrap();
        match db_state(dir.path()).unwrap() {
            DbState::Stale { changes, writes, .. } => {
                assert_eq!(changes, ["modifié : eva/data.json"]);
                assert_eq!(writes.since_sync, 0);
            }
            other => panic!("{other:?}"),
        }
        let err = open_for_server(dir.path()).err().expect("base périmée refusée");
        let msg = err.to_string();
        assert!(msg.contains("aucune écriture") && msg.contains("eva/data.json") && msg.contains("--reimport"), "{msg}");

        // --migrate-storage --reimport : l'ancienne base est gardée, les JSON réimportés.
        match migrate_storage(dir.path(), true, false).unwrap() {
            MigrateOutcome::Migrated { set_aside: Some(slot), .. } => {
                assert!(slot.join(DB_FILE).is_file(), "ancienne base mise de côté");
                assert!(relative_to(dir.path(), &slot).starts_with("_backups/"));
            }
            other => panic!("{other:?}"),
        }
        let (store, _) = open_for_server(dir.path()).unwrap();
        assert_eq!(store.load_data("eva").unwrap().currency, "CHF");
        drop(store);
        assert!(matches!(db_state(dir.path()).unwrap(), DbState::UpToDate { .. }));
    }

    #[test]
    fn every_write_is_counted_and_the_sync_point_follows_import_and_comparisons() {
        let dir = TempDir::new("migrate-writes");
        json_tree(dir.path());
        migrate(dir.path()).unwrap();
        let store = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(store.writes().unwrap(), (0, None), "l'import n'est pas une écriture");
        assert_eq!(store.meta(META_SYNCED_WRITES).unwrap().as_deref(), Some("0"));
        assert_eq!(store.meta(META_SYNCED_AT).unwrap(), store.meta(META_IMPORTED_AT).unwrap());

        // Une écriture qui ne change rien n'est pas comptée ; un échec non plus.
        write_with(&store, |uow| {
            uow.data("eva")?;
            Ok(())
        })
        .unwrap();
        assert!(ops::add_entry(&store, "eva", "absent".into(), NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(), 0.0, 1.0, false)
            .is_err());
        assert_eq!(store.writes().unwrap().0, 0);
        let account = store.load_data("eva").unwrap().accounts[0].id.clone();
        let e = ops::add_entry(&store, "eva", account, NaiveDate::from_ymd_opt(2026, 11, 12).unwrap(), 0.0, 1.0, false).unwrap();
        assert!(ops::delete_entry(&store, "eva", &e.id).unwrap());
        let (count, last) = store.writes().unwrap();
        assert_eq!(count, 2);
        assert!(last.is_some());
        drop(store);

        // JSON inchangés, base en avance : en sqlite, rien à comparer.
        assert!(matches!(sync_state(dir.path(), false).unwrap(), SyncState::DbAhead { .. }));
        // Pour le mode json : contenus comparés (saisie ajoutée puis supprimée), point enregistré.
        assert_eq!(sync_state(dir.path(), true).unwrap(), SyncState::InSync { resynced: true });
        let store = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(store.meta(META_SYNCED_WRITES).unwrap().as_deref(), Some("2"));
        drop(store);
        assert_eq!(sync_state(dir.path(), true).unwrap(), SyncState::InSync { resynced: false });
    }

    #[test]
    fn a_leftover_temporary_base_is_replaced() {
        let dir = TempDir::new("migrate-leftover");
        json_tree(dir.path());
        fs::write(dir.path().join(TMP_DB_FILE), "reste d'une migration interrompue").unwrap();
        fs::write(dir.path().join(format!("{TMP_DB_FILE}-wal")), "x").unwrap();
        migrate(dir.path()).unwrap();
        assert!(!dir.path().join(TMP_DB_FILE).exists());
        assert!(!dir.path().join(format!("{TMP_DB_FILE}-wal")).exists());
        SqliteStore::open(dir.path()).unwrap().integrity_check().unwrap();
    }

    fn orphan_tree(dir: &Path) -> String {
        let s = JsonStore::new(dir);
        ops::add_profile(&s, profile("eva")).unwrap();
        let mut d = rich_data();
        let day = NaiveDate::from_ymd_opt(2026, 3, 15).unwrap();
        d.entries.push(Entry {
            id: "orph-e".into(),
            account_id: "disparu".into(),
            date: day,
            contribution: 10.0,
            balance: 123.45,
            deductible: false,
            modified_at: chrono::Utc::now(),
            operation_id: None,
        });
        d.positions.push(Position {
            id: "orph-p".into(),
            account_id: "disparu".into(),
            ticker: "ZZ.PA".into(),
            label: "Ligne perdue".into(),
            shares: 2.0,
            avg_cost: 50.0,
            shares_history: vec![crate::storage::model::SharesAt { date: day, shares: 2.0 }],
            asset_class: None,
            modified_at: chrono::Utc::now(),
        });
        d.property_updates.push(PropertyUpdate {
            id: "orph-u".into(),
            property_id: "disparu".into(),
            date: day,
            estimated_value: 200_000.0,
            crd: Some(90_000.0),
            modified_at: chrono::Utc::now(),
            operation_id: None,
        });
        ops::replace_data(&s, "eva", d).unwrap();
        let dead = ShareToken {
            id: "partage-zoe".into(),
            token: "secret-zoe".into(),
            label: "Zoé".into(),
            created_at: "2026-02-01T10:00:00Z".parse().unwrap(),
            expires_at: None,
            profile_id: Some("zoe".into()),
            household_id: None,
            kind: Default::default(),
        };
        write_with(&s, |uow| {
            uow.shares_mut()?.tokens.push(dead.clone());
            Ok(())
        })
        .unwrap();
        dead.id
    }

    #[test]
    fn orphans_refuse_the_migration_with_their_list_and_nothing_is_written() {
        let dir = TempDir::new("migrate-orphans");
        let share = orphan_tree(dir.path());
        // Un doublon aussi (saisie recopiée).
        write_with(&JsonStore::new(dir.path()), |uow| {
            let d = uow.data_mut("eva")?;
            let first = d.entries[0].clone();
            d.entries.push(first);
            Ok(())
        })
        .unwrap();
        let before = files(dir.path());

        let err = migrate(dir.path()).unwrap_err();
        let MigrationError::Audit(found) = &err else { panic!("{err}") };
        let listed: Vec<(&str, &str, &str, &str)> =
            found.orphans.iter().map(|o| (o.profile.as_str(), o.kind.as_str(), o.id.as_str(), o.date.as_str())).collect();
        assert_eq!(
            listed,
            [
                ("eva", "saisie", "orph-e", "2026-03-15"),
                ("eva", "ligne", "orph-p", "2026-03-15"),
                ("eva", "relevé de bien", "orph-u", "2026-03-15"),
                ("zoe", "lien de partage", share.as_str(), "2026-02-01"),
            ]
        );
        assert_eq!(found.orphans[0].amount, "solde 123.45 (versement 10.00)");
        assert_eq!(found.orphans[0].missing, "compte disparu");
        assert_eq!(found.orphans[1].amount, "2 parts × PRU 50.00 = 100.00");
        assert_eq!(found.orphans[2].amount, "valeur 200000.00 (CRD 90000.00)");
        assert_eq!(found.duplicates, [Duplicate { scope: "eva".into(), kind: "saisie".into(), id: "e3".into(), count: 2 }]);
        let msg = err.to_string();
        assert!(msg.contains("orph-e") && msg.contains("--purge-orphans"), "{msg}");
        assert_eq!(files(dir.path()), before, "rien n'est écrit");
        assert!(!dir.path().join(DB_FILE).exists() && !dir.path().join(TMP_DB_FILE).exists());
        // Le démarrage en sqlite refuse aussi (il n'importe jamais), sans rien écrire.
        assert!(matches!(open_for_server(dir.path()), Err(MigrationError::Refused(_))));
        assert!(!dir.path().join(DB_FILE).exists());

        // Aperçu de la purge : rien n'est écrit ; l'appliquer est refusé tant
        // qu'il reste un doublon (à trancher à la main).
        let preview = purge_orphans(dir.path(), false).unwrap();
        assert!(!preview.applied && preview.backup.is_none());
        assert_eq!(preview.audit.orphans.len(), 4);
        assert!(matches!(purge_orphans(dir.path(), true), Err(MigrationError::Refused(_))));
        assert_eq!(files(dir.path()), before, "toujours rien d'écrit");
    }

    #[test]
    fn purge_copies_the_json_first_then_removes_only_the_orphans() {
        let dir = TempDir::new("migrate-purge");
        let share = orphan_tree(dir.path());
        let before = files(dir.path());
        let source = JsonStore::open_read_only(dir.path()).source_files().unwrap();

        let report = purge_orphans(dir.path(), true).unwrap();
        assert!(report.applied);
        let slot = dir.path().join(report.backup.as_deref().unwrap());
        assert!(report.backup.as_deref().unwrap().starts_with("_backups/") && report.backup.as_deref().unwrap().ends_with("-avant-purge-orphelins"));
        for rel in &source {
            assert_eq!(&fs::read(slot.join(rel)).unwrap(), &before[rel], "copie exacte de {rel}");
        }
        let listed: serde_json::Value = serde_json::from_slice(&fs::read(slot.join("orphelins.json")).unwrap()).unwrap();
        assert_eq!(listed["orphans"].as_array().unwrap().len(), 4);

        let after = Instance::read(&JsonStore::open_read_only(dir.path())).unwrap();
        assert!(audit(&after).is_clean());
        let eva = &after.data["eva"];
        let mut expected = rich_data();
        crate::storage::model::migrate_schema(&mut expected).unwrap();
        assert_eq!(to_value(eva), to_value(&expected), "seuls les orphelins sont retirés");
        assert!(!after.shares.tokens.iter().any(|s| s.id == share));
        // Puis la migration passe.
        migrate(dir.path()).unwrap();
        assert_same_instance(&after, &Instance::read(&SqliteStore::open(dir.path()).unwrap()).unwrap());
        // Plus rien à purger ; et plus de purge une fois la base créée.
        assert!(purge_orphans(dir.path(), true).unwrap().audit.is_clean());
    }

    #[test]
    fn a_native_base_opens_and_an_unrelated_one_is_refused() {
        let dir = TempDir::new("migrate-native");
        let (store, opening) = open_for_server(dir.path()).unwrap();
        assert!(matches!(opening, Opening::Fresh));
        #[cfg(unix)]
        for f in db_files(&dir.path().join(DB_FILE)).iter().filter(|f| f.exists()) {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(f).unwrap().permissions().mode() & 0o777, 0o600, "{}", f.display());
        }
        assert!(store.config_or_init().unwrap().1, "code d'accès créé en base");
        ops::add_profile(&store, profile("eva")).unwrap();
        drop(store);
        assert!(!dir.path().join("config.json").exists(), "rien en JSON");
        assert!(matches!(db_state(dir.path()).unwrap(), DbState::Native { writes } if writes.total == 2));
        assert!(matches!(open_for_server(dir.path()).unwrap().1, Opening::Existing));

        // Des JSON apparaissent à côté d'une base qui n'en vient pas (et a écrit) :
        // refus, et le réimport ne l'écarte pas sans --force.
        fs::write(dir.path().join("profiles.json"), r##"{"profiles":[{"id":"zoe","name":"Zoé","color":"#000"}]}"##).unwrap();
        assert!(matches!(db_state(dir.path()).unwrap(), DbState::Unrelated { .. }));
        let err = open_for_server(dir.path()).err().expect("refus").to_string();
        assert!(err.contains("divergé") && err.contains("--dump-json"), "{err}");
        assert!(matches!(migrate_storage(dir.path(), true, false), Err(MigrationError::Refused(_))));
        let MigrateOutcome::Migrated { set_aside: Some(slot), .. } = migrate_storage(dir.path(), true, true).unwrap() else {
            panic!("réimport forcé")
        };
        assert!(slot.join(DB_FILE).is_file(), "la base native est gardée");
        let (store, _) = open_for_server(dir.path()).unwrap();
        assert_eq!(store.profiles().unwrap()[0].id, "zoe");
    }

    #[test]
    fn dump_json_rewrites_the_base_as_a_complete_json_folder() {
        let dir = TempDir::new("migrate-dump");
        json_tree(dir.path());
        migrate(dir.path()).unwrap();
        let db = SqliteStore::open(dir.path()).unwrap();
        // Des écritures après la bascule : le retour doit les garder.
        let pea = db.load_data("regis").unwrap().accounts[0].id.clone();
        let day = NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        ops::add_entry(&db, "regis", pea.clone(), day, 0.0, 4321.0, false).unwrap();
        ops::add_profile(&db, profile("zoe")).unwrap();
        ops::add_share(&db, "Zoé".into(), None, ShareTarget::Profile("zoe".into()), ShareKind::Read).unwrap();
        let deposit = crate::storage::operations::Op::Deposit { account_id: pea, date: day, amount: 5.0, deductible: false };
        let batch = crate::storage::operations::Batch { ops: vec![deposit], replaces: vec![], expected_cash: None };
        crate::storage::operations::apply_batch(&db, "regis", batch, day).unwrap();
        let state = Instance::read(&db).unwrap();
        assert_eq!(state.data["regis"].operations.len(), 1, "le journal fait partie du retour en JSON");
        let eva = &state.data["eva"];
        assert_eq!((eva.loans.len(), eva.loan_adjustments.len(), eva.loan_insurance_periods.len()), (3, 2, 2), "les prêts aussi");
        assert!(eva.property_updates.iter().any(|u| u.crd.is_none()), "et un relevé sans CRD");
        assert_eq!((eva.plans.len(), eva.plan_occurrences.len()), (2, 3), "et les versements programmés");

        let dest = TempDir::new("migrate-dump-dest");
        let target = dest.path().join("json");
        let report = dump_json(&db, &target).unwrap();
        assert!(report.files.contains(&"config.json".to_string()) && report.files.contains(&"legacy/data.json".to_string()));
        assert_same_instance(&state, &Instance::read(&JsonStore::open_read_only(&target)).unwrap());
        assert!(matches!(dump_json(&db, &target), Err(MigrationError::Refused(_))), "dossier non vide refusé");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(target.join("config.json")).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        // Le dossier écrit est un dossier de données JSON complet : réimporté,
        // il redonne la même base.
        migrate(&target).unwrap();
        assert_same_instance(&state, &Instance::read(&SqliteStore::open(&target).unwrap()).unwrap());
    }

    #[test]
    fn the_fingerprint_covers_only_the_data_files() {
        let dir = TempDir::new("migrate-fingerprint");
        json_tree(dir.path());
        let fp = json_fingerprint(dir.path()).unwrap();
        fs::write(dir.path().join("eva").join("data.json.bak"), "copie").unwrap();
        fs::write(dir.path().join("._config.json"), "x").unwrap();
        fs::create_dir_all(dir.path().join("_backups").join("daily")).unwrap();
        fs::write(dir.path().join("_backups").join("daily").join("scrat-2026-11-12.db"), "x").unwrap();
        fs::write(dir.path().join("cache").join("price_history.json"), "{\"prices\":{}}").unwrap();
        fs::create_dir_all(dir.path().join("vide")).unwrap(); // dossier sans data.json
        assert_eq!(json_fingerprint(dir.path()).unwrap(), fp, "copies, cache, parasites : ignorés");

        let path = dir.path().join("households.json");
        let mut content = fs::read(&path).unwrap();
        content.push(b'\n');
        fs::write(&path, content).unwrap();
        let changed = json_fingerprint(dir.path()).unwrap();
        assert_ne!(changed.digest, fp.digest, "un octet de plus change l'empreinte");
        assert_eq!(fingerprint_changes(&fp.files, &changed.files), ["modifié : households.json"]);
        fs::remove_file(dir.path().join("shares.json")).unwrap();
        fs::create_dir_all(dir.path().join("zoe")).unwrap();
        fs::write(dir.path().join("zoe").join("data.json"), "{}").unwrap();
        assert_eq!(
            fingerprint_changes(&fp.files, &json_fingerprint(dir.path()).unwrap().files),
            ["modifié : households.json", "disparu : shares.json", "nouveau : zoe/data.json"]
        );
    }

    #[test]
    fn icloud_drive_is_refused_for_sqlite() {
        let home = Path::new("/Users/x/Library/Mobile Documents/com~apple~CloudDocs/Scrat");
        assert!(matches!(refuse_icloud(home), Err(MigrationError::Refused(_))));
        assert!(matches!(open_for_server(home), Err(MigrationError::Refused(_))));
        assert!(refuse_icloud(Path::new("/var/lib/scrat")).is_ok());
    }

    #[test]
    fn diff_values_lists_leaf_paths_and_tolerates_only_when_asked() {
        let a = serde_json::json!({ "x": [1.0, 2.0], "y": { "k": "v" }, "t": 0.1 + 0.2, "n": [1] });
        let b = serde_json::json!({ "x": [1.0, 2.5], "y": { "k": "w", "extra": 1 }, "t": 0.3, "n": [1, 2] });
        let (mut out, mut tolerated) = (Vec::new(), Vec::new());
        assert_eq!(diff_values("état", &a, &b, 0.0, &mut out, &mut tolerated), 5);
        let paths: Vec<&str> = out.iter().map(|d| d.path.as_str()).collect();
        assert_eq!(paths, ["$.n", "$.t", "$.x[1]", "$.y.extra", "$.y.k"]);
        assert_eq!((out[0].left.as_str(), out[0].right.as_str()), ("1 élément(s)", "2 élément(s)"));
        assert!(tolerated.is_empty());
        let mut out = Vec::new();
        assert_eq!(diff_values("état", &a, &b, 1e-12, &mut out, &mut tolerated), 4);
        assert_eq!(tolerated, ["état $.t"]);
        // -0.0 et 0.0 sont égaux ; 1 et 1.0 ne sont pas confondus avec 2.
        let mut none = Vec::new();
        assert_eq!(diff_values("z", &serde_json::json!(-0.0), &serde_json::json!(0.0), 0.0, &mut out, &mut none), 0);
    }
}
