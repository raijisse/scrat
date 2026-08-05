use crate::{aggregation, dashboard, net_worth, projection, quotes, storage};
use axum::{
    extract::{Extension, Path, Query, Request, State as AxumState},
    http::StatusCode,
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use chrono::{Datelike, Local, NaiveDate};
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};

// ---------------------------------------------------------------------------
// Request body types
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct AddEntryPayload {
    account_id: String,
    date: NaiveDate,
    contribution: f64,
    balance: f64,
    /// PER contributions can be income-tax deductible. Defaults to false so old
    /// clients that omit the field keep their prior (non-deductible) behavior.
    #[serde(default)]
    deductible: bool,
}

#[derive(Deserialize)]
struct SimulatePerQuery {
    household_id: String,
    extra: f64,
}

#[derive(Deserialize)]
struct AddPropertyUpdatePayload {
    property_id: String,
    date: NaiveDate,
    estimated_value: f64,
    crd: f64,
}

#[derive(Deserialize)]
struct AddPropertyPayload {
    label: String,
    purchase_price: f64,
    share: f64,
}

#[derive(Deserialize)]
struct SetAccountTargetPayload {
    account_id: String,
    target: f64,
}

#[derive(Deserialize)]
struct SetPaceOverridePayload {
    account_id: String,
    month: String,
    included: bool,
}

#[derive(Deserialize)]
struct SetProjectionInterestPayload {
    enabled: bool,
    rate: f64,
}

#[derive(Deserialize)]
struct SetCurrencyPayload {
    currency: String,
}

#[derive(Deserialize)]
struct SetAccountEnvelopePayload {
    account_id: String,
    envelope_type: storage::EnvelopeType,
    opening_date: Option<NaiveDate>,
}

#[derive(Deserialize)]
struct SetPositionAssetClassPayload {
    position_id: String,
    asset_class: Option<storage::AssetClass>,
}

#[derive(Deserialize)]
struct SetAccountAssetClassPayload {
    account_id: String,
    asset_class: Option<storage::AssetClass>,
}

#[derive(Deserialize)]
struct AddAccountPayload {
    label: String,
    envelope_type: storage::EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<NaiveDate>,
    #[serde(default)]
    total_deposits: Option<f64>,
}

#[derive(Deserialize)]
struct UpdateAccountPayload {
    label: String,
    envelope_type: storage::EnvelopeType,
    opening_date: Option<NaiveDate>,
    initial_balance: f64,
    #[serde(default)]
    total_deposits: Option<f64>,
}

#[derive(Deserialize)]
struct SetUltimateTargetPayload {
    amount: f64,
    target_date: Option<NaiveDate>,
}

#[derive(Deserialize)]
struct SetYearlyTargetsPayload {
    archive_year: u16,
    targets: Vec<SetYearlyTargetEntry>,
}

#[derive(Deserialize)]
struct SetYearlyTargetEntry {
    account_id: String,
    target: f64,
}

#[derive(Deserialize)]
struct AddPositionPayload {
    account_id: String,
    ticker: String,
    label: String,
    shares: f64,
    avg_cost: f64,
}

#[derive(Deserialize)]
struct UpdatePositionPayload {
    shares: f64,
    avg_cost: f64,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

#[derive(Deserialize)]
struct SetHouseholdPayload {
    household: storage::Household,
}

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Owner,
    ReadOnly,
}

#[derive(Deserialize)]
struct TokenQuery {
    token: Option<String>,
}

async fn auth_middleware(
    AxumState(expected_token): AxumState<Arc<String>>,
    Query(query): Query<TokenQuery>,
    mut req: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    // Check query param first, then Authorization header
    let provided = query.token.or_else(|| {
        req.headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|s| s.to_owned())
    });
    let provided = provided.ok_or(StatusCode::UNAUTHORIZED)?;

    let scope = if provided == *expected_token {
        Scope::Owner
    } else {
        let shares = storage::load_shares().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        match shares.find_valid(&provided, chrono::Utc::now()) {
            Some(_) => Scope::ReadOnly,
            None => return Err(StatusCode::UNAUTHORIZED),
        }
    };

    if scope == Scope::ReadOnly
        && matches!(
            *req.method(),
            axum::http::Method::POST
                | axum::http::Method::PUT
                | axum::http::Method::DELETE
                | axum::http::Method::PATCH
        )
    {
        return Err(StatusCode::FORBIDDEN);
    }

    req.extensions_mut().insert(scope);
    Ok(next.run(req).await)
}

