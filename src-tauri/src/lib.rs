pub mod aggregation;
mod commands;
pub mod dashboard;
pub mod net_worth;
pub mod projection;
pub mod quotes;
pub mod storage;
mod web_server;

use commands::AppState;
use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Refresh static dashboard on startup with real portfolio values (non-blocking)
    std::thread::spawn(|| {
        let rt = tokio::runtime::Runtime::new().expect("Failed to create startup tokio runtime");
        let profiles_config = storage::load_profiles();

        // Collect all tickers across all profiles
        let mut all_tickers = Vec::new();
        for profile in &profiles_config.profiles {
            let data = storage::load_data(&profile.id);
            for pos in &data.positions {
                if !all_tickers.contains(&pos.ticker) {
                    all_tickers.push(pos.ticker.clone());
                }
            }
        }

        // Fetch quotes synchronously within this thread
        let quotes_map = rt.block_on(quotes::fetch_quotes(&all_tickers));

        // Build portfolio values per profile
        let mut all_portfolio_values = std::collections::HashMap::new();
        for profile in &profiles_config.profiles {
            let data = storage::load_data(&profile.id);
            let mut portfolio_values = std::collections::HashMap::new();
            for account in &data.accounts {
                let positions: Vec<_> = data.positions.iter()
                    .filter(|p| p.account_id == account.id)
                    .cloned()
                    .collect();
                if !positions.is_empty() {
                    let portfolio = commands::build_portfolio_from_cache(positions, &quotes_map);
                    portfolio_values.insert(account.id.clone(), portfolio.total_value);
                }
            }
            all_portfolio_values.insert(profile.id.clone(), portfolio_values);
        }

        dashboard::refresh_dashboard("", &all_portfolio_values);
        println!("Dashboard HTML refreshed at startup with {} quotes", quotes_map.len());
    });

    // Create a shared quote cache for both Tauri and web server
    let shared_cache = quotes::new_cache();

    // Start the web server on a background thread (accessible from iPhone)
    web_server::start(shared_cache.clone());

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            current_profile: Mutex::new("regis".into()),
            quote_cache: shared_cache,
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
            commands::add_position,
            commands::update_position,
            commands::delete_position,
            commands::get_portfolio,
            commands::search_ticker,
            commands::get_quotes,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
