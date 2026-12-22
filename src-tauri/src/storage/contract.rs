//! Suite de contrat du stockage : les mêmes scénarios sur chaque backend
//! (JSON toujours, SQLite avec la feature `sqlite`), chacun dans un dossier
//! temporaire propre au test. Ce que tout `Store` doit garantir :
//! - une lecture n'écrit jamais (empreinte de l'état persistant inchangée) ;
//! - les données reviennent à l'identique (ordre, f64, dates, options) ;
//! - profils : ordre, identité, profil « dossier seul », dernier profil ;
//! - corbeille : un profil supprimé y laisse sa fiche et ses données ;
//! - écriture tout ou rien, et sans perte sous 50 écritures concurrentes ;
//! - export puis import = même état ; données d'un Scrat plus récent refusées.
//!
//! Avec la feature `sqlite`, un dernier test rejoue le même parcours d'écritures
//! métier sur les deux backends et compare les états, identifiants et
//! horodatages masqués.

use super::model::*;
use super::imports::{ConfirmedOccurrence, Corrected, ImportRecord};
use super::ops;
use crate::loans::{DeferralKind, InsuranceMode, LoanKind};
use super::store::{write_with, Store};
use super::JsonStore;
use crate::backup;
use crate::testutil::TempDir;
use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

// ---------------------------------------------------------------------------
// Backends sous test
// ---------------------------------------------------------------------------

/// Un backend dans un dossier temporaire propre au test.
pub(crate) trait Harness {
    fn store(&self) -> &dyn Store;
    fn shared(&self) -> Arc<dyn Store>;
    /// Empreinte de tout l'état persistant : change à la moindre écriture
    /// (même un fichier réécrit à l'identique, une ligne réinsérée).
    fn fingerprint(&self) -> String;
    /// Marque les données de `profile` comme écrites par un Scrat plus récent.
    fn make_too_new(&self, profile: &str);
    /// Rouvre le même dossier (redémarrage du serveur).
    fn reopen(&self) -> Box<dyn Store>;
    /// Un autre backend du même type, vide.
    fn sibling(&self, tag: &str) -> Box<dyn Harness>;
}

