//! Backend SQLite (feature `sqlite`, binaire serveur seulement) : un seul
//! `scrat.db` dans le dossier de données, schéma relationnel à parité exacte
//! avec le JSON (DDL v1, plan 2026-11-12 §2 ; v2 opérations §4, v3 prêts §5 ;
//! v4 versements programmés, plan lot 5 §1 ; v5 zones géographiques ; v6
//! alertes vues ; v7 lot A, fiscalité).
//!
//! - Connexions : un rédacteur (`Mutex`) qui sérialise les écritures, et une
//!   réserve de lecteurs ouverts en lecture seule. En WAL, une lecture ne
//!   bloque jamais une écriture et ne voit que des états validés ; chaque
//!   lecture tient dans une transaction (instantané cohérent entre tables).
//! - Écriture (phase 1, réécriture d'agrégat) : `BEGIN IMMEDIATE`, la fonction
//!   décrit ses changements dans une `Uow` (ses lectures passent par les
//!   lecteurs : état validé, comme le JSON relu sous verrou), puis chaque
//!   agrégat touché est réécrit (DELETE + INSERT préparés) et un seul COMMIT
//!   valide le tout. Clés étrangères différées : vérifiées au COMMIT.
//! - Une lecture n'écrit jamais : `schema_version` et la migration des
//!   enveloppes sont appliqués en mémoire, à chaque lecture.
//! - Parité : l'ordre des tableaux est dans `ord` ; dates, horodatages et
//!   enums sont la chaîne serde exacte ; montants en REAL (un `-0.0` relu
//!   `0.0`, égal numériquement).

use super::model::{
    migrate_envelope_types, migrate_schema, validate_profile_id, Account, AllocationTarget, AppData, BadgeUnlock, Declarant, Entry,
    FeeModel, Household, Households, Loan, LoanAdjustment, LoanInsurancePeriod, Operation, PaceOverride,
    PlanOccurrence, Position, Profile, Property, PropertyUpdate, RecurringPlan, ShareKind, ShareToken, ShareTokens, SharesAt,
    StorageError, LoanTerms, Project, ProjectPart, ProjectPin, PropertyRef, PriceAlert, Subscription, WatchItem, Tombstone, UltimateTarget, WebConfig, ZoneWeight, SCHEMA_VERSION,
};
use super::imports::{ConfirmedOccurrence, Corrected, ImportRecord};
use super::store::{new_slot_in, Backend, Changes, Store, TrashMove, Uow};
use chrono::{DateTime, Utc};
use rusqlite::types::Type;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use uuid::Uuid;

/// Nom de la base dans le dossier de données.
pub const DB_FILE: &str = "scrat.db";

/// Version du schéma SQL (table `schema_migrations`). v1 = parité JSON ;
/// v2 = opérations (étape C), v3 = prêts (étape D), v4 = versements programmés,
/// v5 = zones géographiques des actifs, v6 = alertes « À surveiller » vues,
/// v7 = périmètre 0.4 (une seule étape pour tous les lots, cf. `DDL_V7`),
/// v8 = abonnements de consommation, v9 = projets et réserve, v10 = projets
/// sans date, terminés, et parts mises de côté, v11 = titres suivis et alertes
/// de prix, v12 = types de projet, financement, épinglage, v13 = comptes qui
/// servent aux projets, v14 = imports de relevés et jetons agent.
pub const DDL_VERSION: u32 = 14;

/// Lecteurs gardés ouverts entre deux lectures (au-delà, fermés après usage).
const MAX_IDLE_READERS: usize = 4;

const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);

/// DDL v1 : une table par agrégat du JSON, `ord` partout où le JSON est un
/// tableau, clé `(profile_id, id)`. Clés étrangères différées en cascade :
/// profil → ses lignes ; compte → saisies, lignes (→ historique des parts),
/// cibles ; bien → relevés. Sans clé étrangère : `pace_overrides.account_id`,
/// `portfolio_snapshots.key`, `household_declarants.profile_id` et
/// `shares.household_id` (le JSON les laisse viser un absent).
const DDL_V1: &str = r#"
CREATE TABLE schema_migrations (
    version     INTEGER PRIMARY KEY,
    description TEXT NOT NULL,
    applied_at  TEXT NOT NULL
) STRICT;

CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

CREATE TABLE config (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    web_token TEXT NOT NULL,
    port      INTEGER NOT NULL CHECK (port BETWEEN 0 AND 65535)
) STRICT;

-- listed = 0 : profil « dossier seul » (des données, absent de la liste).
CREATE TABLE profiles (
    id     TEXT PRIMARY KEY,
    name   TEXT NOT NULL,
    color  TEXT NOT NULL,
    ord    INTEGER NOT NULL,
    listed INTEGER NOT NULL CHECK (listed IN (0, 1))
) STRICT;

-- Pas de ligne ⇔ profil jamais écrit (lecture = AppData::empty()).
CREATE TABLE profile_settings (
    profile_id                  TEXT PRIMARY KEY
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    schema_version              INTEGER NOT NULL,
    objective_deadline          TEXT NOT NULL,
    currency                    TEXT NOT NULL,
    ultimate_target_amount      REAL,
    ultimate_target_date        TEXT,
    projection_interest_enabled INTEGER NOT NULL CHECK (projection_interest_enabled IN (0, 1)),
    projection_interest_rate    REAL NOT NULL,
    modified_at                 TEXT NOT NULL,
    CHECK (ultimate_target_amount IS NOT NULL OR ultimate_target_date IS NULL)
) STRICT;

