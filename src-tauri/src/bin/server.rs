use scrat_lib::{dashboard, quotes, web_server};

fn main() {
    // Refresh dashboard on startup
    dashboard::refresh_dashboard("");

    // Create quote cache and start the web server
    let cache = quotes::new_cache();
    println!("Starting Scrat server (headless)...");

    // Start web server on a background thread
    web_server::start(cache);

    // Block the main thread forever
    loop {
        std::thread::park();
    }
}
