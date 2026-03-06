pub mod aggregation;
mod commands;
pub mod dashboard;
pub mod net_worth;
pub mod projection;
pub mod storage;
mod web_server;

use commands::AppState;
use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Refresh static dashboard on startup (non-blocking, updates iCloud HTML)
    std::thread::spawn(|| dashboard::refresh_dashboard(""));

    // Start the web server on a background thread (accessible from iPhone)
    web_server::start();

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
            commands::set_account_target,
            commands::set_yearly_targets,
            commands::get_currency,
            commands::set_currency,
            commands::get_all_data,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
