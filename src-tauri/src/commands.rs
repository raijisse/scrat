use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::dashboard;
use crate::projection::{compute_projection, Projection};
use crate::net_worth::{compute_net_worth, NetWorth};
use crate::quotes;
use crate::storage::{self, Account, Entry, Position, Profile, Property, PropertyUpdate, BadgeUnlock, UltimateTarget};
use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
pub struct DashboardData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    pub projection: Projection,
    pub snapshots: Vec<MonthlySnapshot>,
    pub properties: Vec<Property>,
    pub net_worth: NetWorth,
    pub ultimate_target: Option<UltimateTarget>,
    pub currency: String,
    pub badges: HashMap<String, BadgeUnlock>,
    pub positions: Vec<Position>,
    pub portfolios: HashMap<String, Portfolio>,
    pub property_updates: Vec<PropertyUpdate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AccountTarget {
    pub account_id: String,
    pub target: f64,
}

pub struct AppState {
    pub current_profile: Mutex<String>,
    pub quote_cache: quotes::QuoteCache,
}

// --- Profile commands ---

#[tauri::command]
pub fn get_profiles() -> Vec<Profile> {
    let config = storage::load_profiles();
    config.profiles
}

#[tauri::command]
pub fn get_current_profile(state: State<'_, AppState>) -> String {
    state.current_profile.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_current_profile(state: State<'_, AppState>, profile_id: String) -> String {
    let mut current = state.current_profile.lock().unwrap();
    *current = profile_id.clone();
    profile_id
}

#[tauri::command]
pub fn add_profile(id: String, name: String, color: String) -> Profile {
    let mut config = storage::load_profiles();
    let profile = Profile { id, name, color };
    config.profiles.push(profile.clone());
    storage::save_profiles(&config);
    profile
}

// --- Data commands (profile-aware) ---

#[tauri::command]
pub fn get_accounts(state: State<'_, AppState>) -> Vec<Account> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.accounts
}

#[tauri::command]
pub fn get_entries(state: State<'_, AppState>, account_id: Option<String>) -> Vec<Entry> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    match account_id {
        Some(id) => data.entries.into_iter().filter(|e| e.account_id == id).collect(),
        None => data.entries,
    }
}

#[tauri::command]
pub fn add_entry(state: State<'_, AppState>, account_id: String, date: String, contribution: f64, balance: f64) -> Result<Entry, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let entry = storage::add_entry(&profile, account_id, parsed_date, contribution, balance);
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    Ok(entry)
}

#[tauri::command]
pub fn delete_entry(state: State<'_, AppState>, entry_id: String) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_entry(&profile, &entry_id);
    if deleted {
        dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    }
    deleted
}

#[tauri::command]
pub fn get_monthly_snapshots(state: State<'_, AppState>) -> Vec<MonthlySnapshot> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    compute_monthly_snapshots(&data)
}

#[tauri::command]
pub fn get_projection(state: State<'_, AppState>) -> Projection {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile);
    let today = Local::now().date_naive();
    compute_projection(&data, today, &HashMap::new())
}

#[tauri::command]
pub fn get_properties(state: State<'_, AppState>) -> Vec<Property> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.properties
}

#[tauri::command]
pub fn add_property(state: State<'_, AppState>, label: String, purchase_price: f64, share: f64) -> Property {
    let profile = state.current_profile.lock().unwrap().clone();
    let prop = storage::add_property(&profile, label, purchase_price, share);
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    prop
}

#[tauri::command]
pub fn delete_property(state: State<'_, AppState>, property_id: String) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let deleted = storage::delete_property(&profile, &property_id);
    if deleted {
        dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    }
    deleted
}

#[tauri::command]
pub fn add_property_update(
    state: State<'_, AppState>,
    property_id: String,
    date: String,
    estimated_value: f64,
    crd: f64,
) -> Result<PropertyUpdate, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let update = storage::add_property_update(&profile, property_id, parsed_date, estimated_value, crd);
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    Ok(update)
}

#[tauri::command]
pub fn get_net_worth(state: State<'_, AppState>) -> NetWorth {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    compute_net_worth(&data, &HashMap::new())
}

#[tauri::command]
pub fn get_badges(state: State<'_, AppState>) -> HashMap<String, BadgeUnlock> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.badges
}

#[tauri::command]
pub fn unlock_badge(state: State<'_, AppState>, badge_id: String, date: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    if data.badges.contains_key(&badge_id) {
        return Ok(false);
    }
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date: {}", e))?;
    data.badges.insert(badge_id, BadgeUnlock { unlocked_at: parsed_date });
    storage::save_data(&profile, &data);
    Ok(true)
}

#[tauri::command]
pub fn get_ultimate_target(state: State<'_, AppState>) -> Option<UltimateTarget> {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.ultimate_target
}

#[tauri::command]
pub fn set_ultimate_target(state: State<'_, AppState>, amount: f64, target_date: Option<String>) -> Result<UltimateTarget, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    let parsed_date = match target_date {
        Some(d) => Some(NaiveDate::parse_from_str(&d, "%Y-%m-%d")
            .map_err(|e| format!("Invalid date: {}", e))?),
        None => None,
    };
    let ut = UltimateTarget { amount, target_date: parsed_date };
    data.ultimate_target = Some(ut.clone());
    storage::save_data(&profile, &data);
    Ok(ut)
}

#[tauri::command]
pub fn set_account_target(state: State<'_, AppState>, account_id: String, target: f64) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let updated = storage::set_account_target(&profile, &account_id, target);
    if updated {
        dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    }
    updated
}

#[tauri::command]
pub fn set_yearly_targets(state: State<'_, AppState>, archive_year: u16, targets: Vec<AccountTarget>) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    let pairs: Vec<(String, f64)> = targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, archive_year, &pairs);
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    true
}

