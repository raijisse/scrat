use scrat_lib::storage;
use std::env;
use std::sync::{Mutex, MutexGuard};

static ENV_LOCK: Mutex<()> = Mutex::new(());

/// Acquires a process-wide lock (held for the whole test via the returned guard)
/// and points storage at a unique temp dir. Serializes env-mutating tests so the
/// non-thread-safe env::set_var is never called concurrently.
fn set_temp_data_dir(tag: &str) -> (std::path::PathBuf, MutexGuard<'static, ()>) {
    let guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = env::temp_dir().join(format!("scrat-test-{}-{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    env::set_var("SCRAT_DATA_DIR", &dir);
    (dir, guard)
}

#[test]
fn save_data_is_atomic_and_roundtrips() {
    let (dir, _env) = set_temp_data_dir("atomic");
    let mut data = storage::AppData::default_data();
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
    let (_dir, _env) = set_temp_data_dir("concurrent");
    // Initialize default data (4 accounts incl. "livret-a").
    let _ = storage::load_data("regis").unwrap();

    let handles: Vec<_> = (0..50)
        .map(|i| {
            std::thread::spawn(move || {
                storage::add_entry(
                    "regis",
                    "livret-a".to_string(),
                    chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
                    0.0,
                    1000.0 + i as f64,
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
fn base_dir_refuses_real_path_without_authorization() {
    // Pure resolution, no filesystem access: must NOT fall back to the real
    // iCloud/AppData path when neither SCRAT_DATA_DIR (tests) nor
    // SCRAT_ALLOW_DEFAULT_DIR (the running app) is set. This is the guard that
    // stops a misconfigured test run from clobbering the user's real data.
    let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    env::remove_var("SCRAT_DATA_DIR");
    env::remove_var("SCRAT_ALLOW_DEFAULT_DIR");

    let resolved = storage::resolve_base_dir();
    assert!(
        resolved.is_err(),
        "base_dir must refuse the real data dir without explicit authorization, got {:?}",
        resolved
    );
}

#[test]
fn save_data_backs_up_previous_version_before_overwrite() {
    // A write must never destroy the prior version irrecoverably: the previous
    // content is copied to data.json.bak before the atomic replace, so an
    // erroneous overwrite (e.g. default data over real data) stays recoverable.
    let (dir, _env) = set_temp_data_dir("backup");

    let mut real = storage::AppData::default_data();
    real.currency = "EUR".to_string();
    real.entries.push(storage::Entry {
        id: "keep-me".to_string(),
        account_id: "livret-a".to_string(),
        date: chrono::NaiveDate::from_ymd_opt(2026, 4, 1).unwrap(),
        contribution: 1330.0,
        balance: 22950.0,
    });
    storage::save_data("regis", &real).expect("first save should succeed");

    // Simulate the destructive overwrite with fresh default data.
    let mut clobber = storage::AppData::default_data();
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
    let (_dir, _env) = set_temp_data_dir("ultimate");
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
    let (_dir, _env) = set_temp_data_dir("currency");
    let _ = storage::load_data("regis").unwrap();
    storage::set_currency("regis", "USD".to_string()).unwrap();
    assert_eq!(storage::load_data("regis").unwrap().currency, "USD");
}

#[test]
fn unlock_badge_is_idempotent() {
    let (_dir, _env) = set_temp_data_dir("badge");
    let _ = storage::load_data("regis").unwrap();
    let d = chrono::NaiveDate::from_ymd_opt(2026, 5, 30).unwrap();
    assert!(storage::unlock_badge("regis", "first_step".to_string(), d).unwrap());
    assert!(!storage::unlock_badge("regis", "first_step".to_string(), d).unwrap());
    assert_eq!(storage::load_data("regis").unwrap().badges.len(), 1);
}
