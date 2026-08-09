pub mod aggregation;
pub mod allocation;
pub mod commands;
pub mod dashboard;
pub mod envelopes;
pub mod exit_tax;
pub mod history;
pub mod tax;
pub mod net_worth;
pub mod price_history;
pub mod projection;
pub mod quotes;
pub mod storage;
pub mod web_server;

#[cfg(feature = "tauri-app")]
use commands::AppState;
#[cfg(feature = "tauri-app")]
use std::sync::Mutex;

#[cfg(feature = "tauri-app")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Authorize use of the real (iCloud/AppData) data directory. Only the running
    // application opts in; tests/scripts must instead set SCRAT_DATA_DIR, so a
    // misconfigured run fails loudly rather than clobbering the user's real data.
    std::env::set_var("SCRAT_ALLOW_DEFAULT_DIR", "1");

    // Refresh static dashboard on startup with real portfolio values (non-blocking).
    // Desktop-only: this rebuilds the static HTML the local web server serves to the
    // iPhone. On iOS the React app renders directly and background execution is limited.
    #[cfg(desktop)]
    std::thread::spawn(|| {
        let rt = tokio::runtime::Runtime::new().expect("Failed to create startup tokio runtime");
        let profiles_config = match storage::load_profiles() {
            Ok(c) => c,
            Err(e) => { eprintln!("Failed to load profiles at startup: {}", e); return; }
        };

        // Collect all tickers across all profiles
        let mut all_tickers = Vec::new();
        for profile in &profiles_config.profiles {
            if let Ok(data) = storage::load_data(&profile.id) {
                for pos in &data.positions {
                    if !all_tickers.contains(&pos.ticker) {
                        all_tickers.push(pos.ticker.clone());
                    }
                }
            }
        }

        // Fetch quotes synchronously within this thread
        let quotes_map = rt.block_on(quotes::fetch_quotes(&all_tickers));

        // Build portfolio values per profile
        let mut all_portfolio_values = std::collections::HashMap::new();
        for profile in &profiles_config.profiles {
            if let Ok(data) = storage::load_data(&profile.id) {
                let mut portfolio_values = std::collections::HashMap::new();
                for account in &data.accounts {
                    let positions: Vec<_> = data.positions.iter()
                        .filter(|p| p.account_id == account.id)
                        .cloned()
                        .collect();
                    if !positions.is_empty() {
                        let portfolio = commands::portfolio::build_portfolio_from_cache(positions, &quotes_map, &data.currency);
                        portfolio_values.insert(account.id.clone(), portfolio.total_value);
                    }
                }
                all_portfolio_values.insert(profile.id.clone(), portfolio_values);
            }
        }

        dashboard::refresh_dashboard("", &all_portfolio_values);
        println!("Dashboard HTML refreshed at startup with {} quotes", quotes_map.len());
    });

    // Create a shared quote cache for both Tauri and web server
    let shared_cache = quotes::new_cache();

    // Start the web server on a background thread (desktop only — this is the local
    // server the iPhone currently browses over the LAN; the native iOS app replaces it).
    #[cfg(desktop)]
    web_server::start(shared_cache.clone());

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
            current_profile: Mutex::new("regis".into()),
            quote_cache: shared_cache,
        })
        .invoke_handler(tauri::generate_handler![
            // profiles
            commands::profiles::get_profiles,
            commands::profiles::get_current_profile,
            commands::profiles::set_current_profile,
            commands::profiles::add_profile,
            // accounts
            commands::accounts::get_accounts,
            commands::accounts::get_entries,
            commands::accounts::add_entry,
            commands::accounts::delete_entry,
            commands::accounts::delete_account,
            commands::accounts::add_account,
            commands::accounts::update_account,
            commands::accounts::get_monthly_snapshots,
            commands::accounts::get_projection,
            commands::accounts::set_account_target,
            commands::projection::set_pace_override,
            commands::projection::set_projection_interest,
            commands::accounts::set_yearly_targets,
            commands::accounts::get_currency,
            commands::accounts::set_currency,
            commands::accounts::get_envelope_summaries,
            commands::accounts::get_maturities,
            commands::accounts::set_account_envelope,
            commands::accounts::set_account_asset_class,
            // properties
            commands::properties::get_properties,
            commands::properties::add_property,
            commands::properties::delete_property,
            commands::properties::add_property_update,
            commands::properties::get_net_worth,
            // badges
            commands::badges::get_badges,
            commands::badges::unlock_badge,
            commands::badges::get_ultimate_target,
            commands::badges::set_ultimate_target,
            commands::badges::clear_ultimate_target,
            // portfolio
            commands::portfolio::add_position,
            commands::portfolio::update_position,
            commands::portfolio::set_position_asset_class,
            commands::portfolio::delete_position,
            commands::portfolio::get_portfolio,
            commands::portfolio::search_ticker,
            commands::portfolio::get_quotes,
            // tax / households
            commands::tax::get_tax_saving,
            commands::tax::get_ceiling_status,
            commands::tax::get_households,
            commands::tax::set_household,
            commands::tax::delete_household,
            commands::tax::simulate_per_contribution,
            // shares
            commands::shares::create_share,
            commands::shares::list_shares,
            commands::shares::revoke_share,
            // dashboard
            commands::get_all_data,
            // cache offline durable (iOS thin-client)
            commands::offline_cache::offline_cache_read,
            commands::offline_cache::offline_cache_write,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
