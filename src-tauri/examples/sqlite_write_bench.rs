//! Mesure, sur une copie d'un dossier de données JSON, le coût d'une écriture
//! SQLite d'un profil réel (plan 2026-11-12 §1 : cible < 20 ms par profil).
//!
//!   cargo run --release --no-default-features --features sqlite \
//!     --example sqlite_write_bench -- <dossier JSON> <dossier de travail vide> [itérations]
//!
//! Le dossier JSON est ouvert en lecture seule (rien n'y est écrit, aucune
//! migration persistée). La base est créée dans le dossier de travail, qui
//! doit être vide ou absent. Étapes :
//! 1. import (profils, données, foyers, partages) en une écriture ;
//! 2. comparaison JSON ↔ SQLite agrégat par agrégat (sérialisation serde) ;
//! 3. par profil : réécriture complète (`data_mut`, ce que coûte toute
//!    écriture métier), lecture, et un geste réel (saisie ajoutée puis
//!    supprimée, versement nul : l'état final est inchangé) ;
//! 4. nouvelle comparaison et `integrity_check`.

use scrat_lib::storage::{ops, write_with, JsonStore, SqliteStore, StorageError, Store};
use serde::Serialize;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::{Duration, Instant};

fn same<T: Serialize>(a: &T, b: &T) -> bool {
    serde_json::to_value(a).ok() == serde_json::to_value(b).ok()
}

/// Écarts entre la source JSON et la base, agrégat par agrégat.
fn gaps(source: &JsonStore, db: &SqliteStore) -> Result<Vec<String>, StorageError> {
    let mut out = Vec::new();
    let profiles = source.profiles()?;
    if !same(&profiles, &db.profiles()?) {
        out.push("profils".into());
    }
    if !same(&source.households()?, &db.households()?) {
        out.push("foyers".into());
    }
    if !same(&source.shares()?, &db.shares()?) {
        out.push("partages".into());
    }
    for p in &profiles {
        if !same(&source.load_data(&p.id)?, &db.load_data(&p.id)?) {
            out.push(format!("données de {}", p.id));
        }
    }
    Ok(out)
}

struct Stats(Vec<Duration>);

impl Stats {
    fn of(n: usize, mut f: impl FnMut()) -> Stats {
        let mut samples = Vec::with_capacity(n);
        for _ in 0..n {
            let start = Instant::now();
            f();
            samples.push(start.elapsed());
        }
        samples.sort();
        Stats(samples)
    }

    fn line(&self, what: &str) -> String {
        let ms = |d: Duration| d.as_secs_f64() * 1000.0;
        let v = &self.0;
        format!(
            "  {what:<34} médiane {:>6.2} ms   p95 {:>6.2} ms   max {:>6.2} ms   (n = {})",
            ms(v[v.len() / 2]),
            ms(v[(v.len() * 95 / 100).min(v.len() - 1)]),
            ms(v[v.len() - 1]),
            v.len()
        )
    }
}

fn run() -> Result<bool, String> {
    let args: Vec<String> = std::env::args().collect();
    if !(3..=4).contains(&args.len()) {
        return Err("usage : sqlite_write_bench <dossier JSON> <dossier de travail vide> [itérations]".into());
    }
    let iterations: usize = args.get(3).map(|n| n.parse().map_err(|_| "itérations : un entier")).transpose()?.unwrap_or(200);
    let work = PathBuf::from(&args[2]);
    if work.read_dir().map(|mut d| d.next().is_some()).unwrap_or(false) {
        return Err(format!("{} n'est pas vide", work.display()));
    }
    let e = |e: StorageError| e.to_string();
    let source = JsonStore::open_read_only(&args[1]);
    let db = SqliteStore::open(&work).map_err(e)?;
    println!("SQLite {} (embarqué) — base {}", rusqlite::version(), db.db_path().display());

    let profiles = source.profiles().map_err(e)?;
    let start = Instant::now();
    write_with(&db, |uow| {
        uow.put_profiles(profiles.clone());
        for p in &profiles {
            uow.put_data(&p.id, source.load_data(&p.id)?);
        }
        uow.put_households(source.households()?);
        *uow.shares_mut()? = source.shares()?;
        Ok(())
    })
    .map_err(e)?;
    println!("Import : {} profils en {:.1} ms", profiles.len(), start.elapsed().as_secs_f64() * 1000.0);

    let before = gaps(&source, &db).map_err(e)?;
    println!("Comparaison JSON ↔ SQLite : {}", if before.is_empty() { "0 écart".into() } else { before.join(", ") });

    for p in &profiles {
        let data = db.load_data(&p.id).map_err(e)?;
        let history: usize = data.positions.iter().map(|x| x.shares_history.len()).sum();
        println!(
            "\nProfil {} : {} comptes, {} saisies, {} lignes ({} événements de parts), {} relevés de biens, {} instantanés",
            p.id,
            data.accounts.len(),
            data.entries.len(),
            data.positions.len(),
            history,
            data.property_updates.len(),
            data.portfolio_snapshots.len()
        );
        let rewrite = Stats::of(iterations, || {
            write_with(&db, |uow| uow.data_mut(&p.id).map(|_| ())).expect("réécriture");
        });
        println!("{}", rewrite.line("écriture (lecture + réécriture)"));
        let read = Stats::of(iterations, || {
            db.load_data(&p.id).expect("lecture");
        });
        println!("{}", read.line("lecture seule"));
        if let Some(account) = data.accounts.first() {
            let date = chrono::Local::now().date_naive();
            let mut ids = Vec::new();
            let add = Stats::of(iterations / 2, || {
                let entry = ops::add_entry(&db, &p.id, account.id.clone(), date, 0.0, 1.0, false).expect("saisie");
                ids.push(entry.id);
            });
            let mut ids = ids.into_iter();
            let delete = Stats::of(iterations / 2, || {
                assert!(ops::delete_entry(&db, &p.id, &ids.next().expect("id")).expect("suppression"));
            });
            println!("{}", add.line("geste : add_entry"));
            println!("{}", delete.line("geste : delete_entry"));
        }
    }

    let after = gaps(&source, &db).map_err(e)?;
    println!("\nAprès les mesures : {}", if after.is_empty() { "0 écart".into() } else { after.join(", ") });
    db.integrity_check().map_err(e)?;
    let size = std::fs::metadata(db.db_path()).map(|m| m.len()).unwrap_or(0);
    println!("integrity_check + foreign_key_check : ok — scrat.db {} Kio (hors -wal)", size / 1024);
    Ok(before.is_empty() && after.is_empty())
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(msg) => {
            eprintln!("{msg}");
            ExitCode::from(2)
        }
    }
}