fn storage_err(e: storage::StorageError) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

// ---------------------------------------------------------------------------
// GET handlers
// ---------------------------------------------------------------------------

async fn get_profiles() -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let config = storage::load_profiles().map_err(storage_err)?;
    Ok(Json(config.profiles))
}

async fn get_accounts(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.accounts))
}

async fn get_projection_handler(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    let today = Local::now().date_naive();
    let proj = projection::compute_projection(&data, today, &std::collections::HashMap::new());
    Ok(Json(proj))
}

async fn get_snapshots(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    let snapshots = aggregation::compute_monthly_snapshots(&data);
    Ok(Json(snapshots))
}

async fn get_properties(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.properties))
}

async fn get_net_worth_handler(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    let nw = net_worth::compute_net_worth(&data, &std::collections::HashMap::new());
    Ok(Json(nw))
}

async fn get_badges(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.badges))
}

async fn get_ultimate_target(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.ultimate_target))
}

async fn get_currency(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.currency))
}

async fn post_currency(
    Path(profile): Path<String>,
    Json(payload): Json<SetCurrencyPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_currency(&profile, payload.currency.clone()).map_err(storage_err)?;
    Ok(Json(payload.currency))
}

async fn get_all_data(
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    AxumState(cache): AxumState<quotes::QuoteCache>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    let today = chrono::Local::now().date_naive();

    // Ensure quotes are loaded before reading cache
    let tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
    quotes::ensure_loaded(&cache, &tickers).await;
    // Ensure FX pairs for any non-base quote currencies (convert foreign positions to base).
    let fx = { let c = cache.read().await; crate::commands::portfolio::needed_fx_tickers(&c.quotes, &data.currency) };
    if !fx.is_empty() { quotes::ensure_loaded(&cache, &fx).await; }

    // Build portfolio values from quote cache
    let cache_read = cache.read().await;
    let mut portfolio_values = std::collections::HashMap::new();
    let mut portfolios = std::collections::HashMap::new();
    for account in &data.accounts {
        let positions: Vec<_> = data.positions.iter()
            .filter(|p| p.account_id == account.id)
            .cloned()
            .collect();
        if !positions.is_empty() {
            let portfolio = crate::commands::portfolio::build_portfolio_from_cache(positions, &cache_read.quotes, &data.currency);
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
                        let _ = storage::insert_portfolio_snapshots(&profile, new_snapshots);
                        snapshot_created = true;
                    }
                }
            }
        }
    }
    // Reload data if snapshots were created
    let data = if snapshot_created {
        storage::load_data(&profile).unwrap_or(data)
    } else {
        data
    };

    // Seed shares_history for legacy positions (one-shot, cheap no-op after)
    // For read-only tokens we skip the write (and the reload) — computation is unaffected.
    let data = if scope == Scope::Owner && data.positions.iter().any(|p| p.shares_history.is_empty()) {
        if let Err(e) = storage::seed_shares_history(&profile) {
            eprintln!("[scrat] seed_shares_history failed: {}", e);
        }
        storage::load_data(&profile).unwrap_or(data)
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

    // Refresh HTML dashboard with real portfolio values — owner only
    if scope == Scope::Owner {
        let profile_clone = profile.clone();
        let pv_clone = portfolio_values.clone();
        let mut all_pv = std::collections::HashMap::new();
        all_pv.insert(profile_clone.clone(), pv_clone);
        std::thread::spawn(move || dashboard::refresh_dashboard(&profile_clone, &all_pv));
    }

    let maturities = crate::envelopes::compute_maturities(&data, today);
    let gain_by_account: std::collections::HashMap<String, f64> =
        portfolios.iter().map(|(id, p)| (id.clone(), p.total_gain)).collect();
    let matured: std::collections::HashSet<String> =
        maturities.iter().filter(|m| m.matured).map(|m| m.account_id.clone()).collect();
    let mut nw = net_worth::compute_net_worth(&data, &portfolio_values);
    nw.latent_exit_tax = crate::exit_tax::latent_exit_tax(&data.accounts, &gain_by_account, &matured);

    let allocation = crate::allocation::compute_allocation(&data, &portfolios, nw.total_equity);

    let result = crate::commands::DashboardData {
        accounts: data.accounts.clone(),
        entries: data.entries.clone(),
        projection: projection::compute_projection(&data, today, &portfolio_values),
        snapshots: aggregation::compute_monthly_snapshots(&data),
        properties: data.properties.clone(),
        net_worth: nw,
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
        tax_savings: crate::commands::tax::dashboard_savings(),
        ceiling_status: crate::commands::tax::dashboard_ceilings(),
        households: storage::load_households().map(|h| h.households).unwrap_or_default(),
        history, period_perf, dividends_received, account_history,
    };
    Ok(Json(result))
}

