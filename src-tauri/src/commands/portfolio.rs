use crate::quotes;
use crate::storage::{self, Position, StorageError};
use serde::Serialize;
use std::collections::HashMap;
use super::AppState;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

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

#[tauri::command]
pub fn add_position(state: State<'_, AppState>, account_id: String, ticker: String, label: String, shares: f64, avg_cost: f64) -> Result<Position, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::add_position(&profile, account_id, ticker, label, shares, avg_cost).map_err(se)
}

#[tauri::command]
pub fn update_position(state: State<'_, AppState>, position_id: String, shares: f64, avg_cost: f64) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::update_position(&profile, &position_id, shares, avg_cost).map_err(se)
}

#[tauri::command]
pub fn delete_position(state: State<'_, AppState>, position_id: String) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::delete_position(&profile, &position_id).map_err(se)
}

#[tauri::command]
pub fn set_position_asset_class(state: State<'_, AppState>, position_id: String, asset_class: Option<storage::AssetClass>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_position_asset_class(&profile, &position_id, asset_class).map_err(se)
}

#[tauri::command]
pub async fn get_portfolio(state: State<'_, AppState>, account_id: String) -> Result<Portfolio, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    let positions: Vec<_> = data.positions.into_iter().filter(|p| p.account_id == account_id).collect();
    let cache = state.quote_cache.read().await;
    Ok(build_portfolio_from_cache(positions, &cache.quotes))
}

#[tauri::command]
pub async fn search_ticker(_state: State<'_, AppState>, query: String) -> Result<Vec<quotes::SearchResult>, String> {
    Ok(quotes::search_ticker(&query).await)
}

#[tauri::command]
pub async fn get_quotes(state: State<'_, AppState>) -> Result<HashMap<String, quotes::QuoteData>, String> {
    let cache = state.quote_cache.read().await;
    Ok(cache.quotes.clone())
}
