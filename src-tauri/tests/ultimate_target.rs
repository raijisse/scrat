mod common;

use scrat_lib::storage::{self, AppData, UltimateTarget};
use chrono::NaiveDate;

#[test]
fn clear_ultimate_target_removes_it() {
    let t = common::TestEnv::new("clear-ultimate");
    let profile = "test";

    let mut data = AppData::sample_data();
    data.ultimate_target = Some(UltimateTarget {
        amount: 500000.0,
        target_date: NaiveDate::from_ymd_opt(2040, 12, 31),
    });
    t.json().save_data(profile, &data).unwrap();
    assert!(t.store().load_data(profile).unwrap().ultimate_target.is_some());

    storage::ops::clear_ultimate_target(t.store(), profile).unwrap();
    assert!(t.store().load_data(profile).unwrap().ultimate_target.is_none());
}
