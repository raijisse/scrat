//! Frontière de stockage : le trait `Store` (lectures + une écriture tout ou
//! rien) et l'unité de travail `Uow` que reçoit chaque écriture.
//!
//! Le code métier (`ops.rs`) ne connaît que ce trait : il lit, puis décrit ses
//! changements dans une `Uow` ; le backend les applique si la fonction réussit
//! (JSON : un fichier par agrégat, tmp + rename ; SQLite : une transaction).

use super::model::{AppData, Households, Profile, ShareToken, ShareTokens, StorageError, WebConfig, TRASH_DIR};
use chrono::{DateTime, Utc};
use std::path::{Path, PathBuf};

/// Backend de persistance (`SCRAT_STORAGE`, exposé dans /healthz).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Json,
    Sqlite,
}

impl Backend {
    /// Le nom de `SCRAT_STORAGE` et de /healthz.
    pub fn as_str(&self) -> &'static str {
        match self {
            Backend::Json => "json",
            Backend::Sqlite => "sqlite",
        }
    }

    /// Valeur de `SCRAT_STORAGE` (lue par l'appelant) : absente ou vide →
    /// JSON, le défaut ; toute autre valeur que `json` ou `sqlite` est refusée.
    pub fn from_env(value: Option<&str>) -> Result<Backend, String> {
        match value.map(str::trim) {
            None | Some("") | Some("json") => Ok(Backend::Json),
            Some("sqlite") => Ok(Backend::Sqlite),
            Some(other) => Err(format!("SCRAT_STORAGE invalide : « {other} » (json ou sqlite)")),
        }
    }
}

