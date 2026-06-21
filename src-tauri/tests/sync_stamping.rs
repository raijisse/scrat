mod common;

use chrono::{DateTime, NaiveDate, Utc};
use scrat_lib::storage::{self, CeilingMode, Declarant, EnvelopeType, Household};

/// LWW sentinel: any record stamped at write time must beat a legacy (epoch) record.
fn epoch() -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp(0, 0).unwrap()
}

#[test]
fn add_entry_stamps_now_not_epoch() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-add-entry");
    let e = storage::add_entry(
        "regis",
        "livret-a".into(),
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        50.0,
        50.0,
        false,
    )
    .unwrap();
    assert!(e.modified_at > epoch());
}

#[test]
fn add_account_stamps_now_not_epoch() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-add-account");
    let a = storage::add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 23000.0, None).unwrap();
    assert!(a.modified_at > epoch());
}

#[test]
fn add_property_stamps_now_not_epoch() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-add-property");
    let p = storage::add_property("regis", "Maison".into(), 250000.0, 0.5).unwrap();
    assert!(p.modified_at > epoch());
}

#[test]
fn add_property_update_stamps_now_not_epoch() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-add-prop-update");
    let p = storage::add_property("regis", "Maison".into(), 250000.0, 0.5).unwrap();
    let u = storage::add_property_update(
        "regis",
        p.id.clone(),
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        260000.0,
        100000.0,
    )
    .unwrap();
    assert!(u.modified_at > epoch());
}

#[test]
fn add_position_stamps_now_not_epoch() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-add-position");
    let pos = storage::add_position("regis", "pea".into(), "CW8".into(), "World".into(), 10.0, 100.0).unwrap();
    assert!(pos.modified_at > epoch());
}

#[test]
fn update_account_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-update-account");
    let a = storage::add_account("regis", "Old".into(), EnvelopeType::LivretA, 100.0, 0.0, None).unwrap();
    storage::update_account("regis", &a.id, "New".into(), EnvelopeType::Lep, None, 250.0).unwrap();
    let data = storage::load_data("regis").unwrap();
    let updated = data.accounts.iter().find(|x| x.id == a.id).unwrap();
    assert!(updated.modified_at > epoch());
}

#[test]
fn update_position_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-update-position");
    let pos = storage::add_position("regis", "pea".into(), "CW8".into(), "World".into(), 10.0, 100.0).unwrap();
    storage::update_position("regis", &pos.id, 20.0, 110.0).unwrap();
    let data = storage::load_data("regis").unwrap();
    let updated = data.positions.iter().find(|p| p.id == pos.id).unwrap();
    assert!(updated.modified_at > epoch());
}

#[test]
fn set_account_target_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-set-target");
    let a = storage::add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 1000.0, None).unwrap();
    storage::set_account_target("regis", &a.id, 5000.0).unwrap();
    let data = storage::load_data("regis").unwrap();
    let updated = data.accounts.iter().find(|x| x.id == a.id).unwrap();
    assert!(updated.modified_at > epoch());
}

#[test]
fn set_yearly_targets_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-yearly-targets");
    let a = storage::add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 1000.0, None).unwrap();
    storage::set_yearly_targets("regis", 2025, &[(a.id.clone(), 2000.0)]).unwrap();
    let data = storage::load_data("regis").unwrap();
    let updated = data.accounts.iter().find(|x| x.id == a.id).unwrap();
    assert!(updated.modified_at > epoch());
}

#[test]
fn set_account_envelope_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-set-envelope");
    let a = storage::add_account("regis", "Mystery".into(), EnvelopeType::Other, 0.0, 0.0, None).unwrap();
    storage::set_account_envelope("regis", &a.id, EnvelopeType::LivretA, None).unwrap();
    let data = storage::load_data("regis").unwrap();
    let updated = data.accounts.iter().find(|x| x.id == a.id).unwrap();
    assert!(updated.modified_at > epoch());
}

#[test]
fn delete_entry_leaves_tombstone() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-entry");
    let e = storage::add_entry(
        "regis",
        "livret-a".into(),
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        50.0,
        50.0,
        false,
    )
    .unwrap();
    storage::delete_entry("regis", &e.id).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.tombstones.iter().any(|t| t.id == e.id), "tombstone for deleted entry");
    assert!(!data.entries.iter().any(|en| en.id == e.id), "entry removed");
}

