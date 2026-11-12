mod common;

use scrat_lib::storage;
use std::env;

#[test]
fn save_data_is_atomic_and_roundtrips() {
    let (dir, _env) = common::set_temp_data_dir("atomic");
    let mut data = storage::AppData::sample_data();
    data.currency = "USD".to_string();

    storage::save_data("regis", &data).expect("save should succeed");
    let loaded = storage::load_data("regis").expect("load should succeed");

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
    let (_dir, _env) = common::set_temp_data_dir("concurrent");
    // Un compte existant : add_entry refuse un compte inconnu.
    let account = storage::add_account("regis", "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();

    let handles: Vec<_> = (0..50)
        .map(|i| {
            let account_id = account.id.clone();
            std::thread::spawn(move || {
                storage::add_entry(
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

    let data = storage::load_data("regis").unwrap();
    assert_eq!(data.entries.len(), 50, "all 50 concurrent entries must persist");
}

#[test]
fn base_dir_requires_scrat_data_dir() {
    // Pure resolution, no filesystem access: without SCRAT_DATA_DIR there is no
    // data directory at all (no per-OS default since the apps became HTTP
    // clients). This is the guard that stops a misconfigured test run from
    // writing anywhere it was not pointed at. The retired opt-in variable
    // SCRAT_ALLOW_DEFAULT_DIR must not bring a default path back.
    let _guard = common::ENV_LOCK.lock().unwrap_or_else(|e: std::sync::PoisonError<_>| e.into_inner());
    env::remove_var("SCRAT_DATA_DIR");
    let unset = storage::resolve_base_dir();

    env::set_var("SCRAT_ALLOW_DEFAULT_DIR", "1");
    let legacy_opt_in = storage::resolve_base_dir();
    env::remove_var("SCRAT_ALLOW_DEFAULT_DIR");

    assert!(unset.is_err(), "base_dir must refuse without SCRAT_DATA_DIR, got {:?}", unset);
    assert!(
        legacy_opt_in.is_err(),
        "SCRAT_ALLOW_DEFAULT_DIR no longer opens a default dir, got {:?}",
        legacy_opt_in
    );
}

#[test]
fn save_data_backs_up_previous_version_before_overwrite() {
    // A write must never destroy the prior version irrecoverably: the previous
    // content is copied to data.json.bak before the atomic replace, so an
    // erroneous overwrite (e.g. default data over real data) stays recoverable.
    let (dir, _env) = common::set_temp_data_dir("backup");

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
    });
    storage::save_data("regis", &real).expect("first save should succeed");

    // Simulate the destructive overwrite with fresh default data.
    let mut clobber = storage::AppData::sample_data();
    clobber.currency = "USD".to_string();
    storage::save_data("regis", &clobber).expect("second save should succeed");

    let bak = dir.join("regis").join("data.json.bak");
    assert!(bak.exists(), "previous version must be backed up to {:?}", bak);
    let backed: storage::AppData =
        serde_json::from_str(&std::fs::read_to_string(&bak).unwrap()).unwrap();
    assert_eq!(backed.currency, "EUR", "backup must hold the pre-overwrite data");
    assert_eq!(backed.entries.len(), 1, "backup must retain the real entry");
}

#[test]
fn set_ultimate_target_persists() {
    let (_dir, _env) = common::set_temp_data_dir("ultimate");
    let _ = storage::load_data("regis").unwrap();

    storage::set_ultimate_target(
        "regis",
        500000.0,
        Some(chrono::NaiveDate::from_ymd_opt(2040, 1, 1).unwrap()),
    )
    .expect("set_ultimate_target should succeed");

    let data = storage::load_data("regis").unwrap();
    let ut = data.ultimate_target.expect("ultimate_target should be set");
    assert_eq!(ut.amount, 500000.0);
}

#[test]
fn set_currency_persists() {
    let (_dir, _env) = common::set_temp_data_dir("currency");
    let _ = storage::load_data("regis").unwrap();
    storage::set_currency("regis", "USD".to_string()).unwrap();
    assert_eq!(storage::load_data("regis").unwrap().currency, "USD");
}

#[test]
fn unlock_badge_is_idempotent() {
    let (_dir, _env) = common::set_temp_data_dir("badge");
    let _ = storage::load_data("regis").unwrap();
    let d = chrono::NaiveDate::from_ymd_opt(2026, 5, 30).unwrap();
    assert!(storage::unlock_badge("regis", "first_step".to_string(), d).unwrap());
    assert!(!storage::unlock_badge("regis", "first_step".to_string(), d).unwrap());
    assert_eq!(storage::load_data("regis").unwrap().badges.len(), 1);
}
