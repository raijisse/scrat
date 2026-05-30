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
