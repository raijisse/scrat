//! Cache offline **durable** côté natif (iOS thin-client).
//!
//! L'instantané des lectures (`get_all_data`, `get_profiles`) est rangé dans un
//! fichier sous `app_local_data_dir/offline_cache/`, à la place du `localStorage`
//! de la WebView qui peut être purgé par WebKit ou réinitialisé à la réinstall.
//! Ce dossier survit à la purge WebKit ET aux mises à jour de l'app ; seule une
//! désinstallation complète l'efface. Aucun lien avec `storage::base_dir` → pas
//! concerné par le guard `SCRAT_DATA_DIR`.

use std::fs;
use std::path::PathBuf;
use tauri::Manager;

/// PUR/TESTABLE : clé → nom de fichier plat sûr. Alphanumériques + `.`/`-`/`_`
/// conservés ; tout le reste (notamment `/`) devient `_`, ce qui interdit la
/// traversée de chemin (le résultat ne contient jamais de séparateur).
pub(crate) fn cache_filename(key: &str) -> String {
    let safe: String = key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    format!("{}.json", safe)
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("offline_cache");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn offline_cache_write(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let path = cache_dir(&app)?.join(cache_filename(&key));
    fs::write(path, value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn offline_cache_read(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    let path = cache_dir(&app)?.join(cache_filename(&key));
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(ref e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_filename_sanitizes_and_suffixes() {
        assert_eq!(cache_filename("regis.get_all_data"), "regis.get_all_data.json");
        assert_eq!(cache_filename("_global.get_profiles"), "_global.get_profiles.json");
        // Anti-traversée : les `/` deviennent `_`, le nom reste plat (sans séparateur).
        let f = cache_filename("../../etc/passwd");
        assert!(!f.contains('/'));
        assert_eq!(f, ".._.._etc_passwd.json");
    }
}
