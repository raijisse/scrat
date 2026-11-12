use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};
use uuid::Uuid;

/// Process-global write lock. Serializes the load→mutate→save critical section
/// of every mutating function so concurrent writers cannot lose updates.
/// NOTE: never call this from inside load_data/save_data — std Mutex is not reentrant.
pub(crate) fn write_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Serializes the one-shot envelope migration (backup + persist) across
/// concurrent unlocked readers. Separate from write_lock(): mutating
/// commands already hold write_lock when load_data runs, and std Mutex
/// is not reentrant. Lock order is always write_lock -> migration_lock.
fn migration_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Debug)]
pub enum StorageError {
    Io(std::io::Error),
    Json(serde_json::Error),
    /// Business-rule rejection (e.g. duplicate id) — the message is already
    /// user-facing, so Display passes it through verbatim (no prefix).
    Conflict(String),
    /// Id de profil hors du motif sûr (cf. validate_profile_id) : il deviendrait
    /// un chemin disque arbitraire. Le serveur répond 400.
    InvalidProfile(String),
    /// Malformed input (empty name, bad import file…). User-facing message. → 400.
    Invalid(String),
    /// Unknown resource (profile…). User-facing message. → 404.
    NotFound(String),
    /// A data file written by a newer Scrat (higher `schema_version`): refused
    /// rather than silently dropping the fields this binary doesn't know. → 409.
    TooNew { found: u32, supported: u32 },
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StorageError::Io(e) => write!(f, "I/O error: {}", e),
            StorageError::Json(e) => write!(f, "JSON error: {}", e),
            StorageError::Conflict(msg) => write!(f, "{}", msg),
            StorageError::InvalidProfile(id) => write!(f, "Identifiant de profil invalide : « {id} »"),
            StorageError::Invalid(msg) => write!(f, "{}", msg),
            StorageError::NotFound(msg) => write!(f, "{}", msg),
            StorageError::TooNew { found, supported } => write!(
                f,
                "Données au format {found}, écrites par une version plus récente de Scrat \
                 (ce serveur lit jusqu'au format {supported}) : mets Scrat à jour."
            ),
        }
    }
}

impl From<std::io::Error> for StorageError {
    fn from(e: std::io::Error) -> Self { StorageError::Io(e) }
}

impl From<serde_json::Error> for StorageError {
    fn from(e: serde_json::Error) -> Self { StorageError::Json(e) }
}

impl From<&str> for StorageError {
    fn from(msg: &str) -> Self { StorageError::Conflict(msg.to_string()) }
}

