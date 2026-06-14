mod common;

use scrat_lib::storage::{self, EnvelopeType};

#[test]
fn add_account_creates_with_uuid_and_defaults() {
    let (_tmp, _guard) = common::set_temp_data_dir("add-acct");
    let profile = "test";
    let acc = storage::add_account(profile, "Mon PEA".into(), EnvelopeType::Pea, 0.0, 23000.0, None).unwrap();
    assert!(!acc.id.is_empty());
    assert_eq!(acc.label, "Mon PEA");
    assert_eq!(acc.envelope_type, EnvelopeType::Pea);
    assert_eq!(acc.initial_balance, 0.0);
    assert_eq!(acc.target, 23000.0);
    assert!(!acc.needs_typing);
    assert!(acc.total_deposits.is_none());
    let after = storage::load_data(profile).unwrap();
    assert!(after.accounts.iter().any(|a| a.id == acc.id && a.label == "Mon PEA"));
}
