mod common;

use scrat_lib::storage::{self, AssetClass, EnvelopeType};

/// JSON antérieur à la feature : aucun champ asset_class nulle part.
const PRE_FEATURE_JSON: &str = r##"{
    "accounts": [
        {"id":"a1","label":"PER","initial_balance":1000.0,"target":2000.0,"color":"#fff","envelope_type":"per"}
    ],
    "entries": [],
    "positions": [
        {"id":"p1","account_id":"a1","ticker":"ESE.PA","label":"BNP S&P 500","shares":10.0,"avg_cost":20.0}
    ],
    "objective_deadline": "2026-12-31"
}"##;

#[test]
fn pre_feature_json_loads_with_no_asset_class() {
    let t = common::TestEnv::new("ac-backcompat");
    let dir = t.data_dir();
    std::fs::create_dir_all(dir.join("regis")).unwrap();
    std::fs::write(dir.join("regis").join("data.json"), PRE_FEATURE_JSON).unwrap();

    let data = t.store().load_data("regis").unwrap();
    assert_eq!(data.accounts[0].asset_class, None);
    assert_eq!(data.positions[0].asset_class, None);
}

#[test]
fn set_position_asset_class_persists_clears_and_handles_missing() {
    let t = common::TestEnv::new("ac-set-pos");
    let acc = storage::ops::add_account(t.store(), "t", "CTO".into(), EnvelopeType::Cto, 0.0, 0.0, None, None).unwrap();
    let pos = storage::ops::add_position(t.store(), "t", acc.id.clone(), "OBLI.PA".into(), "ETF Oblig".into(), 5.0, 100.0).unwrap();

    assert!(storage::ops::set_position_asset_class(t.store(), "t", &pos.id, Some(AssetClass::Bonds)).unwrap());
    assert_eq!(t.store().load_data("t").unwrap().positions[0].asset_class, Some(AssetClass::Bonds));

    assert!(storage::ops::set_position_asset_class(t.store(), "t", &pos.id, None).unwrap());
    assert_eq!(t.store().load_data("t").unwrap().positions[0].asset_class, None);

    assert!(!storage::ops::set_position_asset_class(t.store(), "t", "missing", Some(AssetClass::Crypto)).unwrap());
}

#[test]
fn set_account_asset_class_persists() {
    let t = common::TestEnv::new("ac-set-acct");
    let acc = storage::ops::add_account(t.store(), "t", "Coinbase".into(), EnvelopeType::Other, 500.0, 0.0, None, None).unwrap();
    assert!(storage::ops::set_account_asset_class(t.store(), "t", &acc.id, Some(AssetClass::Crypto)).unwrap());
    let data = t.store().load_data("t").unwrap();
    let found = data.accounts.iter().find(|a| a.id == acc.id).unwrap();
    assert_eq!(found.asset_class, Some(AssetClass::Crypto));
}

#[test]
fn asset_class_serde_is_snake_case() {
    assert_eq!(serde_json::to_string(&AssetClass::FundsEuro).unwrap(), "\"funds_euro\"");
    assert_eq!(
        serde_json::from_str::<AssetClass>("\"private_equity\"").unwrap(),
        AssetClass::PrivateEquity
    );
}