impl From<String> for StorageError {
    fn from(msg: String) -> Self { StorageError::Conflict(msg) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EnvelopeType {
    LivretA,
    Ldds,
    Lep,
    Pea,
    PeaPme,
    Per,
    Pee,
    AssuranceVie,
    Cto,
    Pel,
    #[default]
    #[serde(other)]
    Other,
}

impl EnvelopeType {
    /// Derived grouping (safe / market / retirement) for the répartition views
    /// (replaces the old free-text `category` field).
    /// PEE = épargne salariale investie en fonds → marché (Régis 2026-06-12).
    pub fn category(&self) -> &'static str {
        match self {
            EnvelopeType::LivretA | EnvelopeType::Ldds | EnvelopeType::Lep | EnvelopeType::Pel => "safe",
            EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::AssuranceVie | EnvelopeType::Cto | EnvelopeType::Pee => "market",
            EnvelopeType::Per => "retirement",
            EnvelopeType::Other => "safe",
        }
    }

    /// Mirrors the frontend sidebarSection(): accounts whose perf is tracked.
    pub fn is_investment(&self) -> bool {
        matches!(
            self,
            EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::Cto
                | EnvelopeType::AssuranceVie | EnvelopeType::Per | EnvelopeType::Pee
        )
    }
}

/// Classe d'actif réelle (≠ enveloppe fiscale). Sert à la répartition du
/// patrimoine. None sur Account/Position = dérivation automatique.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetClass {
    Stocks,
    Bonds,
    FundsEuro,
    MoneyMarket,
    Cash,
    RealEstate,
    Crypto,
    Commodities,
    PrivateEquity,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
    #[serde(default)]
    pub target_history: HashMap<u16, f64>,
    /// Total money ever deposited into this account (initial + all contributions).
    /// When set, used for accurate capital gain calculation instead of summing entry contributions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_deposits: Option<f64>,
    #[serde(default)]
    pub envelope_type: EnvelopeType,
    /// ISO date the envelope was opened (PEA/PER/PEE). Inert in V1,
    /// feeds the fiscal maturity clocks in V2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening_date: Option<NaiveDate>,
    /// Set by the migration when the old category could not be mapped
    /// unambiguously. Cleared when the user confirms a type.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub needs_typing: bool,
    /// Old `category` field. Round-trips on disk (skip_serializing_if = None) so
    /// that a backup-failure fallback (load returns pristine data without persisting
    /// the migration) survives subsequent saves and the migration can retry on the
    /// next load. Once `migrate_envelope_types` consumes the value via `.take()`,
    /// `legacy_category` is `None` and the key is omitted from the next save.
    #[serde(default, rename = "category", skip_serializing_if = "Option::is_none")]
    pub legacy_category: Option<String>,
    /// Override manuel de la classe d'actif de la part cash du compte
    /// (= tout le compte s'il n'a pas de positions). None = dérivation auto.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_class: Option<AssetClass>,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub account_id: String,
    pub date: NaiveDate,
    pub contribution: f64,
    pub balance: f64,
    #[serde(default)]
    pub deductible: bool,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Property {
    pub id: String,
    pub label: String,
    pub purchase_price: f64,
    #[serde(default = "default_property_share")]
    pub share: f64,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PropertyUpdate {
    pub id: String,
    pub property_id: String,
    pub date: NaiveDate,
    pub estimated_value: f64,
    pub crd: f64,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharesAt {
    pub date: NaiveDate,
    pub shares: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tombstone {
    pub id: String,
    pub deleted_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Position {
    pub id: String,
    pub account_id: String,
    pub ticker: String,
    pub label: String,
    pub shares: f64,
    pub avg_cost: f64,
    /// Dated quantity events. Only what Yahoo can't know is historized:
    /// quantities change only when the user records an order. Past prices
    /// are refetched from Yahoo on demand.
    #[serde(default)]
    pub shares_history: Vec<SharesAt>,
    /// Override manuel de la classe d'actif du titre. None = Actions par défaut.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_class: Option<AssetClass>,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

impl Position {
    /// Shares held at `date`: latest event at or before that date.
    /// None when the history doesn't cover the date (pre-feature past).
    /// Robust to unsorted histories (e.g. hand-edited JSON).
    pub fn shares_at(&self, date: NaiveDate) -> Option<f64> {
        self.shares_history
            .iter()
            .filter(|s| s.date <= date)
            .max_by_key(|s| s.date)
            .map(|s| s.shares)
    }

    /// Record a quantity change. Same-day events collapse to the latest value.
    /// Assumes events are recorded chronologically (always "today" in practice);
    /// `shares_at` does not rely on this ordering.
    pub fn record_shares_event(&mut self, date: NaiveDate, shares: f64) {
        if let Some(last) = self.shares_history.last_mut() {
            if last.date == date {
                last.shares = shares;
                return;
            }
        }
        self.shares_history.push(SharesAt { date, shares });
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BadgeUnlock {
    pub unlocked_at: NaiveDate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UltimateTarget {
    pub amount: f64,
    pub target_date: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceOverride {
    pub account_id: String,
    pub month: String,   // "2026-05"
    pub included: bool,  // true = force-inclure un mois que l'auto-détection exclut
}

/// Version of the on-disk data format (`data.json` and export bundles).
/// Files written before versioning have no key → read as 0, which is
/// compatible with 1 (v1 only added the key itself). Bump it — and add a
/// step to `migrate_schema` — whenever a change is not backward compatible.
pub const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppData {
    /// See `SCHEMA_VERSION`. 0 = legacy file without the key.
    #[serde(default)]
    pub schema_version: u32,
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    #[serde(default)]
    pub properties: Vec<Property>,
    #[serde(default)]
    pub property_updates: Vec<PropertyUpdate>,
    pub objective_deadline: NaiveDate,
    #[serde(default)]
    pub badges: HashMap<String, BadgeUnlock>,
    #[serde(default)]
    pub ultimate_target: Option<UltimateTarget>,
    #[serde(default = "default_currency")]
    pub currency: String,
    #[serde(default)]
    pub positions: Vec<Position>,
    #[serde(default)]
    pub portfolio_snapshots: HashMap<String, f64>,
    #[serde(default)]
    pub tombstones: Vec<Tombstone>,
    #[serde(default)]
    pub pace_overrides: Vec<PaceOverride>,
    #[serde(default)]
    pub projection_interest_enabled: bool,
    #[serde(default = "default_interest_rate")]
    pub projection_interest_rate: f64,
    /// Stamp for scalar fields (currency, objective_deadline, ultimate_target).
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

fn default_property_share() -> f64 {
    1.0
}

fn default_currency() -> String {
    "EUR".into()
}

fn default_interest_rate() -> f64 {
    0.03
}

/// Default stamp for records loaded from pre-sync JSON. UNIX_EPOCH so any record
/// edited after migration always wins LWW against an untouched legacy record.
fn epoch() -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp(0, 0).unwrap()
}

impl AppData {
    /// Data of a brand-new profile: nothing at all. A new user (or a second
    /// household member) starts from a blank slate — no seeded accounts.
    pub fn empty() -> Self {
        let year = chrono::Local::now().date_naive().year();
        AppData {
            schema_version: SCHEMA_VERSION,
            accounts: vec![],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(year, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: epoch(),
        }
    }

    /// Test fixture: four typical French envelopes with round, fictitious
    /// amounts. Never written for a real profile (see `empty()`); kept `pub`
    /// because the integration tests under `tests/` link the library as-is.
    pub fn sample_data() -> Self {
        let acc = |id: &str, label: &str, initial: f64, target: f64, color: &str, envelope_type: EnvelopeType| Account {
            id: id.into(), label: label.into(), initial_balance: initial, target, color: color.into(),
            target_history: HashMap::new(), total_deposits: None, envelope_type, opening_date: None,
            needs_typing: false, legacy_category: None, asset_class: None, modified_at: epoch(),
        };
        AppData {
            accounts: vec![
                acc("livret-a", "Livret A", 18700.0, 22250.0, "#00ff9f", EnvelopeType::LivretA),
                acc("per", "PER", 3750.0, 6000.0, "#b388ff", EnvelopeType::Per),
                acc("pee", "PEE", 2100.0, 6000.0, "#ffb300", EnvelopeType::Pee),
                acc("pea", "PEA", 12500.0, 23000.0, "#00d4ff", EnvelopeType::Pea),
            ],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            ..AppData::empty()
        }
    }
}

/// Validates the schema version of a freshly parsed file and brings it up to
/// `SCHEMA_VERSION` in memory. Refuses files from a newer Scrat.
pub fn migrate_schema(data: &mut AppData) -> Result<(), StorageError> {
    if data.schema_version > SCHEMA_VERSION {
        return Err(StorageError::TooNew { found: data.schema_version, supported: SCHEMA_VERSION });
    }
    // 0 → 1: the key did not exist yet; nothing else changed.
    data.schema_version = SCHEMA_VERSION;
    Ok(())
}

// --- Web config ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebConfig {
    pub web_token: String,
    #[serde(default = "default_port")]
    pub port: u16,
}

fn default_port() -> u16 {
    3001
}

fn config_file_path() -> PathBuf {
    base_dir().join("config.json")
}

pub fn load_config() -> Result<WebConfig, StorageError> {
    load_or_init_config().map(|(config, _)| config)
}

/// Reads config.json, creating it (with a fresh access code) on the very
/// first start. The bool is true when it was just created — the server then
/// prints the first-login link once.
pub fn load_or_init_config() -> Result<(WebConfig, bool), StorageError> {
    let path = config_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path)?;
        Ok((serde_json::from_str(&content)?, false))
    } else {
        let config = WebConfig {
            web_token: Uuid::new_v4().to_string().replace("-", ""),
            port: 3001,
        };
        save_config(&config)?;
        Ok((config, true))
    }
}

pub fn save_config(config: &WebConfig) -> Result<(), StorageError> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(config)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

// --- Fiscal household model ---

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CeilingMode {
    #[default]
    Disabled,
    Exact,
    Estimated,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Declarant {
    pub profile_id: String,
    pub taxable_income: f64,
    #[serde(default)]
    pub ceiling_mode: CeilingMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceiling_amount: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,
    pub declarants: Vec<Declarant>,
    #[serde(default)]
    pub mutualize_ceilings: bool,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Households {
    #[serde(default)]
    pub households: Vec<Household>,
    #[serde(default)]
    pub tombstones: Vec<Tombstone>,
}

fn households_file_path() -> PathBuf {
    base_dir().join("households.json")
}

pub fn load_households() -> Result<Households, StorageError> {
    let path = households_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&content)?)
    } else {
        Ok(Households::default())
    }
}

pub fn save_households(hh: &Households) -> Result<(), StorageError> {
    let path = households_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(hh)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

/// Upsert a household, stamping `modified_at` so the write wins LWW during sync.
/// Validation stays at the command layer; this owns persistence + stamping.
pub fn set_household(mut household: Household) -> Result<(), StorageError> {
    let _guard = write_lock();
    household.modified_at = Utc::now();
    let mut hh = load_households()?;
    if let Some(existing) = hh.households.iter_mut().find(|h| h.id == household.id) {
        *existing = household;
    } else {
        hh.households.push(household);
    }
    save_households(&hh)
}

/// Remove a household.
pub fn delete_household(household_id: &str) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut hh = load_households()?;
    hh.households.retain(|h| h.id != household_id);
    save_households(&hh)
}

// --- Profile management ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub color: String,
}

// --- Read-only profile sharing ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareToken {
    pub id: String,
    pub token: String,
    pub label: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
    #[serde(default)]
    pub expires_at: Option<chrono::DateTime<chrono::Utc>>,
    /// Profil visible par ce lien. Les liens d'avant le périmètre n'en ont
    /// pas (ni foyer) : ils ouvrent encore tous les profils, à recréer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
    /// Lien « foyer » : les profils déclarants de ce foyer, résolus à chaque
    /// requête (un déclarant retiré du foyer n'est plus visible).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub household_id: Option<String>,
}

/// Ce qu'un nouveau lien de partage laisse voir : un profil, ou un foyer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShareTarget {
    Profile(String),
    Household(String),
}

impl ShareToken {
    /// Valide tant que `expires_at` est nul ou strictement après `now` ;
    /// à `now == expires_at` → invalide (borne exclusive).
    pub fn is_valid(&self, now: chrono::DateTime<chrono::Utc>) -> bool {
        self.expires_at.map_or(true, |e| e > now)
    }

    /// Profils visibles : `None` = tous (lien d'avant le périmètre). Un lien
    /// foyer dont le foyer a disparu ne voit plus rien.
    pub fn visible_profiles(&self, households: &[Household]) -> Option<Vec<String>> {
        if let Some(p) = &self.profile_id {
            return Some(vec![p.clone()]);
        }
        let h = self.household_id.as_ref()?;
        Some(
            households
                .iter()
                .find(|x| &x.id == h)
                .map(|x| x.declarants.iter().map(|d| d.profile_id.clone()).collect())
                .unwrap_or_default(),
        )
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ShareTokens {
    #[serde(default)]
    pub tokens: Vec<ShareToken>,
}

impl ShareTokens {
    /// Le ShareToken correspondant au secret `token` s'il existe ET n'est pas expiré.
    pub fn find_valid(&self, token: &str, now: chrono::DateTime<chrono::Utc>) -> Option<&ShareToken> {
        self.tokens.iter().find(|s| s.token == token && s.is_valid(now))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfilesConfig {
    pub profiles: Vec<Profile>,
}

pub(crate) fn base_dir() -> PathBuf {
    resolve_base_dir().unwrap_or_else(|e| panic!("{e}"))
}

/// Resolve the storage base directory without touching the filesystem.
///
/// Resolution order:
/// 1. `SCRAT_DATA_DIR` — explicit override (tests, CI, custom deployments).
/// 2. The real per-OS data path (iCloud Drive on macOS, etc.) — but ONLY when
///    `SCRAT_ALLOW_DEFAULT_DIR` is set. The running application opts in to this
///    in `run()`; nothing else does.
/// 3. Otherwise `Err` — so a misconfigured test or script fails loudly instead
///    of silently reading/writing the user's real data. This is the guard that
///    prevents a stray `save_data` from clobbering the real profile.
pub fn resolve_base_dir() -> Result<PathBuf, String> {
    // An empty value (`SCRAT_DATA_DIR=""`) must be treated as unset: falling
    // through here would resolve to `PathBuf::from("")` (the process cwd),
    // silently bypassing the guard below instead of failing loudly.
    if let Ok(custom) = std::env::var("SCRAT_DATA_DIR") {
        if !custom.is_empty() {
            return Ok(PathBuf::from(custom));
        }
    }

    if std::env::var_os("SCRAT_ALLOW_DEFAULT_DIR").is_none() {
        return Err(
            "Refusing to use the real data directory: neither SCRAT_DATA_DIR nor \
             SCRAT_ALLOW_DEFAULT_DIR is set. Tests must set SCRAT_DATA_DIR to a temp dir; \
             the application sets SCRAT_ALLOW_DEFAULT_DIR at startup."
                .to_string(),
        );
    }

    #[cfg(target_os = "macos")]
    {
        let home = dirs::home_dir().ok_or("Could not find home directory")?;
        Ok(home.join("Library/Mobile Documents/com~apple~CloudDocs/scrat"))
    }

    #[cfg(target_os = "windows")]
    {
        let home = dirs::home_dir().ok_or("Could not find home directory")?;
        let icloud = home.join("iCloudDrive").join("iCloud~is~workflow~my~friend").join("scrat");
        if icloud.exists() {
            Ok(icloud)
        } else {
            Ok(dirs::data_dir().ok_or("Could not find AppData directory")?.join("scrat"))
        }
    }

    // iOS (Phase 1): the app's own sandbox — `<container>/Library/Application Support/scrat`,
    // since on iOS `$HOME` (and thus dirs::data_dir) resolves inside the per-app container.
    // Deliberately NOT the general iCloud Drive folder used on macOS: the iOS sandbox cannot
    // reach it. The shared app iCloud container + Mac↔iPhone sync is Phase 2.
    #[cfg(target_os = "ios")]
    {
        Ok(dirs::data_dir().ok_or("Could not find data directory")?.join("scrat"))
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "ios")))]
    {
        Ok(dirs::data_dir().ok_or("Could not find data directory")?.join("scrat"))
    }
}

fn profiles_file_path() -> PathBuf {
    base_dir().join("profiles.json")
}

pub(crate) fn profile_dir(profile: &str) -> PathBuf {
    base_dir().join(profile)
}

/// Names that live next to the profile folders in the data dir and must
/// never be taken as a profile id (`cache` = SCRAT_CACHE_DIR in Docker,
/// /data/cache on the VM). `_trash` / `_backups` are excluded by the pattern.
const RESERVED_PROFILE_IDS: &[&str] = &["cache", "config", "profiles", "households", "shares"];

/// Single source of truth for profile ids. The id comes from the HTTP path and
/// becomes a folder name under the data dir: lowercase slug only
/// (`^[a-z0-9][a-z0-9_-]{0,63}$`), never a reserved name — which excludes
/// separators, `..`, absolute paths and collisions with the data dir's files.
/// The front builds ids with `uniqueProfileId` (same alphabet,
/// src/utils/profileId.ts). Rejected ids → `InvalidProfile` (HTTP 400).
pub fn validate_profile_id(id: &str) -> Result<(), StorageError> {
    let mut chars = id.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    let rest_ok = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !first_ok || !rest_ok || id.len() > 64 || RESERVED_PROFILE_IDS.contains(&id) {
        return Err(StorageError::InvalidProfile(id.to_string()));
    }
    Ok(())
}

/// Display names: trimmed, non-empty, at most 60 characters.
pub(crate) fn clean_profile_name(name: &str) -> Result<String, StorageError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(StorageError::Invalid("Le nom du profil ne peut pas être vide".into()));
    }
    if name.chars().count() > 60 {
        return Err(StorageError::Invalid("Le nom du profil est trop long (60 caractères max.)".into()));
    }
    Ok(name.to_string())
}

fn data_file_path(profile: &str) -> PathBuf {
    profile_dir(profile).join("data.json")
}

/// Profiles of this instance. A fresh install has none (and nothing is
/// written here): the first profile is created by the onboarding.
pub fn load_profiles() -> Result<ProfilesConfig, StorageError> {
    let path = profiles_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&content)?)
    } else {
        Ok(ProfilesConfig { profiles: vec![] })
    }
}

