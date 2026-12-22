//! Régressions de la relecture adverse de la bascule SQLite (2026-11-12) :
//! base absente à côté de JSON figés, journal WAL orphelin, écritures en base
//! que les JSON n'ont pas, restauration d'un export avec orphelins, retour en
//! json. Chaque test affirme le comportement corrigé.
#![cfg(feature = "sqlite")]

use chrono::NaiveDate;
use scrat_lib::backup;
use scrat_lib::cli::{self, CliEnv};
use scrat_lib::storage::migrate::{self, Instance, MigrationError};
use scrat_lib::storage::{ops, AppData, Backend, EnvelopeType, JsonStore, Profile, SqliteStore, StorageError, Store};
use std::fs;
use std::path::{Path, PathBuf};

struct Dir(PathBuf);

impl Dir {
    fn new(tag: &str) -> Self {
        // L'horloge du Mac n'a que la microseconde : deux tests en parallèle
        // pouvaient tomber sur le même dossier, et l'un l'effaçait sous l'autre.
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("scrat-safety-{tag}-{}-{nanos}-{n}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        Dir(d)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

fn profile(id: &str) -> Profile {
    Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }
}

/// Un dossier JSON minimal : un profil, un compte, une saisie. Rend l'id du compte.
fn json_tree(dir: &Path) -> String {
    let s = JsonStore::new(dir);
    ops::add_profile(&s, profile("eva")).unwrap();
    let a = ops::add_account(&s, "eva", "PEA".into(), EnvelopeType::Pea, 100.0, 0.0, None, None).unwrap();
    ops::add_entry(&s, "eva", a.id.clone(), d("2026-10-31"), 0.0, 150.0, false).unwrap();
    s.config_or_init().unwrap();
    a.id
}

/// Bascule puis une saisie en mode sqlite : la base a ce que les JSON n'ont pas.
fn switched_with_a_write(dir: &Path) -> String {
    let account = json_tree(dir);
    migrate::migrate(dir).unwrap();
    let (store, _) = migrate::open_for_server(dir).unwrap();
    ops::add_entry(&store, "eva", account.clone(), d("2026-11-30"), 500.0, 700.0, false).unwrap();
    account
}

fn wal_files(dir: &Path) -> Vec<String> {
    ["scrat.db-wal", "scrat.db-shm"].into_iter().filter(|f| dir.join(f).exists()).map(String::from).collect()
}

fn backups_named(dir: &Path, suffix: &str) -> Vec<PathBuf> {
    fs::read_dir(dir.join("_backups"))
        .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().ends_with(suffix)).collect())
        .unwrap_or_default()
}

fn env_for(dir: &Path) -> CliEnv {
    CliEnv { data_dir: Some(dir.display().to_string()), cache_dir: Some(dir.join("cache").display().to_string()), ..CliEnv::default() }
}

fn call(args: &[&str], env: &CliEnv) -> (i32, String, String) {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let code = cli::run(&args, env, &mut out, &mut err);
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

fn same_instance(a: &dyn Store, b: &dyn Store) -> usize {
    migrate::diff_instances(&Instance::read(a).unwrap(), &Instance::read(b).unwrap()).1
}

// ---------------------------------------------------------------------------
// 1. Base absente, JSON figés présents : jamais de réimport silencieux.
// ---------------------------------------------------------------------------

#[test]
fn a_missing_base_next_to_frozen_json_is_refused_and_restored_from_a_copy() {
    let dir = Dir::new("missing-db");
    switched_with_a_write(dir.path());
    let copy = dir.path().join("_backups").join("copie-du-jour.db");
    {
        let store = SqliteStore::open(dir.path()).unwrap();
        store.backup_to(&copy).unwrap();
    }
    assert!(wal_files(dir.path()).is_empty(), "base fermée : -wal et -shm repliés");
    fs::remove_file(dir.path().join("scrat.db")).unwrap();

    let err = migrate::open_for_server(dir.path()).err().expect("démarrage refusé");
    let msg = err.to_string();
    assert!(msg.contains("--migrate-storage") && msg.contains("--restore-db") && msg.contains("_backups/offsite/scrat.db"), "{msg}");
    assert!(!dir.path().join("scrat.db").exists(), "aucune base recréée");

    // Restauration de la copie (serveur arrêté) : la saisie du 30/11 revient.
    let report = migrate::restore_db(dir.path(), &copy).unwrap();
    assert!(report.summary.contains("intégrité ok"), "{}", report.summary);
    let (store, _) = migrate::open_for_server(dir.path()).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 2);
}

