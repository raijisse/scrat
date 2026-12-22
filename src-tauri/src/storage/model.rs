//! Modèle de données de Scrat : les structures sérialisées (`data.json`,
//! `profiles.json`, `households.json`, `shares.json`, `config.json`), le numéro
//! de format, les migrations en mémoire et les validations. Aucune entrée-sortie
//! ici : la persistance est dans les backends (`json.rs`), les écritures métier
//! dans `ops.rs`.

pub use crate::loans::{Loan, LoanAdjustment, LoanInsurancePeriod};
use super::imports::ImportRecord;
pub use crate::plans::{FeeModel, OccurrenceStatus, PlanKind, PlanOccurrence, RecurringPlan};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fmt;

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
    /// Erreur du moteur SQLite (backend `sqlite`), hors règles métier. → 500.
    Database(String),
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
            StorageError::Database(msg) => write!(f, "Erreur de base de données : {msg}"),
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
    /// Taux annuel du fonds euros d'une assurance-vie ou d'un PER (0,025 =
    /// 2,5 %), facultatif : projection de la part en fonds euros et intérêts
    /// estimés au 31/12, comme un livret (v7, lot F).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub euro_fund_rate: Option<f64>,
    /// Compte tenu hors de France : à déclarer chaque printemps (formulaire 3916).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub abroad: bool,
    /// L'argent du compte peut servir aux projets (v13) ; None : selon son type,
    /// un PER non (retraite), tout autre compte oui.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub for_projects: Option<bool>,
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
    /// Opération qui a créé la saisie (`AppData.operations`) ; None : saisie
    /// d'avant les opérations, ou d'une ancienne route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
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
    /// Date d'achat : durée de détention de la plus-value immobilière
    /// (exit_tax.rs). None : inconnue (format ≤ 6), impôt non estimé.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purchase_date: Option<NaiveDate>,
    /// Usage du bien ; None : non renseigné, impôt de plus-value non estimé.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<PropertyUsage>,
}

/// Usage d'un bien : la résidence principale est exonérée de plus-value et
/// abattue de 30 % à l'IFI ; une résidence secondaire ou un bien locatif paie
/// la plus-value immobilière des particuliers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PropertyUsage {
    Principale,
    Secondaire,
    Locatif,
}

impl PropertyUsage {
    pub fn as_str(self) -> &'static str {
        match self {
            PropertyUsage::Principale => "principale",
            PropertyUsage::Secondaire => "secondaire",
            PropertyUsage::Locatif => "locatif",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "principale" => Some(PropertyUsage::Principale),
            "secondaire" => Some(PropertyUsage::Secondaire),
            "locatif" => Some(PropertyUsage::Locatif),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PropertyUpdate {
    pub id: String,
    pub property_id: String,
    pub date: NaiveDate,
    pub estimated_value: f64,
    /// CRD saisi avec le relevé. None : relevé fait alors que le bien avait un
    /// prêt (l'échéancier fait foi) ; sans prêt, le dernier CRD saisi avant lui.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crd: Option<f64>,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
    /// Opération qui a créé le relevé (voir `Entry::operation_id`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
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

/// Ce que vaut un mois repéré du rythme (lot D, P3) : versé chaque mois (il
/// compte dans la moyenne), chaque année (son excédent sur la moyenne, ÷ 12)
/// ou une seule fois (hors rythme).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaceRule {
    Monthly,
    Yearly,
    Once,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceOverride {
    pub account_id: String,
    pub month: String,   // "2026-05"
    pub included: bool,  // true = force-inclure un mois que l'auto-détection exclut
    /// Règle choisie à la main (v7). Absente : `included` (vrai = chaque mois,
    /// faux = une fois), comme avant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule: Option<PaceRule>,
}

impl PaceOverride {
    pub fn effective_rule(&self) -> PaceRule {
        self.rule.unwrap_or(if self.included { PaceRule::Monthly } else { PaceRule::Once })
    }
}

/// Part visée d'une classe d'actifs dans le patrimoine financier classé (lot
/// D, P5), en % ; les cibles d'un profil somment à 100.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AllocationTarget {
    pub asset_class: AssetClass,
    pub pct: f64,
}

/// Abonnement de consommation (v8) : téléphone, box, assurance, streaming…
/// Saisi une fois pour en voir le coût ; jamais une opération ni un compte.
/// `debit_date` est un jour de prélèvement : il donne le jour du mois, et le
/// mois des prélèvements quand ils ne sont pas mensuels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Subscription {
    pub id: String,
    pub label: String,
    /// Montant d'un prélèvement.
    pub amount: f64,
    /// 1, 2, 3, 6 ou 12 mois entre deux prélèvements.
    pub every_months: u32,
    pub debit_date: NaiveDate,
    /// Payé à deux (compte joint) plutôt que par ce profil seul.
    #[serde(default)]
    pub shared: bool,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Où en est un projet (v10) : en cours, ou terminé (« C'est fait ? »).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectStatus {
    #[default]
    Active,
    Done,
}

/// Type d'un projet (v12) : autre (défaut), bien immobilier, objectif de patrimoine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectKind {
    #[default]
    Other,
    Property,
    NetWorth,
}

/// Crédit d'un projet (v12) : taux annuel en fraction, durée en mois, et
/// exactement un de la mensualité / du montant emprunté.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoanTerms {
    pub rate: f64,
    pub months: u32,
    #[serde(default)]
    pub payment: Option<f64>,
    #[serde(default)]
    pub principal: Option<f64>,
}

