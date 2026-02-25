use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::projection::{compute_projection, Projection};
use crate::storage::{self, Account, Entry};
use chrono::{Local, NaiveDate};

#[tauri::command]
pub fn get_accounts() -> Vec<Account> {
    let data = storage::load_data();
    data.accounts
}

#[tauri::command]
pub fn get_entries(account_id: Option<String>) -> Vec<Entry> {
    let data = storage::load_data();
    match account_id {
        Some(id) => data.entries.into_iter().filter(|e| e.account_id == id).collect(),
        None => data.entries,
    }
}

#[tauri::command]
pub fn add_entry(account_id: String, date: String, contribution: f64, balance: f64) -> Result<Entry, String> {
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    Ok(storage::add_entry(account_id, parsed_date, contribution, balance))
}

#[tauri::command]
pub fn delete_entry(entry_id: String) -> bool {
    storage::delete_entry(&entry_id)
}

#[tauri::command]
pub fn get_monthly_snapshots() -> Vec<MonthlySnapshot> {
    let data = storage::load_data();
    compute_monthly_snapshots(&data)
}

#[tauri::command]
pub fn get_projection() -> Projection {
    let data = storage::load_data();
    let today = Local::now().date_naive();
    compute_projection(&data, today)
}
