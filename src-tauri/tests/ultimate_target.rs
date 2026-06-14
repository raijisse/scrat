mod common;

use scrat_lib::storage::{self, AppData, UltimateTarget};
use chrono::NaiveDate;

#[test]
fn clear_ultimate_target_removes_it() {
    let (_tmp, _guard) = common::set_temp_data_dir("clear-ultimate");
    let profile = "test";

    let mut data = AppData::default_data();
    data.ultimate_target = Some(UltimateTarget {
        amount: 500000.0,
        target_date: NaiveDate::from_ymd_opt(2040, 12, 31),
    });
    storage::save_data(profile, &data).unwrap();
    assert!(storage::load_data(profile).unwrap().ultimate_target.is_some());

    storage::clear_ultimate_target(profile).unwrap();
    assert!(storage::load_data(profile).unwrap().ultimate_target.is_none());
}