/// Bien d'un profil (v12), vendu pour financer un projet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PropertyRef {
    pub profile_id: String,
    pub property_id: String,
}

/// Projet épinglé d'un profil (v12) ; `project_profile_id` nul = son propre projet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectPin {
    #[serde(default)]
    pub project_profile_id: Option<String>,
    pub project_id: String,
}

/// Id du projet issu de l'ancienne cible patrimoniale (migration v12).
pub const OBJECTIVE_PROJECT_ID: &str = "objectif-patrimoine";

/// Projet : une somme à réunir (une montre, un voyage, un apport), avec une
/// date facultative (v10). `month` : « AAAA-MM ». L'argent est mis de côté
/// par compte dans `ProjectPart`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub label: String,
    /// Montant à réunir, net d'impôt (facultatif : un bien peut être sans prix, v12).
    pub amount: Option<f64>,
    #[serde(default)]
    pub kind: ProjectKind,
    #[serde(default)]
    pub notary_rate: Option<f64>,
    #[serde(default)]
    pub loan: Option<LoanTerms>,
    #[serde(default)]
    pub sale: Option<PropertyRef>,
    #[serde(default)]
    pub month: Option<String>,
    /// Projet du foyer : visible dans la vue perso de chacun.
    #[serde(default)]
    pub shared: bool,
    /// Reste dans le patrimoine (un apport devient un bien) plutôt que dépensé.
    #[serde(default)]
    pub keeps_value: bool,
    #[serde(default)]
    pub status: ProjectStatus,
    #[serde(default)]
    pub done_at: Option<NaiveDate>,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Titre suivi dans Marchés (v11), dans l'ordre d'ajout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchItem {
    pub ticker: String,
    pub label: String,
    /// Jour d'ajout : « Depuis le suivi » part de sa clôture.
    pub added_at: NaiveDate,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Sens d'une alerte de prix : sous ou au-dessus d'un seuil.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertDirection {
    Below,
    Above,
}

/// Alerte de prix d'un titre (v11), suivi ou détenu : une par titre et par profil.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PriceAlert {
    pub ticker: String,
    pub direction: AlertDirection,
    pub price: f64,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Argent mis de côté sur un compte de ce profil pour un projet (v10), le
/// sien ou un projet commun stocké chez l'autre (`project_profile_id`).
/// Part prévue = `base_amount` + `monthly` × mois écoulés depuis
/// `base_month` (« AAAA-MM ») jusqu'à la dernière saisie du compte.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectPart {
    pub project_profile_id: String,
    pub project_id: String,
    pub account_id: String,
    pub base_amount: f64,
    pub base_month: String,
    pub monthly: f64,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Part d'une zone géographique dans un actif (v5). Les parts d'un ticker
/// somment à 1 ; la zone est un libellé du front (`src/utils/tickerGeo.ts`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ZoneWeight {
    pub zone: String,
    pub weight: f64,
}

/// Genre d'une opération (plan 2026-11-12 §4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OpKind {
    Deposit,
    Withdrawal,
    Interest,
    Dividend,
    Correction,
    Releve,
    Buy,
    Sell,
    Fee,
    PositionFix,
    PropertyValuation,
}

impl OpKind {
    /// Ses saisies portent un solde constaté (ancre), pas un montant ajouté.
    pub fn sets_balance(self) -> bool {
        matches!(self, OpKind::Correction | OpKind::Releve)
    }
}

/// Valeur d'avant une opération, gardée quand l'opération inverse ne la
/// redonnerait pas au bit près (nombre historique non arrondi). `date` :
/// l'événement de parts visé ; None : le total (parts, total versé).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Exact {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<NaiveDate>,
    pub before: f64,
    pub after: f64,
}

/// Ce qu'une opération a changé, pour pouvoir l'annuler (en ordre inverse).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Effect {
    /// Saisie créée.
    Entry { entry_id: String },
    /// Ligne créée (retirée à l'annulation si rien d'autre ne la vise).
    PositionCreated { position_id: String },
    /// Parts : `delta` ajouté à `date` et après ; `row_created` : l'événement
    /// du jour `date` a été créé par l'opération.
    Shares {
        position_id: String,
        date: NaiveDate,
        delta: f64,
        row_created: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        exact: Vec<Exact>,
    },
    /// PRU. `basis` : coût d'acquisition qu'un achat (ou un dividende
    /// réinvesti) mélange au PRU, 0 sinon ; `shares` : parts de la ligne juste
    /// avant l'opération. Annuler ou modifier une opération rejoue le PRU de
    /// la ligne dans l'ordre du journal à partir d'elle (pas de formule inverse).
    AvgCost {
        position_id: String,
        before: f64,
        after: f64,
        basis: f64,
        #[serde(default)]
        shares: f64,
    },
    AssetClass { position_id: String, before: Option<AssetClass> },
    TotalDeposits {
        account_id: String,
        delta: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exact: Option<Exact>,
    },
    /// Relevé de bien, dans le profil `profile_id` (bien commun : un par copie).
    /// `replaced` : les relevés de la copie au même jour, retirés par lui (un
    /// relevé par bien et par jour), rendus tels quels à leur rang à l'annulation.
    PropertyUpdate {
        profile_id: String,
        update_id: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        replaced: Vec<ReplacedStatement>,
    },
    /// Cours saisi d'une ligne sans cotation (`AppData.manual_quotes`), au
    /// jour du relevé ; `before` : celui du même jour qu'il a remplacé.
    ManualQuote {
        ticker: String,
        date: NaiveDate,
        price: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        before: Option<f64>,
    },
}

