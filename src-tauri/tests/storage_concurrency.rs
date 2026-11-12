mod common;

use scrat_lib::storage;
use std::time::{Duration, Instant};

#[test]
fn save_data_is_atomic_and_roundtrips() {
    let t = common::TestEnv::new("atomic");
    let dir = t.data_dir();
    let mut data = storage::AppData::sample_data();
    data.currency = "USD".to_string();

    t.json().save_data("regis", &data).expect("save should succeed");
    let loaded = t.store().load_data("regis").expect("load should succeed");

    assert_eq!(loaded.currency, "USD");
    // No temp file left behind.
    let leftovers: Vec<_> = walkdir(&dir)
        .into_iter()
        .filter(|p| p.to_string_lossy().contains(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "temp files left behind: {:?}", leftovers);
}

fn walkdir(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() { out.extend(walkdir(&p)); } else { out.push(p); }
        }
    }
    out
}

#[test]
fn concurrent_add_entry_loses_no_updates() {
    let t = common::TestEnv::new("concurrent");
    // Un compte existant : add_entry refuse un compte inconnu.
    let account = storage::ops::add_account(t.store(), "regis", "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();

    let handles: Vec<_> = (0..50)
        .map(|i| {
            let account_id = account.id.clone();
            let store = t.ctx.store.clone();
            std::thread::spawn(move || {
                storage::ops::add_entry(
                    &*store,
                    "regis",
                    account_id,
                    chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
                    0.0,
                    1000.0 + i as f64,
                    false,
                )
                .expect("add_entry should succeed");
            })
        })
        .collect();
    for h in handles { h.join().unwrap(); }

    let data = t.store().load_data("regis").unwrap();
    assert_eq!(data.entries.len(), 50, "all 50 concurrent entries must persist");
}

#[test]
fn server_refuses_to_start_without_a_data_dir() {
    // Sans SCRAT_DATA_DIR il n'y a aucun dossier de données (pas de dossier par
    // défaut depuis que les apps sont des clients HTTP) : le serveur refuse de
    // démarrer, plutôt que d'écrire là où on ne l'a pas pointé. Une valeur vide
    // compte comme absente, et l'ancienne variable SCRAT_ALLOW_DEFAULT_DIR ne
    // ramène pas de dossier par défaut. Le binaire est lancé avec son propre
    // environnement : celui du processus de test n'est jamais modifié.
    let t = common::TestEnv::new("server-no-data-dir");
    let exe = env!("CARGO_BIN_EXE_scrat-server");
    for (data_dir, allow_default) in [(None, false), (Some(""), false), (None, true)] {
        let mut cmd = std::process::Command::new(exe);
        cmd.env_remove("SCRAT_DATA_DIR")
            .env_remove("SCRAT_ALLOW_DEFAULT_DIR")
            .env("SCRAT_BIND", "127.0.0.1")
            .env("SCRAT_PORT", "1")
            .env("SCRAT_CACHE_DIR", t.data_dir().join("cache"))
            .current_dir(t.data_dir())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped());
        if let Some(v) = data_dir {
            cmd.env("SCRAT_DATA_DIR", v);
        }
        if allow_default {
            cmd.env("SCRAT_ALLOW_DEFAULT_DIR", "1");
        }
        let mut child = cmd.spawn().expect("scrat-server se lance");
        let deadline = Instant::now() + Duration::from_secs(20);
        let status = loop {
            if let Some(status) = child.try_wait().unwrap() {
                break status;
            }
            if Instant::now() > deadline {
                let _ = child.kill();
                panic!("scrat-server a démarré sans dossier de données ({data_dir:?}, allow_default={allow_default})");
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let mut stderr = String::new();
        std::io::Read::read_to_string(child.stderr.as_mut().unwrap(), &mut stderr).unwrap();
        assert_eq!(status.code(), Some(1), "{data_dir:?} : {stderr}");
        assert!(stderr.contains("SCRAT_DATA_DIR est obligatoire"), "{stderr}");
    }
    assert!(std::fs::read_dir(t.data_dir()).unwrap().next().is_none(), "rien d'écrit");
}

#[test]
fn save_data_backs_up_previous_version_before_overwrite() {
    // A write must never destroy the prior version irrecoverably: the previous
    // content is copied to data.json.bak before the atomic replace, so an
    // erroneous overwrite (e.g. default data over real data) stays recoverable.
    let t = common::TestEnv::new("backup");
    let dir = t.data_dir();

    let mut real = storage::AppData::sample_data();
    real.currency = "EUR".to_string();
    real.entries.push(storage::Entry {
        id: "keep-me".to_string(),
        account_id: "livret-a".to_string(),
        date: chrono::NaiveDate::from_ymd_opt(2026, 4, 1).unwrap(),
        contribution: 1330.0,
        balance: 22950.0,
        deductible: false,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        operation_id: None,
    });
    t.json().save_data("regis", &real).expect("first save should succeed");

    // Simulate the destructive overwrite with fresh default data.
    let mut clobber = storage::AppData::sample_data();
    clobber.currency = "USD".to_string();
    t.json().save_data("regis", &clobber).expect("second save should succeed");

    let bak = dir.join("regis").join("data.json.bak");
    assert!(bak.exists(), "previous version must be backed up to {:?}", bak);
    let backed: storage::AppData =
        serde_json::from_str(&std::fs::read_to_string(&bak).unwrap()).unwrap();
    assert_eq!(backed.currency, "EUR", "backup must hold the pre-overwrite data");
    assert_eq!(backed.entries.len(), 1, "backup must retain the real entry");
}

#[test]
fn set_ultimate_target_persists() {
    let t = common::TestEnv::new("ultimate");
    let _ = t.store().load_data("regis").unwrap();

    storage::ops::set_ultimate_target(
        t.store(),
        "regis",
        500000.0,
        Some(chrono::NaiveDate::from_ymd_opt(2040, 1, 1).unwrap()),
    )
    .expect("set_ultimate_target should succeed");

    let data = t.store().load_data("regis").unwrap();
    let ut = data.ultimate_target.expect("ultimate_target should be set");
    assert_eq!(ut.amount, 500000.0);
}

#[test]
fn set_currency_persists() {
    let t = common::TestEnv::new("currency");
    let _ = t.store().load_data("regis").unwrap();
    storage::ops::set_currency(t.store(), "regis", "USD".to_string()).unwrap();
    assert_eq!(t.store().load_data("regis").unwrap().currency, "USD");
}

#[test]
fn unlock_badge_is_idempotent() {
    let t = common::TestEnv::new("badge");
    let _ = t.store().load_data("regis").unwrap();
    let d = chrono::NaiveDate::from_ymd_opt(2026, 5, 30).unwrap();
    assert!(storage::ops::unlock_badge(t.store(), "regis", "first_step".to_string(), d).unwrap());
    assert!(!storage::ops::unlock_badge(t.store(), "regis", "first_step".to_string(), d).unwrap());
    assert_eq!(t.store().load_data("regis").unwrap().badges.len(), 1);
}
