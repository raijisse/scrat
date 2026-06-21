mod common;

use scrat_lib::{storage, sync};

#[test]
fn server_merge_persists_incoming_records() {
    let (_dir, _guard) = common::set_temp_data_dir("sync-endpoint");

    // 1. seed the local store: add one entry via storage::add_entry (creates profile data on disk)
    let local = storage::add_entry(
        "regis",
        "livret-a".into(),
        chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        10.0,
        10.0,
        false,
    )
    .unwrap();

    // 2. build an incoming Store = current store + an EXTRA entry with a fresh modified_at
    let mut incoming = storage::load_store().unwrap();
    let extra = storage::Entry {
        id: "incoming-1".into(),
        account_id: "livret-a".into(),
        date: chrono::NaiveDate::from_ymd_opt(2026, 6, 2).unwrap(),
        contribution: 5.0,
        balance: 15.0,
        deductible: false,
        modified_at: chrono::Utc::now(),
    };
    incoming.data.get_mut("regis").unwrap().entries.push(extra);

    // 3. server-side merge + persist
    let merged = sync::merge_store(storage::load_store().unwrap(), incoming);
    storage::save_store(&merged).unwrap();

    // 4. both entries present after reload
    let data = storage::load_data("regis").unwrap();
    assert!(data.entries.iter().any(|e| e.id == local.id));
    assert!(data.entries.iter().any(|e| e.id == "incoming-1"));
}