/// A profile exists if profiles.json lists it, or if it already has a
/// data.json (legacy profile missing from the list). No profile is implied:
/// a fresh install has none. Pure read.
pub fn profile_exists(id: &str) -> Result<bool, StorageError> {
    validate_profile_id(id)?;
    if data_file_path(id).exists() {
        return Ok(true);
    }
    Ok(load_profiles()?.profiles.iter().any(|p| p.id == id))
}

pub fn save_profiles(config: &ProfilesConfig) -> Result<(), StorageError> {
    let path = profiles_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(config)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

fn shares_file_path() -> PathBuf {
    base_dir().join("shares.json")
}

pub fn load_shares() -> Result<ShareTokens, StorageError> {
    let path = shares_file_path();
    if !path.exists() {
        return Ok(ShareTokens::default());
    }
    let content = fs::read_to_string(&path)?;
    Ok(serde_json::from_str(&content)?)
}

pub fn save_shares(shares: &ShareTokens) -> Result<(), StorageError> {
    let path = shares_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(shares)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

/// Génère un token capability limité à un profil ou à un foyer, et le
/// persiste. id + token = UUID v4 (hex). La cible doit exister.
pub fn add_share(
    label: String,
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
    target: ShareTarget,
) -> Result<ShareToken, StorageError> {
    let (profile_id, household_id) = match target {
        ShareTarget::Profile(id) => {
            if !profile_exists(&id)? {
                return Err(StorageError::NotFound(format!("Profil introuvable : « {id} »")));
            }
            (Some(id), None)
        }
        ShareTarget::Household(id) => {
            if !load_households()?.households.iter().any(|h| h.id == id) {
                return Err(StorageError::NotFound(format!("Foyer introuvable : « {id} »")));
            }
            (None, Some(id))
        }
    };
    let _guard = write_lock();
    let mut shares = load_shares()?;
    let token = ShareToken {
        id: Uuid::new_v4().simple().to_string(),
        token: Uuid::new_v4().simple().to_string(),
        label,
        created_at: chrono::Utc::now(),
        expires_at,
        profile_id,
        household_id,
    };
    shares.tokens.push(token.clone());
    save_shares(&shares)?;
    Ok(token)
}

/// Supprime par id. `true` si un partage a été retiré.
pub fn remove_share(id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut shares = load_shares()?;
    let before = shares.tokens.len();
    shares.tokens.retain(|s| s.id != id);
    let removed = shares.tokens.len() != before;
    if removed {
        save_shares(&shares)?;
    }
    Ok(removed)
}

// --- Data loading/saving (profile-aware) ---

pub fn load_data(profile: &str) -> Result<AppData, StorageError> {
    validate_profile_id(profile)?;
    let path = data_file_path(profile);
    if path.exists() {
        let content = fs::read_to_string(&path)?;

        // Cheap in-memory probe: does this file need migration at all?
        // If not, skip the lock entirely (common fast path after first migration).
        let mut probe: AppData = serde_json::from_str(&content)?;
        migrate_schema(&mut probe)?;
        if !migrate_envelope_types(&mut probe) {
            return Ok(probe);
        }

        // Migration is needed. Acquire the lock so that concurrent unlocked
        // readers (web server, quote loop, UI startup) cannot race:
        //   - two threads must not both see bak.exists()==false and then
        //     race to copy the file; the second would snapshot post-migration
        //     content into the backup.
        let _mig = migration_lock();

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
            save_data(profile, &data)?;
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

pub fn save_data(profile: &str, data: &AppData) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    if data.schema_version > SCHEMA_VERSION {
        return Err(StorageError::TooNew { found: data.schema_version, supported: SCHEMA_VERSION });
    }
    let path = data_file_path(profile);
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
    // .bak. The primary safeguard against the 2026-05-30 incident is the base_dir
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

pub fn add_entry(profile: &str, account_id: String, date: NaiveDate, contribution: f64, balance: f64, deductible: bool) -> Result<Entry, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    // Jamais d'entrée orpheline (id préfixé du foyer, compte supprimé ailleurs).
    if !data.accounts.iter().any(|a| a.id == account_id) {
        return Err(StorageError::Invalid(format!("Compte inconnu : « {account_id} »")));
    }
    // Auto-increment total_deposits when contribution > 0
    if contribution > 0.0 {
        if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            if let Some(ref mut td) = account.total_deposits {
                *td += contribution;
            }
        }
    }
    let entry = Entry {
        id: Uuid::new_v4().to_string(),
        account_id,
        date,
        contribution,
        balance,
        deductible,
        modified_at: Utc::now(),
    };
    data.entries.push(entry.clone());
    save_data(profile, &data)?;
    Ok(entry)
}

/// One operation of a batch import (CSV): same fields as `add_entry`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewEntry {
    pub account_id: String,
    pub date: NaiveDate,
    #[serde(default)]
    pub contribution: f64,
    pub balance: f64,
    #[serde(default)]
    pub deductible: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchReport {
    pub added: usize,
    /// Duplicates of an existing entry, or of an earlier line of the batch.
    pub skipped: usize,
}

/// Duplicate key of an operation: same account, same date, same balance to
/// the cent (the front computes the very same key for its preview).
fn entry_key(account_id: &str, date: NaiveDate, balance: f64) -> (String, NaiveDate, i64) {
    (account_id.to_string(), date, (balance * 100.0).round() as i64)
}

/// Adds a batch of operations in ONE write: either the whole batch is valid
/// (known accounts, finite numbers) and every non-duplicate line is added,
/// or nothing is written. `total_deposits` follows contributions like
/// `add_entry`.
pub fn add_entries(profile: &str, entries: Vec<NewEntry>) -> Result<BatchReport, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    for e in &entries {
        if !data.accounts.iter().any(|a| a.id == e.account_id) {
            return Err(StorageError::Invalid(format!("Compte inconnu dans l'import : « {} »", e.account_id)));
        }
        if !e.balance.is_finite() || !e.contribution.is_finite() {
            return Err(StorageError::Invalid(format!("Montant invalide le {} dans l'import", e.date)));
        }
    }
    let mut seen: std::collections::HashSet<_> =
        data.entries.iter().map(|e| entry_key(&e.account_id, e.date, e.balance)).collect();
    let mut report = BatchReport { added: 0, skipped: 0 };
    let now = Utc::now();
    for e in entries {
        if !seen.insert(entry_key(&e.account_id, e.date, e.balance)) {
            report.skipped += 1;
            continue;
        }
        if e.contribution > 0.0 {
            if let Some(td) = data.accounts.iter_mut().find(|a| a.id == e.account_id).and_then(|a| a.total_deposits.as_mut()) {
                *td += e.contribution;
            }
        }
        data.entries.push(Entry {
            id: Uuid::new_v4().to_string(),
            account_id: e.account_id,
            date: e.date,
            contribution: e.contribution,
            balance: e.balance,
            deductible: e.deductible,
            modified_at: now,
        });
        report.added += 1;
    }
    if report.added > 0 {
        save_data(profile, &data)?;
    }
    Ok(report)
}

pub fn delete_entry(profile: &str, entry_id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let Some(pos) = data.entries.iter().position(|e| e.id == entry_id) else {
        return Ok(false);
    };
    let removed = data.entries.remove(pos);
    // Miroir de add_entry : un versement positif avait été ajouté au Total versé
    // saisi ; le retirer, sinon corriger une saisie (supprimer + ressaisir) le
    // gonfle. Borné à 0 si l'utilisateur a entre-temps saisi un total plus bas.
    if removed.contribution > 0.0 {
        if let Some(account) = data.accounts.iter_mut().find(|a| a.id == removed.account_id) {
            if let Some(ref mut td) = account.total_deposits {
                *td = (*td - removed.contribution).max(0.0);
            }
        }
    }
    save_data(profile, &data)?;
    Ok(true)
}

pub fn set_yearly_targets_in_memory(data: &mut AppData, archive_year: u16, new_targets: &[(String, f64)]) {
    for account in &mut data.accounts {
        account.target_history.insert(archive_year, account.target);
        if let Some((_, new_target)) = new_targets.iter().find(|(id, _)| *id == account.id) {
            account.target = *new_target;
        }
        // Every account is touched (target_history rolled forward), so stamp all.
        account.modified_at = Utc::now();
    }
}

pub fn set_yearly_targets(profile: &str, archive_year: u16, new_targets: &[(String, f64)]) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    set_yearly_targets_in_memory(&mut data, archive_year, new_targets);
    save_data(profile, &data)
}

pub fn set_account_target(profile: &str, account_id: &str, target: f64) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.target = target;
        account.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

/// Latest known cash balance for an account: most recent entry's balance,
/// falling back to the initial balance when no entries exist.
pub fn latest_balance(data: &AppData, account: &Account) -> f64 {
    let mut entries: Vec<_> = data
        .entries
        .iter()
        .filter(|e| e.account_id == account.id)
        .collect();
    entries.sort_by_key(|e| e.date);
    entries.last().map(|e| e.balance).unwrap_or(account.initial_balance)
}

pub fn set_account_envelope_in_memory(
    data: &mut AppData,
    account_id: &str,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
) -> bool {
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.envelope_type = envelope_type;
        account.opening_date = opening_date;
        account.needs_typing = false;
        account.modified_at = Utc::now();
        true
    } else {
        false
    }
}

pub fn set_account_envelope(
    profile: &str,
    account_id: &str,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let updated = set_account_envelope_in_memory(&mut data, account_id, envelope_type, opening_date);
    if updated {
        save_data(profile, &data)?;
    }
    Ok(updated)
}