/// Fichiers d'un dossier (chemin relatif + contenu), triés ; `skip` exclut
/// des noms de fichiers à la racine.
fn files_fingerprint(root: &Path, skip: &[&str]) -> String {
    fn walk(root: &Path, dir: &Path, skip: &[&str], out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let path = e.path();
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
            if dir == root && skip.contains(&rel.as_str()) {
                continue;
            }
            if path.is_dir() {
                out.push(format!("{rel}/"));
                walk(root, &path, skip, out);
            } else {
                let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                out.push(format!("{rel} {modified:?} {}", String::from_utf8_lossy(&std::fs::read(&path).unwrap())));
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, skip, &mut out);
    out.join("\n")
}

pub(crate) struct JsonHarness {
    dir: TempDir,
    store: Arc<JsonStore>,
}

impl JsonHarness {
    pub(crate) fn new(tag: &str) -> Self {
        let dir = TempDir::new(&format!("contract-json-{tag}"));
        let store = Arc::new(JsonStore::new(dir.path()));
        JsonHarness { dir, store }
    }

    pub(crate) fn dir(&self) -> &Path {
        self.dir.path()
    }
}

impl Harness for JsonHarness {
    fn store(&self) -> &dyn Store {
        &*self.store
    }
    fn shared(&self) -> Arc<dyn Store> {
        self.store.clone()
    }
    fn fingerprint(&self) -> String {
        files_fingerprint(self.dir.path(), &[])
    }
    fn make_too_new(&self, profile: &str) {
        let path = self.dir.path().join(profile).join("data.json");
        let mut value: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        value["schema_version"] = (SCHEMA_VERSION + 1).into();
        std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();
    }
    fn reopen(&self) -> Box<dyn Store> {
        Box::new(JsonStore::new(self.dir.path()))
    }
    fn sibling(&self, tag: &str) -> Box<dyn Harness> {
        Box::new(JsonHarness::new(tag))
    }
}

#[cfg(feature = "sqlite")]
pub(crate) struct SqliteHarness {
    dir: TempDir,
    store: Arc<super::SqliteStore>,
}

#[cfg(feature = "sqlite")]
impl SqliteHarness {
    pub(crate) fn new(tag: &str) -> Self {
        let dir = TempDir::new(&format!("contract-sqlite-{tag}"));
        let store = Arc::new(super::SqliteStore::open(dir.path()).unwrap());
        SqliteHarness { dir, store }
    }

    /// Connexion directe à la base, hors du store (inspection, altération).
    pub(crate) fn raw(&self) -> rusqlite::Connection {
        rusqlite::Connection::open(self.store.db_path()).unwrap()
    }

    pub(crate) fn sqlite(&self) -> &super::SqliteStore {
        &self.store
    }

    pub(crate) fn dir(&self) -> &Path {
        self.dir.path()
    }
}

/// Toutes les lignes de toutes les tables, avec leur rowid (une ligne
/// effacée puis réinsérée à l'identique change d'empreinte).
#[cfg(feature = "sqlite")]
pub(crate) fn db_dump(conn: &rusqlite::Connection) -> String {
    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut out = Vec::new();
    for t in tables {
        let mut stmt = conn.prepare(&format!("SELECT rowid, * FROM {t} ORDER BY rowid")).unwrap();
        let n = stmt.column_count();
        let rows: Vec<String> = stmt
            .query_map([], |r| {
                let cells: Vec<rusqlite::types::Value> = (0..n).map(|i| r.get(i)).collect::<Result<_, _>>()?;
                Ok(format!("{t}: {cells:?}"))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        out.extend(rows);
    }
    out.join("\n")
}

#[cfg(feature = "sqlite")]
impl Harness for SqliteHarness {
    fn store(&self) -> &dyn Store {
        &*self.store
    }
    fn shared(&self) -> Arc<dyn Store> {
        self.store.clone()
    }
    fn fingerprint(&self) -> String {
        let files = files_fingerprint(self.dir.path(), &["scrat.db", "scrat.db-wal", "scrat.db-shm"]);
        format!("{files}\n--\n{}", db_dump(&self.raw()))
    }
    fn make_too_new(&self, profile: &str) {
        let n = self
            .raw()
            .execute(
                "UPDATE profile_settings SET schema_version = ?1 WHERE profile_id = ?2",
                rusqlite::params![SCHEMA_VERSION + 1, profile],
            )
            .unwrap();
        assert_eq!(n, 1, "profil {profile} sans données");
    }
    fn reopen(&self) -> Box<dyn Store> {
        Box::new(super::SqliteStore::open(self.dir.path()).unwrap())
    }
    fn sibling(&self, tag: &str) -> Box<dyn Harness> {
        Box::new(SqliteHarness::new(tag))
    }
}

/// Les mêmes tests sur chaque backend.
macro_rules! contract {
    ($($name:ident),* $(,)?) => {
        mod json_backend {
            $( #[test] fn $name() { super::$name(&super::JsonHarness::new(stringify!($name))); } )*
        }
        #[cfg(feature = "sqlite")]
        mod sqlite_backend {
            $( #[test] fn $name() { super::$name(&super::SqliteHarness::new(stringify!($name))); } )*
        }
    };
}

contract!(
    fresh_store_reads_write_nothing,
    reads_and_no_op_writes_write_nothing,
    rich_data_roundtrips_exactly,
    legacy_category_is_migrated_on_read,
    profiles_keep_order_and_identity,
    a_profile_dropped_from_the_list_keeps_its_data,
    deleted_profile_goes_to_trash_with_its_data,
    failed_write_changes_nothing,
    concurrent_writes_lose_nothing,
    export_then_import_is_identical,
    restore_trashes_absent_profiles_and_keeps_shares,
    add_position_refuses_an_unknown_account,
    too_new_data_is_refused,
    config_is_created_once,
    households_and_shares_persist,
    ticker_zones_persist,
    seen_insights_persist,
    euro_fund_rate_and_typed_prices_persist,
    lot_a_fields_persist,
    account_for_projects_persists,
    imports_round_trip,
    agent_share_kind_round_trips,
);

// ---------------------------------------------------------------------------
// Jeux de données
// ---------------------------------------------------------------------------

pub(crate) fn ts(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

pub(crate) fn day(y: i32, m: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, d).unwrap()
}

/// Des données qui exercent chaque champ : tableaux dans un ordre non trié,
/// saisies du même jour, historique de parts désordonné avec doublons,
/// zéro négatif, décimales inexactes, options vides et pleines, Unicode,
/// références sans clé étrangère (rythme, instantanés).
pub(crate) fn rich_data() -> AppData {
    let account = |id: &str, label: &str| Account {
        id: id.into(),
        label: label.into(),
        initial_balance: 0.0,
        target: 0.0,
        color: "#7c6fd8".into(),
        target_history: HashMap::new(),
        total_deposits: None,
        envelope_type: EnvelopeType::Other,
        opening_date: None,
        needs_typing: false,
        legacy_category: None, euro_fund_rate: None,
        asset_class: None,
        modified_at: epoch(),
        abroad: false, for_projects: None,
    };
    let entry = |id: &str, account_id: &str, date: NaiveDate, contribution: f64, balance: f64| Entry {
        id: id.into(),
        account_id: account_id.into(),
        date,
        contribution,
        balance,
        deductible: false,
        modified_at: ts("2026-03-04T05:06:07.123456789Z"),
        operation_id: None,
    };
    let mut pea = account("pea", "PEA « Bourso » — été");
    pea.initial_balance = 1234.56;
    pea.target = -0.0;
    pea.target_history = [(2025, 1000.0), (2026, 0.1 + 0.2)].into_iter().collect();
    pea.total_deposits = Some(5000.0);
    pea.envelope_type = EnvelopeType::Pea;
    pea.opening_date = Some(day(2019, 3, 31));
    pea.asset_class = Some(AssetClass::Stocks);
    pea.abroad = true;
    pea.modified_at = ts("2026-10-30T21:36:35.920643179Z");
    let mut livret = account("livret-a", "Livret A");
    livret.needs_typing = true;
    livret.target = 22_950.0;
    livret.color = String::new();
    let mut per = account("0-per", "PER");
    per.envelope_type = EnvelopeType::Per;
    per.for_projects = Some(true);
    per.total_deposits = Some(-0.0);
    per.asset_class = Some(AssetClass::FundsEuro);
    per.euro_fund_rate = Some(0.025);
    per.modified_at = ts("2026-01-01T00:00:00Z");

    let mut deductible = entry("e-per", "0-per", day(2026, 2, 1), 500.0, 4250.0);
    deductible.deductible = true;
    AppData {
        schema_version: SCHEMA_VERSION,
        accounts: vec![pea, livret, per],
        entries: vec![
            entry("e3", "pea", day(2026, 5, 31), 100.0, 13_000.0),
            entry("e1", "pea", day(2026, 5, 31), 0.0, 12_900.0),
            entry("e2", "livret-a", day(2026, 1, 1), -200.5, 1e-9),
            entry("e0", "pea", day(2025, 12, 31), 0.1 + 0.2, 1e15),
            deductible,
        ],
        properties: vec![
            Property { id: "maison".into(), label: "Maison".into(), purchase_price: 300_000.0, share: 0.5, modified_at: epoch(), purchase_date: None, usage: None },
            Property { id: "appart".into(), label: "Appart".into(), purchase_price: 150_000.0, share: 1.0, modified_at: ts("2026-06-01T12:00:00.5Z"), purchase_date: Some(day(2019, 3, 1)), usage: Some(super::model::PropertyUsage::Secondaire) },
        ],
        property_updates: vec![
            PropertyUpdate { id: "u2".into(), property_id: "maison".into(), date: day(2026, 6, 1), estimated_value: 310_000.0, crd: Some(180_000.12), modified_at: epoch(), operation_id: None },
            PropertyUpdate { id: "u1".into(), property_id: "maison".into(), date: day(2025, 6, 1), estimated_value: 305_000.0, crd: Some(-0.0), modified_at: epoch(), operation_id: None },
            PropertyUpdate { id: "u3".into(), property_id: "appart".into(), date: day(2026, 6, 1), estimated_value: 151_000.0, crd: Some(0.0), modified_at: epoch(), operation_id: None },
            PropertyUpdate { id: "u4".into(), property_id: "maison".into(), date: day(2026, 10, 1), estimated_value: 312_000.0, crd: None, modified_at: ts("2026-10-01T08:00:00Z"), operation_id: None },
        ],
        objective_deadline: day(2026, 12, 31),
        badges: [
            ("first_entry".to_string(), BadgeUnlock { unlocked_at: day(2026, 1, 2) }),
            ("streak_3".to_string(), BadgeUnlock { unlocked_at: day(2026, 4, 1) }),
        ]
        .into_iter()
        .collect(),
        ultimate_target: Some(UltimateTarget { amount: 1_000_000.0, target_date: None }),
        pinned_project: Some(super::model::ProjectPin { project_profile_id: Some("eva".into()), project_id: "cuisine".into() }),
        currency: "EUR".into(),
        positions: vec![
            Position {
                id: "cw8".into(),
                account_id: "pea".into(),
                ticker: "CW8.PA".into(),
                label: "Amundi MSCI World".into(),
                shares: 12.5,
                avg_cost: 401.23,
                shares_history: vec![
                    SharesAt { date: day(2026, 3, 1), shares: 10.0 },
                    SharesAt { date: day(2026, 1, 1), shares: 5.0 },
                    SharesAt { date: day(2026, 3, 1), shares: 12.5 },
                ],
                asset_class: Some(AssetClass::Bonds),
                modified_at: ts("2026-03-01T08:00:00.000000001Z"),
            },
            Position {
                id: "sold".into(),
                account_id: "pea".into(),
                ticker: "AI.PA".into(),
                label: "Air Liquide".into(),
                shares: 0.0,
                avg_cost: 0.0,
                shares_history: vec![],
                asset_class: None,
                modified_at: epoch(),
            },
        ],
        portfolio_snapshots: [("2026-07_pea".to_string(), 12_345.67), ("2026-08_gone".to_string(), -0.0)]
            .into_iter()
            .collect(),
        tombstones: vec![
            Tombstone { id: "pea".into(), deleted_at: ts("2026-06-22T21:06:09.479402Z") },
            Tombstone { id: "pea".into(), deleted_at: ts("2026-06-22T21:06:09.488921Z") },
        ],
        pace_overrides: vec![
            PaceOverride { account_id: "pea".into(), month: "2026-05".into(), included: true, rule: None },
            PaceOverride { account_id: "gone".into(), month: "2026-04".into(), included: false, rule: None },
            PaceOverride { account_id: "pee".into(), month: "2026-04".into(), included: false, rule: Some(PaceRule::Yearly) },
            PaceOverride { account_id: "pea".into(), month: "2026-07".into(), included: false, rule: Some(PaceRule::Once) },
        ],
        projection_interest_enabled: true,
        projection_interest_rate: 0.045,
        modified_at: ts("2026-10-30T21:23:03.033569929Z"),
        operations: vec![],
        loans: vec![
            Loan {
                id: "pret".into(),
                property_id: Some("maison".into()),
                label: "Prêt « principal »".into(),
                kind: LoanKind::Amortissable,
                principal: 200_000.0,
                annual_rate: 0.035,
                duration_months: 300,
                start_date: day(2024, 1, 10),
                first_payment_date: day(2024, 1, 31),
                deferral_months: 0,
                deferral_kind: DeferralKind::Partiel,
                modified_at: ts("2026-11-12T10:00:00.123456789Z"),
            },
            Loan {
                id: "ptz".into(),
                property_id: Some("maison".into()),
                label: "PTZ".into(),
                kind: LoanKind::Amortissable,
                principal: 40_000.0,
                annual_rate: 0.0,
                duration_months: 240,
                start_date: day(2024, 1, 10),
                first_payment_date: day(2024, 2, 5),
                deferral_months: 60,
                deferral_kind: DeferralKind::Total,
                modified_at: epoch(),
            },
            // Sans bien : hors périmètre des routes, mais le stockage le garde.
            Loan {
                id: "auto".into(),
                property_id: None,
                label: String::new(),
                kind: LoanKind::InFine,
                principal: 0.1 + 0.2,
                annual_rate: 0.04,
                duration_months: 12,
                start_date: day(2026, 1, 1),
                first_payment_date: day(2026, 2, 1),
                deferral_months: 0,
                deferral_kind: DeferralKind::Partiel,
                modified_at: epoch(),
            },
        ],
        loan_adjustments: vec![
            LoanAdjustment { id: "c2".into(), loan_id: "pret".into(), date: day(2026, 9, 30), outstanding: 180_000.12, modified_at: epoch() },
            LoanAdjustment { id: "c1".into(), loan_id: "pret".into(), date: day(2025, 3, 20), outstanding: -0.0, modified_at: ts("2025-03-20T09:00:00Z") },
        ],
        loan_insurance_periods: vec![
            LoanInsurancePeriod {
                id: "i2".into(),
                loan_id: "pret".into(),
                start_date: day(2026, 12, 1),
                label: "Délégation".into(),
                mode: InsuranceMode::RateOnCrd,
                monthly: None,
                annual_rate: Some(0.0012),
                modified_at: epoch(),
            },
            LoanInsurancePeriod {
                id: "i1".into(),
                loan_id: "pret".into(),
                start_date: day(2024, 1, 10),
                label: "Banque".into(),
                mode: InsuranceMode::Fixed,
                monthly: Some(45.5),
                annual_rate: None,
                modified_at: epoch(),
            },
        ],
        plans: vec![
            RecurringPlan {
                id: "dca".into(),
                account_id: "pea".into(),
                kind: PlanKind::Buy,
                amount: 250.0,
                day_of_month: 0,
                every_months: 3,
                start_date: day(2026, 1, 31),
                end_date: None,
                paused: false,
                position_id: Some("cw8".into()),
                fees: FeeModel { preset: Some("boursobank-decouverte-pea".into()), fixed: 0.0, pct: 0.0, min: 0.0 },
                label: "DCA « Monde » — été".into(),
                modified_at: ts("2026-11-12T10:00:00.123456789Z"),
            },
            // Plan sans ligne ni préréglage, en pause, avec une fin.
            RecurringPlan {
                id: "a-versement".into(),
                account_id: "0-per".into(),
                kind: PlanKind::Deposit,
                amount: 0.1 + 0.2,
                day_of_month: 28,
                every_months: 1,
                start_date: day(2025, 2, 28),
                end_date: Some(day(2027, 12, 31)),
                paused: true,
                position_id: None,
                fees: FeeModel { preset: None, fixed: 1.5, pct: 0.0035, min: -0.0 },
                label: String::new(),
                modified_at: epoch(),
            },
        ],
        plan_occurrences: vec![
            PlanOccurrence { plan_id: "dca".into(), date: day(2026, 3, 31), status: OccurrenceStatus::Skipped, operation_id: None },
            PlanOccurrence {
                plan_id: "dca".into(),
                date: day(2026, 2, 28),
                status: OccurrenceStatus::Confirmed,
                operation_id: Some("op-fevrier".into()),
            },
            PlanOccurrence {
                plan_id: "a-versement".into(),
                date: day(2025, 2, 28),
                status: OccurrenceStatus::Confirmed,
                operation_id: Some("op-x".into()),
            },
        ],
        // Parts dans l'ordre saisi (non trié), décimale inexacte, Unicode,
        // ticker qu'aucune ligne ne détient.
        ticker_zones: [
            (
                "IE000BI8OT95.SG".to_string(),
                vec![
                    ZoneWeight { zone: "Amérique du Nord".into(), weight: 0.7 },
                    ZoneWeight { zone: "Europe".into(), weight: 0.1 + 0.2 - 0.12 },
                    ZoneWeight { zone: "Reste de l'Asie".into(), weight: 0.12 },
                ],
            ),
            ("AI.PA".to_string(), vec![ZoneWeight { zone: "Europe".into(), weight: 1.0 }]),
        ]
        .into_iter()
        .collect(),
        // Clés libres du front : séparateurs, Unicode, espace.
        seen_insights: [
            ("pace:pea:2026-11".to_string(), "2026-11-02".to_string()),
            ("plafond:livret-a".to_string(), "2026-10-31".to_string()),
            ("échéance prêt:maison".to_string(), "2025-01-15".to_string()),
        ]
        .into_iter()
        .collect(),
        // Cours saisis d'une UC sans cotation (ticker = son ISIN), et un cours
        // aux décimales longues.
        manual_quotes: [(
            "FR0010148981".to_string(),
            [(day(2026, 10, 3), 300.0), (day(2026, 11, 3), 0.1 + 0.2)].into_iter().collect(),
        )]
        .into_iter()
        .collect(),
        allocation_targets: vec![
            AllocationTarget { asset_class: AssetClass::Stocks, pct: 60.0 },
            AllocationTarget { asset_class: AssetClass::FundsEuro, pct: 25.5 },
            AllocationTarget { asset_class: AssetClass::MoneyMarket, pct: 14.5 },
        ],
        subscriptions: vec![
            Subscription { id: "box".into(), label: "Box fibre".into(), amount: 39.99, every_months: 1, debit_date: day(2026, 11, 5), shared: true, modified_at: ts("2026-11-27T10:00:00Z") },
            Subscription { id: "prime".into(), label: "Prime".into(), amount: 69.9, every_months: 12, debit_date: day(2026, 12, 14), shared: false, modified_at: epoch() },
        ],
        projects: vec![
            Project { id: "apport".into(), label: "Apport maison".into(), amount: Some(100_000.0), kind: ProjectKind::Other, notary_rate: None, loan: None, sale: None, month: Some("2028-03".into()), shared: true, keeps_value: true, status: ProjectStatus::Active, done_at: None, modified_at: ts("2026-11-27T10:00:00Z") },
            Project { id: "voiture".into(), label: "Voiture".into(), amount: Some(15_000.0), kind: ProjectKind::Other, notary_rate: None, loan: None, sale: None, month: Some("2027-09".into()), shared: false, keeps_value: false, status: ProjectStatus::Active, done_at: None, modified_at: epoch() },
            Project { id: "residence".into(), label: "Résidence".into(), amount: Some(450_000.0), kind: ProjectKind::Property, notary_rate: Some(0.075), loan: Some(LoanTerms { rate: 0.0385, months: 240, payment: None, principal: Some(300_000.0) }), sale: Some(PropertyRef { profile_id: "regis".into(), property_id: "maison".into() }), month: None, shared: true, keeps_value: true, status: ProjectStatus::Active, done_at: None, modified_at: ts("2026-12-01T09:00:00Z") },
            Project { id: "montre".into(), label: "Montre".into(), amount: Some(5_000.0), kind: ProjectKind::Other, notary_rate: None, loan: None, sale: None, month: None, shared: false, keeps_value: true, status: ProjectStatus::Done, done_at: Some(day(2026, 11, 30)), modified_at: epoch() },
        ],
        project_reserve: 5_000.0,
        project_parts: vec![
            ProjectPart { project_profile_id: "eva".into(), project_id: "voiture".into(), account_id: "livret-a".into(), base_amount: 1_000.0, base_month: "2026-10".into(), monthly: 150.0, modified_at: ts("2026-11-27T10:00:00Z") },
            ProjectPart { project_profile_id: "regis".into(), project_id: "apport".into(), account_id: "pea".into(), base_amount: 2_000.0, base_month: "2026-09".into(), monthly: 0.0, modified_at: epoch() },
        ],
        watchlist: vec![
            WatchItem { ticker: "SU.PA".into(), label: "Schneider Electric".into(), added_at: day(2026, 9, 14), modified_at: ts("2026-11-27T10:00:00Z") },
            WatchItem { ticker: "TTE.PA".into(), label: "TotalEnergies".into(), added_at: day(2026, 10, 5), modified_at: epoch() },
        ],
        price_alerts: vec![
            PriceAlert { ticker: "TTE.PA".into(), direction: AlertDirection::Below, price: 55.0, modified_at: epoch() },
        ],
        imports: vec![import_record("imp-2", None), import_record("imp-1", Some(ts("2026-12-02T08:00:00.25Z")))],
    }
}

/// An import with one addition, one correction (the operation as it was) and one occurrence.
pub(crate) fn import_record(id: &str, undone_at: Option<DateTime<Utc>>) -> ImportRecord {
    ImportRecord {
        id: id.into(),
        account_id: "pea".into(),
        source: "Relevé PEA novembre.pdf".into(),
        period_from: day(2026, 11, 1),
        period_to: day(2026, 11, 30),
        key: format!("pea:2026-11-01:2026-11-30:{id}"),
        created_at: ts("2026-12-01T10:00:00.123456789Z"),
        added: vec!["op-new".into()],
        corrected: vec![Corrected {
            operation_id: "op-old".into(),
            before: super::operations::Op::Deposit { account_id: "pea".into(), date: day(2026, 11, 5), amount: 0.1 + 0.2, deductible: false },
            places: Some(vec![super::operations::EntryPlace {
                account_id: "pea".into(),
                date: day(2026, 11, 5),
                points: 1,
                rank: 0,
                prev_point: Some("op-point".into()),
                next_points: vec![super::operations::NextPoint { point: "op-close".into(), movements: 2 }],
            }]),
        }],
        confirmed: vec![ConfirmedOccurrence { plan_id: "dca".into(), date: day(2026, 11, 30) }],
        summary: "1 ajoutée, 1 corrigée, 1 échéance".into(),
        undone_at,
    }
}

/// Une variante plus courte (objectif daté, aucun bien ni ligne).
pub(crate) fn small_data() -> AppData {
    let mut d = rich_data();
    d.accounts.truncate(1);
    d.entries.retain(|e| e.account_id == "pea");
    d.properties.clear();
    d.property_updates.clear();
    d.loans.clear();
    d.loan_adjustments.clear();
    d.loan_insurance_periods.clear();
    d.plans.clear();
    d.plan_occurrences.clear();
    d.imports.clear();
    d.positions.truncate(1);
    d.project_parts.truncate(1);
    d.watchlist.truncate(1);
    d.ultimate_target = Some(UltimateTarget { amount: 50_000.0, target_date: Some(day(2030, 1, 1)) });
    d.currency = "USD".into();
    d.projection_interest_enabled = false;
    d.tombstones.clear();
    d.pace_overrides.clear();
    d.allocation_targets.truncate(1);
    d.subscriptions.truncate(1);
    d.projects.truncate(1);
    d
}

pub(crate) fn households_fixture() -> Households {
    Households {
        households: vec![
            Household {
                id: "foyer".into(),
                label: "Foyer".into(),
                parts: 2.5,
                declarants: vec![
                    Declarant { profile_id: "regis".into(), taxable_income: 52_000.0, ceiling_mode: CeilingMode::Exact, ceiling_amount: Some(4_399.0), ceiling_year: Some(2027), ..Default::default() },
                    Declarant { profile_id: "eva".into(), taxable_income: 0.0, ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() },
                    Declarant { profile_id: "ghost".into(), taxable_income: -0.0, ceiling_mode: CeilingMode::Estimated, ceiling_amount: Some(0.1 + 0.2), ..Default::default() },
                ],
                mutualize_ceilings: true,
                modified_at: ts("2026-06-22T21:44:00.123Z"),
                children: Some(1),
                status: CoupleStatus::Married,
            },
            Household { id: "a-vide".into(), label: "Vide".into(), parts: 1.0, declarants: vec![], mutualize_ceilings: false, modified_at: epoch(), ..Default::default() },
            Household {
                id: "concubins".into(),
                label: "En couple".into(),
                parts: 3.5,
                declarants: vec![
                    Declarant { profile_id: "regis".into(), taxable_income: 30_000.0, children: Some(2), ..Default::default() },
                    Declarant { profile_id: "eva".into(), taxable_income: 25_000.0, children: Some(0), ..Default::default() },
                ],
                status: CoupleStatus::Cohabiting,
                ..Default::default()
            },
        ],
        tombstones: vec![Tombstone { id: "ancien".into(), deleted_at: ts("2026-05-01T00:00:00Z") }],
    }
}

fn profile(id: &str, name: &str) -> Profile {
    Profile { id: id.into(), name: name.into(), color: format!("#{:06x}", id.len() * 1_234_567 % 0xffffff), birth_year: None }
}

/// Égalité par la sérialisation (celle du JSON et de l'export).
#[track_caller]
pub(crate) fn assert_same<T: Serialize>(left: &T, right: &T, what: &str) {
    let (l, r) = (serde_json::to_value(left).unwrap(), serde_json::to_value(right).unwrap());
    assert!(
        l == r,
        "{what} diffère :\n{}\n---\n{}",
        serde_json::to_string_pretty(&l).unwrap(),
        serde_json::to_string_pretty(&r).unwrap()
    );
}

/// Les données telles qu'un `load_data` les rend (format à jour).
fn as_loaded(mut d: AppData) -> AppData {
    migrate_schema(&mut d).unwrap();
    migrate_envelope_types(&mut d);
    d
}

fn bundle_without_date(store: &dyn Store) -> serde_json::Value {
    let mut b = serde_json::to_value(backup::export_bundle(store).unwrap()).unwrap();
    b["exported_at"] = serde_json::Value::Null;
    b
}

// ---------------------------------------------------------------------------
// Scénarios
// ---------------------------------------------------------------------------

fn fresh_store_reads_write_nothing(h: &dyn Harness) {
    let s = h.store();
    let before = h.fingerprint();
    assert!(s.profiles().unwrap().is_empty(), "aucun profil implicite");
    assert!(!s.profile_exists("regis").unwrap());
    let data = s.load_data("regis").unwrap();
    assert!(data.accounts.is_empty() && data.entries.is_empty());
    assert_eq!(data.schema_version, SCHEMA_VERSION);
    assert!(s.households().unwrap().households.is_empty());
    assert!(s.shares().unwrap().tokens.is_empty());
    assert!(s.find_share("nope", Utc::now()).unwrap().is_none());
    assert!(matches!(s.load_data("../x"), Err(StorageError::InvalidProfile(_))));
    assert!(matches!(s.profile_exists("../x"), Err(StorageError::InvalidProfile(_))));
    assert!(matches!(s.load_data("cache"), Err(StorageError::InvalidProfile(_))));
    assert_eq!(h.fingerprint(), before, "une lecture n'écrit rien");
}

fn reads_and_no_op_writes_write_nothing(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    ops::set_household(s, households_fixture().households[0].clone()).unwrap();
    let share = ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    let before = h.fingerprint();

    s.load_data("eva").unwrap();
    s.load_data("zzz").unwrap();
    s.profiles().unwrap();
    assert!(s.profile_exists("eva").unwrap());
    s.households().unwrap();
    s.shares().unwrap();
    assert_eq!(s.find_share(&share.token, Utc::now()).unwrap().map(|x| x.id), Some(share.id));
    backup::export_bundle(s).unwrap();
    assert_eq!(h.fingerprint(), before, "les lectures n'écrivent rien");

    // Écritures sans effet : id inconnu, rien de neuf, badge déjà obtenu.
    let d = day(2026, 5, 31);
    assert!(!ops::set_account_target(s, "eva", "zzz", 1.0).unwrap());
    assert!(!ops::delete_entry(s, "eva", "zzz").unwrap());
    assert!(!ops::delete_position(s, "eva", "zzz").unwrap());
    assert!(!ops::update_position(s, "eva", "zzz", 1.0, 1.0).unwrap());
    assert!(!ops::delete_account(s, "eva", "zzz").unwrap());
    assert!(!ops::delete_property(s, "eva", "zzz").unwrap());
    assert!(!ops::set_account_envelope(s, "eva", "zzz", EnvelopeType::Pea, None).unwrap());
    assert!(!ops::set_position_asset_class(s, "eva", "zzz", None).unwrap());
    assert!(!ops::set_account_asset_class(s, "eva", "zzz", None).unwrap());
    assert!(!ops::unlock_badge(s, "eva", "first_entry".into(), d).unwrap());
    let dup = NewEntry { account_id: "pea".into(), date: d, contribution: 0.0, balance: 13_000.0, deductible: false };
    assert_eq!(ops::add_entries(s, "eva", vec![dup]).unwrap().added, 0);
    assert!(!ops::remove_share(s, "zzz").unwrap());
    assert_eq!(h.fingerprint(), before, "les écritures sans effet n'écrivent rien");
}

fn rich_data_roundtrips_exactly(h: &dyn Harness) {
    let s = h.store();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    ops::replace_data(s, "bianca", small_data()).unwrap();
    assert_same(&s.load_data("eva").unwrap(), &as_loaded(rich_data()), "eva relue");
    assert_same(&s.load_data("bianca").unwrap(), &as_loaded(small_data()), "bianca relue");

    let reopened = h.reopen();
    assert_same(&reopened.load_data("eva").unwrap(), &as_loaded(rich_data()), "eva après réouverture");

    // L'ordre des tableaux est celui de l'écriture (ni tri par id ni par date).
    let eva = s.load_data("eva").unwrap();
    let ids: Vec<_> = eva.entries.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(ids, ["e3", "e1", "e2", "e0", "e-per"]);
    let history: Vec<_> = eva.positions[0].shares_history.iter().map(|x| (x.date, x.shares)).collect();
    assert_eq!(history, [(day(2026, 3, 1), 10.0), (day(2026, 1, 1), 5.0), (day(2026, 3, 1), 12.5)]);
    assert_eq!(eva.entries[3].contribution, 0.1 + 0.2, "f64 exact");
    assert_eq!(eva.modified_at, ts("2026-10-30T21:23:03.033569929Z"), "nanosecondes conservées");

    // Une réécriture partielle garde le reste à l'identique.
    ops::set_currency(s, "eva", "CHF".into()).unwrap();
    let mut expected = as_loaded(rich_data());
    let after = s.load_data("eva").unwrap();
    expected.currency = "CHF".into();
    expected.modified_at = after.modified_at;
    assert_same(&after, &expected, "eva après set_currency");

    // Un schéma ancien (0) est relu au format courant.
    let mut legacy = small_data();
    legacy.schema_version = 0;
    ops::replace_data(s, "old", legacy).unwrap();
    assert_eq!(s.load_data("old").unwrap().schema_version, SCHEMA_VERSION);
}

fn legacy_category_is_migrated_on_read(h: &dyn Harness) {
    let s = h.store();
    let mut d = small_data();
    d.accounts[0].envelope_type = EnvelopeType::Other;
    d.accounts[0].label = "Livret A".into();
    d.accounts[0].legacy_category = Some("safe".into());
    ops::replace_data(s, "eva", d).unwrap();
    for _ in 0..2 {
        let loaded = s.load_data("eva").unwrap();
        assert_eq!(loaded.accounts[0].envelope_type, EnvelopeType::LivretA);
        assert!(loaded.accounts[0].legacy_category.is_none());
    }
}

fn profiles_keep_order_and_identity(h: &dyn Harness) {
    let s = h.store();
    for (id, name) in [("regis", "Régis"), ("eva", "Eva"), ("bianca", "Bianca")] {
        ops::add_profile(s, profile(id, name)).unwrap();
    }
    let ids = |s: &dyn Store| s.profiles().unwrap().into_iter().map(|p| p.id).collect::<Vec<_>>();
    assert_eq!(ids(s), ["regis", "eva", "bianca"], "ordre d'ajout (le 1er = défaut)");
    assert!(ops::add_profile(s, profile("eva", "Eva bis")).is_err(), "id en double refusé");
    assert!(matches!(ops::add_profile(s, profile("../x", "X")), Err(StorageError::InvalidProfile(_))));

    // Listé sans données : existe, données vides.
    assert!(s.profile_exists("eva").unwrap());
    assert!(s.load_data("eva").unwrap().accounts.is_empty());

    let renamed = ops::rename_profile(s, "eva", "  Éva  ").unwrap();
    assert_eq!(renamed.name, "Éva");
    assert_eq!(ids(s), ["regis", "eva", "bianca"], "renommer ne déplace pas");
    assert_eq!(s.profiles().unwrap()[1].name, "Éva");
    assert!(matches!(ops::rename_profile(s, "zzz", "Z"), Err(StorageError::NotFound(_))));

    // Profil « dossier seul » : des données, absent de la liste.
    ops::replace_data(s, "legacy", small_data()).unwrap();
    assert!(s.profile_exists("legacy").unwrap());
    assert_eq!(ids(s), ["regis", "eva", "bianca"]);
    // Puis listé : ses données restent.
    ops::add_profile(s, profile("legacy", "Ancien")).unwrap();
    assert_eq!(ids(s), ["regis", "eva", "bianca", "legacy"]);
    assert_same(&s.load_data("legacy").unwrap(), &as_loaded(small_data()), "données du profil listé");

    // Écrire les données d'un profil listé ne change ni la liste ni son ordre.
    ops::set_currency(s, "eva", "USD".into()).unwrap();
    assert_eq!(ids(s), ["regis", "eva", "bianca", "legacy"]);
    assert_same(&h.reopen().profiles().unwrap(), &s.profiles().unwrap(), "liste après réouverture");
}

fn a_profile_dropped_from_the_list_keeps_its_data(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("bianca", "Bianca")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    let share = ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    write_with(s, |uow| {
        uow.put_profiles(vec![profile("regis", "Régis")]);
        Ok(())
    })
    .unwrap();
    let ids = |s: &dyn Store| s.profiles().unwrap().into_iter().map(|p| p.id).collect::<Vec<_>>();
    assert_eq!(ids(s), ["regis"]);
    assert!(s.profile_exists("eva").unwrap(), "dossier seul : existe toujours");
    assert!(!s.profile_exists("bianca").unwrap(), "ni listé ni données");
    assert_same(&s.load_data("eva").unwrap(), &as_loaded(rich_data()), "données gardées");
    assert!(s.find_share(&share.token, Utc::now()).unwrap().is_some(), "son lien de partage aussi");
    // De nouveau listé, en fin de liste, avec ses données.
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    assert_eq!(ids(s), ["regis", "eva"]);
    assert_same(&s.load_data("eva").unwrap(), &as_loaded(rich_data()), "données après retour");
}

fn deleted_profile_goes_to_trash_with_its_data(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("bianca", "Bianca")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    let stored = s.load_data("eva").unwrap();

    let rel = ops::delete_profile(s, "eva").unwrap();
    assert!(rel.starts_with("_trash/") && rel.ends_with("-eva"), "{rel}");
    let slot = s.data_dir().join(&rel);
    let card: Profile = serde_json::from_str(&std::fs::read_to_string(slot.join("profile.json")).unwrap()).unwrap();
    assert_same(&card, &profile("eva", "Eva"), "fiche en corbeille");
    let trashed: AppData = serde_json::from_str(&std::fs::read_to_string(slot.join("data.json")).unwrap()).unwrap();
    assert_same(&as_loaded(trashed), &stored, "données en corbeille");

    assert!(!s.profile_exists("eva").unwrap());
    assert!(s.load_data("eva").unwrap().accounts.is_empty(), "plus de données");
    let ids: Vec<_> = s.profiles().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["regis", "bianca"]);

    // Profil listé sans données : la corbeille garde sa fiche.
    let rel = ops::delete_profile(s, "bianca").unwrap();
    let slot = s.data_dir().join(&rel);
    assert!(slot.join("profile.json").exists());
    assert!(!slot.join("data.json").exists());

    // Le dernier profil reste, et rien n'est écrit.
    let before = h.fingerprint();
    assert!(matches!(ops::delete_profile(s, "regis"), Err(StorageError::Conflict(_))));
    assert!(matches!(ops::delete_profile(s, "eva"), Err(StorageError::NotFound(_))));
    assert_eq!(h.fingerprint(), before);

    // Un nouveau profil du même id repart de zéro.
    ops::add_profile(s, profile("eva", "Eva 2")).unwrap();
    assert!(s.load_data("eva").unwrap().accounts.is_empty());
}

fn failed_write_changes_nothing(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    let before = h.fingerprint();
    let err = write_with(s, |uow| {
        uow.data_mut("eva")?.currency = "USD".into();
        uow.put_data("bianca", small_data());
        uow.households_mut()?.households.push(households_fixture().households[1].clone());
        uow.shares_mut()?.tokens.clear();
        uow.trash_profile("eva", Some(profile("eva", "Eva")));
        uow.profiles_mut()?.retain(|p| p.id != "eva");
        Err::<(), _>(StorageError::Invalid("abandon".into()))
    });
    assert!(matches!(err, Err(StorageError::Invalid(_))));
    assert_eq!(h.fingerprint(), before, "rien n'est appliqué");
    assert!(!s.data_dir().join("_trash").exists(), "pas de corbeille");
}

fn concurrent_writes_lose_nothing(h: &dyn Harness) {
    let store = h.shared();
    let account = ops::add_account(&*store, "regis", "Livret A".into(), EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();
    let writers: Vec<_> = (0..50)
        .map(|i| {
            let (store, account_id) = (store.clone(), account.id.clone());
            std::thread::spawn(move || {
                ops::add_entry(&*store, "regis", account_id, day(2026, 1, 1), 1.0, 1000.0 + i as f64, false).unwrap();
            })
        })
        .collect();
    // Des lectures pendant les écritures : toujours un état validé et cohérent.
    let readers: Vec<_> = (0..4)
        .map(|_| {
            let store = store.clone();
            std::thread::spawn(move || {
                let mut last = 0;
                for _ in 0..25 {
                    let data = store.load_data("regis").unwrap();
                    assert_eq!(data.accounts.len(), 1);
                    let n = data.entries.len();
                    assert!(n >= last && n <= 50, "{last} puis {n} saisies");
                    let td = data.accounts[0].total_deposits;
                    assert_eq!(td, None, "total versé non saisi : jamais inventé");
                    last = n;
                }
            })
        })
        .collect();
    for t in writers.into_iter().chain(readers) {
        t.join().unwrap();
    }
    let data = store.load_data("regis").unwrap();
    assert_eq!(data.entries.len(), 50);
    let mut balances: Vec<i64> = data.entries.iter().map(|e| e.balance as i64).collect();
    balances.sort();
    assert_eq!(balances, (1000..1050).collect::<Vec<_>>());
}

/// Un état complet : trois profils (un sans données), des foyers.
fn populate(s: &dyn Store) {
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    ops::add_profile(s, profile("bianca", "Bianca")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    ops::replace_data(s, "regis", small_data()).unwrap();
    write_with(s, |uow| {
        uow.put_households(households_fixture());
        Ok(())
    })
    .unwrap();
}

fn export_then_import_is_identical(h: &dyn Harness) {
    populate(h.store());
    let exported = backup::export_bundle(h.store()).unwrap();
    let first = bundle_without_date(h.store());

    let other = h.sibling("import-target");
    backup::import_bundle(other.store(), exported.clone()).unwrap();
    assert_eq!(bundle_without_date(other.store()), first, "export → import → export identique");
    for p in ["eva", "regis", "bianca"] {
        assert_same(&other.store().load_data(p).unwrap(), &h.store().load_data(p).unwrap(), p);
    }
    assert_same(&other.store().households().unwrap(), &households_fixture(), "foyers");

    // Le fichier d'export lui-même (sérialisé puis relu) donne le même état.
    let bytes = serde_json::to_vec_pretty(&exported).unwrap();
    let third = h.sibling("import-bytes");
    backup::import_bundle(third.store(), backup::parse_bundle(&bytes).unwrap()).unwrap();
    assert_eq!(bundle_without_date(third.store()), first);
}

fn restore_trashes_absent_profiles_and_keeps_shares(h: &dyn Harness) {
    let s = h.store();
    populate(s);
    let kept = ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    let foyer = ops::add_share(s, "Foyer".into(), None, ShareTarget::Household("foyer".into()), ShareKind::Read).unwrap();

    // La sauvegarde ne connaît que eva (données modifiées) et un nouveau profil.
    let mut bundle = backup::export_bundle(s).unwrap();
    bundle.profiles = vec![profile("eva", "Eva"), profile("zoe", "Zoé")];
    bundle.data.retain(|k, _| k == "eva");
    bundle.data.get_mut("eva").unwrap().currency = "GBP".into();
    bundle.data.insert("zoe".into(), small_data());
    bundle.households = Households::default();
    let report = backup::import_bundle(s, bundle).unwrap();

    assert_eq!(report.profiles, 2);
    let backup_dir = s.data_dir().join(&report.backup);
    assert!(report.backup.starts_with("_backups/"), "{}", report.backup);
    assert!(std::fs::read_dir(&backup_dir).unwrap().next().is_some(), "copie de l'état précédent");
    let ids: Vec<_> = s.profiles().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["eva", "zoe"]);
    assert_eq!(s.load_data("eva").unwrap().currency, "GBP");
    assert_same(&s.load_data("zoe").unwrap(), &as_loaded(small_data()), "zoe");
    assert!(!s.profile_exists("regis").unwrap(), "absent de la sauvegarde → corbeille");
    assert!(s.households().unwrap().households.is_empty());
    let trashed: Vec<_> = std::fs::read_dir(s.data_dir().join("_trash"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert!(trashed.iter().any(|n| n.ends_with("-regis")), "{trashed:?}");
    let regis = trashed.iter().find(|n| n.ends_with("-regis")).unwrap();
    let data: AppData =
        serde_json::from_str(&std::fs::read_to_string(s.data_dir().join("_trash").join(regis).join("data.json")).unwrap())
            .unwrap();
    assert_same(&as_loaded(data), &as_loaded(small_data()), "regis en corbeille");

    // Les liens de partage ne font pas partie de la sauvegarde : ceux des
    // profils restaurés (et des foyers) restent.
    let now = Utc::now();
    assert_eq!(s.find_share(&kept.token, now).unwrap().map(|x| x.id), Some(kept.id));
    assert_eq!(s.find_share(&foyer.token, now).unwrap().map(|x| x.id), Some(foyer.id));
}

fn add_position_refuses_an_unknown_account(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::replace_data(s, "eva", rich_data()).unwrap();
    let before = h.fingerprint();
    let err = ops::add_position(s, "eva", "absent".into(), "X".into(), "X".into(), 1.0, 1.0).unwrap_err();
    assert!(matches!(&err, StorageError::Invalid(m) if m == "Compte inconnu : « absent »"), "{err}");
    assert_eq!(h.fingerprint(), before, "rien n'est écrit");
}

fn too_new_data_is_refused(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::replace_data(s, "eva", small_data()).unwrap();
    h.make_too_new("eva");
    let refused = |r: Result<_, StorageError>| matches!(r, Err(StorageError::TooNew { .. }));
    assert!(refused(s.load_data("eva").map(|_| ())));
    let before = h.fingerprint();
    assert!(refused(ops::set_currency(s, "eva", "USD".into())), "écriture refusée");
    assert!(refused(backup::export_bundle(s).map(|_| ())));
    assert_eq!(h.fingerprint(), before, "rien n'est réécrit");

    let mut newer = small_data();
    newer.schema_version = SCHEMA_VERSION + 1;
    assert!(refused(ops::replace_data(s, "bianca", newer)));
    assert!(!s.profile_exists("bianca").unwrap(), "rien n'est créé");
    assert_eq!(h.fingerprint(), before);
}

fn config_is_created_once(h: &dyn Harness) {
    let (first, created) = h.store().config_or_init().unwrap();
    assert!(created, "1er démarrage : code d'accès généré");
    assert_eq!(first.web_token.len(), 32);
    assert_eq!(first.port, 3001);
    let (again, created_again) = h.store().config_or_init().unwrap();
    assert!(!created_again);
    assert_eq!(again.web_token, first.web_token);
    let (reopened, created_reopened) = h.reopen().config_or_init().unwrap();
    assert!(!created_reopened);
    assert_eq!(reopened.web_token, first.web_token);
}

fn ticker_zones_persist(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    let zone = |zone: &str, weight: f64| ZoneWeight { zone: zone.into(), weight };
    let world = vec![zone("Amérique du Nord", 0.7), zone("Europe", 0.3)];
    ops::set_ticker_zones(s, "eva", "CW8.PA", world.clone()).unwrap();
    ops::set_ticker_zones(s, "eva", "AI.PA", vec![zone("Europe", 1.0)]).unwrap();
    let loaded = s.load_data("eva").unwrap().ticker_zones;
    assert_same(&loaded["CW8.PA"], &world, "parts dans l'ordre saisi");
    assert_eq!(loaded.len(), 2);

    // Remplacer un ticker ne touche pas les autres ; une liste vide l'efface.
    ops::set_ticker_zones(s, "eva", "CW8.PA", vec![zone("Europe", 1.0)]).unwrap();
    ops::set_ticker_zones(s, "eva", "AI.PA", vec![]).unwrap();
    let loaded = h.reopen().load_data("eva").unwrap().ticker_zones;
    assert_same(&loaded["CW8.PA"], &vec![zone("Europe", 1.0)], "remplacé");
    assert!(!loaded.contains_key("AI.PA"), "effacé : retour à la table par défaut");

    // Refus : rien n'est écrit.
    let before = h.fingerprint();
    for bad in [
        ("", vec![zone("Europe", 1.0)]),
        ("CW8.PA", vec![zone("", 1.0)]),
        ("CW8.PA", vec![zone("Europe", f64::NAN)]),
        ("CW8.PA", vec![zone("Europe", -0.1)]),
        ("CW8.PA", vec![zone("Europe", 1.5)]),
    ] {
        let err = ops::set_ticker_zones(s, "eva", bad.0, bad.1).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
    }
    assert_eq!(h.fingerprint(), before, "refus sans écriture");
}

/// Lot F : le taux du fonds euros d'un compte et les cours saisis d'une ligne
/// sans cotation font l'aller-retour, s'annulent avec leur relevé, et un taux
/// hors bornes ou sur un livret est refusé sans rien écrire.
fn euro_fund_rate_and_typed_prices_persist(h: &dyn Harness) {
    use super::operations::{apply_batch, delete_operation, Batch, Op, ReleveLine};
    let s = h.store();
    // La ligne naît aujourd'hui (son historique de parts aussi) : relevé du jour.
    let today = chrono::Local::now().date_naive();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    let av = ops::add_account(s, "eva", "AV".into(), EnvelopeType::AssuranceVie, 1000.0, 0.0, None, None).unwrap();
    let livret = ops::add_account(s, "eva", "Livret A".into(), EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();
    assert!(ops::set_account_euro_rate(s, "eva", &av.id, Some(0.025)).unwrap());
    let uc = ops::add_position(s, "eva", av.id.clone(), "FR0010148981".into(), "Carmignac Investissement".into(), 4.0, 280.0).unwrap();

    let before = h.fingerprint();
    assert!(ops::set_account_euro_rate(s, "eva", &av.id, Some(2.5)).is_err(), "2,5 se lit 250 %");
    assert!(ops::set_account_euro_rate(s, "eva", &livret.id, Some(0.02)).is_err(), "pas de fonds euros sur un livret");
    assert!(!ops::set_account_euro_rate(s, "eva", "zzz", None).unwrap());
    assert_eq!(h.fingerprint(), before, "refus : aucune écriture");

    let releve = |price: f64| Batch {
        ops: vec![Op::Releve {
            account_id: av.id.clone(), date: today, balance: 1000.0, contribution: 0.0, deductible: false,
            positions: vec![ReleveLine { position_id: uc.id.clone(), shares: 4.0, avg_cost: None, price: Some(price) }],
        }],
        replaces: vec![], expected_cash: None,
    };
    let first = apply_batch(s, "eva", releve(312.5), today).unwrap();
    let loaded = h.reopen().load_data("eva").unwrap();
    assert_eq!(loaded.accounts.iter().find(|a| a.id == av.id).unwrap().euro_fund_rate, Some(0.025));
    assert_eq!(loaded.manual_quotes["FR0010148981"][&today], 312.5);

    // Un second relevé le même jour remplace le cours ; l'annuler rend le premier.
    let second = apply_batch(s, "eva", releve(315.0), today).unwrap();
    assert_eq!(s.load_data("eva").unwrap().manual_quotes["FR0010148981"][&today], 315.0);
    delete_operation(s, "eva", &second[0].id).unwrap();
    assert_eq!(h.reopen().load_data("eva").unwrap().manual_quotes["FR0010148981"][&today], 312.5);
    delete_operation(s, "eva", &first[0].id).unwrap();
    assert!(h.reopen().load_data("eva").unwrap().manual_quotes.is_empty(), "plus de cours saisi");

    assert!(ops::set_account_euro_rate(s, "eva", &av.id, None).unwrap());
    assert_eq!(h.reopen().load_data("eva").unwrap().accounts.iter().find(|a| a.id == av.id).unwrap().euro_fund_rate, None);
}

/// v13 : un compte sert aux projets, non, ou selon son type (None) ; un compte inconnu n'écrit rien.
fn account_for_projects_persists(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    let per = ops::add_account(s, "eva", "PER".into(), EnvelopeType::Per, 0.0, 0.0, None, None).unwrap();
    assert_eq!(per.for_projects, None);
    let read = || h.reopen().load_data("eva").unwrap().accounts[0].for_projects;
    assert!(ops::set_account_for_projects(s, "eva", &per.id, Some(true)).unwrap());
    assert_eq!(read(), Some(true));
    assert!(ops::set_account_for_projects(s, "eva", &per.id, Some(false)).unwrap());
    assert_eq!(read(), Some(false));
    let before = h.fingerprint();
    assert!(!ops::set_account_for_projects(s, "eva", "zzz", Some(true)).unwrap());
    assert_eq!(h.fingerprint(), before, "compte inconnu : aucune écriture");
    assert!(ops::set_account_for_projects(s, "eva", &per.id, None).unwrap());
    assert_eq!(read(), None);
}

fn seen_insights_persist(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    let keys = |ks: &[&str]| ks.iter().map(|k| k.to_string()).collect::<Vec<_>>();
    let seen = ops::mark_insights(s, "eva", keys(&["pace:pea", "plafond:livret-a"]), vec![], day(2026, 11, 2)).unwrap();
    assert_eq!(seen.get("pace:pea").map(String::as_str), Some("2026-11-02"));
    assert_eq!(seen, s.load_data("eva").unwrap().seen_insights, "rendu = stocké");

    // Revue plus tard : la première date reste, et rien n'est réécrit.
    let before = h.fingerprint();
    let again = ops::mark_insights(s, "eva", keys(&["pace:pea"]), vec![], day(2026, 11, 20)).unwrap();
    assert_eq!(again, seen);
    assert_eq!(h.fingerprint(), before, "déjà vue : aucune écriture");

    // Retirer, ajouter, et une clé à la fois retirée et ajoutée : en une écriture.
    let seen = ops::mark_insights(
        s,
        "eva",
        keys(&["échéance:prêt", "plafond:livret-a"]),
        keys(&["pace:pea", "plafond:livret-a", "inconnue"]),
        day(2026, 11, 24),
    )
    .unwrap();
    let loaded = h.reopen().load_data("eva").unwrap().seen_insights;
    assert_eq!(loaded, seen);
    assert_eq!(
        loaded.into_iter().collect::<Vec<_>>(),
        [("plafond:livret-a".to_string(), "2026-11-24".to_string()), ("échéance:prêt".to_string(), "2026-11-24".to_string())],
    );

    // Refus : rien n'est écrit.
    let before = h.fingerprint();
    let too_many: Vec<String> = (0..201).map(|i| format!("k{i}")).collect();
    for (add, remove) in [
        (keys(&[""]), vec![]),
        (vec!["x".repeat(201)], vec![]),
        (keys(&["a\nb"]), vec![]),
        (vec![], keys(&["tab\there"])),
        (too_many.clone(), vec![]),
        (vec![], too_many),
    ] {
        let err = ops::mark_insights(s, "eva", add, remove, day(2026, 11, 24)).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
    }
    assert_eq!(h.fingerprint(), before, "refus sans écriture");
    // Aux bornes : 200 clés de 200 octets passent.
    let max: Vec<String> = (0..200).map(|i| format!("{i:0>200}")).collect();
    assert_eq!(ops::mark_insights(s, "eva", max, vec![], day(2026, 11, 24)).unwrap().len(), 202);
}

/// Lot A : compte hors de France, année du plafond PER, année de naissance.
fn lot_a_fields_persist(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();

    // Année de naissance : posée, gardée par un renommage, relue après redémarrage, effacée.
    assert_eq!(ops::set_profile_birth_year(s, "eva", Some(1956)).unwrap().birth_year, Some(1956));
    ops::rename_profile(s, "eva", "Éva").unwrap();
    let years = |s: &dyn Store| s.profiles().unwrap().into_iter().map(|p| (p.id, p.birth_year)).collect::<Vec<_>>();
    assert_eq!(years(&*h.reopen()), [("eva".to_string(), Some(1956)), ("regis".to_string(), None)]);
    let before = h.fingerprint();
    for bad in [1899, 3000] {
        assert!(matches!(ops::set_profile_birth_year(s, "eva", Some(bad)), Err(StorageError::Invalid(_))));
    }
    assert!(matches!(ops::set_profile_birth_year(s, "zoe", Some(1980)), Err(StorageError::NotFound(_))));
    assert_eq!(h.fingerprint(), before, "refus sans écriture");
    ops::set_profile_birth_year(s, "eva", None).unwrap();
    assert_eq!(years(&*h.reopen())[0], ("eva".to_string(), None));

    // Hors de France : posé par la modification du compte ; absent, inchangé.
    let cto = ops::add_account(s, "eva", "CTO".into(), EnvelopeType::Cto, 0.0, 0.0, None, None).unwrap();
    assert!(!cto.abroad);
    let update = |abroad: Option<bool>| {
        ops::update_account(s, "eva", &cto.id, "CTO".into(), EnvelopeType::Cto, None, 0.0, None, abroad).unwrap()
    };
    update(Some(true));
    assert!(h.reopen().load_data("eva").unwrap().accounts[0].abroad);
    update(None);
    assert!(h.reopen().load_data("eva").unwrap().accounts[0].abroad, "client d'avant : inchangé");
    update(Some(false));
    assert!(!h.reopen().load_data("eva").unwrap().accounts[0].abroad);

    // Année du plafond PER, avec le montant.
    let mut hh = households_fixture().households[0].clone();
    hh.declarants[1].ceiling_mode = CeilingMode::Exact;
    hh.declarants[1].ceiling_amount = Some(5_000.0);
    hh.declarants[1].ceiling_year = Some(2026);
    ops::set_household(s, hh.clone()).unwrap();
    let loaded = h.reopen().households().unwrap().households;
    let years: Vec<_> = loaded[0].declarants.iter().map(|d| d.ceiling_year).collect();
    assert_eq!(years, [Some(2027), Some(2026), None]);

    // Moins-values en report de l'avis d'impôt, avec leur année.
    hh.declarants[0].loss_carry = Some(1_250.5);
    hh.declarants[0].loss_carry_year = Some(2026);
    ops::set_household(s, hh).unwrap();
    let loaded = h.reopen().households().unwrap().households;
    let carry: Vec<_> = loaded[0].declarants.iter().map(|d| (d.loss_carry, d.loss_carry_year)).collect();
    assert_eq!(carry, [(Some(1_250.5), Some(2026)), (None, None), (None, None)]);
}

fn households_and_shares_persist(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    let fixture = households_fixture();
    for hh in &fixture.households {
        ops::set_household(s, hh.clone()).unwrap();
    }
    let loaded = s.households().unwrap();
    assert_eq!(loaded.households.len(), 3);
    assert_same(&loaded.households[0].declarants, &fixture.households[0].declarants, "déclarants");
    let children: Vec<_> = loaded.households.iter().map(|h| h.children).collect();
    assert_eq!(children, [Some(1), None, None], "enfants à charge relus");
    // Couple en couple : son statut et les enfants rattachés à chacun.
    let statuses: Vec<_> = loaded.households.iter().map(|h| h.status).collect();
    assert_eq!(statuses, [CoupleStatus::Married, CoupleStatus::Married, CoupleStatus::Cohabiting]);
    assert_same(&loaded.households[2].declarants, &fixture.households[2].declarants, "déclarants en couple");
    // Mise à jour en place (ordre gardé), puis suppression.
    let mut changed = fixture.households[0].clone();
    changed.parts = 3.0;
    changed.declarants.pop();
    ops::set_household(s, changed).unwrap();
    let loaded = s.households().unwrap();
    assert_eq!((loaded.households[0].id.as_str(), loaded.households[0].parts), ("foyer", 3.0));
    assert_eq!(loaded.households[0].declarants.len(), 2);
    ops::delete_household(s, "a-vide").unwrap();
    assert_eq!(s.households().unwrap().households.len(), 2);

    let now = Utc::now();
    let eva = ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    let foyer = ops::add_share(s, "Foyer".into(), Some(now + chrono::Duration::days(1)), ShareTarget::Household("foyer".into()), ShareKind::Read)
        .unwrap();
    let expired = ops::add_share(s, "Vieux".into(), Some(now - chrono::Duration::seconds(1)), ShareTarget::Profile("regis".into()), ShareKind::Read)
        .unwrap();
    // Lien d'avant le périmètre (ni profil ni foyer), et lien vers un foyer disparu.
    let legacy = ShareToken {
        id: "legacy".into(),
        token: "legacy-token".into(),
        label: "Ancien".into(),
        created_at: ts("2026-01-01T00:00:00Z"),
        expires_at: None,
        profile_id: None,
        household_id: None,
        kind: Default::default(),
    };
    let orphan_household = ShareToken { id: "gone".into(), token: "gone-token".into(), household_id: Some("gone".into()), ..legacy.clone() };
    write_with(s, |uow| {
        let tokens = &mut uow.shares_mut()?.tokens;
        tokens.push(legacy.clone());
        tokens.push(orphan_household.clone());
        Ok(())
    })
    .unwrap();

    // Écrire les données ou la liste des profils ne touche pas aux partages.
    ops::set_currency(s, "eva", "USD".into()).unwrap();
    ops::rename_profile(s, "eva", "Éva").unwrap();
    ops::add_profile(s, profile("bianca", "Bianca")).unwrap();

    let all = s.shares().unwrap();
    let ids: Vec<_> = all.tokens.iter().map(|x| x.id.as_str()).collect();
    assert_eq!(ids, [eva.id.as_str(), foyer.id.as_str(), expired.id.as_str(), "legacy", "gone"]);
    assert_same(&all.tokens[0], &eva, "partage profil");
    assert_same(&all.tokens[1], &foyer, "partage foyer");
    assert_same(&all.tokens[3], &legacy, "partage ancien");
    assert_eq!(s.find_share(&eva.token, now).unwrap().map(|x| x.id), Some(eva.id.clone()));
    assert_eq!(s.find_share(&foyer.token, now).unwrap().map(|x| x.id), Some(foyer.id.clone()));
    assert!(s.find_share(&expired.token, now).unwrap().is_none(), "expiré");
    assert!(s.find_share(&foyer.token, now + chrono::Duration::days(2)).unwrap().is_none(), "expiré plus tard");
    assert!(s.find_share("legacy-token", now).unwrap().is_some());

    assert!(ops::remove_share(s, &foyer.id).unwrap());
    let ids: Vec<_> = s.shares().unwrap().tokens.into_iter().map(|x| x.id).collect();
    assert_eq!(ids, [eva.id, expired.id, "legacy".to_string(), "gone".to_string()]);
}

/// v14 : an import (added, corrected, confirmed, undone or not) is read back
/// identically, in order, and goes with its profile.
fn imports_round_trip(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    ops::add_profile(s, profile("bianca", "Bianca")).unwrap();
    let mut d = small_data();
    d.imports = vec![import_record("b", None), import_record("a", Some(ts("2026-12-02T08:00:00Z")))];
    ops::replace_data(s, "eva", d.clone()).unwrap();
    let back = s.load_data("eva").unwrap();
    assert_eq!(back.imports, d.imports, "same records, same order");
    assert_same(&h.reopen().load_data("eva").unwrap().imports, &d.imports, "after reopening");
    ops::replace_data(s, "bianca", small_data()).unwrap();
    assert!(s.load_data("bianca").unwrap().imports.is_empty());
    ops::delete_profile(s, "eva").unwrap();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    assert!(s.load_data("eva").unwrap().imports.is_empty(), "nothing left of a deleted profile");
}

/// v14 : an agent token keeps its kind; a read token stays `read`.
fn agent_share_kind_round_trips(h: &dyn Harness) {
    let s = h.store();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    let read = ops::add_share(s, "Lien".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    assert_eq!(read.kind, ShareKind::Read);
    write_with(s, |uow| {
        let tokens = &mut uow.shares_mut()?.tokens;
        let mut agent = tokens[0].clone();
        agent.id = "agent".into();
        agent.token = "agent-token".into();
        agent.kind = ShareKind::Agent;
        tokens.push(agent);
        Ok(())
    })
    .unwrap();
    let kinds: Vec<_> = h.reopen().shares().unwrap().tokens.iter().map(|t| t.kind).collect();
    assert_eq!(kinds, [ShareKind::Read, ShareKind::Agent]);
    assert_eq!(s.find_share("agent-token", Utc::now()).unwrap().unwrap().kind, ShareKind::Agent);
}

// ---------------------------------------------------------------------------
// Parité JSON ↔ SQLite sur un même parcours d'écritures métier
// ---------------------------------------------------------------------------

/// Remplace identifiants générés (UUID, même inclus dans une clé comme
/// `2026-04_<compte>`) et horodatages par des marqueurs : deux backends qui
/// ont reçu les mêmes écritures doivent alors coïncider.
#[cfg(feature = "sqlite")]
fn masked(value: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    fn is_uuid(s: &[u8]) -> bool {
        s.len() == 36
            && s.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_hexdigit() })
    }
    fn mask_str(s: String) -> String {
        if s.len() == 32 && s.bytes().all(|c| c.is_ascii_hexdigit()) {
            return "<id>".into();
        }
        if s.len() > 19 && s.parse::<DateTime<Utc>>().is_ok() {
            return "<horodatage>".into();
        }
        let bytes = s.as_bytes();
        let (mut out, mut i) = (String::new(), 0);
        while i < bytes.len() {
            if i + 36 <= bytes.len() && is_uuid(&bytes[i..i + 36]) {
                out.push_str("<id>");
                i += 36;
            } else {
                let c = s[i..].chars().next().unwrap();
                out.push(c);
                i += c.len_utf8();
            }
        }
        out
    }
    match value {
        Value::String(s) => Value::String(mask_str(s)),
        Value::Array(items) => Value::Array(items.into_iter().map(masked).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (mask_str(k), masked(v))).collect()),
        other => other,
    }
}

/// Les liens de partage qui ouvrent encore un profil existant (ou tous les
/// profils, ou un foyer). Seul écart voulu entre les backends (plan §2,
/// `shares.profile_id` en cascade) : SQLite efface les liens d'un profil
/// supprimé, le JSON les garde dans `shares.json`, inutilisables.
#[cfg(feature = "sqlite")]
fn live_shares(s: &dyn Store) -> Vec<ShareToken> {
    s.shares()
        .unwrap()
        .tokens
        .into_iter()
        .filter(|t| t.profile_id.as_deref().is_none_or(|p| s.profile_exists(p).unwrap()))
        .collect()
}

/// L'état complet d'un store, masqué : profils, données de chacun (profils
/// « dossier seul » compris), foyers, partages.
#[cfg(feature = "sqlite")]
fn masked_state(s: &dyn Store, ids: &[&str]) -> serde_json::Value {
    let data: serde_json::Map<String, serde_json::Value> = ids
        .iter()
        .map(|id| (id.to_string(), serde_json::to_value(s.load_data(id).unwrap()).unwrap()))
        .collect();
    masked(serde_json::json!({
        "profiles": s.profiles().unwrap(),
        "exists": ids.iter().map(|id| s.profile_exists(id).unwrap()).collect::<Vec<_>>(),
        "data": data,
        "households": s.households().unwrap(),
        "shares": live_shares(s),
    }))
}

/// Le parcours : chaque écriture métier au moins une fois. Rend ce que
/// chaque appel a renvoyé (masqué ensuite).
#[cfg(feature = "sqlite")]
fn journey(s: &dyn Store, mut check: impl FnMut(&str)) -> Vec<serde_json::Value> {
    use serde_json::json;
    let d = day(2026, 5, 31);
    let mut out = Vec::new();
    let mut step = |name: &str, v: serde_json::Value, check: &mut dyn FnMut(&str)| {
        out.push(json!({ name: v }));
        check(name);
    };
    ops::add_profile(s, profile("regis", "Régis")).unwrap();
    ops::add_profile(s, profile("eva", "Eva")).unwrap();
    step("profils", json!(null), &mut check);
    let pea = ops::add_account(s, "regis", "PEA".into(), EnvelopeType::Pea, 1000.0, 5000.0, Some(day(2019, 3, 31)), Some(900.0)).unwrap();
    let livret = ops::add_account(s, "regis", "Livret A".into(), EnvelopeType::LivretA, 0.0, 22_950.0, None, None).unwrap();
    let per = ops::add_account(s, "eva", "PER".into(), EnvelopeType::Per, 100.0, 0.0, None, Some(100.0)).unwrap();
    step("comptes", json!([pea, livret, per]), &mut check);
    let e1 = ops::add_entry(s, "regis", pea.id.clone(), d, 100.0, 1200.0, false).unwrap();
    let e2 = ops::add_entry(s, "regis", pea.id.clone(), d, -50.0, 1150.0, true).unwrap();
    let orphan = ops::add_entry(s, "regis", "inconnu".into(), d, 1.0, 1.0, false).map_err(|e| e.to_string());
    step("saisies", json!([e1, e2, orphan]), &mut check);
    let batch = vec![
        NewEntry { account_id: livret.id.clone(), date: day(2026, 1, 31), contribution: 100.0, balance: 100.0, deductible: false },
        NewEntry { account_id: livret.id.clone(), date: day(2026, 2, 28), contribution: 100.0, balance: 200.0, deductible: false },
        NewEntry { account_id: livret.id.clone(), date: day(2026, 1, 31), contribution: 100.0, balance: 100.0, deductible: false },
    ];
    step("import", json!(ops::add_entries(s, "regis", batch).unwrap()), &mut check);
    step("suppression saisie", json!(ops::delete_entry(s, "regis", &e1.id).unwrap()), &mut check);
    step("cible", json!(ops::set_account_target(s, "regis", &pea.id, 6000.0).unwrap()), &mut check);
    ops::set_yearly_targets(s, "regis", 2026, &[(pea.id.clone(), 7000.0)]).unwrap();
    step("cibles annuelles", json!(null), &mut check);
    step("enveloppe", json!(ops::set_account_envelope(s, "regis", &livret.id, EnvelopeType::Ldds, Some(d)).unwrap()), &mut check);
    step(
        "compte modifié",
        json!(ops::update_account(s, "regis", &pea.id, "PEA Bourso".into(), EnvelopeType::Pea, None, 1000.0, Some(1000.0), Some(true)).unwrap()),
        &mut check,
    );
    let cw8 = ops::add_position(s, "regis", pea.id.clone(), "CW8.PA".into(), "World".into(), 10.0, 400.0).unwrap();
    let ai = ops::add_position(s, "regis", pea.id.clone(), "AI.PA".into(), "Air Liquide".into(), 3.0, 150.0).unwrap();
    step("lignes", json!([cw8, ai]), &mut check);
    step("ligne modifiée", json!(ops::update_position(s, "regis", &cw8.id, 12.0, 410.0).unwrap()), &mut check);
    step("classe ligne", json!(ops::set_position_asset_class(s, "regis", &cw8.id, Some(AssetClass::Bonds)).unwrap()), &mut check);
    step("classe compte", json!(ops::set_account_asset_class(s, "regis", &livret.id, Some(AssetClass::Cash)).unwrap()), &mut check);
    step("historique semé", json!(ops::seed_shares_history(s, "regis").unwrap()), &mut check);
    let snaps: HashMap<String, f64> = [(format!("2026-04_{}", pea.id), 1234.5), ("2026-04_gone".to_string(), 1.0)].into_iter().collect();
    ops::insert_portfolio_snapshots(s, "regis", snaps).unwrap();
    step("instantanés", json!(null), &mut check);
    let maison = ops::add_property(s, "regis", "Maison".into(), 300_000.0, 0.5).unwrap();
    let garage = ops::add_property(s, "regis", "Garage".into(), 20_000.0, 1.0).unwrap();
    let u = ops::add_property_update(s, "regis", maison.id.clone(), d, 310_000.0, Some(180_000.0)).unwrap();
    let ug = ops::add_property_update(s, "regis", garage.id.clone(), d, 21_000.0, Some(0.0)).unwrap();
    step("biens", json!([maison, garage, u, ug]), &mut check);
    {
        use super::loan_ops::*;
        use crate::loans::{DeferralKind, InsuranceMode, LoanKind};
        let fields = |principal: f64| LoanFields {
            label: "Prêt".into(),
            kind: LoanKind::Amortissable,
            principal,
            annual_rate: 0.035,
            duration_months: 300,
            start_date: day(2024, 1, 10),
            first_payment_date: day(2024, 1, 31),
            deferral_months: 0,
            deferral_kind: DeferralKind::Partiel,
        };
        let insurance = |label: &str| InsuranceFields {
            start_date: day(2024, 1, 10),
            label: label.into(),
            mode: InsuranceMode::Fixed,
            monthly: Some(30.0),
            annual_rate: None,
        };
        let on = |profile: &str, property: &str| LoanTarget { profile_id: profile.into(), property_id: property.into() };
        let pret = add_loan(s, "regis", NewLoan { loan: fields(200_000.0), targets: vec![on("regis", &maison.id)], insurance: vec![insurance("Banque")] })
            .unwrap();
        let pret_garage = add_loan(s, "regis", NewLoan { loan: fields(10_000.0), targets: vec![on("regis", &garage.id)], insurance: vec![] }).unwrap();
        let adj = add_loan_adjustment(s, "regis", NewAdjustment { loan_id: pret.id.clone(), date: d, outstanding: 150_000.0 }, d).unwrap();
        let ins = add_loan_insurance(s, "regis", NewInsurance { loan_id: pret.id.clone(), period: insurance("Délégation") }).unwrap();
        let ins2 = update_loan_insurance(s, "regis", &ins.id, insurance("Délégation Lemoine")).unwrap();
        let edited = update_loan(s, "regis", &pret.id, LoanEdit { loan: fields(210_000.0) }).unwrap();
        let without_crd = ops::add_property_update(s, "regis", maison.id.clone(), d, 311_000.0, Some(1.0)).unwrap();
        step("prêts", json!([pret, pret_garage, adj, ins, ins2, edited, without_crd]), &mut check);
        delete_loan_adjustment(s, "regis", &adj.id).unwrap();
        delete_loan_insurance(s, "regis", &ins.id).unwrap();
        step("correction et assurance retirées", json!(null), &mut check);
        let eva_maison = ops::add_property(s, "eva", "Maison".into(), 300_000.0, 0.5).unwrap();
        let common = add_loan(
            s,
            "eva",
            NewLoan { loan: fields(100_000.0), targets: vec![on("eva", &eva_maison.id), on("regis", &maison.id)], insurance: vec![] },
        )
        .unwrap();
        step("prêt commun", json!(common), &mut check);
        delete_loan(s, "regis", &common.id).unwrap();
        step("prêt commun supprimé", json!(null), &mut check);
    }
    step("bien supprimé", json!(ops::delete_property(s, "regis", &garage.id).unwrap()), &mut check);
    step("badge", json!([ops::unlock_badge(s, "regis", "first".into(), d).unwrap(), ops::unlock_badge(s, "regis", "first".into(), d).unwrap()]), &mut check);
    ops::set_currency(s, "eva", "USD".into()).unwrap();
    ops::set_ultimate_target(s, "regis", 1_000_000.0, Some(day(2040, 1, 1))).unwrap();
    ops::set_ultimate_target(s, "eva", 50_000.0, None).unwrap();
    ops::clear_ultimate_target(s, "eva").unwrap();
    ops::set_pace_override(s, "regis", &pea.id, "2026-05", true).unwrap();
    ops::set_pace_override(s, "regis", &pea.id, "2026-05", false).unwrap();
    ops::set_pace_override(s, "regis", "gone", "2026-04", true).unwrap();
    ops::set_pace_rule(s, "regis", &pea.id, "2026-04", PaceRule::Yearly).unwrap();
    ops::set_allocation_targets(s, "regis", vec![
        AllocationTarget { asset_class: AssetClass::Stocks, pct: 70.0 },
        AllocationTarget { asset_class: AssetClass::MoneyMarket, pct: 30.0 },
    ]).unwrap();
    ops::set_projection_interest(s, "regis", true, 0.045).unwrap();
    ops::mark_insights(s, "regis", vec!["pace:pea".into(), "plafond".into()], vec!["plafond".into()], d).unwrap();
    step("réglages", json!(null), &mut check);
    {
        use super::operations::{apply_batch, delete_operation, update_operation, Batch, Op, Replay};
        // Le jour réel : add_position et update_position datent l'historique des parts d'aujourd'hui.
        let today = chrono::Local::now().date_naive();
        let deposit = |amount: f64| Op::Deposit { account_id: pea.id.clone(), date: today, amount, deductible: false };
        let buy = Op::Buy {
            account_id: pea.id.clone(),
            date: today,
            position_id: Some(cw8.id.clone()),
            new_line: None,
            shares: 1.0,
            price: 400.0,
            deposit: 0.0,
            paid: true,
            fees: 0.0,
            deductible: false,
        };
        let batch = Batch { ops: vec![deposit(100.0), buy], replaces: vec![], expected_cash: None };
        let created = apply_batch(s, "regis", batch, today).unwrap();
        step("opérations", json!(created), &mut check);
        let replay = Replay { op: deposit(150.0), expected_cash: None };
        step("opération modifiée", json!(update_operation(s, "regis", &created[0].id, replay, today).unwrap()), &mut check);
        delete_operation(s, "regis", &created[1].id).unwrap();
        step("opération supprimée", json!(null), &mut check);
    }
    {
        use super::operations::delete_operation;
        use super::plan_ops::{add_plan, confirm_occurrence, delete_plan, skip_occurrence, update_plan, ConfirmRequest, PlanFields};
        let today = chrono::Local::now().date_naive();
        let start = today - chrono::Duration::days(70);
        let fields = |account: &str, kind: PlanKind, position: Option<&str>| PlanFields {
            account_id: account.into(),
            kind,
            amount: 100.0,
            day_of_month: 0,
            every_months: 1,
            start_date: start,
            end_date: None,
            paused: false,
            position_id: position.map(String::from),
            fees: FeeModel::default(),
            label: "DCA".into(),
        };
        let versement = add_plan(s, "regis", fields(&pea.id, PlanKind::Deposit, None)).unwrap();
        let dca = add_plan(s, "regis", fields(&pea.id, PlanKind::Buy, Some(&cw8.id))).unwrap();
        // Retiré avec son compte plus loin (« compte supprimé »).
        let on_livret = add_plan(s, "regis", fields(&livret.id, PlanKind::Deposit, None)).unwrap();
        let due = crate::plans::due_dates(&versement, &[], today);
        let request = ConfirmRequest { date: due[0], overrides: Default::default() };
        let prices = crate::price_history::PriceHistory::default();
        let confirmed = confirm_occurrence(s, "regis", &versement.id, request, &prices, today).unwrap();
        let skipped = skip_occurrence(s, "regis", &dca.id, due[0], today).unwrap();
        skip_occurrence(s, "regis", &on_livret.id, due[0], today).unwrap();
        step("versements programmés", json!([versement, dca, on_livret, confirmed, skipped]), &mut check);
        let paused = PlanFields { paused: true, ..fields(&pea.id, PlanKind::Buy, Some(&cw8.id)) };
        let edited = update_plan(s, "regis", &dca.id, paused, today).unwrap();
        delete_operation(s, "regis", &confirmed.operation.id).unwrap();
        delete_plan(s, "regis", &versement.id).unwrap();
        step("plan modifié, échéance confirmée et plan supprimés", json!(edited), &mut check);
    }
    step("ligne supprimée", json!(ops::delete_position(s, "regis", &ai.id).unwrap()), &mut check);
    step("compte supprimé", json!(ops::delete_account(s, "regis", &livret.id).unwrap()), &mut check);
    for hh in households_fixture().households {
        ops::set_household(s, hh).unwrap();
    }
    ops::delete_household(s, "a-vide").unwrap();
    step("foyers", json!(null), &mut check);
    let share = ops::add_share(s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
    let share_foyer = ops::add_share(s, "Foyer".into(), None, ShareTarget::Household("foyer".into()), ShareKind::Read).unwrap();
    step("partages", json!([share, share_foyer.clone()]), &mut check);
    step("partage retiré", json!(ops::remove_share(s, &share_foyer.id).unwrap()), &mut check);
    // Profil « dossier seul » puis listé, renommé, supprimé.
    ops::add_account(s, "legacy", "Vieux".into(), EnvelopeType::Other, 1.0, 0.0, None, None).unwrap();
    step("dossier seul", json!(null), &mut check);
    ops::add_profile(s, profile("legacy", "Ancien")).unwrap();
    step("renommé", json!(ops::rename_profile(s, "legacy", "Héritage").unwrap()), &mut check);
    let trashed = ops::delete_profile(s, "eva").unwrap();
    step("supprimé", json!(trashed.starts_with("_trash/") && trashed.ends_with("-eva")), &mut check);
    out
}

#[cfg(feature = "sqlite")]
#[test]
fn the_same_journey_gives_the_same_state_on_both_backends() {
    let json = JsonHarness::new("parity-journey");
    let sqlite = SqliteHarness::new("parity-journey");
    let ids = ["regis", "eva", "legacy", "zzz"];
    let mut json_states = Vec::new();
    let json_results = journey(json.store(), |step| json_states.push((step.to_string(), masked_state(json.store(), &ids))));
    let mut sqlite_states = Vec::new();
    let sqlite_results =
        journey(sqlite.store(), |step| sqlite_states.push((step.to_string(), masked_state(sqlite.store(), &ids))));
    assert_eq!(json_states.len(), sqlite_states.len());
    for ((step, j), (_, q)) in json_states.iter().zip(&sqlite_states) {
        assert!(
            j == q,
            "après « {step} » :\nJSON\n{}\nSQLite\n{}",
            serde_json::to_string_pretty(j).unwrap(),
            serde_json::to_string_pretty(q).unwrap()
        );
    }
    assert_eq!(masked(serde_json::json!(json_results)), masked(serde_json::json!(sqlite_results)));
    // L'export (fichier de sauvegarde) aussi.
    assert_eq!(masked(bundle_without_date(json.store())), masked(bundle_without_date(sqlite.store())));
    // L'écart voulu : le lien de partage du profil supprimé (eva).
    let labels = |s: &dyn Store| s.shares().unwrap().tokens.into_iter().map(|t| t.label).collect::<Vec<_>>();
    assert_eq!(labels(json.store()), ["Marie"], "JSON : lien gardé, inutilisable");
    assert!(labels(sqlite.store()).is_empty(), "SQLite : lien effacé avec le profil");
}

#[cfg(feature = "sqlite")]
#[test]
fn a_json_export_restored_in_sqlite_reads_back_identical() {
    let json = JsonHarness::new("parity-export");
    populate(json.store());
    ops::replace_data(json.store(), "legacy", small_data()).unwrap(); // dossier seul, hors export
    let sqlite = SqliteHarness::new("parity-export");
    backup::import_bundle(sqlite.store(), backup::export_bundle(json.store()).unwrap()).unwrap();
    assert_eq!(bundle_without_date(sqlite.store()), bundle_without_date(json.store()));
    for p in ["eva", "regis", "bianca"] {
        assert_same(&sqlite.store().load_data(p).unwrap(), &json.store().load_data(p).unwrap(), p);
    }
    assert_same(&sqlite.store().households().unwrap(), &json.store().households().unwrap(), "foyers");
    // Et dans l'autre sens.
    let back = JsonHarness::new("parity-export-back");
    backup::import_bundle(back.store(), backup::export_bundle(sqlite.store()).unwrap()).unwrap();
    assert_eq!(bundle_without_date(back.store()), bundle_without_date(json.store()));
}