#[test]
fn a_fresh_data_dir_still_gets_an_empty_base_but_not_one_with_traces_of_a_previous_base() {
    let fresh = Dir::new("fresh");
    let (store, opening) = migrate::open_for_server(fresh.path()).unwrap();
    assert!(matches!(opening, migrate::Opening::Fresh), "{opening:?}");
    drop(store);

    // Copies quotidiennes d'une base disparue : refus (restaurer, ou repartir à vide exprès).
    let traces = Dir::new("traces");
    switched_with_a_write(traces.path());
    assert!(traces.path().join("_backups/daily").read_dir().unwrap().next().is_some());
    let daily = traces.path().join("_backups/daily");
    let keep = Dir::new("traces-json");
    for f in JsonStore::open_read_only(traces.path()).source_files().unwrap() {
        let target = keep.path().join(&f);
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::rename(traces.path().join(&f), target).unwrap();
    }
    fs::remove_file(traces.path().join("scrat.db")).unwrap();
    let err = migrate::open_for_server(traces.path()).err().expect("refus").to_string();
    assert!(err.contains("--restore-db") && err.contains("_backups/daily"), "{err}");
    assert!(!traces.path().join("scrat.db").exists());
    assert!(daily.read_dir().unwrap().next().is_some(), "copies intactes");
}

// ---------------------------------------------------------------------------
// 2. -wal / -shm orphelins : mis de côté, jamais rejoués dans une base neuve.
// ---------------------------------------------------------------------------

/// `-wal` et `-shm` copiés pendant que la base tourne (image d'un arrêt brutal),
/// remplis par 50 saisies et un renommage du profil.
fn crashed_wal(tag: &str) -> Dir {
    let src = Dir::new(&format!("{tag}-src"));
    let account = json_tree(src.path());
    migrate::migrate(src.path()).unwrap();
    let crash = Dir::new(&format!("{tag}-crash"));
    let store = SqliteStore::open(src.path()).unwrap();
    for i in 0..50 {
        ops::add_entry(&store, "eva", account.clone(), d("2026-11-01") + chrono::Days::new(i), 1.0, 1000.0 + i as f64, false)
            .unwrap();
    }
    ops::rename_profile(&store, "eva", "Eva (ancienne base)").unwrap();
    for f in ["scrat.db-wal", "scrat.db-shm"] {
        fs::copy(src.path().join(f), crash.path().join(f)).unwrap();
    }
    drop(store);
    crash
}

#[test]
fn an_orphan_wal_is_set_aside_and_never_replayed_into_a_fresh_migration() {
    let crash = crashed_wal("orphan-wal");
    let dir = Dir::new("orphan-wal-dst");
    let s = JsonStore::new(dir.path());
    ops::add_profile(&s, profile("eva")).unwrap();
    let a = ops::add_account(&s, "eva", "Livret A".into(), EnvelopeType::LivretA, 5.0, 0.0, None, None).unwrap();
    ops::add_entry(&s, "eva", a.id, d("2026-10-31"), 0.0, 7.0, false).unwrap();
    s.config_or_init().unwrap();
    for f in ["scrat.db-wal", "scrat.db-shm"] {
        fs::copy(crash.path().join(f), dir.path().join(f)).unwrap();
    }

    migrate::migrate(dir.path()).unwrap();
    let aside = backups_named(dir.path(), "-wal-orphelin");
    assert_eq!(aside.len(), 1, "journal orphelin mis de côté");
    assert!(aside[0].join("scrat.db-wal").is_file() && aside[0].join("scrat.db-shm").is_file());

    let (store, _) = migrate::open_for_server(dir.path()).unwrap();
    assert_eq!(store.profiles().unwrap()[0].name, "eva", "pas de page étrangère rejouée");
    assert_eq!(same_instance(&JsonStore::open_read_only(dir.path()), &store), 0, "la base servie = les JSON");
    store.integrity_check().unwrap();
}