// ---------------------------------------------------------------------------
// POST handlers
// ---------------------------------------------------------------------------

async fn post_entry(
    Path(profile): Path<String>,
    Json(payload): Json<AddEntryPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let entry = storage::add_entry(
        &profile,
        payload.account_id,
        payload.date,
        payload.contribution,
        payload.balance,
        payload.deductible,
    ).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(entry))
}

async fn get_simulate_per(
    Path(_profile): Path<String>,
    Query(q): Query<SimulatePerQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    // Read-only PER simulation ("si je verse en plus"). Households are global,
    // so the profile path segment is accepted for URL consistency but unused.
    let sim = crate::commands::tax::simulate_per(&q.household_id, q.extra)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(sim))
}

async fn post_property_update(
    Path(profile): Path<String>,
    Json(payload): Json<AddPropertyUpdatePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let update = storage::add_property_update(
        &profile,
        payload.property_id,
        payload.date,
        payload.estimated_value,
        payload.crd,
    ).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(update))
}

async fn post_property(
    Path(profile): Path<String>,
    Json(payload): Json<AddPropertyPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let property = storage::add_property(
        &profile,
        payload.label,
        payload.purchase_price,
        payload.share,
    ).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(property))
}

async fn post_account_target(
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountTargetPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_account_target(&profile, &payload.account_id, payload.target).map_err(storage_err)?;
    if updated {
        // Dashboard will be refreshed on next get_all_data with full portfolio values
    }
    Ok(Json(updated))
}

