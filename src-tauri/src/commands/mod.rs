#[cfg(feature = "tauri-app")] pub mod accounts;
#[cfg(feature = "tauri-app")] pub mod badges;
#[cfg(feature = "tauri-app")] pub mod offline_cache;
pub mod portfolio;
#[cfg(feature = "tauri-app")] pub mod profiles;
#[cfg(feature = "tauri-app")] pub mod projection;
#[cfg(feature = "tauri-app")] pub mod properties;
#[cfg(feature = "tauri-app")] pub mod shares;
pub mod tax;

use crate::aggregation::compute_monthly_snapshots;
use crate::dashboard;
use crate::projection::compute_projection;
use crate::net_worth::compute_net_worth;
use crate::quotes;
use crate::storage::{self, Account, Entry, Position, Property, PropertyUpdate, BadgeUnlock, StorageError, UltimateTarget};
use crate::aggregation::MonthlySnapshot;
use crate::projection::Projection;
use crate::net_worth::NetWorth;
use chrono::{Datelike, Local};
use serde::Serialize;
use std::collections::HashMap;
#[cfg(feature = "tauri-app")]
use std::sync::Mutex;
#[cfg(feature = "tauri-app")]
use tauri::State;

use portfolio::{Portfolio, build_portfolio_from_cache};
use crate::web_server::Scope;

fn se(e: StorageError) -> String { e.to_string() }

#[derive(Debug, Clone, Serialize)]
pub struct DashboardData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    pub projection: Projection,
    pub snapshots: Vec<MonthlySnapshot>,
    pub properties: Vec<Property>,
    pub net_worth: NetWorth,
    pub ultimate_target: Option<UltimateTarget>,
    pub projection_interest_enabled: bool,
    pub projection_interest_rate: f64,
    pub currency: String,
    pub badges: HashMap<String, BadgeUnlock>,
    pub positions: Vec<Position>,
    pub portfolios: HashMap<String, Portfolio>,
    pub property_updates: Vec<PropertyUpdate>,
    pub portfolio_snapshots: HashMap<String, f64>,
    pub envelope_summaries: Vec<crate::envelopes::EnvelopeSummary>,
    pub allocation: crate::allocation::Allocation,
    pub maturities: Vec<crate::envelopes::MaturityStatus>,
    pub tax_savings: Vec<crate::tax::TaxSaving>,
    pub ceiling_status: Vec<crate::tax::CeilingStatus>,
    pub households: Vec<crate::storage::Household>,
    pub history: Vec<crate::history::DailyPoint>,
    pub period_perf: crate::history::PeriodPerf,
    pub dividends_received: Vec<crate::history::DividendReceived>,
    /// Daily value per account, from each account's grounded date onwards.
    pub account_history: HashMap<String, Vec<crate::history::DailyPoint>>,
    /// Rendement money-weighted (XIRR) « Tout » par compte d'investissement.
    pub account_returns: HashMap<String, crate::history::PerfStat>,
}

#[cfg(feature = "tauri-app")]
pub struct AppState {
    pub current_profile: Mutex<String>,
    pub quote_cache: quotes::QuoteCache,
}