#[test]
fn an_orphan_wal_without_base_nor_json_is_set_aside_and_blocks_a_fresh_base() {
    let crash = crashed_wal("orphan-wal-alone");
    let dir = Dir::new("orphan-wal-alone-dst");
    for f in ["scrat.db-wal", "scrat.db-shm"] {
        fs::copy(crash.path().join(f), dir.path().join(f)).unwrap();
    }
    let err = migrate::open_for_server(dir.path()).err().expect("refus").to_string();
    assert!(err.contains("-wal-orphelin") && err.contains("--restore-db"), "{err}");
    assert!(wal_files(dir.path()).is_empty(), "journal retiré de la racine");
    assert!(!dir.path().join("scrat.db").exists());
    // Redémarrage (restart: unless-stopped) : toujours refusé, jamais une base vide.
    assert!(migrate::open_for_server(dir.path()).is_err());
    assert!(!dir.path().join("scrat.db").exists());
}

// ---------------------------------------------------------------------------
// 3. Restauration d'un export avec orphelins ou doublons : même résultat en
//    json et en sqlite, orphelins écartés et listés, doublons refusés.
// ---------------------------------------------------------------------------

fn bundle_with_an_orphan() -> (Vec<u8>, AppData) {
    let src = Dir::new("restore-src");
    json_tree(src.path());
    let s = JsonStore::new(src.path());
    let mut data = s.load_data("eva").unwrap();
    let mut e = data.entries[0].clone();
    e.id = "orpheline".into();
    e.account_id = "compte-supprime".into();
    e.date = d("2026-03-15");
    e.balance = 123.45;
    data.entries.push(e);
    let mut bundle = backup::export_bundle(&s).unwrap();
    bundle.data.insert("eva".into(), data.clone());
    data.entries.pop();
    (serde_json::to_vec(&bundle).unwrap(), data)
}

#[test]
fn restoring_an_export_with_an_orphan_drops_it_identically_on_both_backends() {
    let (bytes, expected) = bundle_with_an_orphan();
    let json_dir = Dir::new("restore-json");
    let js = JsonStore::new(json_dir.path());
    ops::add_profile(&js, profile("eva")).unwrap();
    let sq_dir = Dir::new("restore-sqlite");
    let sq = SqliteStore::open(sq_dir.path()).unwrap();
    ops::add_profile(&sq, profile("eva")).unwrap();

    for store in [&js as &dyn Store, &sq] {
        let report = backup::import_bundle(store, backup::parse_bundle(&bytes).unwrap()).unwrap();
        assert_eq!(report.profiles, 1);
        let dropped: Vec<(&str, &str, &str, &str)> =
            report.dropped.iter().map(|o| (o.profile.as_str(), o.kind.as_str(), o.id.as_str(), o.date.as_str())).collect();
        assert_eq!(dropped, [("eva", "saisie", "orpheline", "2026-03-15")], "{:?}", store.backend());
        assert!(report.dropped[0].amount.contains("123.45"), "{}", report.dropped[0].amount);
        assert_eq!(
            serde_json::to_value(store.load_data("eva").unwrap()).unwrap(),
            serde_json::to_value(&expected).unwrap(),
            "{:?}",
            store.backend()
        );
    }
    assert_eq!(same_instance(&js, &sq), 0, "même état en json et en sqlite");
}

#[test]
fn restoring_an_export_with_duplicates_is_refused_with_a_readable_list_and_no_copy() {
    let (bytes, _) = bundle_with_an_orphan();
    let mut bundle = backup::parse_bundle(&bytes).unwrap();
    let eva = bundle.data.get_mut("eva").unwrap();
    let first = eva.entries[0].clone();
    eva.entries.push(first.clone());
    let json_dir = Dir::new("restore-dup-json");
    let sq_dir = Dir::new("restore-dup-sqlite");
    let js = JsonStore::new(json_dir.path());
    let sq = SqliteStore::open(sq_dir.path()).unwrap();
    for store in [&js as &dyn Store, &sq] {
        ops::add_profile(store, profile("eva")).unwrap();
        let err = backup::import_bundle(store, bundle.clone()).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)), "{err}");
        let msg = err.to_string();
        assert!(msg.contains("en double") && msg.contains(&first.id) && msg.contains("saisie"), "{msg}");
        assert!(backups_named(store.data_dir(), "-avant-restauration").is_empty(), "aucune copie laissée : {:?}", store.backend());
        assert!(store.load_data("eva").unwrap().entries.is_empty(), "rien d'écrit");
    }
}

