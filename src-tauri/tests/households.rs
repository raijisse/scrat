mod common;
use scrat_lib::storage::{load_households, save_households, Households, Household, Declarant};

#[test]
fn test_load_households_absent_returns_empty() {
    let (_dir, _guard) = common::set_temp_data_dir("households-absent");
    let hh = load_households().unwrap();
    assert!(hh.households.is_empty());
}

#[test]
fn test_save_then_load_households() {
    let (_dir, _guard) = common::set_temp_data_dir("households-roundtrip");
    let hh = Households { households: vec![Household {
        id: "f1".into(), label: "F".into(), parts: 2.0,
        declarants: vec![Declarant { profile_id: "regis".into(), taxable_income: 45000.0 }],
    }]};
    save_households(&hh).unwrap();
    let loaded = load_households().unwrap();
    assert_eq!(loaded.households.len(), 1);
    assert_eq!(loaded.households[0].id, "f1");
}
