mod aggregation;
mod commands;
mod dashboard;
mod net_worth;
mod projection;
mod storage;

use commands::AppState;
use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            current_profile: Mutex::new("regis".into()),
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_profiles,
            commands::get_current_profile,
            commands::set_current_profile,
            commands::add_profile,
            commands::get_accounts,
            commands::get_entries,
            commands::add_entry,
            commands::delete_entry,
            commands::get_monthly_snapshots,
            commands::get_projection,
            commands::get_properties,
            commands::add_property,
            commands::delete_property,
            commands::add_property_update,
            commands::get_net_worth,
            commands::get_badges,
            commands::unlock_badge,
            commands::get_ultimate_target,
            commands::set_ultimate_target,
            commands::get_currency,
            commands::set_currency,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