pub fn set_position_asset_class(profile: &str, position_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(pos) = data.positions.iter_mut().find(|p| p.id == position_id) {
        pos.asset_class = asset_class;
        pos.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn set_account_asset_class(profile: &str, account_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.asset_class = asset_class;
        account.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn add_property(profile: &str, label: String, purchase_price: f64, share: f64) -> Result<Property, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let property = Property {
        id: Uuid::new_v4().to_string(),
        label,
        purchase_price,
        share,
        modified_at: Utc::now(),
    };
    data.properties.push(property.clone());
    save_data(profile, &data)?;
    Ok(property)
}

pub fn delete_property(profile: &str, property_id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let len_before = data.properties.len();
    data.properties.retain(|p| p.id != property_id);
    let deleted = data.properties.len() < len_before;
    if deleted {
        // Cascade: drop the property's value updates so nothing orphans.
        data.property_updates.retain(|u| u.property_id != property_id);
        save_data(profile, &data)?;
    }
    Ok(deleted)
}

pub fn add_property_update(
    profile: &str,
    property_id: String,
    date: NaiveDate,
    estimated_value: f64,
    crd: f64,
) -> Result<PropertyUpdate, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if !data.properties.iter().any(|p| p.id == property_id) {
        return Err(StorageError::Invalid(format!("Bien inconnu : « {property_id} »")));
    }
    let update = PropertyUpdate {
        id: Uuid::new_v4().to_string(),
        property_id,
        date,
        estimated_value,
        crd,
        modified_at: Utc::now(),
    };
    data.property_updates.push(update.clone());
    save_data(profile, &data)?;
    Ok(update)
}

pub fn add_position(profile: &str, account_id: String, ticker: String, label: String, shares: f64, avg_cost: f64) -> Result<Position, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let today = chrono::Local::now().date_naive();
    let position = Position {
        id: Uuid::new_v4().to_string(),
        account_id,
        ticker,
        label,
        shares,
        avg_cost,
        shares_history: vec![SharesAt { date: today, shares }],
        asset_class: None,
        modified_at: Utc::now(),
    };
    data.positions.push(position.clone());
    save_data(profile, &data)?;
    Ok(position)
}

pub fn update_position(profile: &str, position_id: &str, shares: f64, avg_cost: f64) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(pos) = data.positions.iter_mut().find(|p| p.id == position_id) {
        if (pos.shares - shares).abs() > 1e-9 {
            pos.record_shares_event(chrono::Local::now().date_naive(), shares);
        }
        pos.shares = shares;
        pos.avg_cost = avg_cost;
        pos.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn delete_position(profile: &str, position_id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let len_before = data.positions.len();
    data.positions.retain(|p| p.id != position_id);
    let deleted = data.positions.len() < len_before;
    if deleted {
        save_data(profile, &data)?;
    }
    Ok(deleted)
}

pub fn delete_account(profile: &str, account_id: &str) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let len_before = data.accounts.len();
    data.accounts.retain(|a| a.id != account_id);
    let removed = data.accounts.len() < len_before;
    if removed {
        // Cascade: drop the account's entries, positions, and month-end
        // portfolio snapshots (keys "YYYY-MM_<id>") so nothing orphans.
        data.entries.retain(|e| e.account_id != account_id);
        data.positions.retain(|p| p.account_id != account_id);
        let suffix = format!("_{account_id}");
        data.portfolio_snapshots.retain(|k, _| {
            !(k.len() == 8 + account_id.len() && k.as_bytes().get(7) == Some(&b'_') && k.ends_with(&suffix))
        });
        save_data(profile, &data)?;
    }
    Ok(removed)
}

#[allow(clippy::too_many_arguments)]
pub fn add_account(
    profile: &str,
    label: String,
    envelope_type: EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<NaiveDate>,
    total_deposits: Option<f64>,
) -> Result<Account, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    // color is display-inert post-palette-refactor; default to the section hue.
    let color = if envelope_type.is_investment() { "#b388ff" } else { "#7c6fd8" };
    let account = Account {
        id: Uuid::new_v4().to_string(),
        label,
        initial_balance,
        target,
        color: color.to_string(),
        target_history: HashMap::new(),
        total_deposits,
        envelope_type,
        opening_date,
        needs_typing: false,
        legacy_category: None,
        asset_class: None,
        modified_at: Utc::now(),
    };
    data.accounts.push(account.clone());
    save_data(profile, &data)?;
    Ok(account)
}

#[allow(clippy::too_many_arguments)]
pub fn update_account(
    profile: &str,
    account_id: &str,
    label: String,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
    initial_balance: f64,
    total_deposits: Option<f64>,
) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.label = label;
        account.envelope_type = envelope_type;
        account.opening_date = opening_date;
        account.initial_balance = initial_balance;
        account.total_deposits = total_deposits;
        account.needs_typing = false;
        account.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn set_ultimate_target(profile: &str, amount: f64, target_date: Option<NaiveDate>) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.ultimate_target = Some(UltimateTarget { amount, target_date });
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}

/// Force-inclure (ou ré-exclure) un mois du calcul de rythme d'un compte.
/// Remplace tout override existant pour la même paire (compte, mois).
pub fn set_pace_override(
    profile: &str,
    account_id: &str,
    month: &str,
    included: bool,
) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.pace_overrides
        .retain(|o| !(o.account_id == account_id && o.month == month));
    data.pace_overrides.push(PaceOverride {
        account_id: account_id.to_string(),
        month: month.to_string(),
        included,
    });
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}

/// Active/désactive la surcouche d'intérêts composés et fixe le taux annuel.
pub fn set_projection_interest(
    profile: &str,
    enabled: bool,
    rate: f64,
) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.projection_interest_enabled = enabled;
    data.projection_interest_rate = rate;
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}

/// Remove the long-term objective entirely (back to "no target set").
pub fn clear_ultimate_target(profile: &str) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.ultimate_target = None;
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}

pub fn insert_portfolio_snapshots(profile: &str, snapshots: HashMap<String, f64>) -> Result<(), StorageError> {
    // not synced via LWW: snapshots are derived/recomputable from positions+quotes,
    // so they don't stamp modified_at and merge by union (older ∪ newer) instead.
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    for (key, value) in snapshots {
        data.portfolio_snapshots.insert(key, value);
    }
    save_data(profile, &data)?;
    Ok(())
}

/// Seed an initial shares event for legacy positions (created before
/// shares_history existed). One-shot: no-op once every position has history.
pub fn seed_shares_history(profile: &str) -> Result<bool, StorageError> {
    // not synced via LWW: one-shot migration that backfills missing history; it
    // deliberately does not bump modified_at so it never wins a sync clash.
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let today = chrono::Local::now().date_naive();
    let mut changed = false;
    for pos in &mut data.positions {
        if pos.shares_history.is_empty() {
            pos.record_shares_event(today, pos.shares);
            changed = true;
        }
    }
    if changed {
        save_data(profile, &data)?;
    }
    Ok(changed)
}

pub fn set_currency(profile: &str, currency: String) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.currency = currency;
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}

/// Unlocks a badge if not already present. Returns true if newly unlocked.
pub fn unlock_badge(profile: &str, badge_id: String, date: NaiveDate) -> Result<bool, StorageError> {
    // not synced via LWW: badges are a union-merged map (older ∪ newer in
    // merge_app_data), so an unlock never needs to win a per-record clash and
    // doesn't stamp modified_at.
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if data.badges.contains_key(&badge_id) {
        return Ok(false);
    }
    data.badges.insert(badge_id, BadgeUnlock { unlocked_at: date });
    save_data(profile, &data)?;
    Ok(true)
}

pub fn add_profile(mut profile: Profile) -> Result<(), StorageError> {
    validate_profile_id(&profile.id)?;
    profile.name = clean_profile_name(&profile.name)?;
    let _guard = write_lock();
    let mut config = load_profiles()?;
    // Single chokepoint for both the Tauri command and the HTTP handler: the
    // client generates the id from its own (possibly stale) profile list, so
    // two devices racing to add the same profile could otherwise both push
    // it, producing a duplicate id (React key collision downstream).
    if config.profiles.iter().any(|p| p.id == profile.id) {
        return Err("Un profil avec cet identifiant existe déjà".into());
    }
    config.profiles.push(profile);
    save_profiles(&config)?;
    Ok(())
}

fn profile_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Profil introuvable : « {id} »"))
}

/// Changes a profile's display name. The id (= folder name, referenced by
/// households and by every client) never changes.
pub fn rename_profile(id: &str, name: &str) -> Result<Profile, StorageError> {
    validate_profile_id(id)?;
    let name = clean_profile_name(name)?;
    let _guard = write_lock();
    let mut config = load_profiles()?;
    let profile = config.profiles.iter_mut().find(|p| p.id == id).ok_or_else(|| profile_not_found(id))?;
    profile.name = name;
    let renamed = profile.clone();
    save_profiles(&config)?;
    Ok(renamed)
}

/// Folder (inside the data dir) where deleted profiles and pre-restore
/// states are moved. Never purged automatically. `_` cannot start a profile id.
pub const TRASH_DIR: &str = "_trash";

/// `_trash/<YYYY-MM-DD_HHMMSS>-<name>`, made unique if needed.
pub(crate) fn new_trash_slot(name: &str) -> PathBuf {
    let stamp = chrono::Local::now().format("%Y-%m-%d_%H%M%S");
    let trash = base_dir().join(TRASH_DIR);
    let mut slot = trash.join(format!("{stamp}-{name}"));
    let mut n = 2;
    while slot.exists() {
        slot = trash.join(format!("{stamp}-{name}-{n}"));
        n += 1;
    }
    slot
}

/// Removes a profile from the instance. Nothing is erased: its folder moves to
/// `_trash/<date>-<id>/` (with a `profile.json` keeping its name and color), so
/// it can be restored by hand. The last profile cannot be deleted.
/// Returns the trash location, relative to the data dir.
///
/// Households that reference the profile are left as they are (a declarant
/// without data counts as zero); the UI warns about it.
pub fn delete_profile(id: &str) -> Result<String, StorageError> {
    validate_profile_id(id)?;
    let _guard = write_lock();
    let mut config = load_profiles()?;
    let index = config.profiles.iter().position(|p| p.id == id).ok_or_else(|| profile_not_found(id))?;
    if config.profiles.len() == 1 {
        return Err(StorageError::Conflict("Impossible de supprimer le dernier profil".into()));
    }
    let removed = config.profiles.remove(index);

    // Trash first (a failure leaves everything as it was), then the list.
    let slot = new_trash_slot(id);
    let source = profile_dir(id);
    let had_folder = source.exists();
    if had_folder {
        fs::create_dir_all(slot.parent().expect("trash slot has a parent"))?;
        fs::rename(&source, &slot)?;
    } else {
        fs::create_dir_all(&slot)?;
    }
    let saved = fs::write(slot.join("profile.json"), serde_json::to_string_pretty(&removed)?)
        .map_err(StorageError::from)
        .and_then(|_| save_profiles(&config));
    if let Err(e) = saved {
        // Put the folder back so the profile list and the disk stay consistent.
        let _ = fs::remove_file(slot.join("profile.json"));
        if had_folder {
            let _ = fs::rename(&slot, &source);
        } else {
            let _ = fs::remove_dir(&slot);
        }
        return Err(e);
    }
    let relative = slot.strip_prefix(base_dir()).unwrap_or(&slot).to_string_lossy().replace('\\', "/");
    Ok(relative)
}

