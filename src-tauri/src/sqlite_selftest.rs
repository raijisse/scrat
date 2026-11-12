//! Auto-test de SQLite (`scrat-server --sqlite-selftest`, feature `sqlite`).
//!
//! Prouve, sur la machine où le binaire tourne (conteneur de la VM compris),
//! que le SQLite embarqué (`rusqlite`, `bundled`) fait ce dont le stockage
//! aura besoin : base en WAL, tables STRICT, transaction `BEGIN IMMEDIATE`,
//! relecture après réouverture, clés étrangères différées (orpheline refusée,
//! cascade), `integrity_check` et `VACUUM INTO` (copie d'une base en marche).
//!
//! Ne lit ni n'écrit SCRAT_DATA_DIR : une base jetable dans le dossier
//! temporaire du système, supprimée à la fin.

use rusqlite::{params, Connection, TransactionBehavior};
use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Ce que l'auto-test a constaté, affiché par `scrat-server`.
#[derive(Debug, Clone, PartialEq)]
pub struct Report {
    pub sqlite_version: String,
    pub journal_mode: String,
    pub rows: usize,
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(f, "SQLite {} (embarqué)", self.sqlite_version)?;
        writeln!(f, "  journal_mode = {}, synchronous = FULL, foreign_keys = on", self.journal_mode)?;
        writeln!(f, "  {} lignes écrites en transaction, relues identiques après réouverture", self.rows)?;
        writeln!(f, "  clés étrangères : orpheline refusée au COMMIT, suppression en cascade")?;
        write!(f, "  integrity_check = ok, VACUUM INTO = ok")
    }
}

/// Montants écrits puis relus : un zéro négatif et des décimales non exactes.
const AMOUNTS: [f64; 3] = [-0.0, 1234.56, 0.1 + 0.2];

/// Lance l'auto-test dans un dossier temporaire neuf, supprimé ensuite.
pub fn run() -> Result<Report, String> {
    let dir = scratch_dir()?;
    let result = run_in(&dir);
    let _ = std::fs::remove_dir_all(&dir);
    result
}

fn scratch_dir() -> Result<PathBuf, String> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("scrat-sqlite-selftest-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("dossier temporaire {} : {e}", dir.display()))?;
    Ok(dir)
}

fn sql(context: &str) -> impl Fn(rusqlite::Error) -> String + '_ {
    move |e| format!("{context} : {e}")
}

fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(sql("ouverture"))?;
    conn.busy_timeout(Duration::from_secs(5)).map_err(sql("busy_timeout"))?;
    conn.execute_batch("PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;")
        .map_err(sql("pragmas"))?;
    Ok(conn)
}

fn journal_mode(conn: &Connection) -> Result<String, String> {
    conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(sql("journal_mode"))
}

