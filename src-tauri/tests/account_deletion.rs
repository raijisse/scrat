mod common;

use scrat_lib::storage::{self, Account, AppData, Entry, EnvelopeType, Position};
use chrono::NaiveDate;
use std::collections::HashMap;

#[test]
fn delete_account_cascades_and_leaves_others_intact() {
    // Use the shared env-lock helper (consistent with households.rs) so any
    // future test added here cannot race on the non-thread-safe env::set_var.
    let (tmp, _guard) = common::set_temp_data_dir("del-acct");
    let profile = "test";

    let mut data = AppData::default_data();
    let mk = |id: &str, env: EnvelopeType| Account {
        id: id.into(), label: id.into(), initial_balance: 0.0, target: 0.0, color: "#fff".into(),
        target_history: HashMap::new(), total_deposits: None, envelope_type: env,
        opening_date: None, needs_typing: false, legacy_category: None, asset_class: None,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
    };
    data.accounts = vec![mk("a", EnvelopeType::Pea), mk("b", EnvelopeType::LivretA)];
    let e = |id: &str, acc: &str, bal: f64| Entry {
        id: id.into(), account_id: acc.into(), date: NaiveDate::from_ymd_opt(2026, 5, 1).unwrap(),
        contribution: 0.0, balance: bal, deductible: false,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
    };
    data.entries = vec![e("e1", "a", 100.0), e("e2", "b", 200.0)];
    data.positions = vec![Position {
        id: "p1".into(), account_id: "a".into(), ticker: "X".into(), label: "X".into(),
        shares: 1.0, avg_cost: 1.0, shares_history: vec![], asset_class: None,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
    }];
    data.portfolio_snapshots.insert("2026-05_a".into(), 50.0);
    data.portfolio_snapshots.insert("2026-05_b".into(), 60.0);
    storage::save_data(profile, &data).unwrap();

    assert!(storage::delete_account(profile, "a").unwrap());
    let after = storage::load_data(profile).unwrap();
    assert_eq!(after.accounts.len(), 1);
    assert_eq!(after.accounts[0].id, "b");
    assert!(after.entries.iter().all(|x| x.account_id == "b"));
    assert!(after.positions.is_empty());
    assert_eq!(after.portfolio_snapshots.len(), 1);
    assert!(after.portfolio_snapshots.contains_key("2026-05_b"));

    assert!(!storage::delete_account(profile, "zzz").unwrap()); // unknown id → false

    std::fs::remove_dir_all(&tmp).ok();
}
