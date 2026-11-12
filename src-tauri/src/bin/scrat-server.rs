//! Entrée headless pour l'hébergement serveur (Linux/Docker) : démarre le serveur
//! web Axum SANS l'app Tauri. Le répertoire de données DOIT venir de SCRAT_DATA_DIR.
//!
//! Variables : SCRAT_DATA_DIR (obligatoire), SCRAT_STORAGE (`json` par défaut,
//! ou `sqlite` : `scrat.db` dans le dossier de données, importée des JSON par
//! `--migrate-storage`, jamais au démarrage), SCRAT_JSON_IGNORE_DB=1 (mode json
//! malgré une `scrat.db` qui a des écritures absentes des JSON), SCRAT_BIND
//! (défaut 127.0.0.1), SCRAT_PORT (défaut : port de la configuration, 3001),
//! SCRAT_PUBLIC_URL (adresse affichée dans le lien de première connexion),
//! SCRAT_CACHE_DIR (cache des cours).
//!
//! SIGTERM / SIGINT : arrêt propre (requêtes en cours terminées, 5 s au plus),
//! store fermé (en sqlite : WAL replié, `-wal` et `-shm` effacés), sortie 0.
//!
//! `scrat-server --healthcheck` : interroge /healthz en local et sort en 0/1
//! (HEALTHCHECK Docker, sans curl dans l'image).
//!
//! `scrat-server --sqlite-selftest` : crée une base SQLite WAL jetable dans le
//! dossier temporaire, y écrit puis la relit, affiche la version de SQLite et
//! sort en 0/1 (2 si le binaire est compilé sans la feature `sqlite`). Ne
//! touche pas à SCRAT_DATA_DIR.
//!
//! Commandes d'exploitation (migration, vérification, retour en JSON,
//! sauvegarde de la base, lien de connexion, purge des orphelins) :
//! `scrat-server --help` et `scrat_lib::cli`.

use scrat_lib::ctx::AppCtx;
use scrat_lib::price_history::PriceCache;
use scrat_lib::storage::Backend;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

fn healthcheck() -> i32 {
    let port = std::env::var("SCRAT_PORT").ok().and_then(|p| p.trim().parse::<u16>().ok()).unwrap_or(3001);
    let host = match std::env::var("SCRAT_BIND").ok().as_deref().map(str::trim) {
        Some("") | Some("0.0.0.0") | Some("::") | None => "127.0.0.1".to_string(),
        Some(h) if h.contains(':') => format!("[{h}]"),
        Some(h) => h.to_string(),
    };
    let addr = format!("{host}:{port}");
    let probe = || -> std::io::Result<bool> {
        let sock = addr.parse().map_err(|_| std::io::Error::other("adresse invalide"))?;
        let mut stream = TcpStream::connect_timeout(&sock, Duration::from_secs(3))?;
        stream.set_read_timeout(Some(Duration::from_secs(3)))?;
        stream.write_all(b"GET /healthz HTTP/1.0\r\nHost: localhost\r\n\r\n")?;
        let mut head = [0u8; 16];
        let n = stream.read(&mut head)?;
        let status = String::from_utf8_lossy(&head[..n]);
        Ok(status.starts_with("HTTP/1.1 200") || status.starts_with("HTTP/1.0 200"))
    };
    match probe() {
        Ok(true) => 0,
        Ok(false) => { eprintln!("healthcheck: /healthz ne répond pas 200 sur {addr}"); 1 }
        Err(e) => { eprintln!("healthcheck: {addr} injoignable : {e}"); 1 }
    }
}

#[cfg(feature = "sqlite")]
fn sqlite_selftest() -> i32 {
    match scrat_lib::sqlite_selftest::run() {
        Ok(report) => {
            println!("{report}");
            println!("sqlite-selftest: OK");
            0
        }
        Err(e) => {
            eprintln!("sqlite-selftest: échec : {e}");
            1
        }
    }
}