#[tauri::command]
pub fn get_currency(state: State<'_, AppState>) -> String {
    let profile = state.current_profile.lock().unwrap();
    let data = storage::load_data(&profile);
    data.currency
}

#[tauri::command]
pub fn set_currency(state: State<'_, AppState>, currency: String) -> String {
    let profile = state.current_profile.lock().unwrap().clone();
    let mut data = storage::load_data(&profile);
    data.currency = currency.clone();
    storage::save_data(&profile, &data);
    dashboard::refresh_dashboard(&profile, &std::collections::HashMap::new());
    currency
}

#[tauri::command]
pub async fn get_all_data(state: State<'_, AppState>) -> Result<DashboardData, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile);
    let today = Local::now().date_naive();

    // Ensure quotes are loaded before reading cache
    let tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
    quotes::ensure_loaded(&state.quote_cache, &tickers).await;

    // Build portfolio values from quote cache
    let cache = state.quote_cache.read().await;
    let mut portfolio_values: HashMap<String, f64> = HashMap::new();
    let mut portfolios: HashMap<String, Portfolio> = HashMap::new();
    for account in &data.accounts {
        let positions: Vec<_> = data.positions.iter()
            .filter(|p| p.account_id == account.id)
            .cloned()
            .collect();
        if !positions.is_empty() {
            let portfolio = build_portfolio_from_cache(positions, &cache);
            portfolio_values.insert(account.id.clone(), portfolio.total_value);
            portfolios.insert(account.id.clone(), portfolio);
        }
    }
    drop(cache);

    // Refresh HTML dashboard with real portfolio values
    let mut all_pv = HashMap::new();
    all_pv.insert(profile.clone(), portfolio_values.clone());
    std::thread::spawn(move || dashboard::refresh_dashboard(&profile, &all_pv));

    Ok(DashboardData {
        accounts: data.accounts.clone(),
        entries: data.entries.clone(),
        projection: compute_projection(&data, today, &portfolio_values),
        snapshots: compute_monthly_snapshots(&data),
        properties: data.properties.clone(),
        net_worth: compute_net_worth(&data, &portfolio_values),
        ultimate_target: data.ultimate_target.clone(),
        currency: data.currency.clone(),
        badges: data.badges.clone(),
        positions: data.positions.clone(),
        portfolios,
        property_updates: data.property_updates.clone(),
    })
}

// --- Portfolio types ---

#[derive(Debug, Clone, Serialize)]
pub struct PortfolioLine {
    pub position: Position,
    pub current_price: Option<f64>,
    pub change_pct: Option<f64>,
    pub market_value: Option<f64>,
    pub unrealized_gain: Option<f64>,
    pub unrealized_gain_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Portfolio {
    pub lines: Vec<PortfolioLine>,
    pub total_cost: f64,
    pub total_value: f64,
    pub total_gain: f64,
    pub total_gain_pct: f64,
}

pub fn build_portfolio_from_cache(positions: Vec<Position>, cache: &HashMap<String, quotes::QuoteData>) -> Portfolio {
    let mut lines = Vec::new();
    let mut total_cost = 0.0;
    let mut total_value = 0.0;

    for pos in positions {
        let cost = pos.shares * pos.avg_cost;
        total_cost += cost;

        let quote = cache.get(&pos.ticker);
        let current_price = quote.map(|q| q.price);
        let change_pct = quote.map(|q| q.change_pct);
        let market_value = current_price.map(|p| pos.shares * p);
        let unrealized_gain = market_value.map(|v| v - cost);
        let unrealized_gain_pct = unrealized_gain.map(|g| if cost > 0.0 { (g / cost) * 100.0 } else { 0.0 });

        if let Some(mv) = market_value {
            total_value += mv;
        } else {
            total_value += cost;
        }

        lines.push(PortfolioLine {
            position: pos,
            current_price,
            change_pct,
            market_value,
            unrealized_gain,
            unrealized_gain_pct,
        });
    }

    let total_gain = total_value - total_cost;
    let total_gain_pct = if total_cost > 0.0 { (total_gain / total_cost) * 100.0 } else { 0.0 };
    Portfolio { lines, total_cost, total_value, total_gain, total_gain_pct }
}

// --- Position / portfolio commands ---

#[tauri::command]
pub fn add_position(state: State<'_, AppState>, account_id: String, ticker: String, label: String, shares: f64, avg_cost: f64) -> Position {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::add_position(&profile, account_id, ticker, label, shares, avg_cost)
}

#[tauri::command]
pub fn update_position(state: State<'_, AppState>, position_id: String, shares: f64, avg_cost: f64) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::update_position(&profile, &position_id, shares, avg_cost)
}

#[tauri::command]
pub fn delete_position(state: State<'_, AppState>, position_id: String) -> bool {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::delete_position(&profile, &position_id)
}

#[tauri::command]
pub async fn get_portfolio(state: State<'_, AppState>, account_id: String) -> Result<Portfolio, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile);
    let positions: Vec<_> = data.positions.into_iter().filter(|p| p.account_id == account_id).collect();
    let cache = state.quote_cache.read().await;
    Ok(build_portfolio_from_cache(positions, &cache))
}

#[tauri::command]
pub async fn search_ticker(_state: State<'_, AppState>, query: String) -> Result<Vec<quotes::SearchResult>, String> {
    Ok(quotes::search_ticker(&query).await)
}

#[tauri::command]
pub async fn get_quotes(state: State<'_, AppState>) -> Result<HashMap<String, quotes::QuoteData>, String> {
    let cache = state.quote_cache.read().await;
    Ok(cache.clone())
}