// --- Envelope type migration ---

/// Lowercase + strip the accents that appear in French account labels.
fn normalize_label(label: &str) -> String {
    label
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'à' | 'â' => 'a',
            'î' | 'ï' => 'i',
            'ô' => 'o',
            'û' | 'ù' | 'ü' => 'u',
            _ => c,
        })
        .collect()
}

fn has_word(n: &str, w: &str) -> bool {
    n.split(|c: char| !c.is_alphanumeric()).any(|t| t == w)
}

/// Label heuristic for the category→envelope migration.
/// Multi-word patterns by substring; short acronyms on word boundaries
/// to avoid matching inside ordinary words ("Super livret", "perso").
fn envelope_type_from_label(label: &str) -> Option<EnvelopeType> {
    let n = normalize_label(label);
    if n.contains("assurance vie") || n.contains("assurance-vie") || has_word(&n, "av") {
        return Some(EnvelopeType::AssuranceVie);
    }
    if n.contains("livret a") { return Some(EnvelopeType::LivretA); }
    if has_word(&n, "ldds") || n.contains("livret dd") { return Some(EnvelopeType::Ldds); }
    if has_word(&n, "lep") { return Some(EnvelopeType::Lep); }
    if n.contains("pea-pme") || n.contains("pea pme") { return Some(EnvelopeType::PeaPme); }
    if has_word(&n, "pea") { return Some(EnvelopeType::Pea); }
    if has_word(&n, "per") { return Some(EnvelopeType::Per); }
    if has_word(&n, "pee") { return Some(EnvelopeType::Pee); }
    if n.contains("compte-titres") || has_word(&n, "cto") { return Some(EnvelopeType::Cto); }
    if has_word(&n, "pel") { return Some(EnvelopeType::Pel); }
    None
}

/// One-shot migration from the legacy `category` field to `envelope_type`.
/// Returns true when at least one account was migrated (caller must persist).
pub fn migrate_envelope_types(data: &mut AppData) -> bool {
    let mut changed = false;
    for acc in &mut data.accounts {
        let Some(category) = acc.legacy_category.take() else { continue };
        changed = true;
        // An account that already carries an explicit type (hand-edited or
        // partially migrated file with both keys) wins: only consume the key.
        if acc.envelope_type != EnvelopeType::Other {
            continue;
        }
        match envelope_type_from_label(&acc.label) {
            Some(t) => acc.envelope_type = t,
            None if category == "retirement" => acc.envelope_type = EnvelopeType::Per,
            None => {
                // safe/market: never guess between Livret A and LDDS — flag for the user instead.
                acc.envelope_type = EnvelopeType::Other;
                acc.needs_typing = true;
            }
        }
    }
    changed
}

#[cfg(test)]
mod sync_schema_tests {
    use super::*;

    #[test]
    fn legacy_entry_json_gets_epoch_modified_at() {
        // No `modified_at` key (pre-sync data) must deserialize to UNIX_EPOCH.
        let json = r#"{"id":"e1","account_id":"a1","date":"2026-01-01","contribution":100.0,"balance":100.0}"#;
        let e: Entry = serde_json::from_str(json).unwrap();
        assert_eq!(e.modified_at, DateTime::<Utc>::from_timestamp(0, 0).unwrap());
    }

    #[test]
    fn appdata_defaults_tombstones_and_modified_at() {
        let json = r#"{"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let d: AppData = serde_json::from_str(json).unwrap();
        assert!(d.tombstones.is_empty());
        assert_eq!(d.modified_at, DateTime::<Utc>::from_timestamp(0, 0).unwrap());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_account(label: &str, category: &str) -> Account {
        Account {
            id: "x".into(), label: label.into(), initial_balance: 0.0, target: 0.0,
            color: "#fff".into(), target_history: HashMap::new(), total_deposits: None,
            envelope_type: EnvelopeType::Other, opening_date: None, needs_typing: false,
            legacy_category: Some(category.into()), asset_class: None, modified_at: epoch(),
        }
    }

    #[test]
    fn test_migration_label_heuristic() {
        // (label, Some(expected)) → positive match; None → Other + needs_typing
        let cases: &[(&str, Option<EnvelopeType>)] = &[
            // --- positive matches (must still map identically) ---
            ("Livret A",            Some(EnvelopeType::LivretA)),
            ("LIVRET A Eva",        Some(EnvelopeType::LivretA)),
            ("LDDS",                Some(EnvelopeType::Ldds)),
            ("Livret DD Solidaire", Some(EnvelopeType::Ldds)),
            ("LEP",                 Some(EnvelopeType::Lep)),
            ("PEA-PME Bourso",      Some(EnvelopeType::PeaPme)),
            ("PEA",                 Some(EnvelopeType::Pea)),
            ("Mon pér",             Some(EnvelopeType::Per)),
            ("PEE entreprise",      Some(EnvelopeType::Pee)),
            // --- negative cases: must NOT match any known type ---
            ("Super livret",        None),
            ("Compte perso",        None),
            ("Livret perso",        None),
            ("Boursorama Espèces",  None),
            // assurance vie is now a positive match
            ("Assurance vie",       Some(EnvelopeType::AssuranceVie)),
        ];
        for (label, expected_type) in cases {
            let mut data = AppData::sample_data();
            data.accounts = vec![legacy_account(label, "safe")];
            assert!(migrate_envelope_types(&mut data));
            match expected_type {
                Some(t) => {
                    assert_eq!(&data.accounts[0].envelope_type, t, "label: {label}");
                    assert!(!data.accounts[0].needs_typing, "label: {label}");
                }
                None => {
                    assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Other,
                        "label: {label} should be Other");
                    assert!(data.accounts[0].needs_typing,
                        "label: {label} should need typing");
                }
            }
            assert!(data.accounts[0].legacy_category.is_none());
        }
    }

