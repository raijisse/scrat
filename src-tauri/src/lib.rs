mod aggregation;
mod commands;
mod dashboard;
mod net_worth;
mod projection;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