async fn post_pace_override(
    Path(profile): Path<String>,
    Json(payload): Json<SetPaceOverridePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_pace_override(&profile, &payload.account_id, &payload.month, payload.included)
        .map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_projection_interest(
    Path(profile): Path<String>,
    Json(payload): Json<SetProjectionInterestPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_projection_interest(&profile, payload.enabled, payload.rate)
        .map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_account_envelope(
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountEnvelopePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_account_envelope(&profile, &payload.account_id, payload.envelope_type, payload.opening_date)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_position_asset_class(
    Path(profile): Path<String>,
    Json(payload): Json<SetPositionAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_position_asset_class(&profile, &payload.position_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account_asset_class(
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_account_asset_class(&profile, &payload.account_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account(
    Path(profile): Path<String>,
    Json(payload): Json<AddAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let account = storage::add_account(
        &profile, payload.label, payload.envelope_type,
        payload.initial_balance, payload.target, payload.opening_date, payload.total_deposits,
    ).map_err(storage_err)?;
    Ok(Json(account))
}

async fn put_account(
    Path((profile, id)): Path<(String, String)>,
    Json(payload): Json<UpdateAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::update_account(
        &profile, &id, payload.label, payload.envelope_type,
        payload.opening_date, payload.initial_balance, payload.total_deposits,
    ).map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_ultimate_target(
    Path(profile): Path<String>,
    Json(payload): Json<SetUltimateTargetPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_ultimate_target(&profile, payload.amount, payload.target_date).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(true))
}

async fn delete_ultimate_target(
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::clear_ultimate_target(&profile).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_yearly_targets(
    Path(profile): Path<String>,
    Json(payload): Json<SetYearlyTargetsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let pairs: Vec<(String, f64)> = payload.targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::set_yearly_targets(&profile, payload.archive_year, &pairs).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(true))
}

async fn post_position(
    Path(profile): Path<String>,
    Json(payload): Json<AddPositionPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let position = storage::add_position(
        &profile,
        payload.account_id,
        payload.ticker,
        payload.label,
        payload.shares,
        payload.avg_cost,
    ).map_err(storage_err)?;
    Ok(Json(position))
}

async fn put_position_handler(
    Path((profile, id)): Path<(String, String)>,
    Json(payload): Json<UpdatePositionPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::update_position(&profile, &id, payload.shares, payload.avg_cost).map_err(storage_err)?;
    Ok(Json(updated))
}

async fn delete_position_handler(
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::delete_position(&profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

async fn delete_entry_handler(
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::delete_entry(&profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

async fn delete_account_handler(
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::delete_account(&profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

async fn post_household(
    Json(payload): Json<SetHouseholdPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    crate::commands::tax::validate_household(&payload.household).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    storage::set_household(payload.household).map_err(storage_err)?;
    Ok(Json(true))
}

async fn delete_household_handler(
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::delete_household(&id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn get_portfolio_handler(
    Path((profile, account_id)): Path<(String, String)>,
    AxumState(cache): AxumState<quotes::QuoteCache>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = storage::load_data(&profile).map_err(storage_err)?;
    let positions: Vec<_> = data.positions.into_iter().filter(|p| p.account_id == account_id).collect();
    let cache_read = cache.read().await;
    let portfolio = crate::commands::portfolio::build_portfolio_from_cache(positions, &cache_read.quotes, &data.currency);
    Ok(Json(portfolio))
}

async fn search_ticker_handler(
    Query(query): Query<SearchQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let results = quotes::search_ticker(&query.q).await;
    Ok(Json(results))
}

async fn get_quotes_handler(
    AxumState(cache): AxumState<quotes::QuoteCache>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let cache_read = cache.read().await;
    Ok(Json(cache_read.quotes.clone()))
}

// ---------------------------------------------------------------------------
// Share endpoints (owner-only)
// ---------------------------------------------------------------------------

fn require_owner(scope: Scope) -> Result<(), (StatusCode, String)> {
    if scope == Scope::Owner { Ok(()) } else { Err((StatusCode::FORBIDDEN, "owner only".into())) }
}

/// `expires_at` must be RFC 3339, e.g. "2026-12-31T23:59:59Z". Omit for no expiry.
#[derive(serde::Deserialize)]
struct CreateShareReq {
    label: String,
    #[serde(default)]
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
}

async fn post_shares(
    Extension(scope): Extension<Scope>,
    Json(body): Json<CreateShareReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let share = storage::add_share(body.label, body.expires_at).map_err(storage_err)?;
    Ok(Json(share))
}

async fn get_shares(
    Extension(scope): Extension<Scope>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let shares = storage::load_shares().map_err(storage_err)?;
    Ok(Json(shares.tokens))
}

async fn delete_share(
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let removed = storage::remove_share(&id).map_err(storage_err)?;
    if !removed { return Err((StatusCode::NOT_FOUND, "share not found".into())); }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Static file serving helpers
// ---------------------------------------------------------------------------

fn find_dist() -> Option<PathBuf> {
    let exe_path = std::env::current_exe().ok();

    let candidates = [
        // Inside .app bundle: Contents/Resources/dist
        exe_path.as_ref().and_then(|p| {
            p.parent()                   // Contents/MacOS
                .and_then(|d| d.parent()) // Contents
                .map(|d| d.join("Resources/dist"))
        }),
        // Next to the binary
        exe_path.as_ref().and_then(|p| p.parent().map(|d| d.join("dist"))),
        // Working directory
        Some(PathBuf::from("dist")),
        // Repo root (one level up from src-tauri)
        Some(PathBuf::from("../dist")),
        // Installed location
        Some(PathBuf::from("/usr/local/share/scrat/dist")),
    ];

    for candidate in candidates.into_iter().flatten() {
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Public: build the full Axum app (testable, no I/O)
// ---------------------------------------------------------------------------

/// Builds the full Axum app: API routes + auth + optional static file fallback.
/// `dist_dir = None` skips static serving (used by tests).
pub fn build_router(token: String, quote_cache: quotes::QuoteCache, dist_dir: Option<PathBuf>) -> Router {
    let token = Arc::new(token);

    let api = Router::new()
        .route("/api/profiles", get(get_profiles))
        .route("/api/accounts/{profile}", get(get_accounts))
        .route("/api/projection/{profile}", get(get_projection_handler))
        .route("/api/snapshots/{profile}", get(get_snapshots))
        .route("/api/properties/{profile}", get(get_properties))
        .route("/api/net-worth/{profile}", get(get_net_worth_handler))
        .route("/api/badges/{profile}", get(get_badges))
        .route("/api/ultimate-target/{profile}", get(get_ultimate_target))
        .route("/api/currency/{profile}", get(get_currency))
        .route("/api/currency/{profile}", post(post_currency))
        .route("/api/all/{profile}", get(get_all_data))
        .route("/api/simulate-per/{profile}", get(get_simulate_per))
        .route("/api/entry/{profile}", post(post_entry))
        .route("/api/entry/{profile}/{id}", axum::routing::delete(delete_entry_handler))
        .route("/api/account/{profile}/{id}", axum::routing::delete(delete_account_handler))
        .route("/api/account/{profile}/{id}", axum::routing::put(put_account))
        .route("/api/account/{profile}", post(post_account))
        .route("/api/property-update/{profile}", post(post_property_update))
        .route("/api/property/{profile}", post(post_property))
        .route("/api/account-target/{profile}", post(post_account_target))
        .route("/api/pace-override/{profile}", post(post_pace_override))
        .route("/api/projection-interest/{profile}", post(post_projection_interest))
        .route("/api/account-envelope/{profile}", post(post_account_envelope))
        .route("/api/position-asset-class/{profile}", post(post_position_asset_class))
        .route("/api/account-asset-class/{profile}", post(post_account_asset_class))
        .route("/api/ultimate-target/{profile}", post(post_ultimate_target))
        .route("/api/ultimate-target/{profile}", axum::routing::delete(delete_ultimate_target))
        .route("/api/yearly-targets/{profile}", post(post_yearly_targets))
        .route("/api/position/{profile}", post(post_position))
        .route("/api/position/{profile}/{id}", axum::routing::delete(delete_position_handler).put(put_position_handler))
        .route("/api/portfolio/{profile}/{account_id}", get(get_portfolio_handler))
        .route("/api/household", post(post_household))
        .route("/api/household/{id}", axum::routing::delete(delete_household_handler))
        .route("/api/search-ticker", get(search_ticker_handler))
        .route("/api/quotes", get(get_quotes_handler))
        .route("/api/shares", post(post_shares).get(get_shares))
        .route("/api/shares/{id}", axum::routing::delete(delete_share))
        .with_state(quote_cache)
        .route_layer(middleware::from_fn_with_state(token, auth_middleware));

    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
        }
        None => api,
    };
    // Outermost layer: preflight OPTIONS is answered here, before auth (no token on preflight).
    // API is token-gated + Tailscale-only → origin Any is acceptable.
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers([AUTHORIZATION, CONTENT_TYPE]);
    app.layer(cors)
}

// ---------------------------------------------------------------------------
// Public: start the web server on a background thread
// ---------------------------------------------------------------------------

pub fn start(quote_cache: quotes::QuoteCache) {
    std::thread::spawn(move || {
        let rt = tokio::runtime::Runtime::new().expect("Failed to create tokio runtime");
        rt.block_on(async {
            let config = storage::load_config().expect("Failed to load config.json at startup");
            let port = config.port;

            println!("Scrat web server starting (localhost only)...");
            println!("  Local:   http://localhost:{}?token={}", port, config.web_token);
            println!("  Phones:  expose via `scripts/tailscale-serve.sh`, then open");
            println!("           https://<your-mac>.<tailnet>.ts.net  and enter the token once.");

            // Start the quote refresh loop
            let cache_for_loop = quote_cache.clone();
            quotes::start_refresh_loop(cache_for_loop, || {
                let config = match storage::load_profiles() {
                    Ok(c) => c,
                    Err(e) => { eprintln!("Failed to load profiles for quote refresh: {}", e); return Vec::new(); }
                };
                let mut tickers = Vec::new();
                for profile in &config.profiles {
                    if let Ok(data) = storage::load_data(&profile.id) {
                        for pos in &data.positions {
                            if !tickers.contains(&pos.ticker) {
                                tickers.push(pos.ticker.clone());
                            }
                        }
                    }
                }
                tickers
            });

            // Build app
            // Note: when dist/ is missing we now serve no static files (build_router(None)),
            // rather than the old ServeDir::new(".") fallback — safer (never serves the cwd).
            let dist = find_dist();
            match &dist {
                Some(dir) => println!("Serving static files from: {}", dir.display()),
                None => eprintln!("Warning: dist/ not found — static files will not be served."),
            }
            let app = build_router(config.web_token.clone(), quote_cache, dist);

            let addr = format!("127.0.0.1:{}", port);
            match tokio::net::TcpListener::bind(&addr).await {
                Ok(listener) => {
                    println!("Scrat web server listening on :{}", port);
                    if let Err(e) = axum::serve(listener, app).await {
                        eprintln!("Web server error: {}", e);
                    }
                }
                Err(e) => {
                    eprintln!("Could not bind to :{} (maybe already running?): {}", port, e);
                }
            }
        });
    });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use std::sync::Mutex;
    use tower::ServiceExt; // for `oneshot`

    /// Process-wide lock for env-mutating tests (env::set_var is not thread-safe).
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    /// RAII guard: holds ENV_LOCK and restores SCRAT_DATA_DIR to its prior value
    /// (or removes it) on drop. SCRAT_ALLOW_DEFAULT_DIR is left set, harmlessly.
    struct EnvGuard {
        prior: Option<String>,
        _lock: std::sync::MutexGuard<'static, ()>,
    }
    impl Drop for EnvGuard {
        fn drop(&mut self) {
            match &self.prior {
                Some(v) => std::env::set_var("SCRAT_DATA_DIR", v),
                None => std::env::remove_var("SCRAT_DATA_DIR"),
            }
        }
    }

    fn set_temp_data_dir(tag: &str) -> (std::path::PathBuf, EnvGuard) {
        let lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prior = std::env::var("SCRAT_DATA_DIR").ok();
        let dir = std::env::temp_dir().join(format!("scrat-websrv-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("SCRAT_DATA_DIR", &dir);
        (dir, EnvGuard { prior, _lock: lock })
    }

    #[tokio::test]
    async fn write_rejects_missing_auth() {
        let (_dir, _guard) = set_temp_data_dir("write-auth-missing");
        let router = build_router("secret-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("POST").uri("/api/household")
            .header("content-type", "application/json")
            .body(Body::from("{}")).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "POST sans Authorization → 401");
    }

    #[tokio::test]
    async fn post_entry_persists_deductible_flag() {
        // Regression: the web/iOS add_entry path dropped `deductible` and the
        // handler hardcoded `false`, so PER contributions made from mobile/PWA
        // were silently non-deductible (no PER tax saving). The flag must survive.
        let (_dir, _guard) = set_temp_data_dir("post-entry-deductible");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let body = r#"{"account_id":"per","date":"2026-07-30","contribution":300.0,"balance":3264.0,"deductible":true}"#;
        let post = Request::builder()
            .method("POST").uri("/api/entry/regis")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "POST /api/entry → 200");
        let data = storage::load_data("regis").unwrap();
        let e = data.entries.iter()
            .find(|e| e.account_id == "per" && (e.contribution - 300.0).abs() < 1e-9)
            .expect("entry persisted");
        assert!(e.deductible, "deductible must survive the web API (handler used to hardcode false)");
    }

    #[tokio::test]
    async fn simulate_per_route_is_wired() {
        // Regression: the PER simulator was missing from the web/iOS path entirely.
        // A wired route + handler returns 400 for an unknown household (handler ran),
        // NOT 404 (which would mean the route doesn't exist).
        let (_dir, _guard) = set_temp_data_dir("simulate-per-wired");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("GET").uri("/api/simulate-per/regis?household_id=nope&extra=300")
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST,
                   "GET /api/simulate-per doit être routé (household inconnu → 400, pas 404)");
    }

    #[tokio::test]
    async fn readonly_token_can_read_but_not_write() {
        let (_dir, _guard) = set_temp_data_dir("ro-read-write");
        let share = storage::add_share("Marie".to_string(), None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let get = Request::builder()
            .method("GET").uri("/api/profiles")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.clone().oneshot(get).await.unwrap().status(), StatusCode::OK,
                   "token read-only → lecture OK");

        let post = Request::builder()
            .method("POST").uri("/api/household")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from("{}")).unwrap();
        assert_eq!(router.oneshot(post).await.unwrap().status(), StatusCode::FORBIDDEN,
                   "token read-only → écriture interdite (403)");
    }

    #[tokio::test]
    async fn expired_share_token_is_unauthorized() {
        let (_dir, _guard) = set_temp_data_dir("ro-expired");
        let expired = Some(chrono::Utc::now() - chrono::Duration::hours(1));
        let share = storage::add_share("Old".to_string(), expired).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let get = Request::builder()
            .method("GET").uri("/api/profiles")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(get).await.unwrap().status(), StatusCode::UNAUTHORIZED,
                   "token capability expiré → 401");
    }

    #[tokio::test]
    async fn readonly_token_can_read_all_data() {
        let (_dir, _guard) = set_temp_data_dir("ro-all-data");
        let share = storage::add_share("Marie".to_string(), None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let get = Request::builder()
            .method("GET").uri("/api/all/regis")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(get).await.unwrap().status(), StatusCode::OK,
                   "read-only token → GET /api/all OK (réponse calculée, sans écriture)");
    }

    #[tokio::test]
    async fn owner_can_create_and_list_shares() {
        let (_dir, _guard) = set_temp_data_dir("shares-owner-crud");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let create = Request::builder()
            .method("POST").uri("/api/shares")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(r#"{"label":"Marie"}"#)).unwrap();
        assert_eq!(router.clone().oneshot(create).await.unwrap().status(), StatusCode::OK);

        let list = Request::builder()
            .method("GET").uri("/api/shares")
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        let resp = router.oneshot(list).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("Marie"));
    }

    #[tokio::test]
    async fn readonly_token_cannot_list_shares() {
        let (_dir, _guard) = set_temp_data_dir("shares-ro-denied");
        let share = storage::add_share("Marie".to_string(), None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let list = Request::builder()
            .method("GET").uri("/api/shares")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(list).await.unwrap().status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn delete_share_204_then_404() {
        let (_dir, _guard) = set_temp_data_dir("shares-delete");
        let share = storage::add_share("Marie".to_string(), None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let del = Request::builder()
            .method("DELETE").uri(&format!("/api/shares/{}", share.id))
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        assert_eq!(router.clone().oneshot(del).await.unwrap().status(), StatusCode::NO_CONTENT,
                   "delete existant → 204");

        let del_missing = Request::builder()
            .method("DELETE").uri("/api/shares/does-not-exist")
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(del_missing).await.unwrap().status(), StatusCode::NOT_FOUND,
                   "delete inexistant → 404");
    }

    #[tokio::test]
    async fn cors_preflight_allowed_without_auth() {
        let (_dir, _guard) = set_temp_data_dir("cors-preflight");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("OPTIONS").uri("/api/profiles")
            .header("origin", "http://tauri.localhost")
            .header("access-control-request-method", "GET")
            .header("access-control-request-headers", "authorization")
            .body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert!(resp.status().is_success(), "préflight OPTIONS → succès (pas 401/405)");
        assert!(resp.headers().contains_key("access-control-allow-origin"),
                "Access-Control-Allow-Origin présent sur le préflight");
    }

    #[tokio::test]
    async fn cors_header_on_authenticated_get() {
        let (_dir, _guard) = set_temp_data_dir("cors-get");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("GET").uri("/api/profiles")
            .header("origin", "http://tauri.localhost")
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert!(resp.headers().contains_key("access-control-allow-origin"),
                "en-tête CORS sur les réponses authentifiées");
    }
}
