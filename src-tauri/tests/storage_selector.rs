//! Le binaire `scrat-server` et `SCRAT_STORAGE` : json par défaut (rien ne
//! change), sqlite sur demande (JSON importés par `--migrate-storage`, jamais
//! au démarrage ni modifiés), valeur inconnue refusée, arrêt propre sur
//! SIGTERM. Chaque serveur est lancé avec son propre environnement et un port
//! libre ; celui du processus de test n'est pas touché.

mod common;

use scrat_lib::storage::{ops, Profile};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn server(data: &Path, port: u16, storage: Option<&str>) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_scrat-server"));
    cmd.env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("SCRAT_DATA_DIR", data)
        .env("SCRAT_CACHE_DIR", data.join("cache"))
        .env("SCRAT_BIND", "127.0.0.1")
        .env("SCRAT_PORT", port.to_string())
        // Aucun cours téléchargé pendant le test.
        .env("HTTPS_PROXY", "http://127.0.0.1:9")
        .env("HTTP_PROXY", "http://127.0.0.1:9")
        .current_dir(data)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(s) = storage {
        cmd.env("SCRAT_STORAGE", s);
    }
    cmd
}

fn get(port: u16, path: &str, token: Option<&str>) -> Option<(u16, String)> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
    write!(stream, "GET {path} HTTP/1.0\r\nHost: localhost\r\n{auth}\r\n").ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    let status = raw.split_whitespace().nth(1)?.parse().ok()?;
    let body = raw.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    Some((status, body))
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(mut cmd: Command, port: u16) -> Running {
    let child = Running(cmd.spawn().expect("scrat-server se lance"));
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if get(port, "/healthz", None).is_some_and(|(s, _)| s == 200) {
            return child;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("/healthz ne répond pas sur {port}");
}

fn files(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(base: &Path, cur: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for e in std::fs::read_dir(cur).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else {
                out.insert(p.strip_prefix(base).unwrap().to_string_lossy().to_string(), std::fs::read(&p).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, dir, &mut out);
    out
}

#[test]
fn an_unknown_storage_value_refuses_to_start() {
    let t = common::TestEnv::new("selector-unknown");
    let output = server(&t.data_dir(), free_port(), Some("postgres")).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&output.stderr).contains("SCRAT_STORAGE invalide"));
    assert!(files(&t.data_dir()).is_empty(), "rien d'écrit");
}

#[test]
fn json_stays_the_default_backend() {
    let t = common::TestEnv::new("selector-json");
    ops::add_profile(t.store(), Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();
    let port = free_port();
    let _server = start(server(&t.data_dir(), port, None), port);
    let (_, body) = get(port, "/healthz", None).unwrap();
    let health: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(health["storage"], "json");
    assert!(!t.data_dir().join("scrat.db").exists(), "aucune base en mode json");
}

fn post(port: u16, path: &str, token: &str, body: &str) -> Option<(u16, String)> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    write!(
        stream,
        "POST {path} HTTP/1.0\r\nHost: localhost\r\nAuthorization: Bearer {token}\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    let status = raw.split_whitespace().nth(1)?.parse().ok()?;
    Some((status, raw.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default()))
}

/// SIGTERM (`docker compose stop`, le serveur est le PID 1 du conteneur) :
/// arrêt propre en moins de 10 s, code 0 ; en sqlite, la base est fermée,
/// son journal WAL replié et effacé.
#[cfg(unix)]
fn stops_cleanly_on_sigterm(storage: &str) {
    let t = common::TestEnv::new(&format!("selector-sigterm-{storage}"));
    let port = free_port();
    let mut running = start(server(&t.data_dir(), port, Some(storage)), port);
    let login = server(&t.data_dir(), port, Some(storage)).arg("--print-login-url").output().unwrap();
    let url = String::from_utf8_lossy(&login.stdout).trim().to_string();
    let token = url.split("token=").nth(1).expect("lien de connexion").to_string();
    let (status, body) = post(port, "/api/profiles", &token, r##"{"id":"eva","name":"Eva","color":"#000"}"##).unwrap();
    assert_eq!(status, 200, "{body}");
    if storage == "sqlite" {
        assert!(t.data_dir().join("scrat.db-wal").exists(), "WAL actif serveur en marche");
    }

    let begin = Instant::now();
    let killed = Command::new("kill").args(["-TERM", &running.0.id().to_string()]).status().unwrap();
    assert!(killed.success());
    let status = loop {
        if let Some(status) = running.0.try_wait().unwrap() {
            break status;
        }
        assert!(begin.elapsed() < Duration::from_secs(10), "toujours en marche 10 s après SIGTERM");
        std::thread::sleep(Duration::from_millis(20));
    };
    assert!(status.success(), "{status:?}");
    for f in ["scrat.db-wal", "scrat.db-shm"] {
        assert!(!t.data_dir().join(f).exists(), "{f} laissé après l'arrêt");
    }
}

#[cfg(all(unix, feature = "sqlite"))]
#[test]
fn sigterm_closes_the_sqlite_base_and_removes_its_wal() {
    stops_cleanly_on_sigterm("sqlite");
}

#[cfg(unix)]
#[test]
fn sigterm_stops_the_json_server_quickly() {
    stops_cleanly_on_sigterm("json");
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite_serves_the_json_after_the_migration_command_and_never_imports_at_start() {
    let t = common::TestEnv::new("selector-sqlite");
    let s = t.store();
    ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();
    let account =
        ops::add_account(s, "eva", "PEA".into(), scrat_lib::storage::EnvelopeType::Pea, 100.0, 0.0, None, None).unwrap();
    ops::add_entry(s, "eva", account.id, chrono::NaiveDate::from_ymd_opt(2026, 1, 31).unwrap(), 0.0, 150.0, false).unwrap();
    let token = s.config_or_init().unwrap().0.web_token;

    // Le même tableau de bord en json puis en sqlite.
    let port = free_port();
    let json_all = {
        let _server = start(server(&t.data_dir(), port, Some("json")), port);
        get(port, "/api/all/eva", Some(&token)).unwrap()
    };
    assert_eq!(json_all.0, 200);
    let before = files(&t.data_dir());

    // Sans --migrate-storage, le serveur sqlite refuse de démarrer.
    let refused = server(&t.data_dir(), free_port(), Some("sqlite")).output().unwrap();
    assert_eq!(refused.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&refused.stderr).contains("--migrate-storage"));
    assert_eq!(files(&t.data_dir()), before, "rien d'écrit");
    let migrated = server(&t.data_dir(), 1, Some("sqlite")).arg("--migrate-storage").output().unwrap();
    assert!(migrated.status.success(), "{}", String::from_utf8_lossy(&migrated.stderr));

    let port = free_port();
    let server_sqlite = start(server(&t.data_dir(), port, Some("sqlite")), port);
    let (_, body) = get(port, "/healthz", None).unwrap();
    assert_eq!(serde_json::from_str::<serde_json::Value>(&body).unwrap()["storage"], "sqlite");
    let sqlite_all = get(port, "/api/all/eva", Some(&token)).unwrap();
    assert_eq!(sqlite_all.0, 200, "même code d'accès, importé avec les données");
    let (a, b): (serde_json::Value, serde_json::Value) =
        (serde_json::from_str(&json_all.1).unwrap(), serde_json::from_str(&sqlite_all.1).unwrap());
    assert_eq!(a, b, "même /api/all en json et en sqlite");
    drop(server_sqlite);

    let after = files(&t.data_dir());
    for (path, content) in &before {
        assert_eq!(after.get(path), Some(content), "{path} intact");
    }
    assert!(after.contains_key("scrat.db"));
    assert!(after.keys().any(|p| p.starts_with("_backups/daily/scrat-")), "copie quotidienne : {:?}", after.keys());
    let output = server(&t.data_dir(), 1, Some("sqlite")).arg("--print-login-url").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), format!("http://localhost:1/?token={token}"));
}
