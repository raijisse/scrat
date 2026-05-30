use scrat_lib::storage;
use std::env;

/// Each test uses a unique SCRAT_DATA_DIR. Integration tests run as their own
/// process, so this env var does not collide with the lib's unit tests.
fn set_temp_data_dir(tag: &str) -> std::path::PathBuf {
    let dir = env::temp_dir().join(format!("scrat-test-{}-{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    env::set_var("SCRAT_DATA_DIR", &dir);
    dir
}

#[test]
fn save_data_is_atomic_and_roundtrips() {
    let dir = set_temp_data_dir("atomic");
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
