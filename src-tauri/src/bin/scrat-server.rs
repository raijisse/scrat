//! Placeholder for the headless server binary. The `[[bin]]` target is declared in
//! this task (Cargo.toml) so `cargo build` has a stable target list from the start;
//! the real implementation (start web_server, require SCRAT_DATA_DIR, park the
//! thread) lands in the follow-up task that gates `commands/*` behind `tauri-app`.

fn main() {}
