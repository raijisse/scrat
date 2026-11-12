//! Import d'opérations en lot (CSV côté front) : une seule écriture atomique,
//! doublons (compte, date, solde) ignorés, compte inconnu → lot refusé.

mod common;

use chrono::NaiveDate;
use scrat_lib::storage::{self, EnvelopeType, NewEntry, StorageError};

fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

fn entry(account: &str, date: &str, contribution: f64, balance: f64) -> NewEntry {
    NewEntry { account_id: account.into(), date: d(date), contribution, balance, deductible: false }
}

#[test]
fn imports_a_batch_and_skips_duplicates() {
    let t = common::TestEnv::new("entries-import");
    let livret = storage::ops::add_account(t.store(), "alice", "Livret A".into(), EnvelopeType::LivretA, 1000.0, 0.0, None, Some(1000.0)).unwrap();
    storage::ops::add_entry(t.store(), "alice", livret.id.clone(), d("2026-01-31"), 100.0, 1100.0, false).unwrap();

    let report = storage::ops::add_entries(t.store(), "alice", vec![
        entry(&livret.id, "2026-01-31", 100.0, 1100.0),   // déjà saisi → doublon
        entry(&livret.id, "2026-02-28", 100.0, 1200.0),
        entry(&livret.id, "2026-02-28", 100.0, 1200.004), // même solde au centime, dans le fichier → doublon
        entry(&livret.id, "2026-03-31", 0.0, 1205.5),
    ]).unwrap();
    assert_eq!((report.added, report.skipped), (2, 2));

    let data = t.store().load_data("alice").unwrap();
    assert_eq!(data.entries.len(), 3);
    let acc = data.accounts.iter().find(|a| a.id == livret.id).unwrap();
    assert_eq!(acc.total_deposits, Some(1200.0), "les versements importés comptent dans le total versé");
}

#[test]
fn unknown_account_or_bad_number_rejects_the_whole_batch() {
    let t = common::TestEnv::new("entries-import-reject");
    let dir = t.data_dir();
    let livret = storage::ops::add_account(t.store(), "alice", "Livret A".into(), EnvelopeType::LivretA, 1000.0, 0.0, None, None).unwrap();
    let before = std::fs::read(dir.join("alice").join("data.json")).unwrap();

    let err = storage::ops::add_entries(t.store(), "alice", vec![
        entry(&livret.id, "2026-02-28", 100.0, 1200.0),
        entry("compte-inconnu", "2026-02-28", 100.0, 1200.0),
    ]).expect_err("compte inconnu");
    assert!(matches!(err, StorageError::Invalid(_)));

    let err = storage::ops::add_entries(t.store(), "alice", vec![entry(&livret.id, "2026-02-28", f64::NAN, 1200.0)]).expect_err("NaN");
    assert!(matches!(err, StorageError::Invalid(_)));

    assert_eq!(std::fs::read(dir.join("alice").join("data.json")).unwrap(), before, "rien d'écrit");
}
