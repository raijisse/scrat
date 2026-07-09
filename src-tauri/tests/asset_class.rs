mod common;

use scrat_lib::storage::{self, AssetClass};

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
    let (dir, _guard) = common::set_temp_data_dir("ac-backcompat");
    std::fs::create_dir_all(dir.join("regis")).unwrap();
    std::fs::write(dir.join("regis").join("data.json"), PRE_FEATURE_JSON).unwrap();

    let data = storage::load_data("regis").unwrap();
    assert_eq!(data.accounts[0].asset_class, None);
    assert_eq!(data.positions[0].asset_class, None);
}

#[test]
fn asset_class_serde_is_snake_case() {
    assert_eq!(serde_json::to_string(&AssetClass::FundsEuro).unwrap(), "\"funds_euro\"");
    assert_eq!(
        serde_json::from_str::<AssetClass>("\"private_equity\"").unwrap(),
        AssetClass::PrivateEquity
    );
}