/// Un relevé de bien remplacé, et son rang dans `property_updates`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReplacedStatement {
    pub index: usize,
    pub update: PropertyUpdate,
}

/// Une opération enregistrée : un geste de l'utilisateur, appliqué en une
/// écriture. Une opération sur plusieurs profils (relevé d'un bien commun)
/// est enregistrée dans chacun sous le même id.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Operation {
    pub id: String,
    pub kind: OpKind,
    pub date: NaiveDate,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    /// La demande telle que reçue : une modification la rejoue.
    pub request: serde_json::Value,
    pub effects: Vec<Effect>,
    pub created_at: DateTime<Utc>,
    pub modified_at: DateTime<Utc>,
}

/// Version of the on-disk data format (`data.json` and export bundles).
/// Files written before versioning have no key → read as 0, which is
/// compatible with 1 (v1 only added the key itself). Bump it — and add a
/// step to `migrate_schema` — whenever a change is not backward compatible.
/// v2 : journal des opérations (`operations`, `operation_id`).
/// v3 : prêts (`loans`, `loan_adjustments`, `loan_insurance_periods`), CRD
/// d'un relevé facultatif.
/// v4 : versements programmés (`plans`, `plan_occurrences`).
/// v5 : zones géographiques des actifs (`ticker_zones`).
/// v6 : alertes « À surveiller » déjà ouvertes (`seen_insights`).
/// v7 : périmètre 0.4. Lot A, fiscalité : compte hors de France (`abroad`),
/// année du plafond PER (`ceiling_year`), année de naissance d'un profil
/// (`birth_year`). Lot B, patrimoine : date d'achat et usage des biens
/// (`Property.purchase_date`, `usage`). Lot D, projection : règle d'un mois
/// repéré du rythme (`pace_overrides.rule`), allocation cible (`allocation_targets`).
/// Lot C, le point : cadence d'un versement programmé (`RecurringPlan.every_months`, 1 par défaut).
/// Lot E, foyer : enfants à charge, statut du couple, enfants de chaque déclarant.
/// Lot F, lignes : taux du fonds euros d'un compte (`euro_fund_rate`),
/// cours saisis des lignes sans cotation (`manual_quotes`).
/// v8 : abonnements de consommation (`subscriptions`).
/// v9 : projets (`projects`) et réserve de précaution (`project_reserve`).
/// v10 : projets sans date, terminés (status, done_at) et parts mises de côté (project_parts).
/// v11 : titres suivis (watchlist) et alertes de prix (price_alerts).
/// v12 : types de projet, financement, épinglage.
/// v13 : comptes qui servent aux projets (`Account.for_projects`).
/// v14 : imports de relevés (`imports`), jetons agent (`ShareToken.kind`).
pub const SCHEMA_VERSION: u32 = 14;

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
    /// Projet épinglé du profil (v12).
    #[serde(default)]
    pub pinned_project: Option<ProjectPin>,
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
    /// Journal des opérations, dans l'ordre de création (v2).
    #[serde(default)]
    pub operations: Vec<Operation>,
    /// Prêts (v3). Bien commun : une copie par profil, sous le même id.
    #[serde(default)]
    pub loans: Vec<Loan>,
    #[serde(default)]
    pub loan_adjustments: Vec<LoanAdjustment>,
    #[serde(default)]
    pub loan_insurance_periods: Vec<LoanInsurancePeriod>,
    /// Versements programmés et DCA (v4), dans leur ordre.
    #[serde(default)]
    pub plans: Vec<RecurringPlan>,
    /// Échéances confirmées ou passées (v4) ; les dues sont calculées.
    #[serde(default)]
    pub plan_occurrences: Vec<PlanOccurrence>,
    /// Bank statement imports (v14), oldest first.
    #[serde(default)]
    pub imports: Vec<ImportRecord>,
    /// Zones géographiques saisies, par ticker (v5) ; un ticker absent suit
    /// la table par défaut du front.
    #[serde(default)]
    pub ticker_zones: BTreeMap<String, Vec<ZoneWeight>>,
    /// Alertes « À surveiller » déjà ouvertes par cette personne (v6) : clé
    /// stable de l'alerte → date de première ouverture (`AAAA-MM-JJ`).
    #[serde(default)]
    pub seen_insights: BTreeMap<String, String>,
    /// Cours saisis à la main des lignes sans cotation (une UC absente de
    /// Yahoo), par ticker puis par date (v7, lot F). Une cotation trouvée
    /// passe toujours devant.
    #[serde(default)]
    pub manual_quotes: BTreeMap<String, BTreeMap<NaiveDate, f64>>,
    /// Allocation cible par classe d'actifs (v7, lot D) ; vide = pas de cible.
    #[serde(default)]
    pub allocation_targets: Vec<AllocationTarget>,
    /// Abonnements de consommation (v8), dans l'ordre de saisie.
    #[serde(default)]
    pub subscriptions: Vec<Subscription>,
    /// Projets (v9), dans l'ordre de saisie.
    #[serde(default)]
    pub projects: Vec<Project>,
    /// Réserve de précaution (v9) : ce que les projets ne touchent pas.
    #[serde(default)]
    pub project_reserve: f64,
    /// Parts mises de côté par ce profil, sur ses propres comptes (v10).
    #[serde(default)]
    pub project_parts: Vec<ProjectPart>,
    /// Titres suivis dans Marchés (v11), 20 au plus.
    #[serde(default)]
    pub watchlist: Vec<WatchItem>,
    /// Alertes de prix (v11), une par titre.
    #[serde(default)]
    pub price_alerts: Vec<PriceAlert>,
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
pub(crate) fn epoch() -> DateTime<Utc> {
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
            pinned_project: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: epoch(),
            operations: vec![],
            loans: vec![],
            loan_adjustments: vec![],
            loan_insurance_periods: vec![],
            plans: vec![],
            plan_occurrences: vec![],
            imports: vec![],
            ticker_zones: BTreeMap::new(),
            seen_insights: BTreeMap::new(),
            manual_quotes: BTreeMap::new(),
            allocation_targets: vec![],
            subscriptions: vec![],
            projects: vec![],
            project_reserve: 0.0,
            project_parts: vec![],
            watchlist: vec![],
            price_alerts: vec![],
        }
    }

    /// Test fixture: four typical French envelopes with round, fictitious
    /// amounts. Never written for a real profile (see `empty()`); kept `pub`
    /// because the integration tests under `tests/` link the library as-is.
    pub fn sample_data() -> Self {
        let acc = |id: &str, label: &str, initial: f64, target: f64, color: &str, envelope_type: EnvelopeType| Account {
            id: id.into(), label: label.into(), initial_balance: initial, target, color: color.into(),
            target_history: HashMap::new(), total_deposits: None, envelope_type, opening_date: None,
            needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None, abroad: false, for_projects: None, modified_at: epoch(),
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
    // 1 → 2: `operations` and `operation_id` start empty (serde defaults).
    // 2 → 3: no loan yet, and every stored `crd` is a number (Some).
    // 3 → 4: no recurring plan yet (serde defaults).
    // 4 → 5: no zone entered yet (serde defaults).
    // 5 → 6: no alert seen yet (serde defaults).
    // 6 → 7: no account abroad (serde default) ; the PER ceiling, the birth
    //        year, the children and the couple status live in households.json
    //        / profiles.json (read as 2026 / none / none / married) ;
    //        no purchase date nor usage on any property ;
    //        pace overrides keep `included` (rule None), no allocation target ;
    //        every recurring plan is monthly (serde default `every_months` = 1) ;
    //        no euro-fund rate nor typed price (lot F).
    // 7 → 8: no subscription yet (serde defaults).
    // 8 → 9: no project, no reserve yet (serde defaults).
    // 9 → 10: months stay set, every project active, no part (serde defaults).
    // 10 → 11: no followed stock, no price alert (serde defaults).
    // 11 → 12: projects are `other` (serde defaults) ; a positive `ultimate_target`
    //          becomes the pinned net-worth project (unless already converted/pinned).
    if data.schema_version < 12 && data.pinned_project.is_none()
        && !data.projects.iter().any(|p| p.id == OBJECTIVE_PROJECT_ID)
    {
        if let Some(t) = data.ultimate_target.as_ref().filter(|t| t.amount > 0.0) {
            data.projects.push(Project {
                id: OBJECTIVE_PROJECT_ID.into(),
                label: "Objectif patrimoine".into(),
                amount: Some(t.amount),
                kind: ProjectKind::NetWorth,
                notary_rate: None,
                loan: None,
                sale: None,
                month: t.target_date.map(|d| d.format("%Y-%m").to_string()),
                shared: false,
                keeps_value: true,
                status: ProjectStatus::Active,
                done_at: None,
                modified_at: data.modified_at,
            });
            data.pinned_project = Some(ProjectPin { project_profile_id: None, project_id: OBJECTIVE_PROJECT_ID.into() });
        }
    }
    // 12 → 13: every account follows its type for projects (serde default None).
    // 13 → 14: no statement import yet (serde defaults) ; agent tokens live in
    //          shares.json (`kind` absent = read link).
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

// --- Fiscal household model ---

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CeilingMode {
    #[default]
    Disabled,
    Exact,
    Estimated,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Declarant {
    pub profile_id: String,
    pub taxable_income: f64,
    #[serde(default)]
    pub ceiling_mode: CeilingMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceiling_amount: Option<f64>,
    /// Année des versements que `ceiling_amount` plafonne (celle de l'avis qui
    /// le donne). Absente sur un plafond saisi avant : 2026 (`LEGACY_CEILING_YEAR`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceiling_year: Option<i32>,
    /// Couple « en couple » : enfants rattachés à ce déclarant, qui fixent les
    /// parts de son foyer fiscal. Absent : aucun (ou couple marié, dont les
    /// enfants sont ceux du foyer).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub children: Option<u32>,
    /// Moins-values en report au 1er janvier de `loss_carry_year`, lues sur
    /// l'avis d'impôt : celles d'avant le journal des opérations (realized.ts).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loss_carry: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loss_carry_year: Option<i32>,
}

/// Année prêtée à un plafond PER saisi avant que l'année soit enregistrée.
pub const LEGACY_CEILING_YEAR: i32 = 2026;

/// Statut d'un couple de déclarants. Mariés ou pacsés : imposition commune,
/// un seul foyer fiscal (le calcul est le même pour les deux, d'où un seul
/// choix). En couple (concubinage) : chacun est son propre foyer fiscal ; la
/// vue Foyer et les biens communs restent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CoupleStatus {
    #[default]
    Married,
    Cohabiting,
}

impl CoupleStatus {
    pub fn is_married(&self) -> bool {
        *self == CoupleStatus::Married
    }
}

/// Default : les littéraux (tests surtout) ne nomment que ce qu'ils fixent.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,
    pub declarants: Vec<Declarant>,
    #[serde(default)]
    pub mutualize_ceilings: bool,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
    /// Enfants à charge du foyer. Absent : jamais saisi (foyer d'avant le
    /// format 7) ; les parts, elles, sont toujours enregistrées.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub children: Option<u32>,
    /// Absent : mariés ou pacsés (tous les foyers d'avant le format 7).
    #[serde(default, skip_serializing_if = "CoupleStatus::is_married")]
    pub status: CoupleStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Households {
    #[serde(default)]
    pub households: Vec<Household>,
    #[serde(default)]
    pub tombstones: Vec<Tombstone>,
}

// --- Profile management ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub color: String,
    /// Année de naissance, facultative : un versement PER après 70 ans n'est
    /// plus déductible (LF 2026).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub birth_year: Option<i32>,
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
    /// `read`: read-only share link; `agent`: token for the MCP endpoint (v14).
    #[serde(default)]
    pub kind: ShareKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShareKind {
    #[default]
    Read,
    Agent,
}

impl ShareKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ShareKind::Read => "read",
            ShareKind::Agent => "agent",
        }
    }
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
pub(crate) fn entry_key(account_id: &str, date: NaiveDate, balance: f64) -> (String, NaiveDate, i64) {
    (account_id.to_string(), date, (balance * 100.0).round() as i64)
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

/// Retire les relevés du bien `property_id` datés `date`, avec leur rang
/// (croissant) : un bien n'a qu'un relevé par jour, celui qu'on enregistre
/// les remplace. Deux relevés le même jour se lisaient « le dernier saisi
/// fait foi » : l'autre restait, invisible, et pouvait être faux.
pub fn take_same_day_statements(data: &mut AppData, property_id: &str, date: NaiveDate) -> Vec<ReplacedStatement> {
    let at: Vec<usize> = data
        .property_updates
        .iter()
        .enumerate()
        .filter(|(_, u)| u.property_id == property_id && u.date == date)
        .map(|(i, _)| i)
        .collect();
    let mut out: Vec<ReplacedStatement> =
        at.iter().rev().map(|&index| ReplacedStatement { index, update: data.property_updates.remove(index) }).collect();
    out.reverse();
    out
}

/// Remet les relevés retirés par `take_same_day_statements`, chacun à son
/// rang : remis dans l'ordre croissant, chacun retrouve sa place.
pub fn restore_statements(data: &mut AppData, replaced: &[ReplacedStatement]) {
    for r in replaced {
        let at = r.index.min(data.property_updates.len());
        data.property_updates.insert(at, r.update.clone());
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

/// Folder (inside the data dir) where deleted profiles and pre-restore
/// states are moved. Never purged automatically. `_` cannot start a profile id.
pub const TRASH_DIR: &str = "_trash";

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
            legacy_category: Some(category.into()), asset_class: None, euro_fund_rate: None, modified_at: epoch(),
            abroad: false, for_projects: None,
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
            operation_id: None,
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
            purchase_date: None,
            usage: None,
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
            crd: Some(245000.0),
            modified_at: epoch(),
            operation_id: None,
        };
        let json = serde_json::to_string(&update).unwrap();
        assert!(json.contains("\"crd\":245000.0"), "{json}");
        let parsed: PropertyUpdate = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.estimated_value, 320000.0);
        assert_eq!(parsed.crd, Some(245000.0));
    }

    #[test]
    fn a_v2_statement_reads_its_crd_and_a_statement_without_crd_writes_none() {
        let v2 = r#"{"id":"u1","property_id":"p","date":"2026-03-01","estimated_value":1.0,"crd":-0.0}"#;
        let parsed: PropertyUpdate = serde_json::from_str(v2).unwrap();
        assert_eq!(parsed.crd.map(f64::to_bits), Some((-0.0f64).to_bits()));
        let none = PropertyUpdate { crd: None, ..parsed };
        let json = serde_json::to_string(&none).unwrap();
        assert!(!json.contains("crd"), "{json}");
        assert!(serde_json::from_str::<PropertyUpdate>(&json).unwrap().crd.is_none());
    }

    #[test]
    fn a_v2_data_file_reads_as_v3_without_loans() {
        let v2 = r#"{"schema_version":2,"accounts":[],"entries":[],"objective_deadline":"2026-12-31","operations":[]}"#;
        let mut d: AppData = serde_json::from_str(v2).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.loans.is_empty() && d.loan_adjustments.is_empty() && d.loan_insurance_periods.is_empty());
    }

    #[test]
    fn a_v3_data_file_reads_as_v4_without_plans() {
        let v3 = r#"{"schema_version":3,"accounts":[],"entries":[],"objective_deadline":"2026-12-31","operations":[],"loans":[]}"#;
        let mut d: AppData = serde_json::from_str(v3).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.plans.is_empty() && d.plan_occurrences.is_empty());
    }

    #[test]
    fn a_v4_data_file_reads_as_v5_without_zones() {
        let v4 = r#"{"schema_version":4,"accounts":[],"entries":[],"objective_deadline":"2026-12-31","plans":[]}"#;
        let mut d: AppData = serde_json::from_str(v4).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.ticker_zones.is_empty());
    }

    #[test]
    fn a_v5_data_file_reads_as_v6_without_seen_insights() {
        let v5 = r#"{"schema_version":5,"accounts":[],"entries":[],"objective_deadline":"2026-12-31","ticker_zones":{}}"#;
        let mut d: AppData = serde_json::from_str(v5).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.seen_insights.is_empty());
    }

    #[test]
    fn a_v7_data_file_reads_as_v8_without_subscriptions() {
        let v7 = r#"{"schema_version":7,"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let mut d: AppData = serde_json::from_str(v7).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.subscriptions.is_empty());
    }

    #[test]
    fn a_v8_data_file_reads_as_v9_without_projects_nor_reserve() {
        let v8 = r#"{"schema_version":8,"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let mut d: AppData = serde_json::from_str(v8).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.projects.is_empty());
        assert_eq!(d.project_reserve, 0.0);
    }

    #[test]
    fn a_v9_file_reads_as_v10_with_its_projects_active_and_no_part() {
        let v9 = r#"{"schema_version":9,"accounts":[],"entries":[],"objective_deadline":"2026-12-31",
            "projects":[{"id":"m","label":"Montre","amount":5000,"month":"2028-12","shared":false,"keeps_value":false}],
            "project_reserve":20000}"#;
        let mut d: AppData = serde_json::from_str(v9).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!(d.projects[0].month.as_deref(), Some("2028-12"));
        assert_eq!((d.projects[0].status, d.projects[0].done_at), (ProjectStatus::Active, None));
        assert!(d.project_parts.is_empty());
        assert_eq!(d.project_reserve, 20_000.0);
    }

    #[test]
    fn an_undated_done_project_and_its_parts_roundtrip_in_json() {
        let mut d = AppData::empty();
        d.projects.push(Project { id: "v".into(), label: "Voyage".into(), amount: Some(3000.0), kind: ProjectKind::Other, notary_rate: None, loan: None, sale: None, month: None, shared: false,
            keeps_value: true, status: ProjectStatus::Done, done_at: Some(NaiveDate::from_ymd_opt(2026, 12, 3).unwrap()), modified_at: epoch() });
        d.project_parts.push(ProjectPart { project_profile_id: "sam".into(), project_id: "v".into(), account_id: "livret-a".into(),
            base_amount: 1000.0, base_month: "2026-11".into(), monthly: 200.0, modified_at: epoch() });
        let back: AppData = serde_json::from_str(&serde_json::to_string(&d).unwrap()).unwrap();
        assert_eq!(back.projects, d.projects);
        assert_eq!(back.project_parts, d.project_parts);
    }

    fn v11_with_target(target: &str) -> AppData {
        let json = format!(r#"{{"schema_version":11,"accounts":[],"entries":[],"objective_deadline":"2026-12-31","ultimate_target":{target}}}"#);
        serde_json::from_str(&json).unwrap()
    }

    #[test]
    fn v11_project_reads_as_other_with_amount() {
        let v11 = r#"{"schema_version":11,"accounts":[],"entries":[],"objective_deadline":"2026-12-31",
            "projects":[{"id":"m","label":"Montre","amount":5000,"month":"2028-12","shared":false,"keeps_value":false}]}"#;
        let mut d: AppData = serde_json::from_str(v11).unwrap();
        migrate_schema(&mut d).unwrap();
        let p = &d.projects[0];
        assert_eq!((p.kind, p.amount, p.loan.is_none()), (ProjectKind::Other, Some(5000.0), true));
        assert!(p.notary_rate.is_none() && p.sale.is_none());
        assert!(d.pinned_project.is_none());
    }

    #[test]
    fn migrate_11_converts_ultimate_target() {
        let mut d = v11_with_target(r#"{"amount":300000,"target_date":"2029-06-30"}"#);
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!(d.projects.len(), 1);
        let p = &d.projects[0];
        assert_eq!((p.id.as_str(), p.label.as_str()), ("objectif-patrimoine", "Objectif patrimoine"));
        assert_eq!((p.kind, p.amount, p.status), (ProjectKind::NetWorth, Some(300_000.0), ProjectStatus::Active));
        // Comme SQLite (1) et la création de profil : un patrimoine se conserve.
        assert!(p.keeps_value);
        assert_eq!(p.month.as_deref(), Some("2029-06"));
        assert_eq!(d.pinned_project, Some(ProjectPin { project_profile_id: None, project_id: OBJECTIVE_PROJECT_ID.into() }));
        assert_eq!(d.ultimate_target.unwrap().amount, 300_000.0);
    }

    #[test]
    fn migrate_11_without_target_adds_nothing() {
        for json in ["null", r#"{"amount":0,"target_date":null}"#, r#"{"amount":-5,"target_date":null}"#] {
            let mut d = v11_with_target(json);
            migrate_schema(&mut d).unwrap();
            assert!(d.projects.is_empty() && d.pinned_project.is_none(), "{json}");
        }
    }

    #[test]
    fn migrate_11_target_without_date() {
        let mut d = v11_with_target(r#"{"amount":100000,"target_date":null}"#);
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.projects[0].month, None);
    }

    #[test]
    fn migrate_11_is_idempotent() {
        let mut d = v11_with_target(r#"{"amount":300000,"target_date":"2029-06-30"}"#);
        migrate_schema(&mut d).unwrap();
        d.schema_version = 11;
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.projects.len(), 1);
        // Already pinned elsewhere: no conversion.
        let mut e = v11_with_target(r#"{"amount":300000,"target_date":null}"#);
        e.pinned_project = Some(ProjectPin { project_profile_id: Some("sam".into()), project_id: "x".into() });
        migrate_schema(&mut e).unwrap();
        assert!(e.projects.is_empty());
    }

    #[test]
    fn a_v10_file_reads_as_v11_with_an_empty_watchlist() {
        let v10 = r#"{"schema_version":10,"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let mut d: AppData = serde_json::from_str(v10).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.watchlist.is_empty());
        assert!(d.price_alerts.is_empty());
        let mut back = AppData::empty();
        back.watchlist.push(WatchItem { ticker: "SU.PA".into(), label: "Schneider".into(), added_at: NaiveDate::from_ymd_opt(2026, 9, 14).unwrap(), modified_at: epoch() });
        back.price_alerts.push(PriceAlert { ticker: "SU.PA".into(), direction: AlertDirection::Below, price: 225.0, modified_at: epoch() });
        let json = serde_json::to_string(&back).unwrap();
        assert!(json.contains(r#""direction":"below""#));
        let again: AppData = serde_json::from_str(&json).unwrap();
        assert_eq!((again.watchlist, again.price_alerts), (back.watchlist, back.price_alerts));
    }

    #[test]
    fn a_project_round_trips_personal_and_spent_unless_said_otherwise() {
        let json = r#"{"id":"p","label":"Mariage","amount":30000.0,"month":"2028-09"}"#;
        let p: Project = serde_json::from_str(json).unwrap();
        assert!(!p.shared);
        assert!(!p.keeps_value);
        assert_eq!(p.month.as_deref(), Some("2028-09"));
        let back: Project = serde_json::from_value(serde_json::to_value(&p).unwrap()).unwrap();
        assert_eq!(back, p);
    }

    #[test]
    fn a_subscription_round_trips_and_is_personal_unless_said_shared() {
        let json = r#"{"id":"s","label":"Netflix","amount":13.49,"every_months":1,"debit_date":"2026-11-17"}"#;
        let s: Subscription = serde_json::from_str(json).unwrap();
        assert!(!s.shared);
        assert_eq!(s.debit_date, NaiveDate::from_ymd_opt(2026, 11, 17).unwrap());
        let back: Subscription = serde_json::from_value(serde_json::to_value(&s).unwrap()).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn a_v6_data_file_reads_as_v7_with_monthly_plans() {
        let v6 = r#"{"schema_version":6,"accounts":[],"entries":[],"objective_deadline":"2026-12-31",
            "plans":[{"id":"p","account_id":"per","kind":"deposit","amount":200.0,"day_of_month":3,"start_date":"2026-01-03"}]}"#;
        let mut d: AppData = serde_json::from_str(v6).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!(d.plans[0].every_months, 1, "un plan d'avant la cadence : chaque mois");
    }

    #[test]
    fn a_v6_data_file_reads_as_v7_without_euro_rate_nor_typed_prices() {
        let v6 = r##"{"schema_version":6,"accounts":[{"id":"av","label":"AV","initial_balance":0,"target":0,"color":"#000","envelope_type":"assurance_vie"}],"entries":[],"objective_deadline":"2026-12-31","seen_insights":{}}"##;
        let mut d: AppData = serde_json::from_str(v6).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!(d.accounts[0].euro_fund_rate, None);
        assert!(d.manual_quotes.is_empty());
    }

    #[test]
    fn a_v6_data_file_reads_as_v7_with_properties_left_unknown() {
        let v6 = r#"{"schema_version":6,"accounts":[],"entries":[],"objective_deadline":"2026-12-31",
            "properties":[{"id":"m","label":"Maison","purchase_price":300000.0,"share":1.0}]}"#;
        let mut d: AppData = serde_json::from_str(v6).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!((d.properties[0].purchase_date, d.properties[0].usage), (None, None));
        let json = serde_json::to_string(&d.properties[0]).unwrap();
        assert!(!json.contains("purchase_date") && !json.contains("usage"), "{json}");
    }

    #[test]
    fn a_v6_data_file_reads_as_v7_keeping_its_pace_overrides() {
        // Lot D : un override d'avant la règle garde son sens (inclus = chaque mois).
        let v6 = r#"{"schema_version":6,"accounts":[],"entries":[],"objective_deadline":"2026-12-31",
            "pace_overrides":[{"account_id":"pea","month":"2026-05","included":true},{"account_id":"pea","month":"2026-07","included":false}]}"#;
        let mut d: AppData = serde_json::from_str(v6).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(d.allocation_targets.is_empty());
        let rules: Vec<PaceRule> = d.pace_overrides.iter().map(|o| o.effective_rule()).collect();
        assert_eq!(rules, [PaceRule::Monthly, PaceRule::Once]);
        assert!(serde_json::to_value(&d.pace_overrides[0]).unwrap().get("rule").is_none(), "rien d'écrit sans choix");
    }

    #[test]
    fn a_v12_file_reads_as_v13_with_every_account_following_its_type() {
        let v12 = r#"{"schema_version":12,"accounts":[{"id":"per","label":"PER","initial_balance":0,"target":0,"color":"","envelope_type":"per"}],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let mut d: AppData = serde_json::from_str(v12).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert_eq!(d.accounts[0].for_projects, None);
        // Sans choix, rien d'écrit : le fichier reste celui d'avant.
        assert!(!serde_json::to_string(&d.accounts[0]).unwrap().contains("for_projects"));
        d.accounts[0].for_projects = Some(true);
        let back: Account = serde_json::from_str(&serde_json::to_string(&d.accounts[0]).unwrap()).unwrap();
        assert_eq!(back.for_projects, Some(true));
    }

    #[test]
    fn a_v6_data_file_reads_as_v7_without_accounts_abroad() {
        let v6 = r#"{"schema_version":6,"accounts":[{"id":"cto","label":"CTO","initial_balance":0,"target":0,"color":"","envelope_type":"cto"}],"entries":[],"objective_deadline":"2026-12-31"}"#;
        let mut d: AppData = serde_json::from_str(v6).unwrap();
        migrate_schema(&mut d).unwrap();
        assert_eq!(d.schema_version, SCHEMA_VERSION);
        assert!(!d.accounts[0].abroad);
        // Faux n'est pas écrit : un fichier sans compte à l'étranger reste celui d'avant.
        assert!(!serde_json::to_string(&d.accounts[0]).unwrap().contains("abroad"));
        // Plafond PER d'avant (sans année) et profil sans année de naissance : relus.
        let decl: Declarant = serde_json::from_str(r#"{"profile_id":"eva","taxable_income":1,"ceiling_mode":"exact","ceiling_amount":5000}"#).unwrap();
        assert_eq!((decl.ceiling_amount, decl.ceiling_year), (Some(5000.0), None));
        let p: Profile = serde_json::from_str(r##"{"id":"eva","name":"Eva","color":"#000"}"##).unwrap();
        assert_eq!(p.birth_year, None);
    }

    #[test]
    fn a_plan_and_its_occurrences_round_trip_with_optional_fields_left_out() {
        let json = r#"{"id":"p","account_id":"pea","kind":"buy","amount":100.0,"day_of_month":0,"start_date":"2026-01-31"}"#;
        let plan: RecurringPlan = serde_json::from_str(json).unwrap();
        assert!(!plan.paused && plan.end_date.is_none() && plan.position_id.is_none());
        assert_eq!(plan.fees, FeeModel::default());
        let written = serde_json::to_value(&plan).unwrap();
        assert!(written.get("end_date").is_none() && written.get("position_id").is_none());
        assert_eq!(written["fees"], serde_json::json!({"fixed": 0.0, "pct": 0.0, "min": 0.0}));
        let skipped = PlanOccurrence {
            plan_id: "p".into(),
            date: NaiveDate::from_ymd_opt(2026, 1, 31).unwrap(),
            status: OccurrenceStatus::Skipped,
            operation_id: None,
        };
        assert_eq!(
            serde_json::to_value(&skipped).unwrap(),
            serde_json::json!({"plan_id": "p", "date": "2026-01-31", "status": "skipped"})
        );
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
            legacy_category: Some("safe".into()), asset_class: None, euro_fund_rate: None, modified_at: epoch(),
            abroad: false, for_projects: None,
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
                        ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                    Declarant { profile_id: "eva".into(), taxable_income: 38000.0,
                        ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                ],
                mutualize_ceilings: false,
                modified_at: epoch(),
                ..Default::default()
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
            operation_id: None,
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
            kind: Default::default(),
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
            expires_at: exp.map(|h| now + Duration::hours(h)), profile_id: None, household_id: None, kind: Default::default(),
        };
        let shares = ShareTokens { tokens: vec![mk("1", "good", None), mk("2", "stale", Some(-1))] };
        assert_eq!(shares.find_valid("good", now).map(|s| s.id.clone()), Some("1".into()));
        assert!(shares.find_valid("stale", now).is_none(), "token expiré → None");
        assert!(shares.find_valid("nope", now).is_none(), "token inconnu → None");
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
    fn share_kind_defaults_to_read() {
        // shares.json written before v14: no `kind`.
        let old: ShareTokens = serde_json::from_str(
            r#"{"tokens":[{"id":"a","token":"t","label":"Marie","created_at":"2026-06-01T00:00:00Z","profile_id":"eva"}]}"#,
        ).unwrap();
        assert_eq!(old.tokens[0].kind, ShareKind::Read);
        let agent: ShareToken = serde_json::from_str(
            r#"{"id":"a","token":"t","label":"x","created_at":"2026-06-01T00:00:00Z","kind":"agent"}"#,
        ).unwrap();
        assert_eq!(agent.kind, ShareKind::Agent);
        assert!(serde_json::to_string(&agent).unwrap().contains(r#""kind":"agent""#));
        // data.json without `imports` loads with none.
        let d: AppData = serde_json::from_str(r#"{"schema_version":13,"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#).unwrap();
        assert!(d.imports.is_empty());
    }

    #[test]
    fn visible_profiles_of_a_profile_or_household_share() {
        let now = chrono::Utc::now();
        let base = ShareToken {
            id: "a".into(), token: "t".into(), label: "x".into(), created_at: now, expires_at: None,
            profile_id: None, household_id: None, kind: Default::default(),
        };
        let decl = |p: &str| Declarant { profile_id: p.into(), taxable_income: 0.0, ceiling_mode: Default::default(), ceiling_amount: None, ..Default::default() };
        let foyer = Household {
            id: "f".into(), label: "Foyer".into(), parts: 2.0, declarants: vec![decl("eva"), decl("regis")],
            mutualize_ceilings: false, modified_at: now,
            ..Default::default()
        };
        let one = ShareToken { profile_id: Some("eva".into()), ..base.clone() };
        assert_eq!(one.visible_profiles(&[foyer.clone()]), Some(vec!["eva".to_string()]));
        let both = ShareToken { household_id: Some("f".into()), ..base.clone() };
        assert_eq!(both.visible_profiles(&[foyer]), Some(vec!["eva".to_string(), "regis".to_string()]));
        assert_eq!(both.visible_profiles(&[]), Some(vec![]), "foyer disparu : plus rien");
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
}