#[test]
fn a_share_of_a_profile_the_restore_removes_is_dropped_on_both_backends() {
    let (bytes, _) = bundle_with_an_orphan();
    let json_dir = Dir::new("restore-share-json");
    let sq_dir = Dir::new("restore-share-sqlite");
    let js = JsonStore::new(json_dir.path());
    let sq = SqliteStore::open(sq_dir.path()).unwrap();
    for store in [&js as &dyn Store, &sq] {
        ops::add_profile(store, profile("eva")).unwrap();
        ops::add_profile(store, profile("zoe")).unwrap();
        let share = ops::add_share(store, "Zoé".into(), None, scrat_lib::storage::ShareTarget::Profile("zoe".into()), scrat_lib::storage::ShareKind::Read).unwrap();
        let report = backup::import_bundle(store, backup::parse_bundle(&bytes).unwrap()).unwrap();
        assert!(
            report.dropped.iter().any(|o| o.kind == "lien de partage" && o.id == share.id && o.profile == "zoe"),
            "{:?} : {:?}",
            store.backend(),
            report.dropped
        );
        assert!(store.shares().unwrap().tokens.is_empty(), "{:?}", store.backend());
    }
}

// ---------------------------------------------------------------------------
// 4. Retour en json après des écritures en sqlite : refusé, sauf --dump-json.
// ---------------------------------------------------------------------------

#[test]
fn json_mode_refuses_to_start_on_json_that_miss_writes_made_in_sqlite() {
    let dir = Dir::new("json-after-sqlite");
    switched_with_a_write(dir.path());
    let err = cli::open_server_store(dir.path().to_path_buf(), Backend::Json, false).err().expect("refus");
    assert!(err.contains("--dump-json") && err.contains("SCRAT_JSON_IGNORE_DB"), "{err}");
    // Dérogation explicite : démarre sur les JSON (périmés), en le disant.
    let (store, note) = cli::open_server_store(dir.path().to_path_buf(), Backend::Json, true).unwrap();
    assert!(note.contains("SCRAT_JSON_IGNORE_DB"), "{note}");
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 1);
}

#[test]
fn rollback_with_writes_dumps_the_base_in_place_then_both_modes_start() {
    let dir = Dir::new("rollback-7b");
    switched_with_a_write(dir.path());
    let frozen = JsonStore::open_read_only(dir.path()).source_files().unwrap();
    let env = env_for(dir.path());

    let (code, out, err) = call(&["--dump-json", &dir.path().display().to_string()], &env);
    assert_eq!(code, 0, "{out}{err}");
    let aside = backups_named(dir.path(), "-json-figes");
    assert_eq!(aside.len(), 1, "{out}");
    for f in &frozen {
        assert!(aside[0].join(f).is_file(), "{f} mis de côté");
    }
    let (code, out, err) = call(&["--verify-storage", "--against-db", "--offline"], &env);
    assert_eq!(code, 0, "{out}{err}");
    assert!(out.contains("JSON inchangés depuis"), "{out}");

    let (store, note) = cli::open_server_store(dir.path().to_path_buf(), Backend::Json, false).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 2, "{note}");
    drop(store);
    // Et de nouveau en sqlite : base et JSON synchronisés.
    let (store, _) = cli::open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 2);
}

#[test]
fn rollback_without_writes_starts_json_even_after_a_test_write_undone() {
    let dir = Dir::new("rollback-7a");
    let account = json_tree(dir.path());
    migrate::migrate(dir.path()).unwrap();
    {
        // Le contrôle du runbook : une saisie de test supprimée aussitôt.
        let (store, _) = migrate::open_for_server(dir.path()).unwrap();
        let e = ops::add_entry(&store, "eva", account, d("2026-11-12"), 0.0, 150.0, false).unwrap();
        assert!(ops::delete_entry(&store, "eva", &e.id).unwrap());
    }
    let (store, _) = cli::open_server_store(dir.path().to_path_buf(), Backend::Json, false).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 1);
    // Une écriture en json : la base devient périmée, sans écriture propre.
    ops::set_currency(&*store, "eva", "CHF".into()).unwrap();
    drop(store);
    let (store, _) = cli::open_server_store(dir.path().to_path_buf(), Backend::Json, false).unwrap();
    drop(store);
    let err = cli::open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).err().expect("base périmée");
    assert!(err.contains("--migrate-storage --reimport") && err.contains("eva/data.json"), "{err}");
    // Réimport par la CLI seulement (la base n'avait rien en propre).
    let (code, out, err) = call(&["--migrate-storage", "--reimport"], &env_for(dir.path()));
    assert_eq!(code, 0, "{out}{err}");
    let (store, _) = cli::open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).unwrap();
    assert_eq!(store.load_data("eva").unwrap().currency, "CHF");
}