    #[test]
    fn test_migration_category_fallback() {
        let mut data = AppData::sample_data();
        data.accounts = vec![
            legacy_account("Retraite douce", "retirement"),
            legacy_account("Compte mystère", "safe"),
            legacy_account("Trading fou", "market"),
        ];
        assert!(migrate_envelope_types(&mut data));
        assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Per);
        assert!(!data.accounts[0].needs_typing);
        // safe/market: never guess — Other + needs_typing
        for acc in &data.accounts[1..] {
            assert_eq!(acc.envelope_type, EnvelopeType::Other);
            assert!(acc.needs_typing);
        }
    }

    #[test]
    fn test_migration_idempotent() {
        let mut data = AppData::sample_data();
        data.accounts = vec![legacy_account("Livret A", "safe")];
        assert!(migrate_envelope_types(&mut data));   // first run migrates
        assert!(!migrate_envelope_types(&mut data));  // second run is a no-op
    }

    #[test]
    fn test_migration_no_legacy_keys_is_noop() {
        // No legacy_category anywhere → nothing to do
        let mut data = AppData::sample_data();
        assert!(!migrate_envelope_types(&mut data));
    }

    #[test]
    fn test_migration_label_beats_category() {
        // Label "PEA" must win over the "retirement" category fallback.
        let mut data = AppData::sample_data();
        data.accounts = vec![legacy_account("PEA", "retirement")];
        assert!(migrate_envelope_types(&mut data));
        assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Pea,
            "label should take precedence over category");
        assert!(!data.accounts[0].needs_typing);
    }

    #[test]
    fn test_migration_never_overwrites_explicit_type() {
        // A file carrying BOTH keys (hand-edited or partially migrated): the
        // already-typed envelope wins; only legacy_category is cleared.
        let mut data = AppData::sample_data();
        let mut acc = legacy_account("Livret A", "safe");
        acc.envelope_type = EnvelopeType::Ldds; // explicitly typed
        data.accounts = vec![acc];
        assert!(migrate_envelope_types(&mut data)); // changed: legacy key consumed
        assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Ldds);
        assert!(!data.accounts[0].needs_typing);
    }

    #[test]
    fn test_opening_date_serde_roundtrip() {
        // Lock the wire format before the frontend depends on it (V2 clocks)
        let mut acc = legacy_account("PEA", "market");
        acc.legacy_category = None;
        acc.opening_date = NaiveDate::from_ymd_opt(2020, 1, 15);
        let json = serde_json::to_string(&acc).unwrap();
        assert!(json.contains("\"2020-01-15\""));
        let parsed: Account = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.opening_date, NaiveDate::from_ymd_opt(2020, 1, 15));
    }

    #[test]
    fn test_empty_data_has_no_accounts() {
        let data = AppData::empty();
        assert!(data.accounts.is_empty() && data.entries.is_empty());
        assert_eq!(data.schema_version, SCHEMA_VERSION);
    }

    #[test]
    fn test_sample_data_has_four_accounts() {
        let data = AppData::sample_data();
        assert_eq!(data.accounts.len(), 4);
        assert_eq!(data.accounts[0].id, "livret-a");
        assert_eq!(data.accounts[3].id, "pea");
    }

    #[test]
    fn test_serde_roundtrip() {
        let data = AppData::sample_data();
        let json = serde_json::to_string_pretty(&data).unwrap();
        let parsed: AppData = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.accounts.len(), 4);
        assert_eq!(parsed.objective_deadline, NaiveDate::from_ymd_opt(2026, 12, 31).unwrap());
    }

    #[test]
    fn test_entry_serde() {
        let entry = Entry {
            id: "test-id".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
            contribution: 500.0,
            balance: 13000.0,
            deductible: false,
            modified_at: epoch(),
        };
        let json = serde_json::to_string(&entry).unwrap();
        let parsed: Entry = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.contribution, 500.0);
        assert_eq!(parsed.balance, 13000.0);
        assert_eq!(parsed.date, NaiveDate::from_ymd_opt(2026, 3, 15).unwrap());
    }

    #[test]
    fn test_property_serde() {
        let prop = Property {
            id: "prop-1".into(),
            label: "Résidence principale".into(),
            purchase_price: 290000.0,
            share: 0.55,
            modified_at: epoch(),
        };
        let json = serde_json::to_string(&prop).unwrap();
        let parsed: Property = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.label, "Résidence principale");
        assert_eq!(parsed.purchase_price, 290000.0);
        assert_eq!(parsed.share, 0.55);
    }

    #[test]
    fn test_property_update_serde() {
        let update = PropertyUpdate {
            id: "upd-1".into(),
            property_id: "prop-1".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(),
            estimated_value: 320000.0,
            crd: 245000.0,
            modified_at: epoch(),
        };
        let json = serde_json::to_string(&update).unwrap();
        let parsed: PropertyUpdate = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.estimated_value, 320000.0);
        assert_eq!(parsed.crd, 245000.0);
    }

    #[test]
    fn test_backward_compat_no_properties() {
        let old_json = r#"{
            "accounts": [],
            "entries": [],
            "objective_deadline": "2026-12-31"
        }"#;
        let parsed: AppData = serde_json::from_str(old_json).unwrap();
        assert!(parsed.properties.is_empty());
        assert!(parsed.property_updates.is_empty());
    }

    #[test]
    fn test_backward_compat_no_badges_no_ultimate() {
        let old_json = r#"{
            "accounts": [],
            "entries": [],
            "objective_deadline": "2026-12-31"
        }"#;
        let parsed: AppData = serde_json::from_str(old_json).unwrap();
        assert!(parsed.badges.is_empty());
        assert!(parsed.ultimate_target.is_none());
    }

    #[test]
    fn test_badges_serde_roundtrip() {
        let mut data = AppData::sample_data();
        data.badges.insert("premier_pas".into(), BadgeUnlock {
            unlocked_at: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(),
        });
        data.ultimate_target = Some(UltimateTarget {
            amount: 500000.0,
            target_date: NaiveDate::from_ymd_opt(2040, 12, 31),
        });
        let json = serde_json::to_string_pretty(&data).unwrap();
        let parsed: AppData = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.badges.len(), 1);
        assert!(parsed.badges.contains_key("premier_pas"));
        let ut = parsed.ultimate_target.unwrap();
        assert_eq!(ut.amount, 500000.0);
    }

    #[test]
    fn test_set_yearly_targets_archives_old() {
        let mut data = AppData::sample_data();
        let old_target = data.accounts[0].target;
        set_yearly_targets_in_memory(&mut data, 2026, &[
            ("livret-a".into(), 25000.0),
            ("per".into(), 7000.0),
            ("pee".into(), 7000.0),
            ("pea".into(), 28000.0),
        ]);
        assert_eq!(data.accounts[0].target_history.get(&2026), Some(&old_target));
        assert_eq!(data.accounts[0].target, 25000.0);
        assert_eq!(data.accounts[3].target, 28000.0);
    }

    #[test]
    fn test_position_serde() {
        let pos = Position {
            id: "pos-1".into(),
            account_id: "pea".into(),
            ticker: "CW8.PA".into(),
            label: "Amundi MSCI World".into(),
            shares: 12.0,
            avg_cost: 450.0,
            shares_history: vec![],
            asset_class: None,
            modified_at: epoch(),
        };
        let json = serde_json::to_string(&pos).unwrap();
        let parsed: Position = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.ticker, "CW8.PA");
        assert_eq!(parsed.shares, 12.0);
    }

    #[test]
    fn test_backward_compat_no_positions() {
        let old_json = r#"{
            "accounts": [],
            "entries": [],
            "objective_deadline": "2026-12-31"
        }"#;
        let parsed: AppData = serde_json::from_str(old_json).unwrap();
        assert!(parsed.positions.is_empty());
    }

    #[test]
    fn test_envelope_type_snake_case_roundtrip() {
        let json = serde_json::to_string(&EnvelopeType::LivretA).unwrap();
        assert_eq!(json, "\"livret_a\"");
        let parsed: EnvelopeType = serde_json::from_str("\"pea_pme\"").unwrap();
        assert_eq!(parsed, EnvelopeType::PeaPme);
    }

    #[test]
    fn test_envelope_type_unknown_falls_back_to_other() {
        // Forward-compat: an unknown V-future type opened by this binary must not crash
        let parsed: EnvelopeType = serde_json::from_str("\"unknown_future_type\"").unwrap();
        assert_eq!(parsed, EnvelopeType::Other);
    }

    #[test]
    fn test_account_legacy_file_parses_and_keeps_category() {
        let old_json = r##"{
            "id": "a1", "label": "Livret A", "initial_balance": 100.0,
            "target": 200.0, "color": "#fff", "category": "safe"
        }"##;
        let acc: Account = serde_json::from_str(old_json).unwrap();
        assert_eq!(acc.envelope_type, EnvelopeType::Other);
        assert_eq!(acc.legacy_category.as_deref(), Some("safe"));
        assert!(!acc.needs_typing);

        // While legacy_category is Some, the key round-trips on disk so that an
        // intermediate save (backup-failure fallback) does not silently discard it.
        let out_with = serde_json::to_string(&acc).unwrap();
        assert!(out_with.contains("\"category\":"), "category must round-trip while Some");

        // Once the migration consumes it via take(), the key disappears from the output.
        let mut acc_consumed = acc.clone();
        acc_consumed.legacy_category = None;
        let out_none = serde_json::to_string(&acc_consumed).unwrap();
        assert!(!out_none.contains("category"), "category must be absent after migration");
    }

    #[test]
    fn test_legacy_category_survives_intermediate_save_and_migration_retries() {
        // Simulates the backup-failure fallback: load returns pristine data
        // (legacy_category still Some). A subsequent save must preserve the key on
        // disk, so the migration can retry on the next load.
        let acc = Account {
            id: "a1".into(), label: "Super livret".into(), initial_balance: 0.0,
            target: 0.0, color: "#fff".into(), target_history: HashMap::new(),
            total_deposits: None, envelope_type: EnvelopeType::Other,
            opening_date: None, needs_typing: false,
            legacy_category: Some("safe".into()), asset_class: None, modified_at: epoch(),
        };

        // Step 1: serialize as save_data would (intermediate save, no migration).
        let serialized = serde_json::to_string(&acc).unwrap();
        assert!(serialized.contains("\"category\":"),
            "legacy key must persist through an intermediate save");

        // Step 2: re-parse as load_data would on the next launch.
        let reparsed: Account = serde_json::from_str(&serialized).unwrap();
        assert_eq!(reparsed.legacy_category.as_deref(), Some("safe"),
            "legacy key must survive the round-trip");

        // Step 3: migration now succeeds — label doesn't match, so Other + needs_typing.
        let mut data = AppData::sample_data();
        data.accounts = vec![reparsed];
        assert!(migrate_envelope_types(&mut data), "migration must run on retry");
        assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Other);
        assert!(data.accounts[0].needs_typing);
        assert!(data.accounts[0].legacy_category.is_none());

        // Step 4: post-migration save must NOT contain "category".
        let post_migration = serde_json::to_string(&data.accounts[0]).unwrap();
        assert!(!post_migration.contains("category"),
            "category must be gone after migration consumes it");
    }

    #[test]
    fn test_envelope_category_derivation() {
        assert_eq!(EnvelopeType::LivretA.category(), "safe");
        assert_eq!(EnvelopeType::Ldds.category(), "safe");
        assert_eq!(EnvelopeType::Lep.category(), "safe");
        assert_eq!(EnvelopeType::Pea.category(), "market");
        assert_eq!(EnvelopeType::PeaPme.category(), "market");
        assert_eq!(EnvelopeType::AssuranceVie.category(), "market");
        assert_eq!(EnvelopeType::Per.category(), "retirement");
        // PEE = épargne salariale investie en fonds → marché (Régis 2026-06-12)
        assert_eq!(EnvelopeType::Pee.category(), "market");
        assert_eq!(EnvelopeType::Other.category(), "safe");
    }

    #[test]
    fn test_household_serde_roundtrip() {
        let h = Households {
            households: vec![Household {
                id: "foyer-1".into(),
                label: "Foyer".into(),
                parts: 2.0,
                declarants: vec![
                    Declarant { profile_id: "regis".into(), taxable_income: 45000.0,
                        ceiling_mode: CeilingMode::Disabled, ceiling_amount: None },
                    Declarant { profile_id: "eva".into(), taxable_income: 38000.0,
                        ceiling_mode: CeilingMode::Disabled, ceiling_amount: None },
                ],
                mutualize_ceilings: false,
                modified_at: epoch(),
            }],
            tombstones: vec![],
        };
        let json = serde_json::to_string(&h).unwrap();
        let parsed: Households = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.households[0].declarants.len(), 2);
        assert_eq!(parsed.households[0].parts, 2.0);
    }

    #[test]
    fn test_entry_deductible_defaults_false_on_legacy() {
        let old = r#"{"id":"e1","account_id":"per","date":"2026-01-10","contribution":1000.0,"balance":1000.0}"#;
        let e: Entry = serde_json::from_str(old).unwrap();
        assert!(!e.deductible);
    }

    #[test]
    fn test_entry_deductible_roundtrip() {
        let e = Entry {
            id: "e1".into(), account_id: "per".into(),
            date: NaiveDate::from_ymd_opt(2026, 1, 10).unwrap(),
            contribution: 1000.0, balance: 1000.0, deductible: true,
            modified_at: epoch(),
        };
        let json = serde_json::to_string(&e).unwrap();
        assert!(json.contains("\"deductible\":true"));
        let parsed: Entry = serde_json::from_str(&json).unwrap();
        assert!(parsed.deductible);
    }

    #[test]
    fn test_declarant_ceiling_defaults_on_legacy() {
        let old = r#"{"profile_id":"regis","taxable_income":45000.0}"#;
        let d: Declarant = serde_json::from_str(old).unwrap();
        assert_eq!(d.ceiling_mode, CeilingMode::Disabled);
        assert!(d.ceiling_amount.is_none());
    }

    #[test]
    fn test_household_mutualize_defaults_false_on_legacy() {
        let old = r#"{"id":"f","label":"F","parts":2.0,"declarants":[]}"#;
        let h: Household = serde_json::from_str(old).unwrap();
        assert!(!h.mutualize_ceilings);
    }

    #[test]
    fn test_ceiling_mode_snake_case() {
        assert_eq!(serde_json::to_string(&CeilingMode::Exact).unwrap(), "\"exact\"");
        let m: CeilingMode = serde_json::from_str("\"estimated\"").unwrap();
        assert_eq!(m, CeilingMode::Estimated);
    }

    #[test]
    fn test_set_account_envelope_in_memory() {
        let mut data = AppData::sample_data();
        data.accounts[0].needs_typing = true;
        set_account_envelope_in_memory(
            &mut data, "livret-a", EnvelopeType::Ldds,
            Some(NaiveDate::from_ymd_opt(2020, 6, 1).unwrap()),
        );
        assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Ldds);
        assert_eq!(data.accounts[0].opening_date, NaiveDate::from_ymd_opt(2020, 6, 1));
        assert!(!data.accounts[0].needs_typing); // confirming any type clears the flag
    }

    #[test]
    fn test_assurance_vie_snake_case() {
        assert_eq!(serde_json::to_string(&EnvelopeType::AssuranceVie).unwrap(), "\"assurance_vie\"");
        let t: EnvelopeType = serde_json::from_str("\"assurance_vie\"").unwrap();
        assert_eq!(t, EnvelopeType::AssuranceVie);
    }

    #[test]
    fn test_assurance_vie_category_is_market() {
        assert_eq!(EnvelopeType::AssuranceVie.category(), "market");
    }

    #[test]
    fn test_migration_label_assurance_vie() {
        assert_eq!(envelope_type_from_label("Mon Assurance Vie Linxea"), Some(EnvelopeType::AssuranceVie));
        assert_eq!(envelope_type_from_label("assurance-vie"), Some(EnvelopeType::AssuranceVie));
    }

    #[test]
    fn test_cto_pel_serde_and_category() {
        assert_eq!(serde_json::to_string(&EnvelopeType::Cto).unwrap(), "\"cto\"");
        assert_eq!(serde_json::to_string(&EnvelopeType::Pel).unwrap(), "\"pel\"");
        assert_eq!(EnvelopeType::Cto.category(), "market");
        assert_eq!(EnvelopeType::Pel.category(), "safe");
    }

    #[test]
    fn test_cto_pel_label_heuristic() {
        assert_eq!(envelope_type_from_label("Mon CTO Bourso"), Some(EnvelopeType::Cto));
        assert_eq!(envelope_type_from_label("compte-titres"), Some(EnvelopeType::Cto));
        assert_eq!(envelope_type_from_label("PEL"), Some(EnvelopeType::Pel));
    }

    #[test]
    fn position_without_shares_history_deserializes_with_empty_vec() {
        let json = r#"{"id":"p1","account_id":"pea","ticker":"BNP.PA","label":"BNP","shares":35.0,"avg_cost":60.0}"#;
        let pos: Position = serde_json::from_str(json).unwrap();
        assert!(pos.shares_history.is_empty());
    }

    #[test]
    fn shares_at_returns_last_event_at_or_before_date() {
        let pos = Position {
            id: "p1".into(), account_id: "pea".into(), ticker: "BNP.PA".into(),
            label: "BNP".into(), shares: 42.0, avg_cost: 60.0,
            shares_history: vec![
                SharesAt { date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(), shares: 35.0 },
                SharesAt { date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(), shares: 42.0 },
            ],
            asset_class: None,
            modified_at: epoch(),
        };
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 2, 1).unwrap()), None);
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 3, 1).unwrap()), Some(35.0));
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 5, 30).unwrap()), Some(35.0));
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 7, 1).unwrap()), Some(42.0));
    }

    #[test]
    fn record_shares_event_appends_and_replaces_same_day() {
        let mut pos = Position {
            id: "p1".into(), account_id: "pea".into(), ticker: "BNP.PA".into(),
            label: "BNP".into(), shares: 35.0, avg_cost: 60.0, shares_history: vec![],
            asset_class: None,
            modified_at: epoch(),
        };
        let d1 = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let d2 = NaiveDate::from_ymd_opt(2026, 6, 12).unwrap();
        pos.record_shares_event(d1, 35.0);
        pos.record_shares_event(d2, 40.0);
        pos.record_shares_event(d2, 42.0); // same-day edit replaces, no duplicate
        assert_eq!(pos.shares_history.len(), 2);
        assert_eq!(pos.shares_at(d2), Some(42.0));
    }

    #[test]
    fn shares_at_is_robust_to_unsorted_history() {
        let pos = Position {
            id: "p1".into(), account_id: "pea".into(), ticker: "BNP.PA".into(),
            label: "BNP".into(), shares: 42.0, avg_cost: 60.0,
            shares_history: vec![
                SharesAt { date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(), shares: 42.0 },
                SharesAt { date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(), shares: 35.0 },
            ],
            asset_class: None,
            modified_at: epoch(),
        };
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 5, 1).unwrap()), Some(35.0));
        assert_eq!(pos.shares_at(NaiveDate::from_ymd_opt(2026, 7, 1).unwrap()), Some(42.0));
    }

    #[test]
    fn share_token_is_valid_until_expiry() {
        use chrono::{Utc, Duration};
        let now = Utc::now();
        let no_expiry = ShareToken {
            id: "a".into(), token: "t".into(), label: "Marie".into(),
            created_at: now, expires_at: None, profile_id: None, household_id: None,
        };
        let future = ShareToken { expires_at: Some(now + Duration::hours(1)), ..no_expiry.clone() };
        let past   = ShareToken { expires_at: Some(now - Duration::hours(1)), ..no_expiry.clone() };
        let exact  = ShareToken { expires_at: Some(now), ..no_expiry.clone() };
        assert!(no_expiry.is_valid(now), "pas d'expiration → toujours valide");
        assert!(future.is_valid(now), "expiration future → valide");
        assert!(!past.is_valid(now), "expiration passée → invalide");
        assert!(!exact.is_valid(now), "expiration exactement now → invalide");
    }

    #[test]
    fn shares_find_valid_matches_token_and_skips_expired() {
        use chrono::{Utc, Duration};
        let now = Utc::now();
        let mk = |id: &str, tok: &str, exp: Option<i64>| ShareToken {
            id: id.into(), token: tok.into(), label: "x".into(), created_at: now,
            expires_at: exp.map(|h| now + Duration::hours(h)), profile_id: None, household_id: None,
        };
        let shares = ShareTokens { tokens: vec![mk("1", "good", None), mk("2", "stale", Some(-1))] };
        assert_eq!(shares.find_valid("good", now).map(|s| s.id.clone()), Some("1".into()));
        assert!(shares.find_valid("stale", now).is_none(), "token expiré → None");
        assert!(shares.find_valid("nope", now).is_none(), "token inconnu → None");
    }

    #[test]
    fn add_and_update_account_persist_total_deposits() {
        with_temp_data_dir(|| {
            let a = add_account("regis", "PER".into(), EnvelopeType::Per, 3750.0, 6000.0, None, Some(3405.0)).unwrap();
            assert_eq!(a.total_deposits, Some(3405.0));

            update_account("regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, Some(3905.0)).unwrap();
            let data = load_data("regis").unwrap();
            assert_eq!(data.accounts.iter().find(|x| x.id == a.id).unwrap().total_deposits, Some(3905.0));

            update_account("regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, None).unwrap();
            let data = load_data("regis").unwrap();
            assert_eq!(data.accounts.iter().find(|x| x.id == a.id).unwrap().total_deposits, None);
        });
    }

    #[test]
    fn delete_entry_reverts_its_total_deposits_increment() {
        // add_entry ajoute un versement positif au « Total versé » ; le supprimer
        // (saisie erronée, ou correction = suppression + nouvelle saisie) doit
        // le retirer, sinon le versé gonfle à chaque correction.
        with_temp_data_dir(|| {
            let d = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
            let td = |id: &str| load_data("regis").unwrap().accounts.iter().find(|x| x.id == id).unwrap().total_deposits;
            let a = add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None, Some(1000.0)).unwrap();

            let e = add_entry("regis", a.id.clone(), d, 500.0, 1500.0, false).unwrap();
            assert_eq!(td(&a.id), Some(1500.0));
            assert!(delete_entry("regis", &e.id).unwrap());
            assert_eq!(td(&a.id), Some(1000.0));

            // Correction : suppression puis nouvelle saisie → versé inchangé.
            let e = add_entry("regis", a.id.clone(), d, 300.0, 1300.0, false).unwrap();
            delete_entry("regis", &e.id).unwrap();
            add_entry("regis", a.id.clone(), d, 300.0, 1300.0, false).unwrap();
            assert_eq!(td(&a.id), Some(1300.0));

            // Un retrait n'a jamais touché le versé : sa suppression non plus.
            let w = add_entry("regis", a.id.clone(), d, -200.0, 1100.0, false).unwrap();
            delete_entry("regis", &w.id).unwrap();
            assert_eq!(td(&a.id), Some(1300.0));

            // Valeur saisie à la main plus basse que le versement : bornée à 0.
            let big = add_entry("regis", a.id.clone(), d, 5000.0, 6300.0, false).unwrap();
            update_account("regis", &a.id, "PEA".into(), EnvelopeType::Pea, None, 0.0, Some(100.0)).unwrap();
            delete_entry("regis", &big.id).unwrap();
            assert_eq!(td(&a.id), Some(0.0));

            // Sans Total versé saisi, rien n'est inventé.
            let b = add_account("regis", "CTO".into(), EnvelopeType::Cto, 0.0, 0.0, None, None).unwrap();
            let e = add_entry("regis", b.id.clone(), d, 400.0, 400.0, false).unwrap();
            delete_entry("regis", &e.id).unwrap();
            assert_eq!(td(&b.id), None);
        });
    }

    #[test]
    fn entries_and_property_updates_refuse_an_unknown_target() {
        // Une saisie qui vise un compte (ou un bien) absent — id préfixé du
        // foyer « regis:pea », client resté sur un compte supprimé ailleurs —
        // était écrite telle quelle : une entrée orpheline, invisible, jamais
        // nettoyée. Elle est refusée, et rien n'est écrit.
        with_temp_data_dir(|| {
            let d = NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
            let a = add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None, None).unwrap();
            let p = add_property("regis", "Maison".into(), 300_000.0, 0.5).unwrap();
            let before = fs::read_to_string(data_file_path("regis")).unwrap();

            assert!(matches!(add_entry("regis", format!("regis:{}", a.id), d, 100.0, 100.0, false), Err(StorageError::Invalid(_))));
            assert!(matches!(add_entry("regis", "inconnu".into(), d, 100.0, 100.0, false), Err(StorageError::Invalid(_))));
            assert!(matches!(add_property_update("regis", "inconnu".into(), d, 1.0, 0.0), Err(StorageError::Invalid(_))));
            assert_eq!(fs::read_to_string(data_file_path("regis")).unwrap(), before, "rien n'est écrit");

            // Les cibles connues passent toujours.
            add_entry("regis", a.id.clone(), d, 100.0, 100.0, false).unwrap();
            add_property_update("regis", p.id.clone(), d, 310_000.0, 0.0).unwrap();
            let data = load_data("regis").unwrap();
            assert_eq!((data.entries.len(), data.property_updates.len()), (1, 1));
        });
    }

    fn with_temp_data_dir<T>(f: impl FnOnce() -> T) -> T {
        let _g = crate::TEST_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("scrat-shares-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("SCRAT_DATA_DIR", &dir);

        struct DataDirGuard(std::path::PathBuf);
        impl Drop for DataDirGuard {
            fn drop(&mut self) {
                std::env::remove_var("SCRAT_DATA_DIR");
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = DataDirGuard(dir);
        f()
    }

    #[test]
    fn share_target_must_exist() {
        with_temp_data_dir(|| {
            let err = add_share("x".into(), None, ShareTarget::Profile("zzz".into())).unwrap_err();
            assert!(matches!(err, StorageError::NotFound(_)), "{err}");
            let err = add_share("x".into(), None, ShareTarget::Household("nope".into())).unwrap_err();
            assert!(matches!(err, StorageError::NotFound(_)), "{err}");
            assert!(add_share("x".into(), None, ShareTarget::Profile("../x".into())).is_err());
            assert!(load_shares().unwrap().tokens.is_empty(), "rien de créé");
        });
    }

    #[test]
    fn legacy_share_without_target_still_loads_and_sees_everything() {
        // shares.json d'avant le périmètre : ni profile_id ni household_id.
        let legacy: ShareTokens = serde_json::from_str(
            r#"{"tokens":[{"id":"a","token":"t","label":"Marie","created_at":"2026-06-01T00:00:00Z","expires_at":null}]}"#,
        ).unwrap();
        let t = &legacy.tokens[0];
        assert!(t.profile_id.is_none() && t.household_id.is_none());
        assert_eq!(t.visible_profiles(&[]), None, "tous les profils");
        // Relu puis réécrit : toujours sans cible (pas de null inventé).
        let json = serde_json::to_string(&legacy).unwrap();
        assert!(!json.contains("profile_id") && !json.contains("household_id"));
    }

    #[test]
    fn visible_profiles_of_a_profile_or_household_share() {
        let now = chrono::Utc::now();
        let base = ShareToken {
            id: "a".into(), token: "t".into(), label: "x".into(), created_at: now, expires_at: None,
            profile_id: None, household_id: None,
        };
        let decl = |p: &str| Declarant { profile_id: p.into(), taxable_income: 0.0, ceiling_mode: Default::default(), ceiling_amount: None };
        let foyer = Household {
            id: "f".into(), label: "Foyer".into(), parts: 2.0, declarants: vec![decl("eva"), decl("regis")],
            mutualize_ceilings: false, modified_at: now,
        };
        let one = ShareToken { profile_id: Some("eva".into()), ..base.clone() };
        assert_eq!(one.visible_profiles(&[foyer.clone()]), Some(vec!["eva".to_string()]));
        let both = ShareToken { household_id: Some("f".into()), ..base.clone() };
        assert_eq!(both.visible_profiles(&[foyer]), Some(vec!["eva".to_string(), "regis".to_string()]));
        assert_eq!(both.visible_profiles(&[]), Some(vec![]), "foyer disparu : plus rien");
    }

    #[test]
    fn shares_persist_add_and_remove() {
        with_temp_data_dir(|| {
            assert!(load_shares().unwrap().tokens.is_empty());
            add_profile(Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into() }).unwrap();

            let created = add_share("Marie".into(), None, ShareTarget::Profile("eva".into())).unwrap();
            assert_eq!(created.label, "Marie");
            assert_eq!(created.profile_id.as_deref(), Some("eva"));
            assert!(!created.token.is_empty() && !created.id.is_empty());

            let loaded = load_shares().unwrap();
            assert_eq!(loaded.tokens.len(), 1);
            assert_eq!(loaded.find_valid(&created.token, chrono::Utc::now()).map(|s| s.id.clone()),
                       Some(created.id.clone()));

            assert!(remove_share(&created.id).unwrap(), "remove existant → true");
            assert!(load_shares().unwrap().tokens.is_empty());
            assert!(!remove_share(&created.id).unwrap(), "remove inexistant → false");
        });
    }

    #[test]
    fn test_set_projection_interest_persists() {
        with_temp_data_dir(|| {
            set_projection_interest("regis", true, 0.05).unwrap();
            let data = load_data("regis").unwrap();
            assert!(data.projection_interest_enabled);
            assert!((data.projection_interest_rate - 0.05).abs() < 1e-9);
        });
    }

    #[test]
    fn add_profile_rejects_duplicate_id() {
        // Cross-device race: two clients (Mac + iPhone) each compute the new
        // profile's id from their own local list, so they can generate the
        // same id and both try to push it. The server must be the chokepoint
        // that refuses the second one rather than creating a duplicate entry.
        with_temp_data_dir(|| {
            let before = load_profiles().unwrap().profiles.len();
            add_profile(Profile { id: "eva".into(), name: "Eva".into(), color: "#f472b6".into() }).unwrap();
            assert_eq!(load_profiles().unwrap().profiles.len(), before + 1);

            let err = add_profile(Profile { id: "eva".into(), name: "Eva bis".into(), color: "#000".into() })
                .expect_err("duplicate id must be rejected");
            assert_eq!(err.to_string(), "Un profil avec cet identifiant existe déjà");

            let config = load_profiles().unwrap();
            assert_eq!(config.profiles.len(), before + 1, "no second entry must have been created");
            assert_eq!(config.profiles.iter().filter(|p| p.id == "eva").count(), 1);
        });
    }

    #[test]
    fn validate_profile_id_accepts_safe_slugs_only() {
        // L'id de profil devient un nom de dossier : tout ce qui n'est pas un slug
        // sûr (séparateur, «..», majuscule, accent, nom réservé) est refusé.
        for ok in ["eva", "regis", "bianca", "jean-pierre", "profil-2", "a_b", "0"] {
            assert!(validate_profile_id(ok).is_ok(), "{ok} doit être accepté");
        }
        let too_long = "a".repeat(65);
        for bad in ["", "..", ".", "../x", "..\\x", "a/b", "/abs", "Eva", "éva", "-x", "_x", " x", "x ",
                    "a.b", "cache", "config", "profiles", "households", "shares", "_trash", too_long.as_str()] {
            assert!(
                matches!(validate_profile_id(bad), Err(StorageError::InvalidProfile(_))),
                "{bad:?} doit être refusé"
            );
        }
        assert!(validate_profile_id(&"a".repeat(64)).is_ok());
    }

    #[test]
    fn load_data_never_writes_and_rejects_unsafe_ids() {
        with_temp_data_dir(|| {
            let base = resolve_base_dir().unwrap();
            // Profil sans fichier : données vides (premier lancement neutre) en
            // mémoire, rien sur disque.
            let data = load_data("zzz").unwrap();
            assert!(data.accounts.is_empty(), "aucun compte semé");
            assert!(!base.join("zzz").exists(), "une lecture ne doit pas créer de dossier");
            assert!(matches!(load_data("../escaped"), Err(StorageError::InvalidProfile(_))));
            assert!(!base.join("../escaped").exists());
            assert!(matches!(save_data("../escaped", &data), Err(StorageError::InvalidProfile(_))));
            assert!(!base.join("../escaped").exists());
        });
    }

    #[test]
    fn profile_exists_reads_without_writing() {
        with_temp_data_dir(|| {
            let base = resolve_base_dir().unwrap();
            // Sans profiles.json, aucun profil n'est implicite (premier lancement
            // neutre : pas de « regis » par défaut), et rien n'est écrit.
            assert!(!profile_exists("regis").unwrap());
            assert!(!profile_exists("zzz").unwrap());
            assert!(!base.join("profiles.json").exists());
            // Listé dans profiles.json, sans data.json : existe.
            add_profile(Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into() }).unwrap();
            assert!(profile_exists("eva").unwrap());
            assert!(!base.join("eva").exists());
            // Un dossier de données existant suffit (profil hérité absent de profiles.json).
            save_data("legacy", &AppData::empty()).unwrap();
            assert!(profile_exists("legacy").unwrap());
            assert!(matches!(profile_exists("../x"), Err(StorageError::InvalidProfile(_))));
        });
    }

    #[test]
    fn add_profile_rejects_unsafe_id() {
        with_temp_data_dir(|| {
            let err = add_profile(Profile { id: "../x".into(), name: "X".into(), color: "#000".into() })
                .expect_err("id dangereux refusé");
            assert!(matches!(err, StorageError::InvalidProfile(_)));
            assert!(!load_profiles().unwrap().profiles.iter().any(|p| p.id == "../x"));
        });
    }

    #[test]
    fn resolve_base_dir_treats_empty_scrat_data_dir_as_unset() {
        // A set-but-empty SCRAT_DATA_DIR (`Some("")`) must NOT be treated as
        // "set": it used to resolve to `PathBuf::from("")` (the process cwd —
        // `/app` in the headless Docker image, ephemeral), silently bypassing
        // the guard instead of failing loudly. Empty must fall through exactly
        // like unset, so without SCRAT_ALLOW_DEFAULT_DIR the call must refuse.
        let _lock = crate::TEST_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prev_data_dir = std::env::var("SCRAT_DATA_DIR").ok();
        let prev_allow_default = std::env::var("SCRAT_ALLOW_DEFAULT_DIR").ok();

        struct EnvGuard { prev_data_dir: Option<String>, prev_allow_default: Option<String> }
        impl Drop for EnvGuard {
            fn drop(&mut self) {
                match &self.prev_data_dir {
                    Some(v) => std::env::set_var("SCRAT_DATA_DIR", v),
                    None => std::env::remove_var("SCRAT_DATA_DIR"),
                }
                match &self.prev_allow_default {
                    Some(v) => std::env::set_var("SCRAT_ALLOW_DEFAULT_DIR", v),
                    None => std::env::remove_var("SCRAT_ALLOW_DEFAULT_DIR"),
                }
            }
        }
        let _guard = EnvGuard { prev_data_dir, prev_allow_default };

        std::env::set_var("SCRAT_DATA_DIR", "");
        std::env::remove_var("SCRAT_ALLOW_DEFAULT_DIR");

        let resolved = resolve_base_dir();
        assert!(
            resolved.is_err(),
            "empty SCRAT_DATA_DIR must fall through to the default-dir guard (and refuse \
             without SCRAT_ALLOW_DEFAULT_DIR), not resolve to PathBuf::from(\"\"); got {:?}",
            resolved
        );
    }

}
