//! Commandes d'exploitation de `scrat-server` (sans démarrer le serveur) et
//! choix du stockage au démarrage (`SCRAT_STORAGE=json|sqlite`, json par
//! défaut).
//!
//! ```text
//! scrat-server --print-login-url
//! scrat-server --verify-storage [--against-db] [--offline]
//! scrat-server --migrate-storage                (serveur arrêté)
//! scrat-server --dump-json <dossier>
//! scrat-server --backup-db <fichier>
//! scrat-server --purge-orphans [--apply]        (serveur arrêté)
//! ```
//!
//! Toutes lisent `SCRAT_DATA_DIR`. Codes de sortie : 0 = fait / 0 écart,
//! 1 = écart, refus ou erreur, 2 = usage (ou binaire sans SQLite).

use crate::storage::{Backend, JsonStore, Store};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;

pub const USAGE: &str = "\
Usage : scrat-server [commande]
  (sans commande)           démarre le serveur (SCRAT_STORAGE=json|sqlite, json par défaut)
  --healthcheck             interroge /healthz en local (HEALTHCHECK Docker)
  --sqlite-selftest         vérifie SQLite sur cette machine (base jetable)
  --print-login-url         réaffiche le lien de première connexion (code d'accès)
  --verify-storage [--against-db] [--offline]
                            compare les JSON à SQLite (import à blanc, ou scrat.db
                            avec --against-db) ; 0 écart = code 0
  --migrate-storage         importe les JSON dans scrat.db (serveur arrêté ; les
                            JSON ne sont jamais modifiés)
  --dump-json <dossier>     réécrit scrat.db en dossier JSON complet (retour arrière)
  --backup-db <fichier>     copie cohérente de scrat.db (VACUUM INTO), serveur en marche
  --purge-orphans [--apply] liste les données orphelines des JSON ; --apply les retire
                            après copie des JSON dans _backups/ (serveur arrêté)
Variables : SCRAT_DATA_DIR (obligatoire), SCRAT_STORAGE, SCRAT_SQLITE_REIMPORT=1,
SCRAT_CACHE_DIR, SCRAT_PUBLIC_URL, SCRAT_BIND, SCRAT_PORT.
";

/// Les variables d'environnement lues par les commandes (une fois, par l'appelant).
#[derive(Debug, Clone, Default)]
pub struct CliEnv {
    pub data_dir: Option<String>,
    pub storage: Option<String>,
    pub reimport: bool,
    pub cache_dir: Option<String>,
    pub public_url: Option<String>,
    pub bind: Option<String>,
    pub port: Option<String>,
}

impl CliEnv {
    pub fn from_process() -> Self {
        let var = |k: &str| std::env::var(k).ok();
        CliEnv {
            data_dir: var("SCRAT_DATA_DIR"),
            storage: var("SCRAT_STORAGE"),
            reimport: var("SCRAT_SQLITE_REIMPORT").is_some_and(|v| v.trim() == "1"),
            cache_dir: var("SCRAT_CACHE_DIR"),
            public_url: var("SCRAT_PUBLIC_URL"),
            bind: var("SCRAT_BIND"),
            port: var("SCRAT_PORT"),
        }
    }
}

/// Le store du serveur selon `backend`, et une ligne qui le décrit pour le
/// journal de démarrage. En sqlite : migration au démarrage si la base
/// n'existe pas, refus d'une base périmée (voir `storage::migrate`).
pub fn open_server_store(base: PathBuf, backend: Backend, reimport: bool) -> Result<(Arc<dyn Store>, String), String> {
    match backend {
        Backend::Json => {
            let mut note = format!("Stockage : json ({})", base.display());
            if base.join("scrat.db").exists() {
                note.push_str(
                    "\n  scrat.db présent, ignoré en mode json : si le serveur a écrit en mode sqlite \
                     depuis la bascule, ces écritures ne sont pas dans les JSON (voir --dump-json).",
                );
            }
            Ok((Arc::new(JsonStore::new(base)), note))
        }
        #[cfg(feature = "sqlite")]
        Backend::Sqlite => {
            use crate::storage::migrate::{open_for_server, Opening};
            let (store, opening) = open_for_server(&base, reimport).map_err(|e| e.to_string())?;
            let mut note = format!("Stockage : sqlite ({})", store.db_path().display());
            match opening {
                Opening::Existing => {}
                Opening::Fresh => note.push_str(" — base neuve"),
                Opening::Migrated { report, set_aside } => {
                    note.push_str(" — JSON importés au démarrage\n");
                    note.push_str(report.render().trim_end());
                    if let Some(slot) = set_aside {
                        note.push_str(&format!("\n  ancienne base mise de côté : {}", slot.display()));
                    }
                }
            }
            Ok((Arc::new(store), note))
        }
        #[cfg(not(feature = "sqlite"))]
        Backend::Sqlite => {
            let _ = reimport;
            Err("SCRAT_STORAGE=sqlite : ce binaire est compilé sans SQLite (cargo build --features sqlite)".into())
        }
    }
}

fn data_dir(env: &CliEnv) -> Result<PathBuf, String> {
    crate::storage::resolve_data_dir(env.data_dir.clone()).map_err(|_| "la variable SCRAT_DATA_DIR est obligatoire".to_string())
}

/// Exécute une commande d'exploitation. `out` : résultat, `err` : erreurs.
pub fn run(args: &[String], env: &CliEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let command = args.first().map(String::as_str).unwrap_or("");
    let rest: Vec<&str> = args.iter().skip(1).map(String::as_str).collect();
    let result = match command {
        "--help" | "-h" => {
            let _ = write!(out, "{USAGE}");
            return 0;
        }
        "--print-login-url" if rest.is_empty() => print_login_url(env, out),
        #[cfg(feature = "sqlite")]
        "--migrate-storage" if rest.is_empty() => sqlite_cmds::migrate_storage(env, out),
        #[cfg(feature = "sqlite")]
        "--verify-storage" if rest.iter().all(|a| ["--against-db", "--offline"].contains(a)) => {
            sqlite_cmds::verify_storage(env, rest.contains(&"--against-db"), rest.contains(&"--offline"), out)
        }
        #[cfg(feature = "sqlite")]
        "--dump-json" if rest.len() == 1 => sqlite_cmds::dump_json(env, rest[0], out),
        #[cfg(feature = "sqlite")]
        "--backup-db" if rest.len() == 1 => sqlite_cmds::backup_db(env, rest[0], out),
        #[cfg(feature = "sqlite")]
        "--purge-orphans" if rest.is_empty() || rest == ["--apply"] => {
            sqlite_cmds::purge_orphans(env, !rest.is_empty(), out)
        }
        #[cfg(not(feature = "sqlite"))]
        "--migrate-storage" | "--verify-storage" | "--dump-json" | "--backup-db" | "--purge-orphans" => {
            let _ = writeln!(err, "{command} : ce binaire est compilé sans SQLite (cargo build --features sqlite)");
            return 2;
        }
        _ => {
            let _ = writeln!(err, "Commande inconnue ou arguments invalides : {}\n\n{USAGE}", args.join(" "));
            return 2;
        }
    };
    match result {
        Ok(code) => code,
        Err(e) => {
            let _ = writeln!(err, "{command} : {e}");
            1
        }
    }
}

/// Le lien de première connexion, depuis la configuration existante (jamais
/// créée ici) : JSON (`config.json`), ou la base en mode sqlite.
fn print_login_url(env: &CliEnv, out: &mut dyn Write) -> Result<i32, String> {
    let base = data_dir(env)?;
    let backend = Backend::from_env(env.storage.as_deref())?;
    let config = match backend {
        #[cfg(feature = "sqlite")]
        Backend::Sqlite if base.join(crate::storage::sqlite::DB_FILE).exists() => {
            crate::storage::SqliteStore::open(&base).and_then(|s| s.config()).map_err(|e| e.to_string())?
        }
        _ => JsonStore::open_read_only(&base).config().map_err(|e| e.to_string())?,
    };
    let Some(config) = config else {
        return Err(format!("aucun code d'accès dans {} : le serveur n'y a jamais démarré", base.display()));
    };
    let (_, port) = crate::web_server::listen_addr(env.bind.clone(), env.port.clone(), config.port)?;
    let _ = writeln!(out, "{}", crate::web_server::first_login_url(env.public_url.as_deref(), port, &config.web_token));
    Ok(0)
}

#[cfg(feature = "sqlite")]
mod sqlite_cmds {
    use super::{data_dir, CliEnv};
    use crate::storage::migrate::{self, DbState, MigrationError};
    use crate::storage::sqlite::DB_FILE;
    use crate::storage::SqliteStore;
    use std::io::Write;
    use std::path::Path;

    fn existing_db(base: &Path) -> Result<SqliteStore, String> {
        let db = base.join(DB_FILE);
        if !db.exists() {
            return Err(format!("{} n'existe pas", db.display()));
        }
        SqliteStore::open(base).map_err(|e| e.to_string())
    }

    pub fn migrate_storage(env: &CliEnv, out: &mut dyn Write) -> Result<i32, String> {
        let base = data_dir(env)?;
        let mut set_aside = None;
        if base.join(DB_FILE).exists() {
            match migrate::db_state(&base).map_err(|e| e.to_string())? {
                DbState::UpToDate { imported_at } => {
                    let _ = writeln!(out, "scrat.db déjà importée ({imported_at}) et JSON inchangés : rien à faire.");
                    return Ok(0);
                }
                DbState::Native => {
                    return Err("scrat.db a été créée en mode sqlite, sans JSON à importer : rien à migrer".into())
                }
                state if env.reimport => {
                    set_aside = Some(migrate::set_db_aside(&base, "avant-reimport").map_err(|e| e.to_string())?);
                    let _ = writeln!(out, "SCRAT_SQLITE_REIMPORT=1 : ancienne base ({state:?}) mise de côté.");
                }
                DbState::Stale { imported_at, changes } => {
                    return Err(format!(
                        "scrat.db (importée le {imported_at}) est périmée : {}. \
                         SCRAT_SQLITE_REIMPORT=1 pour la mettre de côté et réimporter.",
                        changes.join(", ")
                    ))
                }
                DbState::Unrelated => {
                    return Err("scrat.db existe sans import des JSON présents. \
                                SCRAT_SQLITE_REIMPORT=1 pour la mettre de côté et importer."
                        .into())
                }
            }
        }
        match migrate::migrate(&base) {
            Ok(report) => {
                let _ = write!(out, "{}", report.render());
                if let Some(slot) = set_aside {
                    let _ = writeln!(out, "Ancienne base : {}", slot.display());
                }
                let _ = writeln!(
                    out,
                    "Les JSON n'ont pas été modifiés. Suite : scrat-server --verify-storage --against-db, \
                     puis SCRAT_STORAGE=sqlite."
                );
                Ok(0)
            }
            Err(e @ MigrationError::Audit(_)) => Err(e.to_string()),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn verify_storage(env: &CliEnv, against_db: bool, offline: bool, out: &mut dyn Write) -> Result<i32, String> {
        let base = data_dir(env)?;
        let prices = crate::price_history::PriceCache::from_cache_dir(env.cache_dir.clone()).load();
        let today = chrono::Local::now().date_naive();
        let opts = crate::verify::VerifyOptions { against_db, offline };
        let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
        let report = runtime
            .block_on(crate::verify::verify_storage(&base, &prices, opts, today))
            .map_err(|e| e.to_string())?;
        let _ = write!(out, "{}", report.render());
        Ok(if report.ok() { 0 } else { 1 })
    }

    pub fn dump_json(env: &CliEnv, dest: &str, out: &mut dyn Write) -> Result<i32, String> {
        let base = data_dir(env)?;
        let store = existing_db(&base)?;
        let report = migrate::dump_json(&store, Path::new(dest)).map_err(|e| e.to_string())?;
        let _ = writeln!(out, "Dossier JSON écrit et relu à l'identique : {}", report.dest.display());
        for f in &report.files {
            let _ = writeln!(out, "  {f}");
        }
        let _ = writeln!(
            out,
            "Retour en json (serveur arrêté) : mettre ces fichiers à la place des JSON du dossier de données, \
             puis SCRAT_STORAGE=json (voir docs/runbook-bascule-sqlite.md)."
        );
        Ok(0)
    }

    pub fn backup_db(env: &CliEnv, file: &str, out: &mut dyn Write) -> Result<i32, String> {
        let base = data_dir(env)?;
        let store = existing_db(&base)?;
        let target = Path::new(file);
        store.backup_to(target).map_err(|e| e.to_string())?;
        drop(store);
        let stats = crate::storage::sqlite::check_copy(target).map_err(|e| format!("copie invalide : {e}"))?;
        let _ = writeln!(out, "Copie cohérente : {} ({stats})", target.display());
        Ok(0)
    }

    pub fn purge_orphans(env: &CliEnv, apply: bool, out: &mut dyn Write) -> Result<i32, String> {
        let base = data_dir(env)?;
        let report = migrate::purge_orphans(&base, apply).map_err(|e| e.to_string())?;
        if report.audit.is_clean() {
            let _ = writeln!(out, "Aucun orphelin ni doublon dans les JSON de {}.", base.display());
            return Ok(0);
        }
        let _ = write!(out, "{}", report.audit.render());
        match &report.backup {
            Some(backup) if report.applied => {
                let _ = writeln!(out, "Orphelins retirés. Copie des JSON d'avant : {backup}");
                Ok(0)
            }
            _ => {
                if !report.audit.orphans.is_empty() {
                    let _ = writeln!(
                        out,
                        "Aperçu seulement. Pour retirer ces orphelins (les JSON sont d'abord copiés dans \
                         _backups/<date>-avant-purge-orphelins/), serveur arrêté : scrat-server --purge-orphans --apply"
                    );
                }
                Ok(1)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "sqlite")]
    use crate::storage::{ops, Profile};
    use crate::testutil::TempDir;
    use std::path::Path;

    fn env_for(dir: &Path) -> CliEnv {
        CliEnv {
            data_dir: Some(dir.display().to_string()),
            // Jamais le cache des cours de la machine qui lance les tests.
            cache_dir: Some(dir.join("cache").display().to_string()),
            ..CliEnv::default()
        }
    }

    fn call(args: &[&str], env: &CliEnv) -> (i32, String, String) {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run(&args, env, &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    #[cfg(feature = "sqlite")]
    fn profile(id: &str) -> Profile {
        Profile { id: id.into(), name: id.into(), color: "#000".into() }
    }

    fn listing(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort();
        names
    }

    #[test]
    fn unknown_or_malformed_commands_are_refused_without_touching_anything() {
        let dir = TempDir::new("cli-usage");
        let env = env_for(dir.path());
        for args in [
            &["--migrate-storge"][..],
            &["--verify-storage", "--force"],
            &["--dump-json"],
            &["--backup-db", "a", "b"],
            &["--purge-orphans", "--yes"],
            &["--print-login-url", "x"],
            &["serve"],
        ] {
            let (code, out, err) = call(args, &env);
            assert_eq!(code, 2, "{args:?}");
            let refused = err.contains("Usage") || (cfg!(not(feature = "sqlite")) && err.contains("sans SQLite"));
            assert!(out.is_empty() && refused, "{args:?} : {err}");
        }
        let (code, out, _) = call(&["--help"], &env);
        assert_eq!(code, 0);
        assert!(out.contains("--migrate-storage") && out.contains("SCRAT_STORAGE"));
        let (code, _, err) = call(&["--print-login-url"], &CliEnv::default());
        assert_eq!(code, 1);
        assert!(err.contains("SCRAT_DATA_DIR"), "{err}");
        assert!(listing(dir.path()).is_empty(), "rien d'écrit");
    }

    #[test]
    fn print_login_url_reads_the_access_code_and_never_creates_it() {
        let dir = TempDir::new("cli-login-url");
        let mut env = env_for(dir.path());
        let (code, _, err) = call(&["--print-login-url"], &env);
        assert_eq!(code, 1);
        assert!(err.contains("aucun code d'accès"), "{err}");
        assert!(listing(dir.path()).is_empty(), "aucun code créé par la commande");

        let (config, _) = JsonStore::new(dir.path()).config_or_init().unwrap();
        let (code, out, _) = call(&["--print-login-url"], &env);
        assert_eq!((code, out), (0, format!("http://localhost:3001/?token={}\n", config.web_token)));
        env.port = Some("4000".into());
        env.public_url = Some("https://scrat.tailnet.ts.net/".into());
        let (_, out, _) = call(&["--print-login-url"], &env);
        assert_eq!(out, format!("https://scrat.tailnet.ts.net/?token={}\n", config.web_token));
        env.storage = Some("mongo".into());
        assert_eq!(call(&["--print-login-url"], &env).0, 1, "SCRAT_STORAGE invalide");
    }

    #[test]
    fn json_storage_stays_the_default_and_writes_nothing_at_opening() {
        let dir = TempDir::new("cli-open-json");
        let (store, note) = open_server_store(dir.path().to_path_buf(), Backend::Json, false).unwrap();
        assert_eq!(store.backend(), Backend::Json);
        assert_eq!(note, format!("Stockage : json ({})", dir.path().display()));
        assert!(listing(dir.path()).is_empty());
        std::fs::write(dir.path().join("scrat.db"), "").unwrap();
        let (_, note) = open_server_store(dir.path().to_path_buf(), Backend::Json, false).unwrap();
        assert!(note.contains("scrat.db présent, ignoré en mode json"), "{note}");
    }

    #[cfg(not(feature = "sqlite"))]
    #[test]
    fn without_sqlite_the_sqlite_commands_and_storage_are_refused() {
        let dir = TempDir::new("cli-no-sqlite");
        let env = env_for(dir.path());
        assert_eq!(call(&["--migrate-storage"], &env).0, 2);
        assert_eq!(call(&["--verify-storage"], &env).0, 2);
        assert!(open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).is_err());
        assert!(listing(dir.path()).is_empty());
    }

    #[cfg(feature = "sqlite")]
    #[test]
    fn sqlite_storage_imports_the_json_at_first_start_then_reopens() {
        let dir = TempDir::new("cli-open-sqlite");
        let json = JsonStore::new(dir.path());
        ops::add_profile(&json, profile("eva")).unwrap();
        ops::set_currency(&json, "eva", "USD".into()).unwrap();
        let (config, _) = json.config_or_init().unwrap();

        let (store, note) = open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).unwrap();
        assert_eq!(store.backend(), Backend::Sqlite);
        assert!(note.contains("JSON importés au démarrage") && note.contains("eva : 0 compte(s)"), "{note}");
        assert_eq!(store.load_data("eva").unwrap().currency, "USD");
        let (imported, created) = store.config_or_init().unwrap();
        assert_eq!((imported.web_token, created), (config.web_token.clone(), false), "même code d'accès, pas de nouveau lien");
        drop(store);
        let (_, note) = open_server_store(dir.path().to_path_buf(), Backend::Sqlite, false).unwrap();
        assert_eq!(note, format!("Stockage : sqlite ({})", dir.path().join("scrat.db").display()));

        // Le lien de connexion vient alors de la base.
        let mut env = env_for(dir.path());
        env.storage = Some("sqlite".into());
        let (code, out, _) = call(&["--print-login-url"], &env);
        assert_eq!((code, out), (0, format!("http://localhost:3001/?token={}\n", config.web_token)));
    }

    #[cfg(feature = "sqlite")]
    #[test]
    fn the_runbook_commands_chain_on_a_json_folder() {
        let dir = TempDir::new("cli-runbook");
        let json = JsonStore::new(dir.path());
        ops::add_profile(&json, profile("eva")).unwrap();
        let account = ops::add_account(&json, "eva", "PEA".into(), crate::storage::EnvelopeType::Pea, 100.0, 0.0, None, None).unwrap();
        ops::add_entry(&json, "eva", account.id, chrono::NaiveDate::from_ymd_opt(2026, 1, 31).unwrap(), 0.0, 150.0, false).unwrap();
        json.config_or_init().unwrap();
        let mut env = env_for(dir.path());

        let (code, out, err) = call(&["--verify-storage", "--offline"], &env);
        assert_eq!(code, 0, "{out}{err}");
        assert!(out.contains("Résultat : 0 écart"), "{out}");
        let (code, out, err) = call(&["--purge-orphans"], &env);
        assert_eq!(code, 0, "{out}{err}");
        let (code, out, err) = call(&["--migrate-storage"], &env);
        assert_eq!(code, 0, "{out}{err}");
        assert!(out.contains("eva : 1 compte(s), 1 saisie(s)") && out.contains("--verify-storage --against-db"), "{out}");
        let (code, out, _) = call(&["--migrate-storage"], &env);
        assert_eq!(code, 0);
        assert!(out.contains("rien à faire"), "{out}");
        let (code, out, err) = call(&["--verify-storage", "--against-db", "--offline"], &env);
        assert_eq!(code, 0, "{out}{err}");

        let copy = dir.path().join("_backups").join("copie.db");
        let target = copy.display().to_string();
        let (code, out, err) = call(&["--backup-db", &target], &env);
        assert_eq!(code, 0, "{out}{err}");
        assert!(out.contains("intégrité ok, 1 profil(s), 1 saisie(s)"), "{out}");
        let (code, _, err) = call(&["--backup-db", &target], &env);
        assert_eq!(code, 1, "jamais d'écrasement");
        assert!(err.contains("existe déjà"), "{err}");

        let dump = TempDir::new("cli-runbook-dump");
        let dest = dump.path().join("json").display().to_string();
        let (code, out, err) = call(&["--dump-json", &dest], &env);
        assert_eq!(code, 0, "{out}{err}");
        assert!(out.contains("eva/data.json") && out.contains("relu à l'identique"), "{out}");

        // JSON modifiés après l'import : --migrate-storage refuse, sauf réimport.
        ops::set_currency(&json, "eva", "CHF".into()).unwrap();
        let (code, _, err) = call(&["--migrate-storage"], &env);
        assert_eq!(code, 1);
        assert!(err.contains("périmée") && err.contains("eva/data.json"), "{err}");
        env.reimport = true;
        let (code, out, err) = call(&["--migrate-storage"], &env);
        assert_eq!(code, 0, "{out}{err}");
        assert!(out.contains("mise de côté"), "{out}");
        let (code, out, _) = call(&["--verify-storage", "--against-db", "--offline"], &env);
        assert_eq!(code, 0, "{out}");
    }
}
