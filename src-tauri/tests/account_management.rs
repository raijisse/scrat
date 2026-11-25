mod common;

use scrat_lib::storage::{self, EnvelopeType};

#[test]
fn add_account_creates_with_uuid_and_defaults() {
    let t = common::TestEnv::new("add-acct");
    let profile = "test";
    let acc = storage::ops::add_account(t.store(), profile, "Mon PEA".into(), EnvelopeType::Pea, 0.0, 23000.0, None, None).unwrap();
    assert!(!acc.id.is_empty());
    assert_eq!(acc.label, "Mon PEA");
    assert_eq!(acc.envelope_type, EnvelopeType::Pea);
    assert_eq!(acc.initial_balance, 0.0);
    assert_eq!(acc.target, 23000.0);
    assert!(!acc.needs_typing);
    assert!(acc.total_deposits.is_none());
    let after = t.store().load_data(profile).unwrap();
    assert!(after.accounts.iter().any(|a| a.id == acc.id && a.label == "Mon PEA"));
}

#[test]
fn update_account_changes_fields_and_clears_needs_typing() {
    let t = common::TestEnv::new("upd-acct");
    let profile = "test";
    let acc = storage::ops::add_account(t.store(), profile, "Old".into(), EnvelopeType::LivretA, 100.0, 0.0, None, None).unwrap();
    let ok = storage::ops::update_account(t.store(), profile, &acc.id, "New".into(), EnvelopeType::Lep, None, 250.0, None, None).unwrap();
    assert!(ok);
    let after = t.store().load_data(profile).unwrap();
    let a = after.accounts.iter().find(|a| a.id == acc.id).unwrap();
    assert_eq!(a.label, "New");
    assert_eq!(a.envelope_type, EnvelopeType::Lep);
    assert_eq!(a.initial_balance, 250.0);
    assert!(!a.needs_typing);
    assert!(!storage::ops::update_account(t.store(), profile, "nope", "X".into(), EnvelopeType::Other, None, 0.0, None, None).unwrap());
}