/// Assembles the full `DashboardData` payload shared by the Tauri command and
/// the HTTP handler (`web_server::get_all_data`). Both entry points do the
/// same work — load data, ensure quotes/FX are cached, build per-account
/// portfolios, lazily persist previous-month snapshots, refresh the HTML
/// dashboard, and compute history/net worth/projection/allocation/tax data.
///
/// The only behavioral difference between the two callers is `scope`: owner
/// (Tauri desktop, always) vs a possibly-read-only HTTP token. Read-only
/// scope must skip all owner-only side effects (snapshot persistence,
/// price-history save, dashboard-refresh thread) — everything else runs
/// identically regardless of scope.
pub async fn build_dashboard_data(
    profile: &str,
    cache: &quotes::QuoteCache,
    scope: Scope,
) -> Result<DashboardData, String> {
    let data = storage::load_data(profile).map_err(se)?;
    let today = Local::now().date_naive();

    // Ensure quotes are loaded before reading cache
    let tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
    quotes::ensure_loaded(cache, &tickers).await;
    // Ensure FX pairs for any non-base quote currencies, so foreign positions
    // convert to the base currency instead of being summed at face value.
    let fx = { let c = cache.read().await; portfolio::needed_fx_tickers(&c.quotes, &data.currency) };
    if !fx.is_empty() { quotes::ensure_loaded(cache, &fx).await; }

    // Build portfolio values from quote cache
    let cache_read = cache.read().await;
    let mut portfolio_values: HashMap<String, f64> = HashMap::new();
    let mut portfolios: HashMap<String, Portfolio> = HashMap::new();
    for account in &data.accounts {
        let positions: Vec<_> = data.positions.iter()
            .filter(|p| p.account_id == account.id)
            .cloned()
            .collect();
        if !positions.is_empty() {
            let portfolio = build_portfolio_from_cache(positions, &cache_read.quotes, &data.currency);
            portfolio_values.insert(account.id.clone(), portfolio.total_value);
            portfolios.insert(account.id.clone(), portfolio);
        }
    }
    drop(cache_read);

    // Lazily create portfolio snapshots for previous month if missing
    let prev_month = {
        let now = today;
        if now.month() == 1 {
            format!("{}-12", now.year() - 1)
        } else {
            format!("{}-{:02}", now.year(), now.month() - 1)
        }
    };
    let mut snapshot_created = false;
    {
        let mut missing_tickers: Vec<String> = Vec::new();
        let mut accounts_needing_snapshot: Vec<String> = Vec::new();
        for account in &data.accounts {
            let positions: Vec<_> = data.positions.iter()
                .filter(|p| p.account_id == account.id)
                .collect();
            if positions.is_empty() { continue; }
            let key = format!("{}_{}", prev_month, account.id);
            if data.portfolio_snapshots.contains_key(&key) { continue; }
            accounts_needing_snapshot.push(account.id.clone());
            for pos in positions {
                if !missing_tickers.contains(&pos.ticker) {
                    missing_tickers.push(pos.ticker.clone());
                }
            }
        }
        if !missing_tickers.is_empty() {
            let last_day = chrono::NaiveDate::parse_from_str(
                &format!("{}-01", prev_month), "%Y-%m-%d"
            ).ok().and_then(|d| {
                if d.month() == 12 {
                    chrono::NaiveDate::from_ymd_opt(d.year() + 1, 1, 1)
                } else {
                    chrono::NaiveDate::from_ymd_opt(d.year(), d.month() + 1, 1)
                }
            }).map(|d| d - chrono::Duration::days(1));

            if let Some(last_day) = last_day {
                let historical = quotes::fetch_historical_quotes(&missing_tickers, last_day).await;
                if !historical.is_empty() {
                    let mut new_snapshots = std::collections::HashMap::new();
                    for account_id in &accounts_needing_snapshot {
                        let value: f64 = data.positions.iter()
                            .filter(|p| &p.account_id == account_id)
                            .map(|p| {
                                let price = historical.get(&p.ticker).copied().unwrap_or(p.avg_cost);
                                p.shares * price
                            })
                            .sum();
                        let key = format!("{}_{}", prev_month, account_id);
                        new_snapshots.insert(key, value);
                    }
                    if scope == Scope::Owner {
                        let _ = storage::insert_portfolio_snapshots(profile, new_snapshots);
                        snapshot_created = true;
                    }
                }
            }
        }
    }
    // Reload data if snapshots were created
    let data = if snapshot_created {
        storage::load_data(profile).unwrap_or(data)
    } else {
        data
    };

    // Seed shares_history for legacy positions (one-shot, cheap no-op after)
    // For read-only tokens we skip the write (and the reload) — computation is unaffected.
    let data = if scope == Scope::Owner && data.positions.iter().any(|p| p.shares_history.is_empty()) {
        if let Err(e) = storage::seed_shares_history(profile) {
            eprintln!("[scrat] seed_shares_history failed: {}", e);
        }
        storage::load_data(profile).unwrap_or(data)
    } else {
        data
    };

    // Daily history: fill the price cache's missing tail, then compute
    let (history, period_perf, account_history, dividends_received) = {
        let mut price_hist = crate::price_history::load();
        if let Some(earliest) = crate::history::earliest_date(&data) {
            let mut hist_tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
            hist_tickers.sort();
            hist_tickers.dedup();
            if crate::price_history::ensure_price_history(&mut price_hist, &hist_tickers, earliest, today).await
                && scope == Scope::Owner
            {
                crate::price_history::save(&price_hist);
            }
        }
        let (history, period_perf, account_history) = crate::history::compute_history(&data, &price_hist, &portfolio_values, today);
        let dividends_received = crate::history::compute_dividends(&data, &price_hist);
        (history, period_perf, account_history, dividends_received)
    };
    let account_returns = crate::history::account_returns(&data, &account_history, today);

    // Refresh HTML dashboard with real portfolio values — owner only. Sauté tant
    // que le profil n'a pas de dossier : les GET ne le créent plus, et
    // refresh_dashboard écrit dedans (panique sur dossier absent).
    let profile_dir_exists = storage::dashboard_file_path(profile).parent().is_some_and(|d| d.is_dir());
    if scope == Scope::Owner && profile_dir_exists {
        let profile_owned = profile.to_string();
        let mut all_pv = HashMap::new();
        all_pv.insert(profile_owned.clone(), portfolio_values.clone());
        std::thread::spawn(move || dashboard::refresh_dashboard(&profile_owned, &all_pv));
    }

    let maturities = crate::envelopes::compute_maturities(&data, today);
    let line_gains: HashMap<String, f64> =
        portfolios.iter().map(|(id, p)| (id.clone(), p.total_gain)).collect();
    let gain_by_account = crate::exit_tax::taxable_gain_by_account(&data, &portfolio_values, &line_gains);
    let matured: std::collections::HashSet<String> =
        maturities.iter().filter(|m| m.matured).map(|m| m.account_id.clone()).collect();
    let mut net_worth = compute_net_worth(&data, &portfolio_values);
    net_worth.latent_exit_tax = crate::exit_tax::latent_exit_tax(&data.accounts, &gain_by_account, &matured);

    let allocation = crate::allocation::compute_allocation(&data, &portfolios, net_worth.total_equity);

    // Foyers fiscaux : seulement ceux dont ce profil est déclarant. Le fichier
    // est global à l'instance ; sans ce filtre, le payload d'un profil exposait
    // les revenus imposables des autres foyers (le front n'utilise que les siens).
    let households: Vec<crate::storage::Household> = storage::load_households()
        .map(|h| h.households)
        .unwrap_or_default()
        .into_iter()
        .filter(|h| h.declarants.iter().any(|d| d.profile_id == profile))
        .collect();
    let in_households = |id: &str| households.iter().any(|h| h.id == id);
    let tax_savings: Vec<_> = crate::commands::tax::dashboard_savings()
        .into_iter()
        .filter(|s| in_households(&s.household_id))
        .collect();
    let ceiling_status: Vec<_> = crate::commands::tax::dashboard_ceilings()
        .into_iter()
        .filter(|c| in_households(&c.household_id))
        .collect();

    Ok(DashboardData {
        accounts: data.accounts.clone(),
        entries: data.entries.clone(),
        projection: compute_projection(&data, today, &portfolio_values),
        snapshots: compute_monthly_snapshots(&data),
        properties: data.properties.clone(),
        net_worth,
        ultimate_target: data.ultimate_target.clone(),
        projection_interest_enabled: data.projection_interest_enabled,
        projection_interest_rate: data.projection_interest_rate,
        currency: data.currency.clone(),
        badges: data.badges.clone(),
        positions: data.positions.clone(),
        portfolios,
        property_updates: data.property_updates.clone(),
        portfolio_snapshots: data.portfolio_snapshots.clone(),
        envelope_summaries: crate::envelopes::compute_envelope_summaries(&data),
        allocation,
        maturities,
        tax_savings,
        ceiling_status,
        households,
        history, period_perf, dividends_received, account_history, account_returns,
    })
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub async fn get_all_data(state: State<'_, AppState>) -> Result<DashboardData, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    build_dashboard_data(&profile, &state.quote_cache, Scope::Owner).await
}