CREATE TABLE accounts (
    profile_id      TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id              TEXT NOT NULL,
    ord             INTEGER NOT NULL,
    label           TEXT NOT NULL,
    initial_balance REAL NOT NULL,
    target          REAL NOT NULL,
    color           TEXT NOT NULL,
    total_deposits  REAL,
    envelope_type   TEXT NOT NULL,
    opening_date    TEXT,
    needs_typing    INTEGER NOT NULL CHECK (needs_typing IN (0, 1)),
    legacy_category TEXT,
    asset_class     TEXT,
    modified_at     TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;

CREATE TABLE account_targets (
    profile_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    year       INTEGER NOT NULL CHECK (year BETWEEN 0 AND 65535),
    target     REAL NOT NULL,
    PRIMARY KEY (profile_id, account_id, year),
    FOREIGN KEY (profile_id, account_id)
        REFERENCES accounts (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE entries (
    profile_id   TEXT NOT NULL,
    id           TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    account_id   TEXT NOT NULL,
    date         TEXT NOT NULL,
    contribution REAL NOT NULL,
    balance      REAL NOT NULL,
    deductible   INTEGER NOT NULL CHECK (deductible IN (0, 1)),
    modified_at  TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, account_id)
        REFERENCES accounts (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX entries_by_account_date ON entries (profile_id, account_id, date);

CREATE TABLE positions (
    profile_id  TEXT NOT NULL,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    account_id  TEXT NOT NULL,
    ticker      TEXT NOT NULL,
    label       TEXT NOT NULL,
    shares      REAL NOT NULL,
    avg_cost    REAL NOT NULL,
    asset_class TEXT,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, account_id)
        REFERENCES accounts (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX positions_by_account ON positions (profile_id, account_id);

-- shares_history : désordre et doublons conservés (ord).
CREATE TABLE position_shares (
    profile_id  TEXT NOT NULL,
    position_id TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    date        TEXT NOT NULL,
    shares      REAL NOT NULL,
    PRIMARY KEY (profile_id, position_id, ord),
    FOREIGN KEY (profile_id, position_id)
        REFERENCES positions (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE properties (
    profile_id     TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id             TEXT NOT NULL,
    ord            INTEGER NOT NULL,
    label          TEXT NOT NULL,
    purchase_price REAL NOT NULL,
    share          REAL NOT NULL,
    modified_at    TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;

CREATE TABLE property_updates (
    profile_id      TEXT NOT NULL,
    id              TEXT NOT NULL,
    ord             INTEGER NOT NULL,
    property_id     TEXT NOT NULL,
    date            TEXT NOT NULL,
    estimated_value REAL NOT NULL,
    crd             REAL NOT NULL,
    modified_at     TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, property_id)
        REFERENCES properties (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX property_updates_by_property ON property_updates (profile_id, property_id);

CREATE TABLE badges (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    badge_id    TEXT NOT NULL,
    unlocked_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, badge_id)
) STRICT;

-- Clé 'AAAA-MM_<compte>' : sans clé étrangère vers le compte.
CREATE TABLE portfolio_snapshots (
    profile_id TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    key        TEXT NOT NULL,
    value      REAL NOT NULL,
    PRIMARY KEY (profile_id, key)
) STRICT;

CREATE TABLE pace_overrides (
    profile_id TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord        INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    month      TEXT NOT NULL,
    included   INTEGER NOT NULL CHECK (included IN (0, 1)),
    PRIMARY KEY (profile_id, ord)
) STRICT;

-- scope 'data' : AppData.tombstones d'un profil ; 'households' : ceux de
-- households.json (profile_id NULL).
CREATE TABLE tombstones (
    scope      TEXT NOT NULL CHECK (scope IN ('data', 'households')),
    profile_id TEXT
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord        INTEGER NOT NULL,
    id         TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    CHECK ((scope = 'data') = (profile_id IS NOT NULL))
) STRICT;
CREATE INDEX tombstones_by_owner ON tombstones (scope, profile_id, ord);

CREATE TABLE households (
    id                 TEXT PRIMARY KEY,
    ord                INTEGER NOT NULL,
    label              TEXT NOT NULL,
    parts              REAL NOT NULL,
    mutualize_ceilings INTEGER NOT NULL CHECK (mutualize_ceilings IN (0, 1)),
    modified_at        TEXT NOT NULL
) STRICT;

CREATE TABLE household_declarants (
    household_id   TEXT NOT NULL
        REFERENCES households (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord            INTEGER NOT NULL,
    profile_id     TEXT NOT NULL,
    taxable_income REAL NOT NULL,
    ceiling_mode   TEXT NOT NULL,
    ceiling_amount REAL,
    PRIMARY KEY (household_id, ord)
) STRICT;

-- profile_id NULL et household_id NULL : lien d'avant le périmètre.
CREATE TABLE shares (
    id           TEXT PRIMARY KEY,
    ord          INTEGER NOT NULL,
    token        TEXT NOT NULL UNIQUE,
    label        TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    expires_at   TEXT,
    profile_id   TEXT
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    household_id TEXT
) STRICT;
"#;

/// DDL v2 : journal des opérations (plan §4). `request` et `effects` : le JSON
/// de serde, tel quel. `account_id` sans clé étrangère : un relevé de bien
/// n'a pas de compte, et supprimer un compte retire ses opérations côté Rust
/// (même résultat qu'en JSON).
const DDL_V2: &str = r#"
CREATE TABLE operations (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    kind        TEXT NOT NULL,
    date        TEXT NOT NULL,
    account_id  TEXT,
    request     TEXT NOT NULL CHECK (json_valid(request)),
    effects     TEXT NOT NULL CHECK (json_valid(effects)),
    created_at  TEXT NOT NULL,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;

ALTER TABLE entries ADD COLUMN operation_id TEXT;
ALTER TABLE property_updates ADD COLUMN operation_id TEXT;
"#;

/// DDL v3 : prêts (plan §5), leurs corrections du restant dû et leurs périodes
/// d'assurance ; `property_updates.crd` devient facultatif (relevé d'un bien
/// à crédit). SQLite ne sait pas retirer un NOT NULL : la table des relevés
/// est refaite (l'ancienne renommée d'abord, pour que la nouvelle garde le
/// texte de création d'une base neuve), lignes et rowid recopiés.
const DDL_V3: &str = r#"
-- property_id NULL : prêt sans bien (clé étrangère alors non vérifiée).
CREATE TABLE loans (
    profile_id         TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id                 TEXT NOT NULL,
    ord                INTEGER NOT NULL,
    property_id        TEXT,
    label              TEXT NOT NULL,
    kind               TEXT NOT NULL,
    principal          REAL NOT NULL,
    annual_rate        REAL NOT NULL,
    duration_months    INTEGER NOT NULL CHECK (duration_months >= 0),
    start_date         TEXT NOT NULL,
    first_payment_date TEXT NOT NULL,
    deferral_months    INTEGER NOT NULL CHECK (deferral_months >= 0),
    deferral_kind      TEXT NOT NULL,
    modified_at        TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, property_id)
        REFERENCES properties (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX loans_by_property ON loans (profile_id, property_id);

CREATE TABLE loan_adjustments (
    profile_id  TEXT NOT NULL,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    loan_id     TEXT NOT NULL,
    date        TEXT NOT NULL,
    outstanding REAL NOT NULL,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, loan_id)
        REFERENCES loans (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX loan_adjustments_by_loan ON loan_adjustments (profile_id, loan_id);

CREATE TABLE loan_insurance_periods (
    profile_id  TEXT NOT NULL,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    loan_id     TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    label       TEXT NOT NULL,
    mode        TEXT NOT NULL,
    monthly     REAL,
    annual_rate REAL,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, loan_id)
        REFERENCES loans (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX loan_insurance_periods_by_loan ON loan_insurance_periods (profile_id, loan_id);

ALTER TABLE property_updates RENAME TO property_updates_v2;
CREATE TABLE property_updates (
    profile_id      TEXT NOT NULL,
    id              TEXT NOT NULL,
    ord             INTEGER NOT NULL,
    property_id     TEXT NOT NULL,
    date            TEXT NOT NULL,
    estimated_value REAL NOT NULL,
    crd             REAL,
    modified_at     TEXT NOT NULL,
    operation_id    TEXT,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, property_id)
        REFERENCES properties (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
INSERT INTO property_updates (rowid, profile_id, id, ord, property_id, date, estimated_value, crd, modified_at, operation_id)
    SELECT rowid, profile_id, id, ord, property_id, date, estimated_value, crd, modified_at, operation_id
    FROM property_updates_v2;
DROP TABLE property_updates_v2;
CREATE INDEX property_updates_by_property ON property_updates (profile_id, property_id);
"#;

/// DDL v4 : versements programmés et DCA (plan lot 5 §1), et leurs échéances
/// confirmées ou passées (les dues sont calculées, jamais stockées). Un plan
/// suit son compte (clé étrangère) ; `position_id` sans clé étrangère : retirer
/// une ligne retire ses plans côté Rust (même résultat qu'en JSON). Une
/// échéance par plan et par date ; `operation_id` sans clé étrangère, comme
/// celui des saisies : supprimer l'opération retire l'échéance côté Rust.
const DDL_V4: &str = r#"
CREATE TABLE plans (
    profile_id   TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id           TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    account_id   TEXT NOT NULL,
    kind         TEXT NOT NULL,
    amount       REAL NOT NULL,
    day_of_month INTEGER NOT NULL CHECK (day_of_month >= 0),
    start_date   TEXT NOT NULL,
    end_date     TEXT,
    paused       INTEGER NOT NULL CHECK (paused IN (0, 1)),
    position_id  TEXT,
    fee_preset   TEXT,
    fee_fixed    REAL NOT NULL,
    fee_pct      REAL NOT NULL,
    fee_min      REAL NOT NULL,
    label        TEXT NOT NULL,
    modified_at  TEXT NOT NULL,
    PRIMARY KEY (profile_id, id),
    FOREIGN KEY (profile_id, account_id)
        REFERENCES accounts (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX plans_by_account ON plans (profile_id, account_id);

CREATE TABLE plan_occurrences (
    profile_id   TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    plan_id      TEXT NOT NULL,
    date         TEXT NOT NULL,
    status       TEXT NOT NULL,
    operation_id TEXT,
    PRIMARY KEY (profile_id, plan_id, date),
    FOREIGN KEY (profile_id, plan_id)
        REFERENCES plans (profile_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;
"#;

/// DDL v5 : zones géographiques saisies par ticker (`AppData.ticker_zones`),
/// une ligne par part, dans l'ordre saisi. Sans clé étrangère vers une ligne :
/// la zone d'un ticker vaut pour toutes les lignes du profil qui le portent.
const DDL_V5: &str = r#"
CREATE TABLE ticker_zones (
    profile_id TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ticker     TEXT NOT NULL,
    ord        INTEGER NOT NULL,
    zone       TEXT NOT NULL,
    weight     REAL NOT NULL,
    PRIMARY KEY (profile_id, ticker, ord)
) STRICT;
"#;

/// DDL v6 : alertes « À surveiller » déjà ouvertes (`AppData.seen_insights`),
/// une ligne par clé d'alerte, avec la date de première ouverture.
const DDL_V6: &str = r#"
CREATE TABLE seen_insights (
    profile_id TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    key        TEXT NOT NULL,
    seen_on    TEXT NOT NULL,
    PRIMARY KEY (profile_id, key)
) STRICT;
"#;

/// DDL v7, périmètre 0.4 : une seule étape, qui réunit les lots.
///
/// Lot A (fiscalité et déclaration) :
/// - `accounts.abroad` : compte tenu hors de France (formulaire 3916) ; 0 partout avant ;
/// - `household_declarants.ceiling_year` : année des versements que plafonne
///   `ceiling_amount` ; un plafond déjà saisi prend 2026, l'année où il l'a été ;
/// - `profiles.birth_year` : année de naissance, facultative (PER après 70 ans) ;
/// - `household_declarants.loss_carry`, `loss_carry_year` : moins-values en
///   report au 1er janvier d'une année, lues sur l'avis d'impôt (NULL : aucune
///   saisie, le report vient du seul journal des opérations).
///
/// Lot B (patrimoine et accueil) :
/// - `properties.purchase_date`, `properties.usage` : date d'achat et usage
///   d'un bien (plus-value immobilière, IFI) ; NULL = inconnu, impôt non estimé.
///
/// Lot C (le point) :
/// - `plans.every_months` : cadence d'un versement programmé, tous les 1, 2,
///   3, 6 ou 12 mois ; un plan existant garde une échéance par mois (DEFAULT 1).
///
/// Lot D (décider et projeter) :
/// - `pace_overrides.rule` : règle choisie à la main pour un mois repéré du
///   rythme (NULL = `included`, comme avant) ;
/// - `allocation_targets` : allocation cible d'un profil, une ligne par classe d'actifs.
///
/// Lot E (couple et foyer) :
/// - `households.children` : enfants à charge (NULL = foyer d'avant, jamais
///   saisi : ses parts restent celles enregistrées) ;
/// - `households.status` : statut du couple, « married » par défaut (mariés ou
///   pacsés, comme avant) ;
/// - `household_declarants.children` : enfants rattachés à un déclarant d'un
///   couple « en couple ».
///
/// Lot F (lignes et bilan) :
/// - `accounts.euro_fund_rate` : taux annuel du fonds euros d'une AV ou d'un
///   PER, facultatif (NULL pour tous les comptes existants : aucun taux supposé) ;
/// - `manual_quotes` : cours saisis à la main d'une ligne sans cotation
///   (`AppData.manual_quotes`), un par ticker et par jour. Sans clé étrangère
///   vers une ligne : le cours d'un ticker vaut pour toutes les lignes du
///   profil qui le portent, comme ses zones.
const DDL_V7: &str = r#"
ALTER TABLE accounts ADD COLUMN abroad INTEGER NOT NULL DEFAULT 0 CHECK (abroad IN (0, 1));
ALTER TABLE household_declarants ADD COLUMN ceiling_year INTEGER;
UPDATE household_declarants SET ceiling_year = 2026 WHERE ceiling_amount IS NOT NULL;
ALTER TABLE household_declarants ADD COLUMN loss_carry REAL CHECK (loss_carry IS NULL OR loss_carry >= 0);
ALTER TABLE household_declarants ADD COLUMN loss_carry_year INTEGER;
ALTER TABLE profiles ADD COLUMN birth_year INTEGER;
ALTER TABLE properties ADD COLUMN purchase_date TEXT;
ALTER TABLE properties ADD COLUMN usage TEXT;

ALTER TABLE plans ADD COLUMN every_months INTEGER NOT NULL DEFAULT 1 CHECK (every_months IN (1, 2, 3, 6, 12));

ALTER TABLE pace_overrides ADD COLUMN rule TEXT CHECK (rule IN ('monthly', 'yearly', 'once'));

CREATE TABLE allocation_targets (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord         INTEGER NOT NULL,
    asset_class TEXT NOT NULL,
    pct         REAL NOT NULL CHECK (pct >= 0 AND pct <= 100),
    PRIMARY KEY (profile_id, asset_class)
) STRICT;

ALTER TABLE households ADD COLUMN children INTEGER CHECK (children >= 0);
ALTER TABLE households ADD COLUMN status TEXT NOT NULL DEFAULT 'married' CHECK (status IN ('married', 'cohabiting'));
ALTER TABLE household_declarants ADD COLUMN children INTEGER CHECK (children >= 0);

ALTER TABLE accounts ADD COLUMN euro_fund_rate REAL;

CREATE TABLE manual_quotes (
    profile_id TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ticker     TEXT NOT NULL,
    date       TEXT NOT NULL,
    price      REAL NOT NULL CHECK (price > 0),
    PRIMARY KEY (profile_id, ticker, date)
) STRICT;
"#;

/// DDL v8 : abonnements de consommation (`AppData.subscriptions`), dans
/// l'ordre de saisie. Rattachés au profil seul : ni compte ni opération.
const DDL_V8: &str = r#"
CREATE TABLE subscriptions (
    profile_id   TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id           TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    label        TEXT NOT NULL,
    amount       REAL NOT NULL CHECK (amount > 0),
    every_months INTEGER NOT NULL CHECK (every_months IN (1, 2, 3, 6, 12)),
    debit_date   TEXT NOT NULL,
    shared       INTEGER NOT NULL CHECK (shared IN (0, 1)),
    modified_at  TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;
"#;

/// DDL v9 : projets (`AppData.projects`), dans l'ordre de saisie, et la
/// réserve de précaution du profil (`AppData.project_reserve`).
const DDL_V9: &str = r#"
CREATE TABLE projects (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    label       TEXT NOT NULL,
    amount      REAL NOT NULL CHECK (amount > 0),
    month       TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
    shared      INTEGER NOT NULL CHECK (shared IN (0, 1)),
    keeps_value INTEGER NOT NULL CHECK (keeps_value IN (0, 1)),
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;

ALTER TABLE profile_settings ADD COLUMN project_reserve REAL NOT NULL DEFAULT 0 CHECK (project_reserve >= 0);
"#;

/// DDL v10 : `projects` reconstruite (SQLite ne sait pas retirer un `NOT
/// NULL` ; base neuve et mise à niveau rejouent la même étape, d'où un schéma
/// identique) avec mois facultatif, `status` et `done_at` ; parts mises de
/// côté (`AppData.project_parts`), sans clé étrangère vers `accounts` ni
/// `projects` : une part peut viser le projet commun stocké chez l'autre, et
/// un compte supprimé laisse une part orpheline que l'interface ignore.
const DDL_V10: &str = r#"
CREATE TABLE projects_v10 (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    label       TEXT NOT NULL,
    amount      REAL NOT NULL CHECK (amount > 0),
    month       TEXT CHECK (month IS NULL OR month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
    shared      INTEGER NOT NULL CHECK (shared IN (0, 1)),
    keeps_value INTEGER NOT NULL CHECK (keeps_value IN (0, 1)),
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done')),
    done_at     TEXT,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
) STRICT;
INSERT INTO projects_v10 (profile_id, id, ord, label, amount, month, shared, keeps_value, modified_at)
    SELECT profile_id, id, ord, label, amount, month, shared, keeps_value, modified_at FROM projects;
DROP TABLE projects;
ALTER TABLE projects_v10 RENAME TO projects;

CREATE TABLE project_parts (
    profile_id         TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord                INTEGER NOT NULL,
    project_profile_id TEXT NOT NULL,
    project_id         TEXT NOT NULL,
    account_id         TEXT NOT NULL,
    base_amount        REAL NOT NULL CHECK (base_amount >= 0),
    base_month         TEXT NOT NULL CHECK (base_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
    monthly            REAL NOT NULL CHECK (monthly >= 0),
    modified_at        TEXT NOT NULL,
    PRIMARY KEY (profile_id, project_profile_id, project_id, account_id)
) STRICT;
"#;

/// DDL v11 : titres suivis (`AppData.watchlist`, dans l'ordre d'ajout) et
/// alertes de prix (`AppData.price_alerts`), une par titre et par profil.
const DDL_V11: &str = r#"
CREATE TABLE watchlist (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord         INTEGER NOT NULL,
    ticker      TEXT NOT NULL,
    label       TEXT NOT NULL,
    added_at    TEXT NOT NULL,
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, ticker)
) STRICT;

CREATE TABLE price_alerts (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ord         INTEGER NOT NULL,
    ticker      TEXT NOT NULL,
    direction   TEXT NOT NULL CHECK (direction IN ('below', 'above')),
    price       REAL NOT NULL CHECK (price > 0),
    modified_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, ticker)
) STRICT;
"#;

/// DDL v12 : `projects` reconstruite (montant facultatif, type, frais de
/// notaire, crédit, bien vendu pour le financer) et projet épinglé du profil
/// (`AppData.pinned_project`). `keeps_value` reste écrit pour un retour en
/// arrière, l'application ne le lit plus. La cible patrimoniale positive
/// devient le projet `objectif-patrimoine` (en dernier, `net_worth`), épinglé,
/// sauf si ce projet existe déjà (même règle que la migration JSON).
const DDL_V12: &str = r#"
CREATE TABLE projects_v12 (
    profile_id  TEXT NOT NULL
        REFERENCES profiles (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    id          TEXT NOT NULL,
    ord         INTEGER NOT NULL,
    label       TEXT NOT NULL,
    amount      REAL CHECK (amount IS NULL OR amount > 0),
    month       TEXT CHECK (month IS NULL OR month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
    shared      INTEGER NOT NULL CHECK (shared IN (0, 1)),
    keeps_value INTEGER NOT NULL CHECK (keeps_value IN (0, 1)),
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done')),
    done_at     TEXT,
    modified_at TEXT NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('other', 'property', 'net_worth')),
    notary_rate REAL CHECK (notary_rate IS NULL OR (notary_rate >= 0 AND notary_rate < 1)),
    loan_rate   REAL,
    loan_months INTEGER,
    loan_payment   REAL,
    loan_principal REAL,
    sale_profile_id  TEXT,
    sale_property_id TEXT,
    PRIMARY KEY (profile_id, id),
    CHECK ((loan_rate IS NULL AND loan_months IS NULL AND loan_payment IS NULL AND loan_principal IS NULL)
        OR (loan_rate >= 0 AND loan_months BETWEEN 1 AND 420 AND ((loan_payment IS NULL) <> (loan_principal IS NULL)))),
    CHECK ((sale_profile_id IS NULL) = (sale_property_id IS NULL))
) STRICT;
INSERT INTO projects_v12 (profile_id, id, ord, label, amount, month, shared, keeps_value, status, done_at, modified_at)
    SELECT profile_id, id, ord, label, amount, month, shared, keeps_value, status, done_at, modified_at FROM projects;
DROP TABLE projects;
ALTER TABLE projects_v12 RENAME TO projects;

ALTER TABLE profile_settings ADD COLUMN pinned_project_profile_id TEXT;
ALTER TABLE profile_settings ADD COLUMN pinned_project_id TEXT;

INSERT INTO projects (profile_id, id, ord, label, amount, month, shared, keeps_value, status, kind, modified_at)
    SELECT s.profile_id, 'objectif-patrimoine',
           COALESCE((SELECT MAX(p.ord) FROM projects p WHERE p.profile_id = s.profile_id), -1) + 1,
           'Objectif patrimoine', s.ultimate_target_amount, substr(s.ultimate_target_date, 1, 7), 0, 1, 'active', 'net_worth',
           s.modified_at
    FROM profile_settings s
    WHERE s.ultimate_target_amount > 0
      AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.profile_id = s.profile_id AND p.id = 'objectif-patrimoine');
UPDATE profile_settings SET pinned_project_id = 'objectif-patrimoine'
    WHERE ultimate_target_amount > 0 AND pinned_project_id IS NULL
      AND EXISTS (SELECT 1 FROM projects p WHERE p.profile_id = profile_settings.profile_id AND p.id = 'objectif-patrimoine' AND p.kind = 'net_worth');
"#;

/// DDL v13 : `accounts.for_projects`, l'argent du compte sert aux projets
/// (1) ou non (0) ; NULL, partout avant : selon le type du compte.
const DDL_V13: &str = r#"
ALTER TABLE accounts ADD COLUMN for_projects INTEGER CHECK (for_projects IS NULL OR for_projects IN (0, 1));
"#;

/// DDL v14 : imports de relevés (par profil ; `payload` = `added`, `corrected`,
/// `confirmed`, `summary` en JSON) et `shares.kind` (`read` ou `agent`).
const DDL_V14: &str = r#"
CREATE TABLE imports (
    profile_id   TEXT NOT NULL,
    id           TEXT NOT NULL,
    ord          INTEGER NOT NULL,
    account_id   TEXT NOT NULL,
    source       TEXT NOT NULL,
    period_from  TEXT NOT NULL,
    period_to    TEXT NOT NULL,
    key          TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    undone_at    TEXT,
    payload      TEXT NOT NULL CHECK (json_valid(payload)),
    PRIMARY KEY (profile_id, id)
) STRICT;
ALTER TABLE shares ADD COLUMN kind TEXT NOT NULL DEFAULT 'read';
"#;

/// Étapes au-delà de v1, dans l'ordre : (version, description, DDL). Une base
/// neuve les rejoue aussi, d'où un schéma identique, qu'elle soit neuve ou
/// mise à niveau.
const MIGRATIONS: &[(u32, &str, &str)] = &[
    (2, "v2 : opérations", DDL_V2),
    (3, "v3 : prêts", DDL_V3),
    (4, "v4 : versements programmés", DDL_V4),
    (5, "v5 : zones géographiques", DDL_V5),
    (6, "v6 : alertes vues", DDL_V6),
    (7, "v7 : périmètre 0.4 (lots A, B, C, D, E, F)", DDL_V7),
    (8, "v8 : abonnements", DDL_V8),
    (9, "v9 : projets et réserve", DDL_V9),
    (10, "v10 : projets sans date, terminés, parts", DDL_V10),
    (11, "v11 : titres suivis et alertes de prix", DDL_V11),
    (12, "v12 : types de projet, financement, épinglage", DDL_V12),
    (13, "v13 : comptes qui servent aux projets", DDL_V13),
    (14, "v14 : imports de relevés, jetons agent", DDL_V14),
];

/// Tables des données d'un profil (hors `profile_settings` et `tombstones`),
/// des feuilles vers la racine.
const PROFILE_TABLES: [&str; 26] = [
    "imports",
    "watchlist",
    "price_alerts",
    "project_parts",
    "projects",
    "subscriptions",
    "manual_quotes",
    "allocation_targets",
    "seen_insights",
    "ticker_zones",
    "plan_occurrences",
    "plans",
    "loan_insurance_periods",
    "loan_adjustments",
    "loans",
    "operations",
    "position_shares",
    "positions",
    "entries",
    "account_targets",
    "accounts",
    "property_updates",
    "properties",
    "badges",
    "portfolio_snapshots",
    "pace_overrides",
];

impl From<rusqlite::Error> for StorageError {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ffi;
        if let rusqlite::Error::SqliteFailure(err, _) = &e {
            match err.extended_code {
                ffi::SQLITE_CONSTRAINT_FOREIGNKEY => {
                    return StorageError::Invalid(format!(
                        "Écriture refusée : une donnée vise un profil, un compte, une ligne ou un bien absent ({e})"
                    ))
                }
                ffi::SQLITE_CONSTRAINT_PRIMARYKEY | ffi::SQLITE_CONSTRAINT_UNIQUE => {
                    return StorageError::Conflict(format!("Écriture refusée : identifiant en double ({e})"))
                }
                _ => {}
            }
        }
        StorageError::Database(e.to_string())
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ---------------------------------------------------------------------------
// Conversions : chaîne serde exacte pour dates, horodatages et enums.
// ---------------------------------------------------------------------------

fn text<T: Serialize>(value: &T) -> Result<String, StorageError> {
    match serde_json::to_value(value)? {
        serde_json::Value::String(s) => Ok(s),
        other => Err(StorageError::Database(format!("valeur non textuelle : {other}"))),
    }
}

fn opt_text<T: Serialize>(value: &Option<T>) -> Result<Option<String>, StorageError> {
    value.as_ref().map(text).transpose()
}

fn parse_text<T: DeserializeOwned>(idx: usize, s: String) -> rusqlite::Result<T> {
    serde_json::from_value(serde_json::Value::String(s))
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(idx, Type::Text, Box::new(e)))
}

/// Colonne texte relue par serde (date, horodatage, enum).
fn col<T: DeserializeOwned>(row: &Row<'_>, idx: usize) -> rusqlite::Result<T> {
    parse_text(idx, row.get::<_, String>(idx)?)
}

fn col_opt<T: DeserializeOwned>(row: &Row<'_>, idx: usize) -> rusqlite::Result<Option<T>> {
    row.get::<_, Option<String>>(idx)?.map(|s| parse_text(idx, s)).transpose()
}

/// Colonne JSON (demande et effets d'une opération).
fn json_col<T: DeserializeOwned>(row: &Row<'_>, idx: usize) -> rusqlite::Result<T> {
    serde_json::from_str(&row.get::<_, String>(idx)?)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(idx, Type::Text, Box::new(e)))
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

pub struct SqliteStore {
    base: PathBuf,
    db: PathBuf,
    /// Copies quotidiennes (serveur seulement, `with_daily_copies`).
    daily: Option<DailyCopies>,
    /// Lecteurs inactifs (lecture seule), réutilisés d'une lecture à l'autre.
    /// Déclarés avant le rédacteur : fermés avant lui (ordre des champs), si
    /// bien que la dernière connexion fermée, celle qui peut écrire, reporte
    /// le WAL dans la base et efface `-wal` et `-shm`.
    readers: Mutex<Vec<Connection>>,
    /// Seule connexion qui écrit : sérialise les écritures (et `config_or_init`).
    writer: Mutex<Connection>,
}

/// Dossier des copies quotidiennes de la base, dans le dossier de données.
pub const DAILY_DIR: &str = "_backups/daily";

/// Copies quotidiennes gardées par défaut (plan §10, point 12).
pub const DAILY_KEEP: usize = 7;

/// L'équivalent SQLite du `data.json.bak` quotidien : avant la première
/// écriture du jour (et au démarrage), une copie cohérente de la base
/// `_backups/daily/scrat-AAAA-MM-JJ.db`, les `keep` plus récentes gardées.
struct DailyCopies {
    dir: PathBuf,
    keep: usize,
    /// Dernier jour pour lequel la copie existe (évite un accès disque par écriture).
    done: Mutex<Option<chrono::NaiveDate>>,
}

impl SqliteStore {
    /// Ouvre (ou crée) `<data_dir>/scrat.db` : WAL, `synchronous=FULL`, clés
    /// étrangères, `busy_timeout` ; schéma créé au premier lancement. Refuse
    /// une base écrite par une version plus récente de Scrat (`TooNew`).
    pub fn open(data_dir: impl Into<PathBuf>) -> Result<Self, StorageError> {
        let base = data_dir.into();
        let db = base.join(DB_FILE);
        Self::open_file(base, db)
    }

    /// Comme `open`, avec un fichier de base explicite (import vers une base
    /// temporaire, vérification d'une copie).
    pub fn open_file(data_dir: impl Into<PathBuf>, db: impl Into<PathBuf>) -> Result<Self, StorageError> {
        let base = data_dir.into();
        let db = db.into();
        if let Some(parent) = db.parent() {
            fs::create_dir_all(parent)?;
        }
        let writer = Connection::open(&db)?;
        configure(&writer)?;
        let mode: String = writer.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Err(StorageError::Database(format!("journal_mode = {mode} au lieu de wal ({})", db.display())));
        }
        let fk: i64 = writer.query_row("PRAGMA foreign_keys", [], |r| r.get(0))?;
        if fk != 1 {
            return Err(StorageError::Database("clés étrangères inactives".into()));
        }
        // Copie d'avant mise à niveau : seulement pour la base en service (pas
        // pour une base temporaire d'import ou de restauration).
        let copy_before_upgrade = (db == base.join(DB_FILE)).then_some(base.as_path());
        ensure_schema(&writer, copy_before_upgrade)?;
        Ok(SqliteStore { base, db, daily: None, writer: Mutex::new(writer), readers: Mutex::new(Vec::new()) })
    }

    /// Le fichier de la base.
    pub fn db_path(&self) -> &Path {
        &self.db
    }

    /// Active les copies quotidiennes (`_backups/daily/`, les `keep` dernières).
    pub fn with_daily_copies(mut self, keep: usize) -> Self {
        self.daily = Some(DailyCopies { dir: self.base.join(DAILY_DIR), keep: keep.max(1), done: Mutex::new(None) });
        self
    }

    /// Fait la copie du jour si elle manque (copies quotidiennes actives).
    /// Rend son chemin quand elle vient d'être créée.
    pub fn daily_copy_if_due(&self) -> Result<Option<PathBuf>, StorageError> {
        let conn = lock(&self.writer);
        self.daily_copy_locked(&conn)
    }

    /// Copie du jour, le rédacteur verrouillé (hors transaction) : elle reflète
    /// l'état validé avant la première écriture du jour.
    fn daily_copy_locked(&self, conn: &Connection) -> Result<Option<PathBuf>, StorageError> {
        let Some(daily) = &self.daily else { return Ok(None) };
        let today = chrono::Local::now().date_naive();
        let mut done = lock(&daily.done);
        if *done == Some(today) {
            return Ok(None);
        }
        let target = daily.dir.join(format!("scrat-{}.db", today.format("%Y-%m-%d")));
        let created = if target.exists() {
            None
        } else {
            fs::create_dir_all(&daily.dir)?;
            vacuum_into(conn, &target)?;
            Some(target)
        };
        prune_daily(&daily.dir, daily.keep)?;
        *done = Some(today);
        Ok(created)
    }

    /// Copie cohérente de la base dans `file` (VACUUM INTO, base en marche
    /// possible), droits 600. Refuse un fichier existant.
    pub fn backup_to(&self, file: &Path) -> Result<(), StorageError> {
        if file.exists() {
            return Err(StorageError::Invalid(format!("{} existe déjà", file.display())));
        }
        if let Some(parent) = file.parent().filter(|p| !p.as_os_str().is_empty()) {
            fs::create_dir_all(parent)?;
        }
        let conn = self.take_reader()?;
        let result = vacuum_into(&conn, file);
        self.give_back(conn);
        result
    }

    /// Valeur de la table `meta`.
    pub fn meta(&self, key: &str) -> Result<Option<String>, StorageError> {
        self.read(|c| Ok(c.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).optional()?))
    }

    /// Écrit des valeurs de `meta`, en une transaction.
    pub fn set_meta(&self, values: &[(&str, String)]) -> Result<(), StorageError> {
        self.set_meta_if_writes(None, values).map(|_| ())
    }

    /// Comme `set_meta`, seulement si le compteur d'écritures vaut encore
    /// `expected` (sinon rien n'est écrit et `false`) : un état constaté
    /// (« les JSON sont la base ») ne s'enregistre pas par-dessus une
    /// écriture survenue entre-temps.
    pub fn set_meta_if_writes(&self, expected: Option<u64>, values: &[(&str, String)]) -> Result<bool, StorageError> {
        let conn = lock(&self.writer);
        let tx = begin_immediate(&conn)?;
        if let Some(expected) = expected {
            if write_count(&tx)? != expected {
                return Ok(false);
            }
        }
        for (key, value) in values {
            tx.execute("INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", params![key, value])?;
        }
        tx.commit()?;
        Ok(true)
    }

    /// Écritures validées depuis la création de la base (`meta.writes`), et
    /// l'horodatage de la dernière.
    pub fn writes(&self) -> Result<(u64, Option<String>), StorageError> {
        self.read(|c| Ok((write_count(c)?, meta_value(c, META_LAST_WRITE_AT)?)))
    }

    /// Aucune configuration ni aucun profil (base neuve).
    pub fn is_empty(&self) -> Result<bool, StorageError> {
        self.read(|c| {
            Ok(c.query_row(
                "SELECT NOT EXISTS (SELECT 1 FROM config) AND NOT EXISTS (SELECT 1 FROM profiles)
                    AND NOT EXISTS (SELECT 1 FROM households) AND NOT EXISTS (SELECT 1 FROM shares)",
                [],
                |r| r.get(0),
            )?)
        })
    }

    /// Importe une instance entière dans une base neuve, en une transaction :
    /// configuration, données de chaque profil (listé ou « dossier seul »),
    /// foyers, partages, liste des profils. Rien n'est écrit si une clé
    /// étrangère manque ou si un identifiant est en double.
    pub fn import_instance(&self, inst: &super::migrate::Instance) -> Result<(), StorageError> {
        let conn = lock(&self.writer);
        let tx = begin_immediate(&conn)?;
        let empty: bool = tx.query_row(
            "SELECT NOT EXISTS (SELECT 1 FROM config) AND NOT EXISTS (SELECT 1 FROM profiles)
                AND NOT EXISTS (SELECT 1 FROM households) AND NOT EXISTS (SELECT 1 FROM shares)",
            [],
            |r| r.get(0),
        )?;
        if !empty {
            return Err(StorageError::Invalid(format!("{} n'est pas vide : import refusé", self.db.display())));
        }
        if let Some(config) = &inst.config {
            tx.execute("INSERT INTO config (id, web_token, port) VALUES (1, ?1, ?2)", params![config.web_token, config.port])?;
        }
        for (profile, data) in &inst.data {
            write_data(&tx, profile, data)?;
        }
        write_households(&tx, &inst.households)?;
        write_shares(&tx, &inst.shares)?;
        write_profiles(&tx, &inst.profiles)?;
        Ok(tx.commit()?)
    }

    /// `PRAGMA integrity_check` + `foreign_key_check` : `Ok(())` si la base est saine.
    pub fn integrity_check(&self) -> Result<(), StorageError> {
        self.read(|c| {
            let result: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            if result != "ok" {
                return Err(StorageError::Database(format!("integrity_check : {result}")));
            }
            let orphans: i64 = c.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
            if orphans != 0 {
                return Err(StorageError::Database(format!("{orphans} ligne(s) orpheline(s) (foreign_key_check)")));
            }
            Ok(())
        })
    }

    fn take_reader(&self) -> Result<Connection, StorageError> {
        if let Some(conn) = lock(&self.readers).pop() {
            return Ok(conn);
        }
        let conn = Connection::open_with_flags(
            &self.db,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        configure(&conn)?;
        Ok(conn)
    }

    fn give_back(&self, conn: Connection) {
        let mut idle = lock(&self.readers);
        if idle.len() < MAX_IDLE_READERS {
            idle.push(conn);
        }
    }

    /// Lecture dans une transaction (instantané cohérent de toutes les tables).
    fn read<T>(&self, f: impl FnOnce(&Connection) -> Result<T, StorageError>) -> Result<T, StorageError> {
        let conn = self.take_reader()?;
        let result = (|| {
            let tx = conn.unchecked_transaction()?;
            let out = f(&tx)?;
            tx.commit()?;
            Ok(out)
        })();
        self.give_back(conn);
        result
    }

    /// Applique les changements d'une écriture dans la transaction : corbeille,
    /// données des profils, foyers, partages, liste des profils. Rend les
    /// dossiers de corbeille créés (à retirer si le COMMIT échoue).
    fn apply(&self, tx: &Connection, ch: Changes, created: &mut Vec<PathBuf>) -> Result<(), StorageError> {
        for t in &ch.trash {
            trash(tx, t, created)?;
        }
        for (profile, data) in &ch.data {
            write_data(tx, profile, data)?;
        }
        if let Some(households) = &ch.households {
            write_households(tx, households)?;
        }
        if let Some(shares) = &ch.shares {
            write_shares(tx, shares)?;
        }
        if let Some(profiles) = &ch.profiles {
            write_profiles(tx, profiles)?;
        }
        Ok(())
    }
}

/// Réglages de chaque connexion (rédacteur et lecteurs).
fn configure(conn: &Connection) -> Result<(), StorageError> {
    conn.busy_timeout(BUSY_TIMEOUT)?;
    conn.execute_batch("PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;")?;
    conn.set_prepared_statement_cache_capacity(64);
    Ok(())
}

const SCHEMA_EXISTS: &str =
    "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations')";

fn ddl_version(conn: &Connection) -> Result<u32, StorageError> {
    Ok(conn.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0))?)
}

/// Applique les étapes de `MIGRATIONS` postérieures à `from`, dans la
/// transaction `tx`, et note la version des données.
fn upgrade_schema(tx: &Connection, from: u32) -> Result<(), StorageError> {
    for (version, description, ddl) in MIGRATIONS.iter().filter(|(v, _, _)| *v > from) {
        tx.execute_batch(ddl)?;
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![version, description, text(&Utc::now())?],
        )?;
    }
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('data_schema_version', ?1)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![SCHEMA_VERSION.to_string()],
    )?;
    Ok(())
}

/// Crée le schéma au premier lancement, met à niveau en place une base plus
/// ancienne (une transaction : tout ou rien), refuse une base plus récente.
/// `copy_in` : dossier de données où copier la base avant de la mettre à
/// niveau (`_backups/<date>-avant-schema-vN/`), pour un retour à l'ancien
/// binaire. Ni la création ni la mise à niveau ne comptent comme une
/// écriture (`meta.writes`) : les données restent celles des JSON.
fn ensure_schema(conn: &Connection, copy_in: Option<&Path>) -> Result<(), StorageError> {
    let exists: bool = conn.query_row(SCHEMA_EXISTS, [], |r| r.get(0))?;
    if !exists {
        let tx = begin_immediate(conn)?;
        // Relu sous verrou d'écriture : un autre processus a pu la créer entre-temps.
        if !tx.query_row(SCHEMA_EXISTS, [], |r| r.get::<_, bool>(0))? {
            tx.execute_batch(DDL_V1)?;
            tx.execute(
                "INSERT INTO schema_migrations (version, description, applied_at) VALUES (1, ?1, ?2)",
                params!["v1 : parité JSON", text(&Utc::now())?],
            )?;
            upgrade_schema(&tx, 1)?;
        }
        tx.commit()?;
    }
    let version = ddl_version(conn)?;
    if version > DDL_VERSION {
        return Err(StorageError::TooNew { found: version, supported: DDL_VERSION });
    }
    if version < DDL_VERSION {
        if let Some(dir) = copy_in {
            let slot = new_slot_in(dir, crate::backup::BACKUPS_DIR, &format!("avant-schema-v{DDL_VERSION}"));
            fs::create_dir_all(&slot)?;
            vacuum_into(conn, &slot.join(DB_FILE))?;
        }
        let tx = begin_immediate(conn)?;
        let version = ddl_version(&tx)?; // relue sous verrou : un autre processus a pu le faire
        if version < DDL_VERSION {
            upgrade_schema(&tx, version)?;
        }
        tx.commit()?;
    }
    let data_version: Option<String> =
        conn.query_row("SELECT value FROM meta WHERE key = 'data_schema_version'", [], |r| r.get(0)).optional()?;
    if let Some(v) = data_version {
        let found: u32 = v
            .parse()
            .map_err(|_| StorageError::Database(format!("meta.data_schema_version illisible : {v}")))?;
        if found > SCHEMA_VERSION {
            return Err(StorageError::TooNew { found, supported: SCHEMA_VERSION });
        }
    }
    Ok(())
}

/// Compteur d'écritures dans `meta` : une base qui a écrit depuis sa
/// synchronisation avec les JSON a des données qu'eux n'ont pas.
pub const META_WRITES: &str = "writes";
pub const META_LAST_WRITE_AT: &str = "last_write_at";

fn meta_value(c: &Connection, key: &str) -> Result<Option<String>, StorageError> {
    Ok(c.prepare_cached("SELECT value FROM meta WHERE key = ?1")?.query_row([key], |r| r.get(0)).optional()?)
}

fn write_count(c: &Connection) -> Result<u64, StorageError> {
    match meta_value(c, META_WRITES)? {
        None => Ok(0),
        Some(v) => v.parse().map_err(|_| StorageError::Database(format!("meta.{META_WRITES} illisible : {v}"))),
    }
}

/// Compte une écriture, dans sa transaction.
fn count_write(tx: &Connection) -> Result<(), StorageError> {
    tx.prepare_cached(
        "INSERT INTO meta (key, value) VALUES (?1, '1')
         ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)",
    )?
    .execute([META_WRITES])?;
    tx.prepare_cached("INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value")?
        .execute(params![META_LAST_WRITE_AT, text(&Utc::now())?])?;
    Ok(())
}

/// `BEGIN IMMEDIATE` sur une connexion partagée : le verrou d'écriture de la
/// base est pris d'emblée (aucune autre écriture entre la lecture et le
/// COMMIT). Abandonnée (ROLLBACK) si elle n'est pas validée.
fn begin_immediate(conn: &Connection) -> rusqlite::Result<Transaction<'_>> {
    Transaction::new_unchecked(conn, TransactionBehavior::Immediate)
}

/// Fichiers d'une base SQLite : la base et ses fichiers WAL.
pub fn db_files(db: &Path) -> [PathBuf; 3] {
    let name = db.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    [db.to_path_buf(), db.with_file_name(format!("{name}-wal")), db.with_file_name(format!("{name}-shm"))]
}

/// Droits 600 (la base contient le code d'accès et les liens de partage).
pub fn restrict_permissions(path: &Path) -> Result<(), StorageError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// fsync d'un dossier (un renommage ou une création n'est durable qu'une fois
/// son dossier synchronisé) ; sans objet hors Unix, erreurs ignorées.
pub(crate) fn sync_dir(dir: &Path) {
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
}

/// Écrit `bytes` dans `path` durablement : fichier temporaire voisin, droits
/// 600 si `private`, fsync, renommage, puis fsync du dossier, de son parent
/// et du grand-parent (un emplacement `_trash/<date>-<id>/` ou
/// `_backups/<date>-…/` peut être neuf à chacun de ces niveaux).
pub(crate) fn write_durable(path: &Path, bytes: &[u8], private: bool) -> Result<(), StorageError> {
    use std::io::Write;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!("{name}.scrat-tmp"));
    let done = (|| -> Result<(), StorageError> {
        let mut f = fs::File::create(&tmp)?;
        if private {
            restrict_permissions(&tmp)?;
        }
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if done.is_err() {
        let _ = fs::remove_file(&tmp);
        return done;
    }
    for dir in path.ancestors().skip(1).take(3) {
        sync_dir(dir);
    }
    Ok(())
}

/// Copie cohérente de la base dans `file` (inexistant) : VACUUM INTO dans un
/// fichier temporaire voisin, droits 600, fsync, puis renommage — jamais de
/// copie à moitié écrite sous le nom final.
fn vacuum_into(conn: &Connection, file: &Path) -> Result<(), StorageError> {
    let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = file.with_file_name(format!("{name}.scrat-tmp"));
    let _ = fs::remove_file(&tmp);
    conn.execute("VACUUM INTO ?1", [tmp.to_string_lossy()])?;
    let done = (|| -> Result<(), StorageError> {
        restrict_permissions(&tmp)?;
        fs::File::open(&tmp)?.sync_all()?;
        fs::rename(&tmp, file)?;
        Ok(())
    })();
    if done.is_err() {
        let _ = fs::remove_file(&tmp);
    } else if let Some(parent) = file.parent() {
        sync_dir(parent);
    }
    done
}

/// Contrôle d'une copie de la base (sans rien y écrire, ni `-wal` ni `-shm`) :
/// `integrity_check`, `foreign_key_check` et un résumé de son contenu.
pub fn check_copy(file: &Path) -> Result<String, StorageError> {
    let path = file.canonicalize()?.to_string_lossy().replace('%', "%25").replace('?', "%3f").replace('#', "%23");
    let conn = Connection::open_with_flags(
        format!("file:{path}?immutable=1"),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(StorageError::Database(format!("integrity_check : {integrity}")));
    }
    let orphans: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
    if orphans != 0 {
        return Err(StorageError::Database(format!("{orphans} ligne(s) orpheline(s) (foreign_key_check)")));
    }
    let (profiles, entries): (i64, i64) = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM profiles WHERE listed = 1), (SELECT COUNT(*) FROM entries)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let bytes = fs::metadata(file)?.len();
    Ok(format!("{bytes} octets, intégrité ok, {profiles} profil(s), {entries} saisie(s)"))
}

/// `file` (qui existe) porte-t-il le schéma de Scrat ? Lu sans rien créer ni
/// écrire : ni schéma ni mode WAL imposés à un fichier qui n'est pas à nous.
pub fn has_scrat_schema(file: &Path) -> Result<bool, StorageError> {
    let conn = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    Ok(conn.query_row(SCHEMA_EXISTS, [], |r| r.get(0))?)
}

/// La base d'un dossier ouverte pour une lecture qui ne doit pas la changer
/// (mode json, `--verify-storage`) : au format courant, elle-même ; d'un
/// format plus ancien, une copie temporaire mise à niveau, effacée ensuite,
/// pour que l'image d'avant puisse encore lire la base.
pub struct UnchangedView {
    pub store: SqliteStore,
    scratch: Option<PathBuf>,
}

impl UnchangedView {
    /// La base elle-même (et non une copie) : un constat peut s'y enregistrer.
    pub fn is_live(&self) -> bool {
        self.scratch.is_none()
    }
}

impl Drop for UnchangedView {
    fn drop(&mut self) {
        if let Some(dir) = &self.scratch {
            let _ = fs::remove_dir_all(dir);
        }
    }
}

/// Voir `UnchangedView`. `base/scrat.db` doit exister et porter le schéma.
pub fn open_unchanged(base: &Path) -> Result<UnchangedView, StorageError> {
    let db = base.join(DB_FILE);
    let conn = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    if ddl_version(&conn)? >= DDL_VERSION {
        drop(conn);
        return Ok(UnchangedView { store: SqliteStore::open(base)?, scratch: None });
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let scratch = std::env::temp_dir().join(format!("scrat-lecture-{}-{nanos}", std::process::id()));
    fs::create_dir_all(&scratch)?;
    let view = (|| {
        vacuum_into(&conn, &scratch.join(DB_FILE))?;
        drop(conn);
        SqliteStore::open_file(base, scratch.join(DB_FILE))
    })();
    match view {
        Ok(store) => Ok(UnchangedView { store, scratch: Some(scratch) }),
        Err(e) => {
            let _ = fs::remove_dir_all(&scratch);
            Err(e)
        }
    }
}

/// Garde les `keep` copies quotidiennes les plus récentes (`scrat-AAAA-MM-JJ.db`).
fn prune_daily(dir: &Path, keep: usize) -> Result<(), StorageError> {
    let mut copies: Vec<PathBuf> = fs::read_dir(dir)?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            name.len() == "scrat-AAAA-MM-JJ.db".len() && name.starts_with("scrat-") && name.ends_with(".db")
        })
        .collect();
    copies.sort();
    let excess = copies.len().saturating_sub(keep);
    for old in &copies[..excess] {
        fs::remove_file(old)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Lectures
// ---------------------------------------------------------------------------

/// Données d'un profil telles qu'enregistrées (sans migration), None s'il
/// n'a jamais été écrit.
fn read_data(c: &Connection, profile: &str) -> Result<Option<AppData>, StorageError> {
    let settings = c
        .prepare_cached(
            "SELECT schema_version, objective_deadline, currency, ultimate_target_amount, ultimate_target_date,
                    projection_interest_enabled, projection_interest_rate, modified_at, project_reserve,
                    pinned_project_profile_id, pinned_project_id
             FROM profile_settings WHERE profile_id = ?1",
        )?
        .query_row([profile], |r| {
            let amount: Option<f64> = r.get(3)?;
            let target_date = col_opt(r, 4)?;
            Ok(AppData {
                schema_version: r.get(0)?,
                objective_deadline: col(r, 1)?,
                currency: r.get(2)?,
                ultimate_target: amount.map(|amount| UltimateTarget { amount, target_date }),
                projection_interest_enabled: r.get(5)?,
                projection_interest_rate: r.get(6)?,
                modified_at: col(r, 7)?,
                project_reserve: r.get(8)?,
                pinned_project: r.get::<_, Option<String>>(10)?.map(|project_id| -> rusqlite::Result<_> {
                    Ok(ProjectPin { project_profile_id: r.get(9)?, project_id })
                }).transpose()?,
                ..AppData::empty()
            })
        })
        .optional()?;
    let Some(mut data) = settings else { return Ok(None) };

    let mut targets: HashMap<String, HashMap<u16, f64>> = HashMap::new();
    {
        let mut stmt =
            c.prepare_cached("SELECT account_id, year, target FROM account_targets WHERE profile_id = ?1")?;
        let rows = stmt.query_map([profile], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u16>(1)?, r.get::<_, f64>(2)?)))?;
        for row in rows {
            let (account, year, target) = row?;
            targets.entry(account).or_default().insert(year, target);
        }
    }
    data.accounts = c
        .prepare_cached(
            "SELECT id, label, initial_balance, target, color, total_deposits, envelope_type, opening_date,
                    needs_typing, legacy_category, asset_class, modified_at, abroad, euro_fund_rate, for_projects
             FROM accounts WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Account {
                id: r.get(0)?,
                label: r.get(1)?,
                initial_balance: r.get(2)?,
                target: r.get(3)?,
                color: r.get(4)?,
                target_history: HashMap::new(),
                total_deposits: r.get(5)?,
                envelope_type: col(r, 6)?,
                opening_date: col_opt(r, 7)?,
                needs_typing: r.get(8)?,
                legacy_category: r.get(9)?,
                asset_class: col_opt(r, 10)?,
                euro_fund_rate: r.get(13)?,
                modified_at: col(r, 11)?,
                abroad: r.get(12)?,
                for_projects: r.get(14)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for account in &mut data.accounts {
        if let Some(history) = targets.remove(&account.id) {
            account.target_history = history;
        }
    }

    data.entries = c
        .prepare_cached(
            "SELECT id, account_id, date, contribution, balance, deductible, modified_at, operation_id
             FROM entries WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Entry {
                id: r.get(0)?,
                account_id: r.get(1)?,
                date: col(r, 2)?,
                contribution: r.get(3)?,
                balance: r.get(4)?,
                deductible: r.get(5)?,
                modified_at: col(r, 6)?,
                operation_id: r.get(7)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut history: HashMap<String, Vec<SharesAt>> = HashMap::new();
    {
        let mut stmt = c.prepare_cached(
            "SELECT position_id, date, shares FROM position_shares WHERE profile_id = ?1 ORDER BY position_id, ord",
        )?;
        let rows = stmt.query_map([profile], |r| Ok((r.get::<_, String>(0)?, SharesAt { date: col(r, 1)?, shares: r.get(2)? })))?;
        for row in rows {
            let (position, at) = row?;
            history.entry(position).or_default().push(at);
        }
    }
    data.positions = c
        .prepare_cached(
            "SELECT id, account_id, ticker, label, shares, avg_cost, asset_class, modified_at
             FROM positions WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Position {
                id: r.get(0)?,
                account_id: r.get(1)?,
                ticker: r.get(2)?,
                label: r.get(3)?,
                shares: r.get(4)?,
                avg_cost: r.get(5)?,
                shares_history: Vec::new(),
                asset_class: col_opt(r, 6)?,
                modified_at: col(r, 7)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for position in &mut data.positions {
        if let Some(h) = history.remove(&position.id) {
            position.shares_history = h;
        }
    }

    data.properties = c
        .prepare_cached(
            "SELECT id, label, purchase_price, share, modified_at, purchase_date, usage FROM properties
             WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Property {
                id: r.get(0)?,
                label: r.get(1)?,
                purchase_price: r.get(2)?,
                share: r.get(3)?,
                modified_at: col(r, 4)?,
                purchase_date: col_opt(r, 5)?,
                usage: col_opt(r, 6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.property_updates = c
        .prepare_cached(
            "SELECT id, property_id, date, estimated_value, crd, modified_at, operation_id
             FROM property_updates WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(PropertyUpdate {
                id: r.get(0)?,
                property_id: r.get(1)?,
                date: col(r, 2)?,
                estimated_value: r.get(3)?,
                crd: r.get(4)?,
                modified_at: col(r, 5)?,
                operation_id: r.get(6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.operations = c
        .prepare_cached(
            "SELECT id, kind, date, account_id, request, effects, created_at, modified_at
             FROM operations WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Operation {
                id: r.get(0)?,
                kind: col(r, 1)?,
                date: col(r, 2)?,
                account_id: r.get(3)?,
                request: json_col(r, 4)?,
                effects: json_col(r, 5)?,
                created_at: col(r, 6)?,
                modified_at: col(r, 7)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.loans = c
        .prepare_cached(
            "SELECT id, property_id, label, kind, principal, annual_rate, duration_months, start_date,
                    first_payment_date, deferral_months, deferral_kind, modified_at
             FROM loans WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Loan {
                id: r.get(0)?,
                property_id: r.get(1)?,
                label: r.get(2)?,
                kind: col(r, 3)?,
                principal: r.get(4)?,
                annual_rate: r.get(5)?,
                duration_months: r.get(6)?,
                start_date: col(r, 7)?,
                first_payment_date: col(r, 8)?,
                deferral_months: r.get(9)?,
                deferral_kind: col(r, 10)?,
                modified_at: col(r, 11)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.loan_adjustments = c
        .prepare_cached(
            "SELECT id, loan_id, date, outstanding, modified_at FROM loan_adjustments WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(LoanAdjustment {
                id: r.get(0)?,
                loan_id: r.get(1)?,
                date: col(r, 2)?,
                outstanding: r.get(3)?,
                modified_at: col(r, 4)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.loan_insurance_periods = c
        .prepare_cached(
            "SELECT id, loan_id, start_date, label, mode, monthly, annual_rate, modified_at
             FROM loan_insurance_periods WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(LoanInsurancePeriod {
                id: r.get(0)?,
                loan_id: r.get(1)?,
                start_date: col(r, 2)?,
                label: r.get(3)?,
                mode: col(r, 4)?,
                monthly: r.get(5)?,
                annual_rate: r.get(6)?,
                modified_at: col(r, 7)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.plans = c
        .prepare_cached(
            "SELECT id, account_id, kind, amount, day_of_month, start_date, end_date, paused, position_id,
                    fee_preset, fee_fixed, fee_pct, fee_min, label, modified_at, every_months
             FROM plans WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(RecurringPlan {
                id: r.get(0)?,
                account_id: r.get(1)?,
                kind: col(r, 2)?,
                amount: r.get(3)?,
                day_of_month: r.get(4)?,
                every_months: r.get(15)?,
                start_date: col(r, 5)?,
                end_date: col_opt(r, 6)?,
                paused: r.get(7)?,
                position_id: r.get(8)?,
                fees: FeeModel { preset: r.get(9)?, fixed: r.get(10)?, pct: r.get(11)?, min: r.get(12)? },
                label: r.get(13)?,
                modified_at: col(r, 14)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.plan_occurrences = c
        .prepare_cached(
            "SELECT plan_id, date, status, operation_id FROM plan_occurrences WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(PlanOccurrence { plan_id: r.get(0)?, date: col(r, 1)?, status: col(r, 2)?, operation_id: r.get(3)? })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.imports = c
        .prepare_cached(
            "SELECT id, account_id, source, period_from, period_to, key, created_at, undone_at, payload
             FROM imports WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            let payload: ImportPayload = serde_json::from_str(&r.get::<_, String>(8)?)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(e)))?;
            Ok(ImportRecord {
                id: r.get(0)?,
                account_id: r.get(1)?,
                source: r.get(2)?,
                period_from: col(r, 3)?,
                period_to: col(r, 4)?,
                key: r.get(5)?,
                created_at: col(r, 6)?,
                undone_at: col_opt(r, 7)?,
                added: payload.added,
                corrected: payload.corrected,
                confirmed: payload.confirmed,
                summary: payload.summary,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.badges = c
        .prepare_cached("SELECT badge_id, unlocked_at FROM badges WHERE profile_id = ?1")?
        .query_map([profile], |r| Ok((r.get::<_, String>(0)?, BadgeUnlock { unlocked_at: col(r, 1)? })))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;

    data.portfolio_snapshots = c
        .prepare_cached("SELECT key, value FROM portfolio_snapshots WHERE profile_id = ?1")?
        .query_map([profile], |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?)))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;

    data.pace_overrides = c
        .prepare_cached("SELECT account_id, month, included, rule FROM pace_overrides WHERE profile_id = ?1 ORDER BY ord")?
        .query_map([profile], |r| {
            Ok(PaceOverride { account_id: r.get(0)?, month: r.get(1)?, included: r.get(2)?, rule: col_opt(r, 3)? })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.allocation_targets = c
        .prepare_cached("SELECT asset_class, pct FROM allocation_targets WHERE profile_id = ?1 ORDER BY ord")?
        .query_map([profile], |r| Ok(AllocationTarget { asset_class: col(r, 0)?, pct: r.get(1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut zones = c.prepare_cached("SELECT ticker, zone, weight FROM ticker_zones WHERE profile_id = ?1 ORDER BY ticker, ord")?;
    let rows = zones.query_map([profile], |r| Ok((r.get::<_, String>(0)?, ZoneWeight { zone: r.get(1)?, weight: r.get(2)? })))?;
    for row in rows {
        let (ticker, zone) = row?;
        data.ticker_zones.entry(ticker).or_default().push(zone);
    }

    data.seen_insights = c
        .prepare_cached("SELECT key, seen_on FROM seen_insights WHERE profile_id = ?1 ORDER BY key")?
        .query_map([profile], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;

    data.projects = c
        .prepare_cached(
            "SELECT id, label, amount, month, shared, keeps_value, status, done_at, modified_at,
                    kind, notary_rate, loan_rate, loan_months, loan_payment, loan_principal,
                    sale_profile_id, sale_property_id
             FROM projects WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Project {
                id: r.get(0)?,
                label: r.get(1)?,
                amount: r.get(2)?,
                month: r.get(3)?,
                shared: r.get(4)?,
                keeps_value: r.get(5)?,
                status: col(r, 6)?,
                done_at: col_opt(r, 7)?,
                modified_at: col(r, 8)?,
                kind: col(r, 9)?,
                notary_rate: r.get(10)?,
                loan: r
                    .get::<_, Option<f64>>(11)?
                    .map(|rate| -> rusqlite::Result<_> {
                        Ok(LoanTerms { rate, months: r.get(12)?, payment: r.get(13)?, principal: r.get(14)? })
                    })
                    .transpose()?,
                sale: r
                    .get::<_, Option<String>>(15)?
                    .map(|profile_id| -> rusqlite::Result<_> { Ok(PropertyRef { profile_id, property_id: r.get(16)? }) })
                    .transpose()?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.watchlist = c
        .prepare_cached("SELECT ticker, label, added_at, modified_at FROM watchlist WHERE profile_id = ?1 ORDER BY ord")?
        .query_map([profile], |r| Ok(WatchItem { ticker: r.get(0)?, label: r.get(1)?, added_at: col(r, 2)?, modified_at: col(r, 3)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.price_alerts = c
        .prepare_cached("SELECT ticker, direction, price, modified_at FROM price_alerts WHERE profile_id = ?1 ORDER BY ord")?
        .query_map([profile], |r| Ok(PriceAlert { ticker: r.get(0)?, direction: col(r, 1)?, price: r.get(2)?, modified_at: col(r, 3)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.project_parts = c
        .prepare_cached(
            "SELECT project_profile_id, project_id, account_id, base_amount, base_month, monthly, modified_at
             FROM project_parts WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(ProjectPart {
                project_profile_id: r.get(0)?,
                project_id: r.get(1)?,
                account_id: r.get(2)?,
                base_amount: r.get(3)?,
                base_month: r.get(4)?,
                monthly: r.get(5)?,
                modified_at: col(r, 6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    data.subscriptions = c
        .prepare_cached(
            "SELECT id, label, amount, every_months, debit_date, shared, modified_at
             FROM subscriptions WHERE profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| {
            Ok(Subscription {
                id: r.get(0)?,
                label: r.get(1)?,
                amount: r.get(2)?,
                every_months: r.get(3)?,
                debit_date: col(r, 4)?,
                shared: r.get(5)?,
                modified_at: col(r, 6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut quotes = c.prepare_cached("SELECT ticker, date, price FROM manual_quotes WHERE profile_id = ?1 ORDER BY ticker, date")?;
    let rows = quotes.query_map([profile], |r| Ok((r.get::<_, String>(0)?, col(r, 1)?, r.get::<_, f64>(2)?)))?;
    for row in rows {
        let (ticker, date, price) = row?;
        data.manual_quotes.entry(ticker).or_default().insert(date, price);
    }

    data.tombstones = c
        .prepare_cached(
            "SELECT id, deleted_at FROM tombstones WHERE scope = 'data' AND profile_id = ?1 ORDER BY ord",
        )?
        .query_map([profile], |r| Ok(Tombstone { id: r.get(0)?, deleted_at: col(r, 1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    Ok(Some(data))
}

fn read_households(c: &Connection) -> Result<Households, StorageError> {
    let mut declarants: HashMap<String, Vec<Declarant>> = HashMap::new();
    {
        let mut stmt = c.prepare_cached(
            "SELECT household_id, profile_id, taxable_income, ceiling_mode, ceiling_amount, ceiling_year, children,
                    loss_carry, loss_carry_year
             FROM household_declarants ORDER BY household_id, ord",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                Declarant {
                    profile_id: r.get(1)?,
                    taxable_income: r.get(2)?,
                    ceiling_mode: col(r, 3)?,
                    ceiling_amount: r.get(4)?,
                    ceiling_year: r.get(5)?,
                    children: r.get(6)?,
                    loss_carry: r.get(7)?,
                    loss_carry_year: r.get(8)?,
                },
            ))
        })?;
        for row in rows {
            let (household, d) = row?;
            declarants.entry(household).or_default().push(d);
        }
    }
    let households = c
        .prepare_cached("SELECT id, label, parts, mutualize_ceilings, modified_at, children, status FROM households ORDER BY ord")?
        .query_map([], |r| {
            Ok(Household {
                id: r.get(0)?,
                label: r.get(1)?,
                parts: r.get(2)?,
                declarants: Vec::new(),
                mutualize_ceilings: r.get(3)?,
                modified_at: col(r, 4)?,
                children: r.get(5)?,
                status: col(r, 6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .into_iter()
        .map(|mut h| {
            h.declarants = declarants.remove(&h.id).unwrap_or_default();
            h
        })
        .collect();
    let tombstones = c
        .prepare_cached("SELECT id, deleted_at FROM tombstones WHERE scope = 'households' ORDER BY ord")?
        .query_map([], |r| Ok(Tombstone { id: r.get(0)?, deleted_at: col(r, 1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Households { households, tombstones })
}

const SHARE_COLUMNS: &str = "id, token, label, created_at, expires_at, profile_id, household_id, kind";

/// JSON part of an `imports` row.
#[derive(serde::Deserialize)]
struct ImportPayload {
    added: Vec<String>,
    corrected: Vec<Corrected>,
    confirmed: Vec<ConfirmedOccurrence>,
    summary: String,
}

#[derive(serde::Serialize)]
struct ImportPayloadRef<'a> {
    added: &'a [String],
    corrected: &'a [Corrected],
    confirmed: &'a [ConfirmedOccurrence],
    summary: &'a str,
}

fn share_row(r: &Row<'_>) -> rusqlite::Result<ShareToken> {
    Ok(ShareToken {
        id: r.get(0)?,
        token: r.get(1)?,
        label: r.get(2)?,
        created_at: col(r, 3)?,
        expires_at: col_opt(r, 4)?,
        profile_id: r.get(5)?,
        household_id: r.get(6)?,
        kind: match r.get::<_, String>(7)?.as_str() {
            "agent" => ShareKind::Agent,
            _ => ShareKind::Read,
        },
    })
}

// ---------------------------------------------------------------------------
// Écritures (dans la transaction du rédacteur)
// ---------------------------------------------------------------------------

/// Efface les données d'un profil (sa ligne `profiles` reste).
fn delete_data(tx: &Connection, profile: &str) -> Result<(), StorageError> {
    for table in PROFILE_TABLES {
        tx.prepare_cached(&format!("DELETE FROM {table} WHERE profile_id = ?1"))?.execute([profile])?;
    }
    tx.prepare_cached("DELETE FROM tombstones WHERE scope = 'data' AND profile_id = ?1")?.execute([profile])?;
    tx.prepare_cached("DELETE FROM profile_settings WHERE profile_id = ?1")?.execute([profile])?;
    Ok(())
}

/// Réécrit toutes les données d'un profil. Un profil absent de la liste
/// devient un profil « dossier seul » (`listed = 0`), comme un `data.json`
/// écrit pour un profil non listé.
fn write_data(tx: &Connection, profile: &str, d: &AppData) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    if d.schema_version > SCHEMA_VERSION {
        return Err(StorageError::TooNew { found: d.schema_version, supported: SCHEMA_VERSION });
    }
    tx.prepare_cached(
        "INSERT INTO profiles (id, name, color, ord, listed) VALUES (?1, ?1, '', 0, 0) ON CONFLICT (id) DO NOTHING",
    )?
    .execute([profile])?;
    delete_data(tx, profile)?;

    tx.prepare_cached(
        "INSERT INTO profile_settings (profile_id, schema_version, objective_deadline, currency,
             ultimate_target_amount, ultimate_target_date, projection_interest_enabled,
             projection_interest_rate, modified_at, project_reserve,
             pinned_project_profile_id, pinned_project_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?
    .execute(params![
        profile,
        d.schema_version,
        text(&d.objective_deadline)?,
        d.currency,
        d.ultimate_target.as_ref().map(|u| u.amount),
        opt_text(&d.ultimate_target.as_ref().and_then(|u| u.target_date))?,
        d.projection_interest_enabled,
        d.projection_interest_rate,
        text(&d.modified_at)?,
        d.project_reserve,
        d.pinned_project.as_ref().and_then(|p| p.project_profile_id.as_deref()),
        d.pinned_project.as_ref().map(|p| p.project_id.as_str()),
    ])?;

    {
        let mut account = tx.prepare_cached(
            "INSERT INTO accounts (profile_id, id, ord, label, initial_balance, target, color, total_deposits,
                 envelope_type, opening_date, needs_typing, legacy_category, asset_class, modified_at, abroad, euro_fund_rate,
                 for_projects)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
        )?;
        let mut target = tx.prepare_cached(
            "INSERT INTO account_targets (profile_id, account_id, year, target) VALUES (?1, ?2, ?3, ?4)",
        )?;
        for (ord, a) in d.accounts.iter().enumerate() {
            account.execute(params![
                profile,
                a.id,
                ord as i64,
                a.label,
                a.initial_balance,
                a.target,
                a.color,
                a.total_deposits,
                text(&a.envelope_type)?,
                opt_text(&a.opening_date)?,
                a.needs_typing,
                a.legacy_category,
                opt_text(&a.asset_class)?,
                text(&a.modified_at)?,
                a.abroad,
                a.euro_fund_rate,
                a.for_projects,
            ])?;
            for (year, value) in &a.target_history {
                target.execute(params![profile, a.id, year, value])?;
            }
        }
    }

    {
        let mut entry = tx.prepare_cached(
            "INSERT INTO entries (profile_id, id, ord, account_id, date, contribution, balance, deductible, modified_at,
                 operation_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        for (ord, e) in d.entries.iter().enumerate() {
            entry.execute(params![
                profile,
                e.id,
                ord as i64,
                e.account_id,
                text(&e.date)?,
                e.contribution,
                e.balance,
                e.deductible,
                text(&e.modified_at)?,
                e.operation_id,
            ])?;
        }
    }

    {
        let mut operation = tx.prepare_cached(
            "INSERT INTO operations (profile_id, id, ord, kind, date, account_id, request, effects, created_at, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        for (ord, o) in d.operations.iter().enumerate() {
            operation.execute(params![
                profile,
                o.id,
                ord as i64,
                text(&o.kind)?,
                text(&o.date)?,
                o.account_id,
                serde_json::to_string(&o.request)?,
                serde_json::to_string(&o.effects)?,
                text(&o.created_at)?,
                text(&o.modified_at)?,
            ])?;
        }
    }

    {
        let mut position = tx.prepare_cached(
            "INSERT INTO positions (profile_id, id, ord, account_id, ticker, label, shares, avg_cost, asset_class, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        let mut shares = tx.prepare_cached(
            "INSERT INTO position_shares (profile_id, position_id, ord, date, shares) VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for (ord, p) in d.positions.iter().enumerate() {
            position.execute(params![
                profile,
                p.id,
                ord as i64,
                p.account_id,
                p.ticker,
                p.label,
                p.shares,
                p.avg_cost,
                opt_text(&p.asset_class)?,
                text(&p.modified_at)?,
            ])?;
            for (i, s) in p.shares_history.iter().enumerate() {
                shares.execute(params![profile, p.id, i as i64, text(&s.date)?, s.shares])?;
            }
        }
    }

    {
        let mut property = tx.prepare_cached(
            "INSERT INTO properties (profile_id, id, ord, label, purchase_price, share, modified_at, purchase_date, usage)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for (ord, p) in d.properties.iter().enumerate() {
            property.execute(params![
                profile,
                p.id,
                ord as i64,
                p.label,
                p.purchase_price,
                p.share,
                text(&p.modified_at)?,
                opt_text(&p.purchase_date)?,
                opt_text(&p.usage)?,
            ])?;
        }
        let mut update = tx.prepare_cached(
            "INSERT INTO property_updates (profile_id, id, ord, property_id, date, estimated_value, crd, modified_at,
                 operation_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for (ord, u) in d.property_updates.iter().enumerate() {
            update.execute(params![
                profile,
                u.id,
                ord as i64,
                u.property_id,
                text(&u.date)?,
                u.estimated_value,
                u.crd,
                text(&u.modified_at)?,
                u.operation_id,
            ])?;
        }
    }

    {
        let mut loan = tx.prepare_cached(
            "INSERT INTO loans (profile_id, id, ord, property_id, label, kind, principal, annual_rate, duration_months,
                 start_date, first_payment_date, deferral_months, deferral_kind, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        )?;
        for (ord, l) in d.loans.iter().enumerate() {
            loan.execute(params![
                profile,
                l.id,
                ord as i64,
                l.property_id,
                l.label,
                text(&l.kind)?,
                l.principal,
                l.annual_rate,
                l.duration_months,
                text(&l.start_date)?,
                text(&l.first_payment_date)?,
                l.deferral_months,
                text(&l.deferral_kind)?,
                text(&l.modified_at)?,
            ])?;
        }
        let mut adjustment = tx.prepare_cached(
            "INSERT INTO loan_adjustments (profile_id, id, ord, loan_id, date, outstanding, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for (ord, a) in d.loan_adjustments.iter().enumerate() {
            adjustment.execute(params![
                profile,
                a.id,
                ord as i64,
                a.loan_id,
                text(&a.date)?,
                a.outstanding,
                text(&a.modified_at)?,
            ])?;
        }
        let mut insurance = tx.prepare_cached(
            "INSERT INTO loan_insurance_periods (profile_id, id, ord, loan_id, start_date, label, mode, monthly,
                 annual_rate, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        for (ord, p) in d.loan_insurance_periods.iter().enumerate() {
            insurance.execute(params![
                profile,
                p.id,
                ord as i64,
                p.loan_id,
                text(&p.start_date)?,
                p.label,
                text(&p.mode)?,
                p.monthly,
                p.annual_rate,
                text(&p.modified_at)?,
            ])?;
        }
    }

    {
        let mut plan = tx.prepare_cached(
            "INSERT INTO plans (profile_id, id, ord, account_id, kind, amount, day_of_month, start_date, end_date,
                 paused, position_id, fee_preset, fee_fixed, fee_pct, fee_min, label, modified_at, every_months)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        )?;
        for (ord, p) in d.plans.iter().enumerate() {
            plan.execute(params![
                profile,
                p.id,
                ord as i64,
                p.account_id,
                text(&p.kind)?,
                p.amount,
                p.day_of_month,
                text(&p.start_date)?,
                opt_text(&p.end_date)?,
                p.paused,
                p.position_id,
                p.fees.preset,
                p.fees.fixed,
                p.fees.pct,
                p.fees.min,
                p.label,
                text(&p.modified_at)?,
                p.every_months,
            ])?;
        }
        let mut occurrence = tx.prepare_cached(
            "INSERT INTO plan_occurrences (profile_id, ord, plan_id, date, status, operation_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for (ord, o) in d.plan_occurrences.iter().enumerate() {
            occurrence.execute(params![profile, ord as i64, o.plan_id, text(&o.date)?, text(&o.status)?, o.operation_id])?;
        }
        let mut import = tx.prepare_cached(
            "INSERT INTO imports (profile_id, id, ord, account_id, source, period_from, period_to, key, created_at, undone_at, payload)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        )?;
        for (ord, i) in d.imports.iter().enumerate() {
            let payload = serde_json::to_string(&ImportPayloadRef {
                added: &i.added,
                corrected: &i.corrected,
                confirmed: &i.confirmed,
                summary: &i.summary,
            })
            .map_err(|e| StorageError::Invalid(e.to_string()))?;
            import.execute(params![
                profile,
                i.id,
                ord as i64,
                i.account_id,
                i.source,
                text(&i.period_from)?,
                text(&i.period_to)?,
                i.key,
                text(&i.created_at)?,
                opt_text(&i.undone_at)?,
                payload,
            ])?;
        }
    }

    {
        let mut badge =
            tx.prepare_cached("INSERT INTO badges (profile_id, badge_id, unlocked_at) VALUES (?1, ?2, ?3)")?;
        for (id, b) in &d.badges {
            badge.execute(params![profile, id, text(&b.unlocked_at)?])?;
        }
        let mut snapshot =
            tx.prepare_cached("INSERT INTO portfolio_snapshots (profile_id, key, value) VALUES (?1, ?2, ?3)")?;
        for (key, value) in &d.portfolio_snapshots {
            snapshot.execute(params![profile, key, value])?;
        }
        let mut pace = tx.prepare_cached(
            "INSERT INTO pace_overrides (profile_id, ord, account_id, month, included, rule) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for (ord, o) in d.pace_overrides.iter().enumerate() {
            pace.execute(params![profile, ord as i64, o.account_id, o.month, o.included, opt_text(&o.rule)?])?;
        }
        let mut target = tx.prepare_cached(
            "INSERT INTO allocation_targets (profile_id, ord, asset_class, pct) VALUES (?1, ?2, ?3, ?4)",
        )?;
        for (ord, t) in d.allocation_targets.iter().enumerate() {
            target.execute(params![profile, ord as i64, text(&t.asset_class)?, t.pct])?;
        }
        let mut zone = tx.prepare_cached(
            "INSERT INTO ticker_zones (profile_id, ticker, ord, zone, weight) VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for (ticker, zones) in &d.ticker_zones {
            for (ord, z) in zones.iter().enumerate() {
                zone.execute(params![profile, ticker, ord as i64, z.zone, z.weight])?;
            }
        }
        let mut seen = tx.prepare_cached("INSERT INTO seen_insights (profile_id, key, seen_on) VALUES (?1, ?2, ?3)")?;
        for (key, seen_on) in &d.seen_insights {
            seen.execute(params![profile, key, seen_on])?;
        }
        let mut quote = tx.prepare_cached("INSERT INTO manual_quotes (profile_id, ticker, date, price) VALUES (?1, ?2, ?3, ?4)")?;
        for (ticker, by_date) in &d.manual_quotes {
            for (date, price) in by_date {
                quote.execute(params![profile, ticker, text(date)?, price])?;
            }
        }
        let mut project = tx.prepare_cached(
            "INSERT INTO projects (profile_id, id, ord, label, amount, month, shared, keeps_value, status, done_at, modified_at,
                 kind, notary_rate, loan_rate, loan_months, loan_payment, loan_principal, sale_profile_id, sale_property_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
        )?;
        for (ord, p) in d.projects.iter().enumerate() {
            project.execute(params![
                profile,
                p.id,
                ord as i64,
                p.label,
                p.amount,
                p.month,
                p.shared,
                p.keeps_value,
                text(&p.status)?,
                opt_text(&p.done_at)?,
                text(&p.modified_at)?,
                text(&p.kind)?,
                p.notary_rate,
                p.loan.as_ref().map(|l| l.rate),
                p.loan.as_ref().map(|l| l.months),
                p.loan.as_ref().and_then(|l| l.payment),
                p.loan.as_ref().and_then(|l| l.principal),
                p.sale.as_ref().map(|r| r.profile_id.as_str()),
                p.sale.as_ref().map(|r| r.property_id.as_str()),
            ])?;
        }
        let mut watch = tx.prepare_cached(
            "INSERT INTO watchlist (profile_id, ord, ticker, label, added_at, modified_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for (ord, w) in d.watchlist.iter().enumerate() {
            watch.execute(params![profile, ord as i64, w.ticker, w.label, text(&w.added_at)?, text(&w.modified_at)?])?;
        }
        let mut alert = tx.prepare_cached(
            "INSERT INTO price_alerts (profile_id, ord, ticker, direction, price, modified_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for (ord, a) in d.price_alerts.iter().enumerate() {
            alert.execute(params![profile, ord as i64, a.ticker, text(&a.direction)?, a.price, text(&a.modified_at)?])?;
        }
        let mut part = tx.prepare_cached(
            "INSERT INTO project_parts (profile_id, ord, project_profile_id, project_id, account_id, base_amount, base_month, monthly, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for (ord, x) in d.project_parts.iter().enumerate() {
            part.execute(params![
                profile,
                ord as i64,
                x.project_profile_id,
                x.project_id,
                x.account_id,
                x.base_amount,
                x.base_month,
                x.monthly,
                text(&x.modified_at)?,
            ])?;
        }
        let mut subscription = tx.prepare_cached(
            "INSERT INTO subscriptions (profile_id, id, ord, label, amount, every_months, debit_date, shared, modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for (ord, s) in d.subscriptions.iter().enumerate() {
            subscription.execute(params![
                profile,
                s.id,
                ord as i64,
                s.label,
                s.amount,
                s.every_months,
                text(&s.debit_date)?,
                s.shared,
                text(&s.modified_at)?,
            ])?;
        }
        let mut tombstone = tx.prepare_cached(
            "INSERT INTO tombstones (scope, profile_id, ord, id, deleted_at) VALUES ('data', ?1, ?2, ?3, ?4)",
        )?;
        for (ord, t) in d.tombstones.iter().enumerate() {
            tombstone.execute(params![profile, ord as i64, t.id, text(&t.deleted_at)?])?;
        }
    }
    Ok(())
}

fn write_households(tx: &Connection, hh: &Households) -> Result<(), StorageError> {
    tx.prepare_cached("DELETE FROM household_declarants")?.execute([])?;
    tx.prepare_cached("DELETE FROM households")?.execute([])?;
    tx.prepare_cached("DELETE FROM tombstones WHERE scope = 'households'")?.execute([])?;
    let mut household = tx.prepare_cached(
        "INSERT INTO households (id, ord, label, parts, mutualize_ceilings, modified_at, children, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?;
    let mut declarant = tx.prepare_cached(
        "INSERT INTO household_declarants (household_id, ord, profile_id, taxable_income, ceiling_mode, ceiling_amount,
             ceiling_year, children, loss_carry, loss_carry_year)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?;
    for (ord, h) in hh.households.iter().enumerate() {
        household.execute(params![
            h.id,
            ord as i64,
            h.label,
            h.parts,
            h.mutualize_ceilings,
            text(&h.modified_at)?,
            h.children,
            text(&h.status)?,
        ])?;
        for (i, d) in h.declarants.iter().enumerate() {
            declarant.execute(params![
                h.id,
                i as i64,
                d.profile_id,
                d.taxable_income,
                text(&d.ceiling_mode)?,
                d.ceiling_amount,
                d.ceiling_year,
                d.children,
                d.loss_carry,
                d.loss_carry_year,
            ])?;
        }
    }
    let mut tombstone = tx.prepare_cached(
        "INSERT INTO tombstones (scope, profile_id, ord, id, deleted_at) VALUES ('households', NULL, ?1, ?2, ?3)",
    )?;
    for (ord, t) in hh.tombstones.iter().enumerate() {
        tombstone.execute(params![ord as i64, t.id, text(&t.deleted_at)?])?;
    }
    Ok(())
}

fn write_shares(tx: &Connection, shares: &ShareTokens) -> Result<(), StorageError> {
    tx.prepare_cached("DELETE FROM shares")?.execute([])?;
    let mut insert = tx.prepare_cached(
        "INSERT INTO shares (id, ord, token, label, created_at, expires_at, profile_id, household_id, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for (ord, s) in shares.tokens.iter().enumerate() {
        insert.execute(params![
            s.id,
            ord as i64,
            s.token,
            s.label,
            text(&s.created_at)?,
            opt_text(&s.expires_at)?,
            s.profile_id,
            s.household_id,
            s.kind.as_str(),
        ])?;
    }
    Ok(())
}

/// La liste des profils, dans son ordre. Un profil qui en sort garde ses
/// données (`listed = 0`) ; sans données, sa ligne disparaît (et ses liens
/// de partage avec elle).
fn write_profiles(tx: &Connection, profiles: &[Profile]) -> Result<(), StorageError> {
    let mut seen = HashSet::new();
    for p in profiles {
        validate_profile_id(&p.id)?;
        if !seen.insert(p.id.as_str()) {
            return Err(StorageError::Invalid(format!("Profil en double : « {} »", p.id)));
        }
    }
    tx.prepare_cached("UPDATE profiles SET listed = 0 WHERE listed = 1")?.execute([])?;
    let mut upsert = tx.prepare_cached(
        "INSERT INTO profiles (id, name, color, ord, listed, birth_year) VALUES (?1, ?2, ?3, ?4, 1, ?5)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, color = excluded.color, ord = excluded.ord, listed = 1,
             birth_year = excluded.birth_year",
    )?;
    for (ord, p) in profiles.iter().enumerate() {
        upsert.execute(params![p.id, p.name, p.color, ord as i64, p.birth_year])?;
    }
    tx.prepare_cached(
        "DELETE FROM profiles WHERE listed = 0
         AND NOT EXISTS (SELECT 1 FROM profile_settings s WHERE s.profile_id = profiles.id)",
    )?
    .execute([])?;
    Ok(())
}

/// Sort un profil de la base vers la corbeille : ses données sont copiées
/// dans `<slot>/data.json` (et la fiche dans `<slot>/profile.json`), puis
/// effacées dans la transaction. Le dossier créé est noté dans `created`.
fn trash(tx: &Connection, t: &TrashMove, created: &mut Vec<PathBuf>) -> Result<(), StorageError> {
    validate_profile_id(&t.id)?;
    let data = read_data(tx, &t.id)?;
    if t.card.is_some() || data.is_some() {
        fs::create_dir_all(&t.slot)?;
        created.push(t.slot.clone());
        // Durables avant le COMMIT qui efface les données de la base.
        if let Some(data) = &data {
            write_durable(&t.slot.join("data.json"), serde_json::to_string_pretty(data)?.as_bytes(), false)?;
        }
        if let Some(card) = &t.card {
            write_durable(&t.slot.join("profile.json"), serde_json::to_string_pretty(card)?.as_bytes(), false)?;
        }
    }
    delete_data(tx, &t.id)
}

impl Store for SqliteStore {
    fn backend(&self) -> Backend {
        Backend::Sqlite
    }

    fn data_dir(&self) -> &Path {
        &self.base
    }

    fn config_or_init(&self) -> Result<(WebConfig, bool), StorageError> {
        let conn = lock(&self.writer);
        let tx = begin_immediate(&conn)?;
        let found = tx
            .query_row("SELECT web_token, port FROM config WHERE id = 1", [], |r| {
                Ok(WebConfig { web_token: r.get(0)?, port: r.get(1)? })
            })
            .optional()?;
        if let Some(config) = found {
            return Ok((config, false));
        }
        let config = WebConfig { web_token: Uuid::new_v4().to_string().replace('-', ""), port: 3001 };
        tx.execute("INSERT INTO config (id, web_token, port) VALUES (1, ?1, ?2)", params![config.web_token, config.port])?;
        count_write(&tx)?;
        tx.commit()?;
        Ok((config, true))
    }

    fn config(&self) -> Result<Option<WebConfig>, StorageError> {
        self.read(|c| {
            Ok(c.query_row("SELECT web_token, port FROM config WHERE id = 1", [], |r| {
                Ok(WebConfig { web_token: r.get(0)?, port: r.get(1)? })
            })
            .optional()?)
        })
    }

    fn profiles(&self) -> Result<Vec<Profile>, StorageError> {
        self.read(|c| {
            Ok(c.prepare_cached("SELECT id, name, color, birth_year FROM profiles WHERE listed = 1 ORDER BY ord")?
                .query_map([], |r| Ok(Profile { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, birth_year: r.get(3)? }))?
                .collect::<rusqlite::Result<Vec<_>>>()?)
        })
    }

    fn data_profiles(&self) -> Result<Vec<String>, StorageError> {
        self.read(|c| {
            Ok(c.prepare_cached("SELECT profile_id FROM profile_settings ORDER BY profile_id")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?)
        })
    }

    fn profile_exists(&self, id: &str) -> Result<bool, StorageError> {
        validate_profile_id(id)?;
        self.read(|c| {
            Ok(c.prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM profiles p WHERE p.id = ?1 AND (p.listed = 1
                     OR EXISTS (SELECT 1 FROM profile_settings s WHERE s.profile_id = p.id)))",
            )?
            .query_row([id], |r| r.get(0))?)
        })
    }

    fn load_data(&self, profile: &str) -> Result<AppData, StorageError> {
        validate_profile_id(profile)?;
        match self.read(|c| read_data(c, profile))? {
            Some(mut data) => {
                migrate_schema(&mut data)?;
                migrate_envelope_types(&mut data);
                Ok(data)
            }
            None => Ok(AppData::empty()),
        }
    }

    fn households(&self) -> Result<Households, StorageError> {
        self.read(read_households)
    }

    fn shares(&self) -> Result<ShareTokens, StorageError> {
        self.read(|c| {
            let tokens = c
                .prepare_cached(&format!("SELECT {SHARE_COLUMNS} FROM shares ORDER BY ord"))?
                .query_map([], share_row)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(ShareTokens { tokens })
        })
    }

    fn find_share(&self, token: &str, now: DateTime<Utc>) -> Result<Option<ShareToken>, StorageError> {
        let found = self.read(|c| {
            Ok(c.prepare_cached(&format!("SELECT {SHARE_COLUMNS} FROM shares WHERE token = ?1"))?
                .query_row([token], share_row)
                .optional()?)
        })?;
        Ok(found.filter(|s| s.is_valid(now)))
    }

    fn write(&self, f: &mut dyn FnMut(&mut Uow<'_>) -> Result<(), StorageError>) -> Result<(), StorageError> {
        let conn = lock(&self.writer);
        // Avant la première écriture du jour : la copie de l'état de la veille.
        // Un échec n'empêche pas l'écriture (comme le `.bak` du JSON).
        if let Err(e) = self.daily_copy_locked(&conn) {
            eprintln!("[scrat] copie quotidienne de la base impossible : {e}");
        }
        let tx = begin_immediate(&conn)?;
        let mut uow = Uow::new(self);
        f(&mut uow)?;
        let mut created = Vec::new();
        let changes = uow.into_changes();
        let counted = if changes.is_empty() { Ok(()) } else { count_write(&tx) };
        let result = counted.and_then(|()| self.apply(&tx, changes, &mut created)).and_then(|()| Ok(tx.commit()?));
        if result.is_err() {
            for slot in &created {
                let _ = fs::remove_dir_all(slot);
            }
        }
        result
    }

    /// Copie cohérente de la base en marche : `<dest>/scrat.db` (VACUUM INTO),
    /// puis `<dest>/export.json`, le même état au format d'export (restaurable
    /// depuis l'interface). Lue hors de la transaction d'écriture en cours :
    /// c'est l'état validé, d'avant l'écriture qui l'appelle.
    fn snapshot(&self, dest: &Path) -> Result<(), StorageError> {
        fs::create_dir_all(dest)?;
        self.backup_to(&dest.join(DB_FILE))?;
        // La base suffit à revenir en arrière ; l'export est un plus : son
        // échec (données illisibles) n'empêche pas la restauration.
        match crate::backup::export_bundle(self) {
            Ok(bundle) => write_durable(&dest.join("export.json"), &serde_json::to_vec_pretty(&bundle)?, true)?,
            Err(e) => eprintln!("[scrat] export.json de la copie {} impossible : {e}", dest.display()),
        }
        Ok(())
    }

    fn new_slot(&self, dir: &str, name: &str) -> PathBuf {
        new_slot_in(&self.base, dir, name)
    }
}

#[cfg(test)]
mod tests {
    //! Ce qui est propre à SQLite ; le comportement commun aux backends est
    //! dans la suite de contrat (`storage::contract`).
    use super::*;
    use crate::storage::contract::{
        assert_same, day, db_dump, households_fixture, rich_data, small_data, Harness as _, SqliteHarness,
    };
    use crate::storage::model::{epoch, LoanTerms, ProjectKind, ProjectPin, PropertyRef, OBJECTIVE_PROJECT_ID};
    use crate::storage::{ops, write_with, CoupleStatus, ShareTarget};
    use crate::testutil::TempDir;
    use std::time::Instant;

    fn pragma<T: rusqlite::types::FromSql>(conn: &Connection, name: &str) -> T {
        conn.query_row(&format!("PRAGMA {name}"), [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn every_connection_is_wal_full_sync_with_foreign_keys_and_busy_timeout() {
        let h = SqliteHarness::new("sqlite-pragmas");
        let s = h.sqlite();
        let writer = lock(&s.writer);
        let reader = s.take_reader().unwrap();
        for conn in [&*writer, &reader] {
            assert_eq!(pragma::<String>(conn, "journal_mode"), "wal");
            assert_eq!(pragma::<i64>(conn, "synchronous"), 2, "FULL");
            assert_eq!(pragma::<i64>(conn, "foreign_keys"), 1);
            assert_eq!(pragma::<i64>(conn, "busy_timeout"), 5000);
        }
        // Un lecteur ne peut physiquement rien écrire.
        let err = reader.execute("UPDATE meta SET value = 'x'", []).unwrap_err();
        assert_eq!(err.sqlite_error_code(), Some(rusqlite::ErrorCode::ReadOnly), "{err}");
        s.give_back(reader);
    }

    /// DDL exact (plan §2, §4 et §5 : v1, v2, v3 ; lot 5 §1 : v4) : toute
    /// évolution passe par une nouvelle version de `MIGRATIONS`.
    #[test]
    fn schema_is_strict_and_exactly_the_planned_tables() {
        let h = SqliteHarness::new("sqlite-ddl");
        let conn = h.raw();
        let expected: &[(&str, &str)] = &[
            ("account_targets", "profile_id account_id year target"),
            (
                "accounts",
                "profile_id id ord label initial_balance target color total_deposits envelope_type opening_date \
                 needs_typing legacy_category asset_class modified_at abroad euro_fund_rate for_projects",
            ),
            ("allocation_targets", "profile_id ord asset_class pct"),
            ("badges", "profile_id badge_id unlocked_at"),
            ("config", "id web_token port"),
            ("entries", "profile_id id ord account_id date contribution balance deductible modified_at operation_id"),
            ("household_declarants", "household_id ord profile_id taxable_income ceiling_mode ceiling_amount ceiling_year loss_carry loss_carry_year children"),
            ("households", "id ord label parts mutualize_ceilings modified_at children status"),
            ("imports", "profile_id id ord account_id source period_from period_to key created_at undone_at payload"),
            ("loan_adjustments", "profile_id id ord loan_id date outstanding modified_at"),
            ("loan_insurance_periods", "profile_id id ord loan_id start_date label mode monthly annual_rate modified_at"),
            (
                "loans",
                "profile_id id ord property_id label kind principal annual_rate duration_months start_date \
                 first_payment_date deferral_months deferral_kind modified_at",
            ),
            ("manual_quotes", "profile_id ticker date price"),
            ("meta", "key value"),
            ("operations", "profile_id id ord kind date account_id request effects created_at modified_at"),
            ("pace_overrides", "profile_id ord account_id month included rule"),
            ("plan_occurrences", "profile_id ord plan_id date status operation_id"),
            (
                "plans",
                "profile_id id ord account_id kind amount day_of_month start_date end_date paused position_id \
                 fee_preset fee_fixed fee_pct fee_min label modified_at every_months",
            ),
            ("portfolio_snapshots", "profile_id key value"),
            ("position_shares", "profile_id position_id ord date shares"),
            ("positions", "profile_id id ord account_id ticker label shares avg_cost asset_class modified_at"),
            ("price_alerts", "profile_id ord ticker direction price modified_at"),
            (
                "profile_settings",
                "profile_id schema_version objective_deadline currency ultimate_target_amount ultimate_target_date \
                 projection_interest_enabled projection_interest_rate modified_at project_reserve \
                 pinned_project_profile_id pinned_project_id",
            ),
            ("profiles", "id name color ord listed birth_year"),
            ("project_parts", "profile_id ord project_profile_id project_id account_id base_amount base_month monthly modified_at"),
            (
                "projects",
                "profile_id id ord label amount month shared keeps_value status done_at modified_at kind notary_rate \
                 loan_rate loan_months loan_payment loan_principal sale_profile_id sale_property_id",
            ),
            ("properties", "profile_id id ord label purchase_price share modified_at purchase_date usage"),
            ("property_updates", "profile_id id ord property_id date estimated_value crd modified_at operation_id"),
            ("schema_migrations", "version description applied_at"),
            ("seen_insights", "profile_id key seen_on"),
            ("shares", "id ord token label created_at expires_at profile_id household_id kind"),
            ("subscriptions", "profile_id id ord label amount every_months debit_date shared modified_at"),
            ("ticker_zones", "profile_id ticker ord zone weight"),
            ("tombstones", "scope profile_id ord id deleted_at"),
            ("watchlist", "profile_id ord ticker label added_at modified_at"),
        ];
        let tables: Vec<(String, bool)> = conn
            .prepare("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let names: Vec<&str> = tables.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, expected.iter().map(|(n, _)| *n).collect::<Vec<_>>());
        for ((name, strict), (_, columns)) in tables.iter().zip(expected) {
            assert!(strict, "{name} doit être STRICT");
            let found: Vec<String> = conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{name}') ORDER BY cid"))
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            let want: Vec<&str> = columns.split_whitespace().collect();
            assert_eq!(found, want, "colonnes de {name}");
        }
        let crd_not_null: bool = conn
            .query_row("SELECT \"notnull\" FROM pragma_table_info('property_updates') WHERE name = 'crd'", [], |r| r.get(0))
            .unwrap();
        assert!(!crd_not_null, "CRD d'un relevé facultatif (bien à crédit)");
        let version: u32 = conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(version, DDL_VERSION);
        let data_version: String =
            conn.query_row("SELECT value FROM meta WHERE key = 'data_schema_version'", [], |r| r.get(0)).unwrap();
        assert_eq!(data_version, SCHEMA_VERSION.to_string());
        drop(conn);
        // Rouvrir ne recrée rien.
        let before = db_dump(&h.raw());
        SqliteStore::open(h.dir()).unwrap();
        assert_eq!(db_dump(&h.raw()), before);
    }

    #[test]
    fn a_database_from_a_newer_scrat_is_refused() {
        let dir = TempDir::new("sqlite-too-new-ddl");
        drop(SqliteStore::open(dir.path()).unwrap());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        conn.execute("INSERT INTO schema_migrations VALUES (?1, 'future', '2030-01-01T00:00:00Z')", [DDL_VERSION + 1])
            .unwrap();
        let err = SqliteStore::open(dir.path()).err().expect("base refusée");
        assert!(matches!(err, StorageError::TooNew { found, supported } if found == DDL_VERSION + 1 && supported == DDL_VERSION), "{err}");

        conn.execute("DELETE FROM schema_migrations WHERE version > ?1", [DDL_VERSION]).unwrap();
        conn.execute("UPDATE meta SET value = ?1 WHERE key = 'data_schema_version'", [(SCHEMA_VERSION + 1).to_string()])
            .unwrap();
        let err = SqliteStore::open(dir.path()).err().expect("données refusées");
        assert!(matches!(err, StorageError::TooNew { .. }), "{err}");
    }

    #[test]
    fn orphans_and_duplicates_are_refused_and_nothing_is_written() {
        let h = SqliteHarness::new("sqlite-orphans");
        let s = h.store();
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", rich_data()).unwrap();
        let before = h.fingerprint();

        // Clé étrangère différée : la saisie orpheline passe l'INSERT, pas le COMMIT.
        let mut orphan = small_data();
        orphan.entries[0].account_id = "absent".into();
        let err = ops::replace_data(s, "regis", orphan).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
        let err = ops::add_position(s, "eva", "absent".into(), "X".into(), "X".into(), 1.0, 1.0).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
        let mut update = small_data();
        update.property_updates.push(rich_data().property_updates[0].clone());
        assert!(matches!(ops::replace_data(s, "regis", update), Err(StorageError::Invalid(_))));
        // Identifiant en double.
        let mut dup = small_data();
        dup.entries.push(dup.entries[0].clone());
        assert!(matches!(ops::replace_data(s, "regis", dup), Err(StorageError::Conflict(_))));
        let mut dup = rich_data();
        dup.accounts.push(dup.accounts[0].clone());
        assert!(matches!(ops::replace_data(s, "regis", dup), Err(StorageError::Conflict(_))));
        let err = write_with(s, |uow| {
            let p = uow.profiles()?[0].clone();
            uow.profiles_mut()?.push(p);
            Ok(())
        })
        .unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
        assert_eq!(h.fingerprint(), before, "rien n'est écrit");

        // Échec au COMMIT après une mise en corbeille : la copie est retirée.
        let mut orphan = small_data();
        orphan.positions[0].account_id = "absent".into();
        let err = write_with(s, |uow| {
            uow.trash_profile("eva", Some(Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }));
            uow.profiles_mut()?.retain(|p| p.id != "eva");
            uow.put_data("regis", orphan.clone());
            Ok(())
        })
        .unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
        let trash = s.data_dir().join(crate::storage::TRASH_DIR);
        let left: Vec<_> = std::fs::read_dir(&trash).map(|d| d.flatten().collect()).unwrap_or_default();
        assert!(left.is_empty(), "copie en corbeille retirée : {left:?}");
        assert!(s.profile_exists("eva").unwrap());
        assert_eq!(h.fingerprint().split("\n--\n").nth(1), before.split("\n--\n").nth(1), "base intacte");
    }

    #[test]
    fn profile_rows_follow_the_list_and_the_data() {
        let h = SqliteHarness::new("sqlite-profile-rows");
        let s = h.store();
        let rows = || -> Vec<(String, i64, i64)> {
            h.raw()
                .prepare("SELECT id, ord, listed FROM profiles ORDER BY id")
                .unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        ops::replace_data(s, "legacy", small_data()).unwrap();
        assert_eq!(rows(), [("legacy".to_string(), 0, 0)], "écrire pour un profil non listé : listed = 0");
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(s, Profile { id: "legacy".into(), name: "Ancien".into(), color: "#111".into(), birth_year: None }).unwrap();
        assert_eq!(rows(), [("legacy".to_string(), 1, 1), ("regis".to_string(), 0, 1)]);
        ops::delete_profile(s, "legacy").unwrap();
        assert_eq!(rows(), [("regis".to_string(), 0, 1)], "profil supprimé : ligne et données effacées");
        let left: i64 = h
            .raw()
            .query_row(
                "SELECT (SELECT COUNT(*) FROM accounts) + (SELECT COUNT(*) FROM entries)
                      + (SELECT COUNT(*) FROM position_shares) + (SELECT COUNT(*) FROM profile_settings)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn closing_the_store_folds_the_wal_back_into_the_base() {
        let dir = TempDir::new("sqlite-close");
        {
            let s = SqliteStore::open(dir.path()).unwrap();
            ops::replace_data(&s, "eva", rich_data()).unwrap();
            s.load_data("eva").unwrap();
            assert!(dir.path().join("scrat.db-wal").exists(), "WAL actif pendant l'usage");
        }
        assert!(!dir.path().join("scrat.db-wal").exists(), "WAL reporté puis effacé à la fermeture");
        assert!(!dir.path().join("scrat.db-shm").exists());
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_same(&reopened.load_data("eva").unwrap(), &rich_data(), "données après fermeture");
    }

    #[test]
    fn reads_never_wait_for_a_write_in_progress() {
        let h = SqliteHarness::new("sqlite-wal-reads");
        let shared = h.shared();
        ops::replace_data(&*shared, "eva", rich_data()).unwrap();
        write_with(&*shared, |uow| {
            uow.data_mut("eva")?.currency = "USD".into();
            // Écriture en cours (verrou d'écriture pris) : une lecture d'un
            // autre fil passe sans attendre, et voit l'état validé.
            let reader = shared.clone();
            let seen = std::thread::spawn(move || {
                let start = Instant::now();
                let currency = reader.load_data("eva").unwrap().currency;
                (currency, start.elapsed())
            })
            .join()
            .unwrap();
            assert_eq!(seen.0, "EUR");
            assert!(seen.1 < Duration::from_secs(1), "lecture bloquée {:?}", seen.1);
            Ok(())
        })
        .unwrap();
        assert_eq!(shared.load_data("eva").unwrap().currency, "USD");
    }

    #[test]
    fn snapshot_is_a_consistent_copy_of_the_running_base() {
        let h = SqliteHarness::new("sqlite-snapshot");
        let s = h.store();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", rich_data()).unwrap();
        write_with(s, |uow| {
            uow.put_households(households_fixture());
            Ok(())
        })
        .unwrap();
        let dest = s.new_slot("_backups", "copie");
        s.snapshot(&dest).unwrap();
        // Ouverte ailleurs (l'ouvrir sur place y créerait -wal et -shm).
        let copy = TempDir::new("sqlite-snapshot-copy");
        std::fs::copy(dest.join(DB_FILE), copy.path().join(DB_FILE)).unwrap();
        let reopened = SqliteStore::open(copy.path()).unwrap();
        reopened.integrity_check().unwrap();
        h.sqlite().integrity_check().unwrap();
        assert_same(&reopened.profiles().unwrap(), &s.profiles().unwrap(), "profils");
        assert_same(&reopened.load_data("eva").unwrap(), &s.load_data("eva").unwrap(), "données");
        assert_same(&reopened.households().unwrap(), &s.households().unwrap(), "foyers");
        // Et le même état au format d'export, restaurable depuis l'interface.
        let bundle = crate::backup::parse_bundle(&std::fs::read(dest.join("export.json")).unwrap()).unwrap();
        assert_same(&bundle.data["eva"], &s.load_data("eva").unwrap(), "export.json");
        let mut names: Vec<String> =
            std::fs::read_dir(&dest).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort();
        assert_eq!(names, ["export.json", "scrat.db"], "aucun fichier temporaire laissé");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dest.join("export.json")).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "export.json contient toutes les données");
        }

        // Corbeille : data.json et profile.json écrits, sans fichier temporaire.
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::delete_profile(s, "eva").unwrap();
        let trash = std::fs::read_dir(s.data_dir().join(crate::storage::TRASH_DIR)).unwrap().flatten().next().unwrap().path();
        let mut names: Vec<String> =
            std::fs::read_dir(&trash).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort();
        assert_eq!(names, ["data.json", "profile.json"]);
    }

    #[test]
    fn a_restore_first_copies_the_base_and_an_export_of_the_previous_state() {
        let h = SqliteHarness::new("sqlite-restore-copy");
        let s = h.store();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", rich_data()).unwrap();
        let previous = crate::backup::export_bundle(s).unwrap();
        let mut bundle = previous.clone();
        bundle.data.get_mut("eva").unwrap().currency = "GBP".into();
        let report = crate::backup::import_bundle(s, bundle).unwrap();
        assert_eq!(s.load_data("eva").unwrap().currency, "GBP");

        let copy = s.data_dir().join(&report.backup);
        assert!(report.backup.ends_with("-avant-restauration"), "{}", report.backup);
        let saved = crate::backup::parse_bundle(&std::fs::read(copy.join("export.json")).unwrap()).unwrap();
        assert_same(&saved.data, &previous.data, "export.json = état d'avant la restauration");
        check_copy(&copy.join(DB_FILE)).unwrap();
        let other = TempDir::new("sqlite-restore-copy-open");
        std::fs::copy(copy.join(DB_FILE), other.path().join(DB_FILE)).unwrap();
        assert_eq!(SqliteStore::open(other.path()).unwrap().load_data("eva").unwrap().currency, "EUR");
    }

    #[test]
    fn backup_to_writes_a_checked_private_copy_and_never_overwrites() {
        let h = SqliteHarness::new("sqlite-backup-to");
        let s = h.sqlite();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", rich_data()).unwrap();
        let out = TempDir::new("sqlite-backup-to-out");
        let file = out.path().join("sous-dossier").join("scrat-copie.db");
        s.backup_to(&file).unwrap();
        let summary = check_copy(&file).unwrap();
        assert!(summary.contains("intégrité ok") && summary.contains("1 profil(s), 5 saisie(s)"), "{summary}");
        assert!(!file.with_file_name("scrat-copie.db-wal").exists(), "contrôle sans -wal");
        assert!(!file.with_file_name("scrat-copie.db.scrat-tmp").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let before = std::fs::read(&file).unwrap();
        assert!(matches!(s.backup_to(&file), Err(StorageError::Invalid(_))), "jamais d'écrasement");
        assert_eq!(std::fs::read(&file).unwrap(), before);
        std::fs::write(out.path().join("abîmé.db"), b"SQLite format 3\0 tronque").unwrap();
        assert!(check_copy(&out.path().join("abîmé.db")).is_err());
    }

    #[test]
    fn daily_copies_once_a_day_before_the_first_write_keeping_seven() {
        let dir = TempDir::new("sqlite-daily");
        let s = SqliteStore::open(dir.path()).unwrap().with_daily_copies(DAILY_KEEP);
        ops::add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        let daily = dir.path().join(DAILY_DIR);
        let today = daily.join(format!("scrat-{}.db", chrono::Local::now().format("%Y-%m-%d")));
        assert!(today.is_file(), "copie faite avant la première écriture du jour");
        // Elle reflète l'état d'avant cette écriture (base vide).
        assert!(check_copy(&today).unwrap().contains("0 profil(s)"));
        // Les écritures suivantes du jour ne la refont pas.
        let first = std::fs::read(&today).unwrap();
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        assert_eq!(std::fs::read(&today).unwrap(), first);
        assert_eq!(s.daily_copy_if_due().unwrap(), None);

        // Rotation : les 7 plus récentes restent (copie du jour comprise).
        for d in 1..=9 {
            std::fs::write(daily.join(format!("scrat-2026-01-{d:02}.db")), "ancienne").unwrap();
        }
        std::fs::write(daily.join("notes.txt"), "pas une copie").unwrap();
        std::fs::remove_file(&today).unwrap();
        let reopened = SqliteStore::open(dir.path()).unwrap().with_daily_copies(DAILY_KEEP);
        assert_eq!(reopened.daily_copy_if_due().unwrap().as_deref(), Some(today.as_path()));
        let mut kept: Vec<String> =
            std::fs::read_dir(&daily).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        kept.sort();
        let mut expected: Vec<String> = (4..=9).map(|d| format!("scrat-2026-01-{d:02}.db")).collect();
        expected.push("notes.txt".into());
        expected.push(today.file_name().unwrap().to_string_lossy().to_string());
        expected.sort();
        assert_eq!(kept, expected);
        assert!(check_copy(&today).unwrap().contains("1 profil(s)"));

        // Sans copies quotidiennes (tests, outils), rien n'est créé.
        let plain = TempDir::new("sqlite-daily-off");
        let s = SqliteStore::open(plain.path()).unwrap();
        ops::add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        assert!(!plain.path().join(DAILY_DIR).exists());
    }

    /// Données représentables avant la v14 (format ≤ 13) : aucun import.
    fn pre_v14(mut d: AppData) -> AppData {
        d.imports.clear();
        d
    }

    /// Une base v13 s'ouvre en v14 : `shares.kind` vaut `read`, aucun import.
    #[test]
    fn v13_db_migrates_to_v14() {
        let dir = TempDir::new("sqlite-upgrade-v13");
        let mut expected = old_base(dir.path(), 13, |s| {
            ops::replace_data(s, "eva", pre_v14(rich_data())).unwrap();
            ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
        });
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v13-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.imports.is_empty());
        let shares = s.shares().unwrap().tokens;
        assert_eq!(shares.len(), 1);
        assert_eq!(shares[0].kind, ShareKind::Read);
        let kind: String = lock(&s.writer).query_row("SELECT kind FROM shares", [], |r| r.get(0)).unwrap();
        assert_eq!(kind, "read");
    }

    /// Données représentables avant la v13 (format ≤ 12) : chaque compte suit son type.
    fn pre_v13(d: AppData) -> AppData {
        let mut d = pre_v14(d);
        for a in &mut d.accounts {
            a.for_projects = None;
        }
        d
    }

    /// Un format 12 passe en 13 : chaque compte suit son type ; un choix s'écrit ensuite.
    #[test]
    fn v13_upgrade_from_v12_keeps_accounts_on_their_type() {
        let dir = TempDir::new("sqlite-upgrade-v12");
        let mut expected = old_base(dir.path(), 12, |s| ops::replace_data(s, "eva", pre_v13(rich_data())).unwrap());
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v12-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.accounts.iter().all(|a| a.for_projects.is_none()));
        let per = read.accounts.iter().find(|a| a.envelope_type == crate::storage::EnvelopeType::Per).unwrap().id.clone();
        assert!(ops::set_account_for_projects(&s, "eva", &per, Some(true)).unwrap());
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.load_data("eva").unwrap().accounts.iter().find(|a| a.id == per).unwrap().for_projects, Some(true));
    }

    /// Données représentables avant la v12 (format ≤ 11) : projets d'un seul type,
    /// sans épingle. Sans cible patrimoniale : la montée la convertirait en projet,
    /// ce que seuls les tests v12 observent (ils la remettent).
    fn pre_v12(d: AppData) -> AppData {
        let mut d = pre_v13(d);
        d.pinned_project = None;
        d.ultimate_target = None;
        d.projects.retain(|p| p.kind == ProjectKind::Other && p.amount.is_some());
        d
    }

    fn property_project() -> Project {
        Project {
            id: "maison".into(),
            label: "Maison".into(),
            amount: None,
            kind: ProjectKind::Property,
            notary_rate: Some(0.075),
            loan: Some(LoanTerms { rate: 0.04, months: 300, payment: Some(2_000.0), principal: None }),
            sale: Some(PropertyRef { profile_id: "regis".into(), property_id: "p1".into() }),
            month: Some("2029-06".into()),
            shared: false,
            keeps_value: false,
            status: crate::storage::model::ProjectStatus::Active,
            done_at: None,
            modified_at: epoch(),
        }
    }

    /// Un projet bien (sans prix, crédit, revente) et l'épingle s'écrivent et se relisent à l'identique.
    #[test]
    fn v12_roundtrip_property_project() {
        let h = SqliteHarness::new("sqlite-v12-roundtrip");
        let s = h.store();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        let mut d = rich_data();
        d.projects.push(property_project());
        d.pinned_project = Some(ProjectPin { project_profile_id: Some("sam".into()), project_id: "maison".into() });
        ops::replace_data(s, "eva", d.clone()).unwrap();
        let back = s.load_data("eva").unwrap();
        assert_eq!(back.projects, d.projects);
        assert_eq!(back.pinned_project, d.pinned_project);
        d.pinned_project = None;
        ops::replace_data(s, "eva", d).unwrap();
        assert_eq!(s.load_data("eva").unwrap().pinned_project, None);
        h.sqlite().integrity_check().unwrap();
    }

    /// Un format 11 passe en 12 : la cible patrimoniale devient le projet épinglé
    /// « Objectif patrimoine » (en dernier), les autres projets deviennent `other`.
    #[test]
    fn v12_upgrade_from_v11_converts_target() {
        let dir = TempDir::new("sqlite-upgrade-v11");
        old_base(dir.path(), 11, |s| {
            let mut d = pre_v12(rich_data());
            d.projects.truncate(1);
            d.ultimate_target = Some(UltimateTarget { amount: 300_000.0, target_date: Some(day(2029, 6, 30)) });
            ops::replace_data(s, "eva", d).unwrap();
        });
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v11-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        let conn = lock(&s.writer);
        let rows: Vec<(String, i64, String, Option<String>, Option<f64>, i64)> = conn
            .prepare("SELECT id, ord, kind, month, amount, keeps_value FROM projects WHERE profile_id = 'eva' ORDER BY ord")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].1, rows[0].2.as_str()), (0, "other"));
        assert_eq!(rows[1], ("objectif-patrimoine".into(), 1, "net_worth".into(), Some("2029-06".into()), Some(300_000.0), 1));
        let pin: (Option<String>, Option<String>) = conn
            .query_row("SELECT pinned_project_profile_id, pinned_project_id FROM profile_settings WHERE profile_id = 'eva'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(pin, (None, Some("objectif-patrimoine".into())));
        drop(conn);
        let read = s.load_data("eva").unwrap();
        assert_eq!(read.projects[1].label, "Objectif patrimoine");
        assert_eq!(read.pinned_project, Some(ProjectPin { project_profile_id: None, project_id: OBJECTIVE_PROJECT_ID.into() }));
        s.integrity_check().unwrap();
    }

    /// Sans cible, ou avec un projet `objectif-patrimoine` déjà là, rien n'est converti ni épinglé.
    #[test]
    fn v12_upgrade_skips_conversion_without_target_or_when_already_converted() {
        let dir = TempDir::new("sqlite-upgrade-v11-skip");
        old_base(dir.path(), 11, |s| {
            let mut d = pre_v12(rich_data());
            d.projects.truncate(1);
            d.projects[0].id = OBJECTIVE_PROJECT_ID.into();
            d.ultimate_target = Some(UltimateTarget { amount: 300_000.0, target_date: None });
            ops::replace_data(s, "eva", d).unwrap();
            ops::add_profile(s, Profile { id: "bob".into(), name: "Bob".into(), color: "#222".into(), birth_year: None }).unwrap();
            let mut b = pre_v12(small_data());
            b.projects.clear();
            b.ultimate_target = None;
            ops::replace_data(s, "bob", b).unwrap();
        });
        let s = SqliteStore::open(dir.path()).unwrap();
        for profile in ["eva", "bob"] {
            let d = s.load_data(profile).unwrap();
            assert_eq!(d.pinned_project, None, "{profile}");
            assert_eq!(d.projects.len(), usize::from(profile == "eva"), "{profile}");
        }
    }

    /// Un crédit ne porte pas à la fois mensualité et montant emprunté.
    #[test]
    fn v12_check_refuses_payment_and_principal() {
        let h = SqliteHarness::new("sqlite-v12-check");
        let s = h.store();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", small_data()).unwrap();
        let conn = h.raw();
        let insert = |id: &str, payment: Option<f64>, principal: Option<f64>| {
            conn.execute(
                "INSERT INTO projects (profile_id, id, ord, label, shared, keeps_value, modified_at, kind,
                     loan_rate, loan_months, loan_payment, loan_principal)
                 VALUES ('eva', ?1, 9, 'x', 0, 0, '2026-12-10T00:00:00Z', 'property', 0.04, 300, ?2, ?3)",
                params![id, payment, principal],
            )
        };
        assert!(insert("both", Some(2_000.0), Some(300_000.0)).is_err());
        assert!(insert("neither", None, None).is_err());
        assert!(insert("ok", Some(2_000.0), None).is_ok());
    }

    /// Données représentables avant la v11 (format ≤ 10) : ni titre suivi, ni alerte de prix.
    fn pre_v11(d: AppData) -> AppData {
        let mut d = pre_v12(d);
        d.watchlist.clear();
        d.price_alerts.clear();
        d
    }

    /// Un format 10 passe en 11 sans titre suivi, au même schéma qu'une base
    /// neuve ; le format 11 s'écrit ensuite avec la liste et les alertes.
    #[test]
    fn a_v10_base_is_upgraded_in_place_keeping_its_data() {
        let dir = TempDir::new("sqlite-upgrade-v10");
        let mut expected = old_base(dir.path(), 10, |s| ops::replace_data(s, "eva", pre_v11(rich_data())).unwrap());
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v10-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données v10 gardées");
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        let back = s.load_data("eva").unwrap();
        assert_eq!((back.watchlist, back.price_alerts), (rich_data().watchlist, rich_data().price_alerts));
        s.integrity_check().unwrap();
    }

    /// Données représentables avant la v10 (format ≤ 9) : projets datés et actifs, aucune part.
    fn pre_v10(d: AppData) -> AppData {
        let mut d = pre_v11(d);
        d.project_parts.clear();
        d.projects.retain(|p| p.month.is_some() && p.status == crate::storage::model::ProjectStatus::Active);
        d
    }

    /// Un format 9 passe en 10 en gardant ses projets (actifs, datés), au
    /// même schéma qu'une base neuve ; le format 10 s'écrit ensuite en entier.
    #[test]
    fn a_v9_base_is_upgraded_in_place_keeping_its_projects() {
        let dir = TempDir::new("sqlite-upgrade-v9");
        let mut expected = old_base(dir.path(), 9, |s| ops::replace_data(s, "eva", pre_v10(rich_data())).unwrap());
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v9-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "projets v9 gardés, actifs");
        assert_eq!(read.projects, pre_v10(rich_data()).projects);
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        let back = s.load_data("eva").unwrap();
        assert_eq!((back.projects, back.project_parts), (rich_data().projects, rich_data().project_parts));
        s.integrity_check().unwrap();
    }

    /// Données représentables avant la v9 (format ≤ 8) : ni projet, ni part, ni réserve.
    fn pre_v9(d: AppData) -> AppData {
        let mut d = pre_v11(d);
        d.projects.clear();
        d.project_parts.clear();
        d.project_reserve = 0.0;
        d
    }

    /// Un format 8 passe en 9 sans projet ni réserve, au même schéma qu'une
    /// base neuve, et le format 9 s'écrit ensuite avec eux.
    #[test]
    fn a_v8_base_is_upgraded_in_place_without_projects() {
        let dir = TempDir::new("sqlite-upgrade-v8");
        let mut expected = old_base(dir.path(), 8, |s| ops::replace_data(s, "eva", pre_v9(rich_data())).unwrap());
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v8-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.projects.is_empty());
        assert_eq!(read.project_reserve, 0.0);
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        let back = s.load_data("eva").unwrap();
        assert_eq!(back.projects, rich_data().projects);
        assert_eq!(back.project_reserve, 5_000.0);
        s.integrity_check().unwrap();
    }

    /// Données représentables avant la v8 (format ≤ 7) : aucun abonnement.
    fn pre_v8(d: AppData) -> AppData {
        let mut d = pre_v9(d);
        d.subscriptions.clear();
        d
    }

    /// Un format 7 passe en 8 sans abonnement, au même schéma qu'une base
    /// neuve, et le format 8 s'écrit ensuite avec eux.
    #[test]
    fn a_v7_base_is_upgraded_in_place_without_subscriptions() {
        let dir = TempDir::new("sqlite-upgrade-v7");
        let mut expected = old_base(dir.path(), 7, |s| ops::replace_data(s, "eva", pre_v8(rich_data())).unwrap());
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v7-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.subscriptions.is_empty());
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        assert_eq!(s.load_data("eva").unwrap().subscriptions, rich_data().subscriptions);
        s.integrity_check().unwrap();
    }

    /// Données représentables avant la v7 (format ≤ 6) : aucun compte hors de
    /// France (lot A) ; biens sans date d'achat ni usage (lot B) ; des plans
    /// mensuels (lot C) ; ni règle choisie sur un mois du rythme, ni allocation
    /// cible (lot D).
    fn pre_v7(d: AppData) -> AppData {
        let mut d = pre_v8(d);
        for a in &mut d.accounts {
            a.abroad = false;
        }
        for p in &mut d.plans {
            p.every_months = 1;
        }
        for p in &mut d.properties {
            p.purchase_date = None;
            p.usage = None;
        }
        for o in &mut d.pace_overrides {
            o.rule = None;
        }
        d.allocation_targets.clear();
        // Lot F : ni taux de fonds euros, ni cours saisi.
        for a in &mut d.accounts {
            a.euro_fund_rate = None;
        }
        d.manual_quotes.clear();
        d
    }

    /// Données représentables avant les alertes vues (format ≤ 5).
    fn pre_seen(d: AppData) -> AppData {
        let mut d = pre_v7(d);
        d.seen_insights.clear();
        d
    }

    /// Données représentables avant les zones géographiques (format ≤ 4).
    fn pre_zones(d: AppData) -> AppData {
        let mut d = pre_seen(d);
        d.ticker_zones.clear();
        d
    }

    /// Données représentables avant les versements programmés (format ≤ 3).
    fn pre_plans(d: AppData) -> AppData {
        let mut d = pre_zones(d);
        d.plans.clear();
        d.plan_occurrences.clear();
        d
    }

    /// Données représentables avant les prêts (format ≤ 2) : sans prêt, chaque
    /// relevé avec son CRD.
    fn pre_loans(d: AppData) -> AppData {
        let mut d = pre_plans(d);
        d.loans.clear();
        d.loan_adjustments.clear();
        d.loan_insurance_periods.clear();
        d.property_updates.retain(|u| u.crd.is_some());
        d
    }

    /// Une base telle que l'écrivait un binaire de DDL `version` (1 à 5) :
    /// les lignes d'une base à jour remplie par `fill` (profil « eva »),
    /// colonnes de cette version seulement. Rend les données d'« eva » lues
    /// dans la base à jour.
    fn old_base(dir: &Path, version: u32, fill: impl FnOnce(&SqliteStore)) -> AppData {
        let modern = TempDir::new("sqlite-old-source");
        let data = {
            let s = SqliteStore::open(modern.path()).unwrap();
            ops::add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
            fill(&s);
            s.config_or_init().unwrap();
            s.load_data("eva").unwrap()
        };
        let conn = Connection::open(dir.join(DB_FILE)).unwrap();
        conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get::<_, String>(0)).unwrap();
        conn.execute_batch(DDL_V1).unwrap();
        conn.execute("INSERT INTO schema_migrations VALUES (1, 'v1 : parité JSON', '2026-11-12T00:00:00Z')", []).unwrap();
        for (v, description, ddl) in MIGRATIONS.iter().filter(|(v, _, _)| *v <= version) {
            conn.execute_batch(ddl).unwrap();
            conn.execute("INSERT INTO schema_migrations VALUES (?1, ?2, '2026-11-12T00:00:00Z')", params![v, description])
                .unwrap();
        }
        conn.execute("INSERT INTO meta (key, value) VALUES ('data_schema_version', ?1)", [version.to_string()]).unwrap();
        conn.execute("ATTACH DATABASE ?1 AS modern", [modern.path().join(DB_FILE).to_string_lossy()]).unwrap();
        let tables: Vec<String> = conn
            .prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT IN ('schema_migrations', 'meta')")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for table in tables {
            let columns: Vec<String> = conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{table}', 'main')"))
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            let columns = columns.join(", ");
            conn.execute(&format!("INSERT INTO main.{table} (rowid, {columns}) SELECT rowid, {columns} FROM modern.{table}"), [])
                .unwrap();
        }
        conn.execute("UPDATE profile_settings SET schema_version = ?1", [version]).unwrap();
        conn.execute_batch("DETACH DATABASE modern").unwrap();
        data
    }

    fn v1_base(dir: &Path, data: &AppData) -> AppData {
        old_base(dir, 1, |s| ops::replace_data(s, "eva", pre_loans(data.clone())).unwrap())
    }

    fn schema_of(conn: &Connection) -> Vec<(String, String, String)> {
        conn.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, Option<String>>(2)?.unwrap_or_default())))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    fn versions(conn: &Connection) -> Vec<u32> {
        conn.prepare("SELECT version FROM schema_migrations ORDER BY version")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    fn upgrade_copies(dir: &Path) -> Vec<PathBuf> {
        let suffix = format!("-avant-schema-v{DDL_VERSION}");
        std::fs::read_dir(dir.join(crate::backup::BACKUPS_DIR))
            .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().ends_with(&suffix)).collect())
            .unwrap_or_default()
    }

    #[test]
    fn a_v1_base_is_upgraded_in_place_after_a_copy_and_reads_the_same_data() {
        let dir = TempDir::new("sqlite-upgrade-v1");
        let mut expected = v1_base(dir.path(), &pre_v7(rich_data()));
        let s = SqliteStore::open(dir.path()).unwrap();

        let fresh = SqliteHarness::new("sqlite-upgrade-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.meta("data_schema_version").unwrap(), Some(SCHEMA_VERSION.to_string()));
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");

        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        assert!(s.config().unwrap().is_some());

        // Copie d'avant la mise à niveau : la base v1 intacte, pour l'ancien binaire.
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let copy = copies[0].join(DB_FILE);
        assert!(check_copy(&copy).unwrap().contains("1 profil(s), 5 saisie(s)"));
        let old = Connection::open_with_flags(&copy, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(old.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, u32>(0)).unwrap(), 1);
        drop(old);

        // Écritures après la mise à niveau, puis réouverture sans nouvelle copie.
        let batch = crate::storage::operations::Batch {
            ops: vec![crate::storage::operations::Op::Deposit {
                account_id: "pea".into(),
                date: chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
                amount: 10.0,
                deductible: false,
            }],
            replaces: vec![],
            expected_cash: None,
        };
        let today = chrono::NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let op = crate::storage::operations::apply_batch(&s, "eva", batch, today).unwrap().remove(0);
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        let data = reopened.load_data("eva").unwrap();
        assert_eq!(data.operations.len(), 1);
        assert!(data.entries.iter().any(|e| e.operation_id.as_deref() == Some(op.id.as_str())));
        assert_eq!(upgrade_copies(dir.path()).len(), 1, "déjà à jour : rien à copier");
    }

    /// La base de la prod d'après C (DDL v2, opérations) : relevés, CRD et
    /// journal gardés à l'identique, table des relevés refaite à l'identique
    /// d'une base neuve, puis prêts et relevés sans CRD acceptés.
    #[test]
    fn a_v2_base_is_upgraded_in_place_keeping_statements_and_operations() {
        use crate::storage::operations::{apply_batch, Batch, Op, ValuationTarget};
        let dir = TempDir::new("sqlite-upgrade-v2");
        let today = chrono::NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let mut expected = old_base(dir.path(), 2, |s| {
            ops::replace_data(s, "eva", pre_loans(rich_data())).unwrap();
            let ops = vec![
                Op::Deposit { account_id: "pea".into(), date: today, amount: 10.0, deductible: false },
                Op::PropertyValuation {
                    date: today,
                    estimated_value: 320_000.0,
                    crd: Some(170_000.5),
                    targets: vec![ValuationTarget { profile_id: "eva".into(), property_id: "maison".into() }],
                },
            ];
            apply_batch(s, "eva", Batch { ops, replaces: vec![], expected_cash: None }, today).unwrap();
        });
        assert_eq!(expected.operations.len(), 2);
        let rows = |c: &Connection| -> Vec<(i64, String, Option<f64>, Option<String>)> {
            c.prepare("SELECT rowid, id, crd, operation_id FROM property_updates ORDER BY rowid")
                .unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        let before = rows(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert_eq!(before.len(), 4);

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v2-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.meta("data_schema_version").unwrap(), Some(SCHEMA_VERSION.to_string()));
        assert_eq!(s.writes().unwrap().0, 0);
        assert_eq!(rows(&lock(&s.writer)), before, "relevés recopiés tels quels, rowid compris");
        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        s.integrity_check().unwrap();
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let old = Connection::open_with_flags(copies[0].join(DB_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(old.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, u32>(0)).unwrap(), 2);
        drop(old);

        // Le format 6 complet s'écrit ensuite (prêts, relevé sans CRD, plans, zones,
        // alertes vues).
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_same(&reopened.load_data("eva").unwrap(), &rich_data(), "format 6 relu");
        assert_eq!(upgrade_copies(dir.path()).len(), 1);
    }

    /// La base d'après D (DDL v3, prêts et opérations) : tout est gardé à
    /// l'identique, les tables des versements programmés s'ajoutent, puis le
    /// format 4 complet s'écrit.
    #[test]
    fn a_v3_base_is_upgraded_in_place_keeping_loans_and_operations() {
        use crate::storage::operations::{apply_batch, Batch, Op};
        let dir = TempDir::new("sqlite-upgrade-v3");
        let today = chrono::NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let mut expected = old_base(dir.path(), 3, |s| {
            ops::replace_data(s, "eva", pre_plans(rich_data())).unwrap();
            let ops = vec![Op::Deposit { account_id: "pea".into(), date: today, amount: 10.0, deductible: false }];
            apply_batch(s, "eva", Batch { ops, replaces: vec![], expected_cash: None }, today).unwrap();
        });
        assert_eq!((expected.loans.len(), expected.operations.len()), (3, 1));
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v3-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.meta("data_schema_version").unwrap(), Some(SCHEMA_VERSION.to_string()));
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");
        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        s.integrity_check().unwrap();
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let old = Connection::open_with_flags(copies[0].join(DB_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(old.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, u32>(0)).unwrap(), 3);
        assert_eq!(db_dump(&old), before, "la copie est la base v3 telle quelle");
        drop(old);

        ops::replace_data(&s, "eva", rich_data()).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_same(&reopened.load_data("eva").unwrap(), &rich_data(), "format 6 relu, plans, zones et alertes vues compris");
        assert_eq!(upgrade_copies(dir.path()).len(), 1);
    }

    /// La base de la prod d'avant les zones (DDL v4) : tout est gardé à
    /// l'identique, la table des zones s'ajoute, puis le format 5 s'écrit.
    #[test]
    fn a_v4_base_is_upgraded_in_place_keeping_plans_and_adding_zones() {
        let dir = TempDir::new("sqlite-upgrade-v4");
        let mut expected = old_base(dir.path(), 4, |s| ops::replace_data(s, "eva", pre_zones(rich_data())).unwrap());
        assert_eq!((expected.plans.len(), expected.ticker_zones.len()), (2, 0));
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v4-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.meta("data_schema_version").unwrap(), Some(SCHEMA_VERSION.to_string()));
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");
        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        s.integrity_check().unwrap();
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let old = Connection::open_with_flags(copies[0].join(DB_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(old.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, u32>(0)).unwrap(), 4);
        assert_eq!(db_dump(&old), before, "la copie est la base v4 telle quelle");
        drop(old);

        ops::set_ticker_zones(&s, "eva", "CW8.PA", vec![ZoneWeight { zone: "Europe".into(), weight: 1.0 }]).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.load_data("eva").unwrap().ticker_zones["CW8.PA"][0].zone, "Europe");
        assert_eq!(upgrade_copies(dir.path()).len(), 1);
    }

    /// La base de la prod (DDL v6) : tout est gardé à l'identique, les biens
    /// gagnent date d'achat et usage, vides (impôt de plus-value non estimé),
    /// puis le format 7 s'écrit avec eux.
    #[test]
    fn a_v6_base_is_upgraded_in_place_keeping_properties_without_date_nor_usage() {
        let dir = TempDir::new("sqlite-upgrade-v6-lot-b");
        let mut expected = old_base(dir.path(), 6, |s| ops::replace_data(s, "eva", pre_v7(rich_data())).unwrap());
        assert_eq!(expected.properties.len(), 2);
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v6-lot-b-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.properties.iter().all(|p| p.purchase_date.is_none() && p.usage.is_none()));
        s.integrity_check().unwrap();
        drop(s);
        // Le format 7 complet s'écrit ensuite (date d'achat et usage compris).
        let reopened = SqliteStore::open(dir.path()).unwrap();
        ops::replace_data(&reopened, "eva", rich_data()).unwrap();
        assert_same(&reopened.load_data("eva").unwrap(), &rich_data(), "format 7 relu");
    }

    /// La base de la prod d'avant les alertes vues (DDL v5) : tout est gardé à
    /// l'identique, zones comprises, la table des alertes vues s'ajoute, puis
    /// le format 6 s'écrit.
    #[test]
    fn a_v5_base_is_upgraded_in_place_keeping_zones_and_adding_seen_insights() {
        let dir = TempDir::new("sqlite-upgrade-v5");
        let mut expected = old_base(dir.path(), 5, |s| ops::replace_data(s, "eva", pre_seen(rich_data())).unwrap());
        assert_eq!((expected.ticker_zones.len(), expected.seen_insights.len()), (2, 0));
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v5-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.meta("data_schema_version").unwrap(), Some(SCHEMA_VERSION.to_string()));
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");
        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        s.integrity_check().unwrap();
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let old = Connection::open_with_flags(copies[0].join(DB_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(old.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, u32>(0)).unwrap(), 5);
        assert_eq!(db_dump(&old), before, "la copie est la base v5 telle quelle");
        drop(old);

        let today = chrono::NaiveDate::from_ymd_opt(2026, 11, 24).unwrap();
        ops::mark_insights(&s, "eva", vec!["pace:pea:2026-11".into()], vec![], today).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.load_data("eva").unwrap().seen_insights["pace:pea:2026-11"], "2026-11-24");
        assert_eq!(upgrade_copies(dir.path()).len(), 1);
    }

    /// La base de la prod (format 6) : tout est gardé à l'identique, chaque
    /// plan reste mensuel (DEFAULT 1) ; une cadence s'écrit ensuite (S1).
    #[test]
    fn a_v6_base_is_upgraded_in_place_keeping_plans_monthly() {
        let dir = TempDir::new("sqlite-upgrade-v6-cadence");
        let mut expected = old_base(dir.path(), 6, |s| ops::replace_data(s, "eva", pre_v7(rich_data())).unwrap());
        assert!(!expected.plans.is_empty() && !expected.seen_insights.is_empty());
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v6-cadence-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        assert_eq!(s.writes().unwrap().0, 0, "la mise à niveau n'est pas une écriture de données");
        expected.schema_version = SCHEMA_VERSION;
        let read = s.load_data("eva").unwrap();
        assert_same(&read, &expected, "données d'avant, lues au format courant");
        assert!(read.plans.iter().all(|p| p.every_months == 1));
        s.integrity_check().unwrap();
        let copies = upgrade_copies(dir.path());
        assert_eq!(copies.len(), 1, "{copies:?}");
        let old = Connection::open_with_flags(copies[0].join(DB_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(db_dump(&old), before, "la copie est la base v6 telle quelle");
        drop(old);

        let mut data = read;
        data.plans[0].every_months = 3;
        ops::replace_data(&s, "eva", data).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.load_data("eva").unwrap().plans[0].every_months, 3);
        // La contrainte refuse une cadence hors liste.
        let raw = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert!(raw.execute("UPDATE plans SET every_months = 4", []).is_err());
    }

    /// La base de la prod d'avant le lot E (DDL v6) : foyers gardés à
    /// l'identique (parts, déclarants, plafonds), enfants inconnus (NULL) ; un
    /// foyer enregistré ensuite garde ses enfants.
    #[test]
    fn a_v6_base_is_upgraded_in_place_keeping_households() {
        let dir = TempDir::new("sqlite-upgrade-v6-foyer");
        old_base(dir.path(), 6, |s| {
            ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#222".into(), birth_year: None }).unwrap();
            let mut hh = households_fixture().households[0].clone();
            hh.children = None;
            ops::set_household(s, hh).unwrap();
        });
        let before = Connection::open(dir.path().join(DB_FILE))
            .unwrap()
            .query_row("SELECT COUNT(*) FROM household_declarants", [], |r| r.get::<_, i64>(0))
            .unwrap();

        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v6-foyer-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        let loaded = s.households().unwrap();
        let h = &loaded.households[0];
        // Les parts restent celles enregistrées ; les enfants, jamais saisis, sont inconnus ;
        // le couple reste imposé en commun.
        assert_eq!((h.id.as_str(), h.parts, h.mutualize_ceilings, h.children), ("foyer", 2.5, true, None));
        assert_eq!(h.status, CoupleStatus::Married);
        assert!(h.declarants.iter().all(|d| d.children.is_none()));
        let fixture = households_fixture().households[0].clone();
        let incomes = |d: &[Declarant]| d.iter().map(|x| (x.profile_id.clone(), x.taxable_income.abs(), x.ceiling_mode, x.ceiling_amount)).collect::<Vec<_>>();
        assert_eq!(incomes(&h.declarants), incomes(&fixture.declarants));
        assert_eq!(h.declarants.len() as i64, before);
        s.integrity_check().unwrap();

        let mut with_children = h.clone();
        with_children.children = Some(2);
        ops::set_household(&s, with_children).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.households().unwrap().households[0].children, Some(2));
    }

    /// Une base v6 (format 6, la prod du 25/11) passe en v7 sans rien perdre :
    /// le plafond PER déjà saisi prend 2026, aucun compte n'est hors de France,
    /// aucune année de naissance (lot A) ; les mois écartés gardent leur sens
    /// (`included`, sans règle), aucune allocation cible (lot D).
    #[test]
    fn a_v6_base_is_upgraded_to_v7_with_safe_defaults() {
        let dir = TempDir::new("sqlite-upgrade-v6");
        let mut expected = old_base(dir.path(), 6, |s| {
            ops::replace_data(s, "eva", pre_v7(rich_data())).unwrap();
            for hh in crate::storage::contract::households_fixture().households {
                ops::set_household(s, hh).unwrap();
            }
        });
        let s = SqliteStore::open(dir.path()).unwrap();
        let fresh = SqliteHarness::new("sqlite-upgrade-v6-fresh");
        assert_eq!(schema_of(&lock(&s.writer)), schema_of(&fresh.raw()), "même schéma que neuve");
        assert_eq!(versions(&lock(&s.writer)), (1..=DDL_VERSION).collect::<Vec<_>>());
        expected.schema_version = SCHEMA_VERSION;
        assert_same(&s.load_data("eva").unwrap(), &expected, "données d'avant, lues au format courant");
        assert!(s.load_data("eva").unwrap().accounts.iter().all(|a| !a.abroad));
        let years: Vec<_> = s.households().unwrap().households[0].declarants.iter().map(|d| d.ceiling_year).collect();
        // regis (plafond saisi) : 2026 ; eva (aucun) : rien ; ghost (estimé, montant gardé) : 2026.
        assert_eq!(years, [Some(2026), None, Some(2026)]);
        assert_eq!(s.profiles().unwrap()[0].birth_year, None);
        let eva = s.load_data("eva").unwrap();
        assert!(!eva.pace_overrides.is_empty() && eva.pace_overrides.iter().all(|o| o.rule.is_none()));
        assert!(eva.allocation_targets.is_empty());
        // Lot F : aucun taux de fonds euros, aucun cours saisi ; un taux s'écrit ensuite.
        assert!(eva.manual_quotes.is_empty() && eva.accounts.iter().all(|a| a.euro_fund_rate.is_none()));
        let per = eva.accounts.iter().find(|a| a.envelope_type == crate::storage::EnvelopeType::Per).unwrap().id.clone();
        ops::set_account_euro_rate(&s, "eva", &per, Some(0.025)).unwrap();
        drop(s);
        let reopened = SqliteStore::open(dir.path()).unwrap();
        assert_eq!(reopened.load_data("eva").unwrap().accounts.iter().find(|a| a.id == per).unwrap().euro_fund_rate, Some(0.025));
        assert_eq!(upgrade_copies(dir.path()).len(), 1);
    }

    /// Relecture C–D : la prod en json avec une scrat.db migrée par l'image
    /// d'avant (DDL v1, pas encore basculée). Démarrer en json ou vérifier
    /// la lit sans la mettre à niveau : l'image d'avant la relit ensuite.
    #[test]
    fn json_mode_and_verify_read_an_older_base_without_upgrading_it() {
        use crate::storage::migrate::{self, META_FILES, META_FINGERPRINT, META_SYNCED_AT, META_SYNCED_WRITES};
        let dir = TempDir::new("sqlite-json-mode-v1");
        let data = pre_loans(rich_data());
        v1_base(dir.path(), &data);
        let json = crate::storage::JsonStore::new(dir.path());
        ops::add_profile(&json, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(&json, "eva", data).unwrap();
        let fp = migrate::json_fingerprint(dir.path()).unwrap();
        let raw = || Connection::open(dir.path().join(DB_FILE)).unwrap();
        let set = |key: &str, value: String| {
            raw().execute("INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2", params![key, value])
                .unwrap();
        };
        set(META_FINGERPRINT, fp.digest.clone());
        set(META_FILES, serde_json::to_string(&fp.files).unwrap());
        set(META_SYNCED_AT, "2026-11-12T00:00:00Z".into());
        set(META_SYNCED_WRITES, "0".into());
        let files = |d: &Path| -> Vec<(PathBuf, Vec<u8>)> {
            let mut out: Vec<_> = std::fs::read_dir(d.join("eva")).unwrap().flatten().map(|e| (e.path(), std::fs::read(e.path()).unwrap())).collect();
            out.sort();
            out
        };
        let json_before = files(dir.path());

        let note = migrate::check_json_mode(dir.path()).unwrap();
        assert!(note.contains("ignoré en mode json"), "{note}");
        assert_eq!(versions(&raw()), [1], "base laissée en v1");
        assert!(upgrade_copies(dir.path()).is_empty(), "rien à copier : rien n'est mis à niveau");

        // La base a écrit depuis : contenus comparés, sur une copie.
        set(META_WRITES, "1".into());
        let _ = migrate::check_json_mode(dir.path());
        let report = tokio::runtime::Runtime::new().unwrap().block_on(crate::verify::verify_storage(
            dir.path(),
            &crate::price_history::PriceHistory::default(),
            crate::verify::VerifyOptions { against_db: true, offline: true },
            chrono::NaiveDate::from_ymd_opt(2026, 11, 12).unwrap(),
        ));
        assert!(report.is_ok(), "{:?}", report.err());
        assert_eq!(versions(&raw()), [1], "base laissée en v1");
        assert!(upgrade_copies(dir.path()).is_empty());
        assert_eq!(files(dir.path()), json_before, "JSON intacts");
    }

    #[test]
    fn a_failed_upgrade_leaves_the_v1_base_untouched() {
        let dir = TempDir::new("sqlite-upgrade-fails");
        v1_base(dir.path(), &pre_v7(rich_data()));
        // Une table du même nom fait échouer l'étape v2 au milieu.
        Connection::open(dir.path().join(DB_FILE)).unwrap().execute_batch("CREATE TABLE operations (x TEXT)").unwrap();
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert!(SqliteStore::open(dir.path()).is_err());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert_eq!(db_dump(&conn), before, "transaction annulée : base v1 intacte");
        let columns: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('entries')")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(!columns.contains(&"operation_id".to_string()));
    }

    #[test]
    fn a_failed_v3_upgrade_leaves_the_v2_base_untouched() {
        let dir = TempDir::new("sqlite-upgrade-v3-fails");
        old_base(dir.path(), 2, |s| ops::replace_data(s, "eva", pre_loans(rich_data())).unwrap());
        // Une table du même nom fait échouer l'étape v3 dès son début.
        Connection::open(dir.path().join(DB_FILE)).unwrap().execute_batch("CREATE TABLE loans (x TEXT)").unwrap();
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        let schema = schema_of(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert!(SqliteStore::open(dir.path()).is_err());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert_eq!(db_dump(&conn), before, "transaction annulée : base v2 intacte");
        assert_eq!(schema_of(&conn), schema);
        assert_eq!(versions(&conn), [1, 2]);
    }

    #[test]
    fn a_failed_v4_upgrade_leaves_the_v3_base_untouched() {
        let dir = TempDir::new("sqlite-upgrade-v4-fails");
        old_base(dir.path(), 3, |s| ops::replace_data(s, "eva", pre_plans(rich_data())).unwrap());
        // Une table du même nom fait échouer l'étape v4 dès son début.
        Connection::open(dir.path().join(DB_FILE)).unwrap().execute_batch("CREATE TABLE plans (x TEXT)").unwrap();
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        let schema = schema_of(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert!(SqliteStore::open(dir.path()).is_err());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert_eq!(db_dump(&conn), before, "transaction annulée : base v3 intacte");
        assert_eq!(schema_of(&conn), schema);
        assert_eq!(versions(&conn), [1, 2, 3]);
    }

    #[test]
    fn a_failed_v5_upgrade_leaves_the_v4_base_untouched() {
        let dir = TempDir::new("sqlite-upgrade-v5-fails");
        old_base(dir.path(), 4, |s| ops::replace_data(s, "eva", pre_zones(rich_data())).unwrap());
        // Une table du même nom fait échouer l'étape v5 dès son début.
        Connection::open(dir.path().join(DB_FILE)).unwrap().execute_batch("CREATE TABLE ticker_zones (x TEXT)").unwrap();
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        let schema = schema_of(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert!(SqliteStore::open(dir.path()).is_err());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert_eq!(db_dump(&conn), before, "transaction annulée : base v4 intacte");
        assert_eq!(schema_of(&conn), schema);
        assert_eq!(versions(&conn), [1, 2, 3, 4]);
    }

    #[test]
    fn a_failed_v6_upgrade_leaves_the_v5_base_untouched() {
        let dir = TempDir::new("sqlite-upgrade-v6-fails");
        old_base(dir.path(), 5, |s| ops::replace_data(s, "eva", pre_seen(rich_data())).unwrap());
        // Une table du même nom fait échouer l'étape v6 dès son début.
        Connection::open(dir.path().join(DB_FILE)).unwrap().execute_batch("CREATE TABLE seen_insights (x TEXT)").unwrap();
        let before = db_dump(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        let schema = schema_of(&Connection::open(dir.path().join(DB_FILE)).unwrap());
        assert!(SqliteStore::open(dir.path()).is_err());
        let conn = Connection::open(dir.path().join(DB_FILE)).unwrap();
        assert_eq!(db_dump(&conn), before, "transaction annulée : base v5 intacte");
        assert_eq!(schema_of(&conn), schema);
        assert_eq!(versions(&conn), [1, 2, 3, 4, 5]);
    }

    #[test]
    fn a_temporary_base_is_upgraded_without_a_copy() {
        let dir = TempDir::new("sqlite-upgrade-tmp");
        let other = TempDir::new("sqlite-upgrade-tmp-src");
        v1_base(other.path(), &small_data());
        let tmp = dir.path().join("scrat.db.tmp-restore");
        std::fs::copy(other.path().join(DB_FILE), &tmp).unwrap();
        let s = SqliteStore::open_file(dir.path(), &tmp).unwrap();
        assert_eq!(s.load_data("eva").unwrap().schema_version, SCHEMA_VERSION);
        assert!(upgrade_copies(dir.path()).is_empty(), "copie réservée à la base en service");
    }

    #[test]
    fn config_and_data_profiles_read_without_writing() {
        let h = SqliteHarness::new("sqlite-config-read");
        let s = h.store();
        let before = h.fingerprint();
        assert!(s.config().unwrap().is_none(), "jamais créée par une lecture");
        assert!(s.data_profiles().unwrap().is_empty());
        assert_eq!(h.fingerprint(), before);
        let (config, _) = s.config_or_init().unwrap();
        assert_eq!(s.config().unwrap().unwrap().web_token, config.web_token);
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "zoe", small_data()).unwrap();
        ops::replace_data(s, "eva", small_data()).unwrap();
        assert_eq!(s.data_profiles().unwrap(), ["eva", "zoe"], "profils avec données, triés (regis n'en a pas)");
    }
}