/// L'auto-test dans `dir` (qui doit exister et être vide de `selftest.db`).
pub fn run_in(dir: &Path) -> Result<Report, String> {
    let db = dir.join("selftest.db");

    // 1. Création : WAL, schéma STRICT, écriture en une transaction IMMEDIATE.
    {
        let mut conn = open(&db)?;
        let mode: String = conn
            .query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))
            .map_err(sql("journal_mode = WAL"))?;
        if mode != "wal" {
            return Err(format!("journal_mode = {mode} au lieu de wal"));
        }
        conn.execute_batch(
            "CREATE TABLE parent (id TEXT PRIMARY KEY, label TEXT NOT NULL) STRICT;
             CREATE TABLE child (
                 parent_id TEXT NOT NULL REFERENCES parent(id)
                     ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
                 ord INTEGER NOT NULL,
                 amount REAL NOT NULL,
                 PRIMARY KEY (parent_id, ord)
             ) STRICT;",
        )
        .map_err(sql("schéma STRICT"))?;

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql("BEGIN IMMEDIATE"))?;
        tx.execute("INSERT INTO parent (id, label) VALUES (?1, ?2)", params!["p1", "Épargne"])
            .map_err(sql("insertion parent"))?;
        for (ord, amount) in AMOUNTS.iter().enumerate() {
            tx.execute("INSERT INTO child (parent_id, ord, amount) VALUES (?1, ?2, ?3)", params!["p1", ord as i64, amount])
                .map_err(sql("insertion ligne"))?;
        }
        tx.commit().map_err(sql("COMMIT"))?;
        if !dir.join("selftest.db-wal").exists() {
            return Err("pas de fichier -wal après le COMMIT".into());
        }

        // Une ligne orpheline passe l'INSERT (clé différée) mais pas le COMMIT.
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql("BEGIN IMMEDIATE"))?;
        tx.execute("INSERT INTO child (parent_id, ord, amount) VALUES ('absent', 0, 1.0)", [])
            .map_err(sql("insertion orpheline"))?;
        if tx.commit().is_ok() {
            return Err("une ligne orpheline a été acceptée : clés étrangères inactives".into());
        }
    }

    // 2. Réouverture : le mode WAL persiste, les lignes reviennent à l'identique.
    let conn = open(&db)?;
    let mode = journal_mode(&conn)?;
    if mode != "wal" {
        return Err(format!("journal_mode = {mode} après réouverture"));
    }
    let read = read_amounts(&conn, "p1")?;
    if read.len() != AMOUNTS.len() || read.iter().zip(AMOUNTS).any(|(a, b)| *a != b) {
        return Err(format!("relu {read:?} au lieu de {AMOUNTS:?}"));
    }
    let label: String = conn
        .query_row("SELECT label FROM parent WHERE id = 'p1'", [], |r| r.get(0))
        .map_err(sql("relecture parent"))?;
    if label != "Épargne" {
        return Err(format!("libellé relu {label:?}"));
    }
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(sql("integrity_check"))?;
    if integrity != "ok" {
        return Err(format!("integrity_check = {integrity}"));
    }

    // 3. Copie d'une base ouverte (sauvegarde à chaud) : VACUUM INTO.
    let copy = dir.join("copie.db");
    conn.execute("VACUUM INTO ?1", params![copy.to_string_lossy()])
        .map_err(sql("VACUUM INTO"))?;
    let copied = read_amounts(&open(&copy)?, "p1")?;
    if copied.len() != AMOUNTS.len() {
        return Err(format!("copie VACUUM INTO : {} lignes au lieu de {}", copied.len(), AMOUNTS.len()));
    }

    // 4. Suppression en cascade.
    conn.execute("DELETE FROM parent WHERE id = 'p1'", []).map_err(sql("suppression"))?;
    let left: i64 = conn
        .query_row("SELECT COUNT(*) FROM child", [], |r| r.get(0))
        .map_err(sql("comptage"))?;
    if left != 0 {
        return Err(format!("{left} lignes survivent à la suppression du parent"));
    }

    Ok(Report { sqlite_version: rusqlite::version().to_string(), journal_mode: mode, rows: read.len() })
}

fn read_amounts(conn: &Connection, parent: &str) -> Result<Vec<f64>, String> {
    let mut stmt = conn
        .prepare("SELECT amount FROM child WHERE parent_id = ?1 ORDER BY ord")
        .map_err(sql("lecture"))?;
    let rows = stmt
        .query_map(params![parent], |r| r.get::<_, f64>(0))
        .map_err(sql("lecture"))?;
    rows.collect::<Result<Vec<_>, _>>().map_err(sql("lecture"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selftest_passes_and_cleans_up() {
        let report = run().expect("auto-test SQLite");
        assert_eq!(report.journal_mode, "wal");
        assert_eq!(report.rows, AMOUNTS.len());
        assert!(report.to_string().starts_with("SQLite 3."), "{report}");
        let leftovers: Vec<_> = std::fs::read_dir(std::env::temp_dir())
            .unwrap()
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(&format!("scrat-sqlite-selftest-{}-", std::process::id()))
            })
            .collect();
        assert!(leftovers.is_empty(), "dossier temporaire laissé : {leftovers:?}");
    }
}