#[test]
fn delete_property_leaves_tombstone() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-property");
    let p = storage::add_property("regis", "Maison".into(), 250000.0, 0.5).unwrap();
    storage::delete_property("regis", &p.id).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.tombstones.iter().any(|t| t.id == p.id), "tombstone for deleted property");
    assert!(!data.properties.iter().any(|pr| pr.id == p.id), "property removed");
}

#[test]
fn delete_property_cascades_tombstone_to_property_update() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-property-cascade");
    let p = storage::add_property("regis", "Maison".into(), 250000.0, 0.5).unwrap();
    let u = storage::add_property_update(
        "regis",
        p.id.clone(),
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        260000.0,
        100000.0,
    )
    .unwrap();
    storage::delete_property("regis", &p.id).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.tombstones.iter().any(|t| t.id == p.id), "tombstone for deleted property");
    assert!(data.tombstones.iter().any(|t| t.id == u.id), "tombstone cascaded to the property_update");
    assert!(!data.property_updates.iter().any(|x| x.id == u.id), "property_update removed");
}

#[test]
fn delete_position_leaves_tombstone() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-position");
    let pos = storage::add_position("regis", "pea".into(), "CW8".into(), "World".into(), 10.0, 100.0).unwrap();
    storage::delete_position("regis", &pos.id).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.tombstones.iter().any(|t| t.id == pos.id), "tombstone for deleted position");
    assert!(!data.positions.iter().any(|p| p.id == pos.id), "position removed");
}

#[test]
fn delete_account_tombstones_account_and_cascaded_records() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-account");
    let a = storage::add_account("regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None).unwrap();
    let e = storage::add_entry(
        "regis",
        a.id.clone(),
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        50.0,
        50.0,
        false,
    )
    .unwrap();
    let pos = storage::add_position("regis", a.id.clone(), "CW8".into(), "World".into(), 10.0, 100.0).unwrap();
    storage::delete_account("regis", &a.id).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.tombstones.iter().any(|t| t.id == a.id), "tombstone for deleted account");
    assert!(data.tombstones.iter().any(|t| t.id == e.id), "tombstone for cascaded entry");
    assert!(data.tombstones.iter().any(|t| t.id == pos.id), "tombstone for cascaded position");
    assert!(!data.accounts.iter().any(|x| x.id == a.id), "account removed");
}

#[test]
fn set_currency_stamps_data_modified_at() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-set-currency");
    // Establish a baseline file first so the default epoch stamp is what we beat.
    storage::set_currency("regis", "USD".into()).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.modified_at > epoch(), "currency change stamps AppData");
}

#[test]
fn set_ultimate_target_stamps_data_modified_at() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-set-ultimate");
    storage::set_ultimate_target("regis", 100000.0, None).unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.modified_at > epoch(), "ultimate target change stamps AppData");
}

#[test]
fn clear_ultimate_target_stamps_data_modified_at() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-clear-ultimate");
    storage::set_ultimate_target("regis", 100000.0, None).unwrap();
    storage::clear_ultimate_target("regis").unwrap();
    let data = storage::load_data("regis").unwrap();
    assert!(data.modified_at > epoch(), "clearing ultimate target stamps AppData");
}

fn sample_household(id: &str) -> Household {
    Household {
        id: id.into(),
        label: "Foyer".into(),
        parts: 1.0,
        declarants: vec![Declarant {
            profile_id: "regis".into(),
            taxable_income: 30000.0,
            ceiling_mode: CeilingMode::Disabled,
            ceiling_amount: None,
        }],
        mutualize_ceilings: false,
        modified_at: epoch(),
    }
}

#[test]
fn set_household_stamps_now() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-set-household");
    storage::set_household(sample_household("h1")).unwrap();
    let hh = storage::load_households().unwrap();
    let h = hh.households.iter().find(|h| h.id == "h1").unwrap();
    assert!(h.modified_at > epoch(), "household stamped on upsert");
}

#[test]
fn delete_household_leaves_tombstone() {
    let (_tmp, _guard) = common::set_temp_data_dir("stamp-del-household");
    storage::set_household(sample_household("h1")).unwrap();
    storage::delete_household("h1").unwrap();
    let hh = storage::load_households().unwrap();
    assert!(hh.tombstones.iter().any(|t| t.id == "h1"), "tombstone for deleted household");
    assert!(!hh.households.iter().any(|h| h.id == "h1"), "household removed");
}
