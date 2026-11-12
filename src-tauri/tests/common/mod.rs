use std::env;
use std::sync::{Mutex, MutexGuard};

pub static ENV_LOCK: Mutex<()> = Mutex::new(());

/// Acquires a process-wide lock (held for the whole test via the returned guard)
/// and points storage at a unique temp dir. Serializes env-mutating tests so the
/// non-thread-safe env::set_var is never called concurrently.
/// Un lien de partage d'avant le périmètre (ni profil ni foyer), tel qu'il
/// existe encore dans shares.json : l'API n'en crée plus.
#[allow(dead_code)]
pub fn legacy_share(label: &str) -> scrat_lib::storage::ShareToken {
    use scrat_lib::storage;
    let token = storage::ShareToken {
        id: format!("legacy-{label}"),
        token: format!("legacy-token-{label}"),
        label: label.into(),
        created_at: chrono::Utc::now(),
        expires_at: None,
        profile_id: None,
        household_id: None,
    };
    let mut shares = storage::load_shares().unwrap();
    shares.tokens.push(token.clone());
    storage::save_shares(&shares).unwrap();
    token
}

pub fn set_temp_data_dir(tag: &str) -> (std::path::PathBuf, MutexGuard<'static, ()>) {
    let guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = env::temp_dir().join(format!("scrat-test-{}-{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    env::set_var("SCRAT_DATA_DIR", &dir);
    (dir, guard)
}
