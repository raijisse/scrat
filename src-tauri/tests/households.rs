mod common;
use scrat_lib::storage::{write_with, CeilingMode, Households, Household, Declarant};
use scrat_lib::commands::tax::{compute_all_savings, validate_household};

#[test]
fn test_load_households_absent_returns_empty() {
    let t = common::TestEnv::new("households-absent");
    let hh = t.store().households().unwrap();
    assert!(hh.households.is_empty());
}

#[test]
fn test_compute_all_savings_empty_when_no_households() {
    let t = common::TestEnv::new("tax-empty");
    let savings = compute_all_savings(t.store()).unwrap();
    assert!(savings.is_empty());
}

#[test]
fn test_save_then_load_households() {
    let t = common::TestEnv::new("households-roundtrip");
    let hh = Households { households: vec![Household {
        id: "f1".into(), label: "F".into(), parts: 2.0,
        declarants: vec![Declarant { profile_id: "regis".into(), taxable_income: 45000.0,
            ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
        mutualize_ceilings: false,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        ..Default::default()
    }], tombstones: vec![]};
    write_with(t.store(), |uow| { uow.put_households(hh); Ok(()) }).unwrap();
    let loaded = t.store().households().unwrap();
    assert_eq!(loaded.households.len(), 1);
    assert_eq!(loaded.households[0].id, "f1");
}

fn valid_household() -> Household {
    Household {
        id: "f1".into(),
        label: "F".into(),
        parts: 1.0,
        declarants: vec![Declarant { profile_id: "regis".into(), taxable_income: 45000.0,
            ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }],
        mutualize_ceilings: false,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        ..Default::default()
    }
}

#[test]
fn test_validate_accepts_well_formed_household() {
    assert!(validate_household(&valid_household()).is_ok());
}

#[test]
fn test_validate_rejects_negative_income() {
    let mut h = valid_household();
    h.declarants[0].taxable_income = -1.0;
    assert_eq!(validate_household(&h), Err("revenu imposable négatif".to_string()));
}

#[test]
fn test_validate_rejects_non_positive_parts() {
    let mut h = valid_household();
    h.parts = 0.0;
    assert_eq!(validate_household(&h), Err("parts invalides".to_string()));
    h.parts = -1.0;
    assert_eq!(validate_household(&h), Err("parts invalides".to_string()));
}

#[test]
fn test_validate_rejects_household_without_declarant() {
    let mut h = valid_household();
    h.declarants.clear();
    assert_eq!(validate_household(&h), Err("foyer sans déclarant".to_string()));
}

#[test]
fn test_validate_rejects_negative_ceiling() {
    let mut h = valid_household();
    h.declarants[0].ceiling_mode = scrat_lib::storage::CeilingMode::Exact;
    h.declarants[0].ceiling_amount = Some(-100.0);
    assert_eq!(validate_household(&h), Err("plafond négatif".to_string()));
}

#[test]
fn test_compute_all_ceilings_empty_when_no_households() {
    let t = common::TestEnv::new("ceil-empty");
    let st = scrat_lib::commands::tax::compute_all_ceilings(t.store()).unwrap();
    assert!(st.is_empty());
}