pub trait Store: Send + Sync {
    fn backend(&self) -> Backend;
    /// Dossier de données : `_trash/`, `_backups/` (et les JSON pour ce backend).
    fn data_dir(&self) -> &Path;
    /// Configuration de l'instance, créée (avec un code d'accès neuf) au tout
    /// premier démarrage ; le booléen dit qu'elle vient d'être créée.
    fn config_or_init(&self) -> Result<(WebConfig, bool), StorageError>;
    /// Configuration de l'instance si elle existe, sans jamais la créer.
    fn config(&self) -> Result<Option<WebConfig>, StorageError>;
    /// Profils listés, dans leur ordre (le 1er = profil par défaut).
    fn profiles(&self) -> Result<Vec<Profile>, StorageError>;
    /// Ids des profils qui ont des données (listés ou « dossier seul »), triés.
    fn data_profiles(&self) -> Result<Vec<String>, StorageError>;
    /// Listé, ou avec des données (profil « dossier seul »). Id validé.
    fn profile_exists(&self, id: &str) -> Result<bool, StorageError>;
    /// Données d'un profil ; vides s'il n'a jamais été écrit (rien n'est créé).
    fn load_data(&self, profile: &str) -> Result<AppData, StorageError>;
    fn households(&self) -> Result<Households, StorageError>;
    fn shares(&self) -> Result<ShareTokens, StorageError>;
    /// Le lien de partage de secret `token`, s'il existe et n'a pas expiré.
    fn find_share(&self, token: &str, now: DateTime<Utc>) -> Result<Option<ShareToken>, StorageError>;
    /// Écriture tout ou rien : `f` décrit ses changements dans la `Uow` ; ils
    /// ne sont appliqués que si `f` réussit. Les écritures sont sérialisées.
    fn write(&self, f: &mut dyn FnMut(&mut Uow<'_>) -> Result<(), StorageError>) -> Result<(), StorageError>;
    /// Copie brute de l'état courant dans `dest` (JSON : profils, foyers et
    /// dossiers des profils listés ; SQLite : `scrat.db` par VACUUM INTO, plus
    /// `export.json`, le même contenu au format d'export).
    fn snapshot(&self, dest: &Path) -> Result<(), StorageError>;
    /// Emplacement libre `<data_dir>/<dir>/<AAAA-MM-JJ_HHMMSS>-<name>[-n]`
    /// (corbeille, copies avant restauration). Rien n'est créé.
    fn new_slot(&self, dir: &str, name: &str) -> PathBuf;
    /// Retire un emplacement de `new_slot` devenu sans objet (copie d'avant
    /// une restauration qui a échoué). Seulement sous le dossier de données.
    fn remove_slot(&self, slot: &Path) -> Result<(), StorageError> {
        if !slot.starts_with(self.data_dir()) || slot == self.data_dir() {
            return Err(StorageError::Invalid(format!("{} hors du dossier de données", slot.display())));
        }
        match std::fs::remove_dir_all(slot) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}

/// Écriture typée : exécute `f` dans `store.write` et rend sa valeur.
pub fn write_with<T>(
    store: &dyn Store,
    f: impl FnOnce(&mut Uow<'_>) -> Result<T, StorageError>,
) -> Result<T, StorageError> {
    let mut f = Some(f);
    let mut out = None;
    store.write(&mut |uow| {
        let f = f.take().expect("une écriture n'exécute sa fonction qu'une fois");
        out = Some(f(uow)?);
        Ok(())
    })?;
    Ok(out.expect("écriture réussie sans valeur"))
}

/// Trial write: runs `f` in a write that is never committed and returns its
/// value (or its error). Nothing is written, whatever `f` changes.
pub fn preview_with<T>(
    store: &dyn Store,
    f: impl FnOnce(&mut Uow<'_>) -> Result<T, StorageError>,
) -> Result<T, StorageError> {
    let mut f = Some(f);
    let mut out = None;
    let aborted = store.write(&mut |uow| {
        let f = f.take().expect("une écriture n'exécute sa fonction qu'une fois");
        out = Some(f(uow));
        // Discards the changes; never returned (the result is kept in `out`).
        Err(StorageError::Invalid("écriture d'essai".into()))
    });
    match (out, aborted) {
        (Some(result), _) => result,
        // The write failed before running `f` (read-only store, lock…).
        (None, Err(e)) => Err(e),
        (None, Ok(())) => Err(StorageError::Database("écriture d'essai : fonction jamais exécutée".into())),
    }
}

/// Un profil sorti de l'instance : son dossier part en corbeille. Avec une
/// fiche (`card`, suppression d'un profil), la fiche `profile.json` y est
/// écrite et l'opération est défaite si la suite échoue ; sans fiche
/// (restauration), seul un dossier existant est déplacé.
#[derive(Debug, Clone)]
pub struct TrashMove {
    pub id: String,
    pub slot: PathBuf,
    pub card: Option<Profile>,
}

/// Ce qu'une écriture change, dans l'ordre où le backend l'applique :
/// corbeille, données des profils (ordre de première modification), foyers,
/// partages, puis la liste des profils en dernier.
#[derive(Debug, Default)]
pub struct Changes {
    pub trash: Vec<TrashMove>,
    pub data: Vec<(String, AppData)>,
    pub households: Option<Households>,
    pub shares: Option<ShareTokens>,
    pub profiles: Option<Vec<Profile>>,
}

impl Changes {
    /// Rien à écrire (une écriture qui n'a fait que lire).
    pub fn is_empty(&self) -> bool {
        self.trash.is_empty()
            && self.data.is_empty()
            && self.households.is_none()
            && self.shares.is_none()
            && self.profiles.is_none()
    }
}

struct DataSlot {
    profile: String,
    data: AppData,
    /// Rang de la première modification (ordre d'écriture), None = lu seulement.
    dirty: Option<usize>,
}

/// Agrégat global chargé à la demande, avec son état « à écrire ».
struct Loaded<T> {
    value: T,
    dirty: bool,
}

/// Unité de travail d'une écriture : charge à la demande les agrégats touchés
/// (lus dans le même verrou d'écriture) et retient ceux qui changent. Une
/// lecture (`data`, `profiles`…) n'écrit rien ; seul un accès `*_mut` ou
/// `put_*` marque l'agrégat à écrire — même s'il ressort identique, comme
/// avant la frontière (un `data.json` relu puis réécrit).
pub struct Uow<'a> {
    store: &'a dyn Store,
    data: Vec<DataSlot>,
    next_rank: usize,
    profiles: Option<Loaded<Vec<Profile>>>,
    households: Option<Loaded<Households>>,
    shares: Option<Loaded<ShareTokens>>,
    trash: Vec<TrashMove>,
}

impl<'a> Uow<'a> {
    pub fn new(store: &'a dyn Store) -> Self {
        Uow { store, data: Vec::new(), next_rank: 0, profiles: None, households: None, shares: None, trash: Vec::new() }
    }

    fn slot_index(&mut self, profile: &str) -> Result<usize, StorageError> {
        if let Some(i) = self.data.iter().position(|s| s.profile == profile) {
            return Ok(i);
        }
        let data = self.store.load_data(profile)?;
        self.data.push(DataSlot { profile: profile.to_string(), data, dirty: None });
        Ok(self.data.len() - 1)
    }

    fn mark(&mut self, i: usize) {
        if self.data[i].dirty.is_none() {
            self.data[i].dirty = Some(self.next_rank);
            self.next_rank += 1;
        }
    }

    /// Données d'un profil, en lecture.
    pub fn data(&mut self, profile: &str) -> Result<&AppData, StorageError> {
        let i = self.slot_index(profile)?;
        Ok(&self.data[i].data)
    }

    /// Données d'un profil, à réécrire en fin d'écriture.
    pub fn data_mut(&mut self, profile: &str) -> Result<&mut AppData, StorageError> {
        let i = self.slot_index(profile)?;
        self.mark(i);
        Ok(&mut self.data[i].data)
    }

    /// Remplace les données d'un profil sans les lire (restauration).
    pub fn put_data(&mut self, profile: &str, data: AppData) {
        let i = match self.data.iter().position(|s| s.profile == profile) {
            Some(i) => {
                self.data[i].data = data;
                i
            }
            None => {
                self.data.push(DataSlot { profile: profile.to_string(), data, dirty: None });
                self.data.len() - 1
            }
        };
        self.mark(i);
    }

    pub fn profile_exists(&mut self, id: &str) -> Result<bool, StorageError> {
        self.store.profile_exists(id)
    }

    pub fn profiles(&mut self) -> Result<&Vec<Profile>, StorageError> {
        if self.profiles.is_none() {
            self.profiles = Some(Loaded { value: self.store.profiles()?, dirty: false });
        }
        Ok(&self.profiles.as_ref().expect("chargé").value)
    }

    pub fn profiles_mut(&mut self) -> Result<&mut Vec<Profile>, StorageError> {
        self.profiles()?;
        let loaded = self.profiles.as_mut().expect("chargé");
        loaded.dirty = true;
        Ok(&mut loaded.value)
    }

    pub fn put_profiles(&mut self, profiles: Vec<Profile>) {
        self.profiles = Some(Loaded { value: profiles, dirty: true });
    }

    pub fn households(&mut self) -> Result<&Households, StorageError> {
        if self.households.is_none() {
            self.households = Some(Loaded { value: self.store.households()?, dirty: false });
        }
        Ok(&self.households.as_ref().expect("chargé").value)
    }

    pub fn households_mut(&mut self) -> Result<&mut Households, StorageError> {
        self.households()?;
        let loaded = self.households.as_mut().expect("chargé");
        loaded.dirty = true;
        Ok(&mut loaded.value)
    }

    pub fn put_households(&mut self, households: Households) {
        self.households = Some(Loaded { value: households, dirty: true });
    }

    pub fn shares(&mut self) -> Result<&ShareTokens, StorageError> {
        if self.shares.is_none() {
            self.shares = Some(Loaded { value: self.store.shares()?, dirty: false });
        }
        Ok(&self.shares.as_ref().expect("chargé").value)
    }

    pub fn shares_mut(&mut self) -> Result<&mut ShareTokens, StorageError> {
        self.shares()?;
        let loaded = self.shares.as_mut().expect("chargé");
        loaded.dirty = true;
        Ok(&mut loaded.value)
    }

    /// Sort le dossier du profil `id` de l'instance, vers la corbeille.
    /// Rend son emplacement, relatif au dossier de données (`_trash/…`).
    /// La liste des profils est à modifier à part (`profiles_mut`/`put_profiles`).
    pub fn trash_profile(&mut self, id: &str, card: Option<Profile>) -> String {
        let slot = self.store.new_slot(TRASH_DIR, id);
        let relative = relative_to(self.store.data_dir(), &slot);
        self.trash.push(TrashMove { id: id.to_string(), slot, card });
        relative
    }

    /// Les changements à appliquer, dans l'ordre d'écriture.
    pub fn into_changes(self) -> Changes {
        let mut dirty: Vec<(usize, String, AppData)> = self
            .data
            .into_iter()
            .filter_map(|s| s.dirty.map(|rank| (rank, s.profile, s.data)))
            .collect();
        dirty.sort_by_key(|(rank, _, _)| *rank);
        Changes {
            trash: self.trash,
            data: dirty.into_iter().map(|(_, p, d)| (p, d)).collect(),
            households: self.households.filter(|l| l.dirty).map(|l| l.value),
            shares: self.shares.filter(|l| l.dirty).map(|l| l.value),
            profiles: self.profiles.filter(|l| l.dirty).map(|l| l.value),
        }
    }
}

/// `<base>/<dir>/<AAAA-MM-JJ_HHMMSS>-<name>[-n]`, premier emplacement libre
/// (`Store::new_slot`, commun aux backends). Rien n'est créé.
pub fn new_slot_in(base: &Path, dir: &str, name: &str) -> PathBuf {
    let stamp = chrono::Local::now().format("%Y-%m-%d_%H%M%S");
    let parent = base.join(dir);
    let mut slot = parent.join(format!("{stamp}-{name}"));
    let mut n = 2;
    while slot.exists() {
        slot = parent.join(format!("{stamp}-{name}-{n}"));
        n += 1;
    }
    slot
}

/// `path` relatif au dossier de données, avec des `/` (affiché tel quel à l'UI).
pub fn relative_to(base: &Path, path: &Path) -> String {
    path.strip_prefix(base).unwrap_or(path).to_string_lossy().replace('\\', "/")
}
