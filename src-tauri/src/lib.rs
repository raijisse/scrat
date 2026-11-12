pub mod aggregation;
pub mod allocation;
pub mod backup;
pub mod benchmark;
pub mod commands;
pub mod envelopes;
pub mod exit_tax;
pub mod history;
pub mod tax;
pub mod net_worth;
pub mod price_history;
pub mod projection;
pub mod quotes;
#[cfg(feature = "sqlite")]
pub mod sqlite_selftest;
pub mod storage;
pub mod web_server;

// SQLite n'est lié qu'au binaire serveur : l'app Tauri est un client HTTP.
#[cfg(all(feature = "sqlite", feature = "tauri-app"))]
compile_error!(
    "la feature `sqlite` est réservée au binaire serveur : \
     cargo build --no-default-features --features sqlite --bin scrat-server"
);

/// Verrou unique des tests qui changent SCRAT_DATA_DIR : std::env n'est pas
/// thread-safe, et deux verrous séparés (storage, web_server) laissaient les
/// tests de l'un changer le dossier sous les pieds de l'autre en parallèle.
#[cfg(test)]
pub(crate) static TEST_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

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

    // Create a shared quote cache (used by AppState). The embedded web server and the
    // startup dashboard-refresh thread that used to populate it locally are removed:
    // the Mac app no longer starts a local server; it will become a pure HTTP client
    // in a later task — cf. Milestone 5.
    let shared_cache = quotes::new_cache();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
            // Empty = "first profile of the instance" (see get_current_profile).
            current_profile: Mutex::new(String::new()),
            quote_cache: shared_cache,
        })
        .setup(|_app| {
            // Native "Serveur…" menu entry (desktop only): opens the server connection
            // settings on the front end via the `open-server-settings` event. Rebuilds
            // the standard macOS app menu (About/Services/Hide/Quit), Edit menu
            // (Undo/Redo/Cut/Copy/Paste/Select All) and Window menu (Minimize/Close,
            // for Cmd+M / Cmd+W) since setting a custom menu replaces Tauri's default one.
            #[cfg(desktop)]
            {
                use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
                use tauri::Emitter;

                let server_item = MenuItemBuilder::with_id("server-settings", "Serveur…")
                    .accelerator("CmdOrCtrl+,")
                    .build(_app)?;
                let app_menu = SubmenuBuilder::new(_app, "Scrat")
                    .about(None)
                    .separator()
                    .item(&server_item)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                let edit_menu = SubmenuBuilder::new(_app, "Édition")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;
                let window_menu = SubmenuBuilder::new(_app, "Fenêtre")
                    .minimize()
                    .fullscreen()
                    .separator()
                    .close_window()
                    .build()?;
                let menu = MenuBuilder::new(_app)
                    .items(&[&app_menu, &edit_menu, &window_menu])
                    .build()?;
                _app.set_menu(menu)?;

                _app.on_menu_event(|app_handle, event| {
                    if event.id() == "server-settings" {
                        let _ = app_handle.emit("open-server-settings", ());
                    }
                });
            }
            Ok(())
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
