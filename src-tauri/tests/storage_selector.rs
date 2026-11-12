//! Le binaire `scrat-server` et `SCRAT_STORAGE` : json par défaut (rien ne
//! change), sqlite sur demande (JSON importés au démarrage, jamais modifiés),
//! valeur inconnue refusée. Chaque serveur est lancé avec son propre
//! environnement et un port libre ; celui du processus de test n'est pas touché.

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
    ops::add_profile(t.store(), Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into() }).unwrap();
    let port = free_port();
    let _server = start(server(&t.data_dir(), port, None), port);
    let (_, body) = get(port, "/healthz", None).unwrap();
    let health: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(health["storage"], "json");
    assert!(!t.data_dir().join("scrat.db").exists(), "aucune base en mode json");
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite_imports_the_json_at_first_start_and_serves_the_same_data() {
    let t = common::TestEnv::new("selector-sqlite");
    let s = t.store();
    ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into() }).unwrap();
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
