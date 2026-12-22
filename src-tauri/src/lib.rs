pub mod aggregation;
pub mod allocation;
pub mod backup;
pub mod benchmark;
pub mod candles;
pub mod cli;
pub mod commands;
pub mod ctx;
pub mod envelopes;
pub mod exit_tax;
pub mod foyer_fiscal;
pub mod history;
pub mod isin;
pub mod loans;
pub mod mcp;
pub mod mcp_schema;
pub mod plans;
pub mod property_equity;
pub mod tax;
pub mod net_worth;
pub mod price_history;
pub mod projection;
pub mod quotes;
#[cfg(feature = "sqlite")]
pub mod sqlite_selftest;
pub mod storage;
#[cfg(test)]
pub(crate) mod testutil;
#[cfg(feature = "sqlite")]
pub mod verify;
pub mod web_server;

// SQLite n'est lié qu'au binaire serveur : l'app Tauri est un client HTTP.
#[cfg(all(feature = "sqlite", feature = "tauri-app"))]
compile_error!(
    "la feature `sqlite` est réservée au binaire serveur : \
     cargo build --no-default-features --features sqlite --bin scrat-server"
);

/// App Tauri (macOS) : fenêtre et menu, plus le cache hors ligne du client iOS.
/// Elle ne lit ni n'écrit aucune donnée : le front parle au serveur en HTTP
/// (`bootDesktop` → `createWebApiInvoke`), comme dans le navigateur.
#[cfg(feature = "tauri-app")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|_app| {
            open_main_window(_app)?;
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
            #[cfg(target_os = "macos")]
            enable_swipe_navigation(_app);
            Ok(())
        })
        // Les seules commandes Tauri : le cache hors ligne durable du client iOS
        // (src/utils/offlineCache.ts). Les données passent toutes par HTTP.
        .invoke_handler(tauri::generate_handler![
            commands::offline_cache::offline_cache_read,
            commands::offline_cache::offline_cache_write,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// The main window, built here rather than by the config (`"create": false`) so
/// that it can accept downloads: without a download handler WKWebView cancels
/// every `<a download>` (Exporter, Modèle CSV) and nothing happens. Files land
/// in ~/Downloads (wry's default, never overwriting) and Finder shows the file
/// once it is written — macOS does not report the final path, so it is kept
/// from the request.
#[cfg(feature = "tauri-app")]
fn open_main_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use tauri::webview::DownloadEvent;

    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .ok_or("no \"main\" window in tauri.conf.json")?;
    let pending: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));
    tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
        .on_download(move |_webview, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => {
                    *pending.lock().unwrap() = Some(destination.clone());
                }
                DownloadEvent::Finished { success, .. } => {
                    let saved = pending.lock().unwrap().take();
                    #[cfg(desktop)]
                    if let (true, Some(path)) = (success, saved) {
                        let _ = tauri_plugin_opener::reveal_item_in_dir(path);
                    }
                    #[cfg(not(desktop))]
                    let _ = (success, saved);
                }
                _ => {}
            }
            true
        })
        .build()?;
    Ok(())
}

/// Two-finger swipe right / left on the trackpad = back / forward, as in Safari.
/// WKWebView has the gesture built in, but wry leaves it off and Tauri has no option
/// for it. The front's routes are pushState entries of WKWebView's own back-forward
/// list, so a swipe goes back one screen; the app's first load is the first entry,
/// so there is nothing behind it to swipe to. A failure only loses the gesture: it
/// must never stop the app from starting.
#[cfg(all(feature = "tauri-app", target_os = "macos"))]
fn enable_swipe_navigation(app: &tauri::App) {
    use tauri::Manager;

    let Some(window) = app.get_webview_window("main") else {
        eprintln!("swipe navigation: no main webview");
        return;
    };
    let result = window.with_webview(|webview| {
        // SAFETY: on macOS `inner()` is the window's live WKWebView, and with_webview
        // runs this closure on the main thread, which AppKit requires.
        unsafe {
            let wk = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
            wk.setAllowsBackForwardNavigationGestures(true);
        }
    });
    if let Err(e) = result {
        eprintln!("swipe navigation: {e}");
    }
}