// ---------------------------------------------------------------------------
// 5. -0.0 : relu 0.0 en sqlite (assumé par le plan, égal numériquement).
// ---------------------------------------------------------------------------

#[test]
fn negative_zero_is_read_back_as_zero_and_the_verifier_sees_no_diff() {
    let dir = Dir::new("negzero");
    let account = json_tree(dir.path());
    let s = JsonStore::new(dir.path());
    ops::add_entry(&s, "eva", account, d("2026-11-01"), -0.0, -0.0, false).unwrap();
    migrate::migrate(dir.path()).unwrap();
    let db = SqliteStore::open(dir.path()).unwrap();
    let e = db.load_data("eva").unwrap().entries.last().cloned().unwrap();
    assert_eq!(e.balance, 0.0);
    assert_eq!(same_instance(&s, &db), 0);
}

// ---------------------------------------------------------------------------
// 6. Base avec écritures ET JSON touchés : refus sans prétendre que les JSON
//    sont à jour, et plus de réimport par variable d'environnement.
// ---------------------------------------------------------------------------

#[test]
fn a_stale_base_with_writes_is_refused_without_claiming_the_json_are_up_to_date() {
    let dir = Dir::new("stale-msg");
    switched_with_a_write(dir.path());
    let cfg = fs::read_to_string(dir.path().join("config.json")).unwrap().replace("3001", "3002");
    fs::write(dir.path().join("config.json"), cfg).unwrap();

    let err = migrate::open_for_server(dir.path()).err().expect("refus");
    assert!(matches!(err, MigrationError::Refused(_)), "{err}");
    let msg = err.to_string();
    assert!(!msg.contains("à jour"), "{msg}");
    assert!(msg.contains("--dump-json") && msg.contains("--verify-storage --against-db") && msg.contains("config.json"), "{msg}");
    assert!(msg.contains("1 écriture"), "{msg}");

    // Le réimport écarterait la saisie : refusé sans --force.
    let env = env_for(dir.path());
    let (code, _, err) = call(&["--migrate-storage", "--reimport"], &env);
    assert_eq!(code, 1);
    assert!(err.contains("--force") && err.contains("--dump-json"), "{err}");
    let store = SqliteStore::open(dir.path()).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 2, "base intacte");
    drop(store);
    // Forcé : la base part dans _backups/, rien n'est perdu.
    let (code, out, err) = call(&["--migrate-storage", "--reimport", "--force"], &env);
    assert_eq!(code, 0, "{out}{err}");
    let aside = backups_named(dir.path(), "-avant-reimport");
    assert_eq!(aside.len(), 1);
    assert!(aside[0].join("scrat.db").is_file());
}

// ---------------------------------------------------------------------------
// --restore-db : contrôle, mise de côté du trio, copie privée.
// ---------------------------------------------------------------------------

#[test]
fn restore_db_checks_the_copy_and_sets_the_current_trio_aside() {
    let dir = Dir::new("restore-db");
    switched_with_a_write(dir.path());
    let daily: Vec<PathBuf> = fs::read_dir(dir.path().join("_backups/daily")).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(daily.len(), 1);
    let env = env_for(dir.path());

    // Une copie abîmée est refusée, rien ne bouge.
    let bad = dir.path().join("abime.db");
    fs::write(&bad, b"SQLite format 3\0 tronque").unwrap();
    let (code, _, err) = call(&["--restore-db", &bad.display().to_string()], &env);
    assert_eq!(code, 1, "{err}");
    assert!(backups_named(dir.path(), "-avant-restore-db").is_empty());

    // Serveur en marche (base ouverte) : refus.
    let running = SqliteStore::open(dir.path()).unwrap();
    running.load_data("eva").unwrap();
    let (code, _, err) = call(&["--restore-db", &daily[0].display().to_string()], &env);
    assert_eq!(code, 1);
    assert!(err.contains("arrêter"), "{err}");
    drop(running);

    let (code, out, err) = call(&["--restore-db", &daily[0].display().to_string()], &env);
    assert_eq!(code, 0, "{out}{err}");
    let aside = backups_named(dir.path(), "-avant-restore-db");
    assert_eq!(aside.len(), 1, "{out}");
    assert!(aside[0].join("scrat.db").is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(dir.path().join("scrat.db")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    assert!(wal_files(dir.path()).is_empty());
    // La copie du jour précède la saisie du 30/11.
    let (store, _) = migrate::open_for_server(dir.path()).unwrap();
    assert_eq!(store.load_data("eva").unwrap().entries.len(), 1);
}