#[cfg(not(feature = "sqlite"))]
fn sqlite_selftest() -> i32 {
    eprintln!("sqlite-selftest: binaire compilé sans la feature `sqlite` (cargo build --features sqlite)");
    2
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None => {}
        Some("--healthcheck") => std::process::exit(healthcheck()),
        Some("--sqlite-selftest") => std::process::exit(sqlite_selftest()),
        // Toute autre option est une commande d'exploitation (ou une faute de
        // frappe) : jamais un démarrage du serveur.
        Some(_) => {
            let env = scrat_lib::cli::CliEnv::from_process();
            let code = scrat_lib::cli::run(&args, &env, &mut std::io::stdout(), &mut std::io::stderr());
            std::process::exit(code);
        }
    }

    // Sur un serveur on ne veut jamais le répertoire par défaut : échec bruyant.
    // Une variable vide (`SCRAT_DATA_DIR=""`) doit être traitée comme absente,
    // sinon le serveur persisterait silencieusement dans son cwd (`/app` en
    // conteneur, éphémère) au lieu d'échouer bruyamment. Les variables sont lues
    // ici, une fois : le reste du serveur reçoit le store et le cache des cours
    // (AppCtx) et ne relit jamais l'environnement.
    let data_dir = match scrat_lib::storage::resolve_data_dir(std::env::var("SCRAT_DATA_DIR").ok()) {
        Ok(dir) => dir,
        Err(_) => {
            eprintln!("scrat-server: la variable SCRAT_DATA_DIR est obligatoire");
            std::process::exit(1);
        }
    };
    // SCRAT_STORAGE : json (défaut) ou sqlite. Aucun import au démarrage
    // (scrat-server --migrate-storage) ; refus d'une base sans rapport avec
    // les JSON, et en json d'une base qui a des écritures absentes des JSON
    // (sauf SCRAT_JSON_IGNORE_DB=1). Échec = sortie 1.
    let backend = match Backend::from_env(std::env::var("SCRAT_STORAGE").ok().as_deref()) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("scrat-server: {e}");
            std::process::exit(1);
        }
    };
    let ignore_db = std::env::var("SCRAT_JSON_IGNORE_DB").is_ok_and(|v| v.trim() == "1");
    let store = match scrat_lib::cli::open_server_store(data_dir, backend, ignore_db) {
        Ok((store, note)) => {
            println!("{note}");
            store
        }
        Err(e) => {
            eprintln!("scrat-server: {e}");
            std::process::exit(1);
        }
    };
    let prices = PriceCache::from_cache_dir(std::env::var("SCRAT_CACHE_DIR").ok());
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("scrat-server: runtime tokio : {e}");
            std::process::exit(1);
        }
    };
    // Gestionnaires posés avant de servir : PID 1 d'un conteneur, le
    // processus ignorerait sinon SIGTERM (docker compose stop attendrait 10 s
    // puis le tuerait, base ouverte).
    let shutdown = {
        let _guard = runtime.enter();
        match shutdown_signal() {
            Ok(signal) => signal,
            Err(e) => {
                eprintln!("scrat-server: signaux d'arrêt : {e}");
                std::process::exit(1);
            }
        }
    };

    let store_ref = Arc::downgrade(&store);
    let served = runtime.block_on(scrat_lib::web_server::serve(AppCtx::new(store, prices), shutdown));
    // Les tâches de fond (cours) rendent leur référence au store : fermé
    // juste après, il replie le WAL dans la base et efface -wal et -shm.
    runtime.shutdown_timeout(Duration::from_secs(2));
    let code = match served {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("scrat-server: {e}");
            1
        }
    };
    if store_ref.strong_count() == 0 {
        println!("Arrêt : stockage fermé.");
    } else {
        eprintln!("scrat-server: stockage encore utilisé à l'arrêt : fermeture non garantie (le journal sera rejoué au prochain démarrage).");
    }
    std::process::exit(code);
}

/// SIGTERM (docker compose stop) ou SIGINT (Ctrl-C), écoutés dès l'appel.
fn shutdown_signal() -> std::io::Result<impl std::future::Future<Output = ()> + Send + 'static> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = signal(SignalKind::terminate())?;
        let mut int = signal(SignalKind::interrupt())?;
        Ok(async move {
            tokio::select! {
                _ = term.recv() => {}
                _ = int.recv() => {}
            }
        })
    }
    #[cfg(not(unix))]
    {
        Ok(async {
            let _ = tokio::signal::ctrl_c().await;
        })
    }
}
