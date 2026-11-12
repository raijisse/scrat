use crate::{aggregation, net_worth, projection, quotes, storage};
use axum::{
    extract::{rejection::RawPathParamsRejection, Extension, MatchedPath, Path, Query, RawPathParams, Request, State as AxumState},
    http::StatusCode,
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use chrono::{Local, NaiveDate};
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

/// Ce qu'un appel peut voir. Propriétaire et liens d'avant le périmètre :
/// tout (`profiles == None`). Lien limité : ces profils seulement — un
/// profil, ou les déclarants d'un foyer (`household`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Perimeter {
    pub profiles: Option<Vec<String>>,
    pub household: Option<String>,
}

impl Perimeter {
    pub fn allows(&self, profile: &str) -> bool {
        self.profiles.as_ref().map_or(true, |ids| ids.iter().any(|p| p == profile))
    }
    pub fn is_limited(&self) -> bool {
        self.profiles.is_some()
    }
}

/// Routes sans {profile} qu'un lien limité peut lire : elles ne disent rien
/// des autres profils (la liste des profils est filtrée par get_profiles).
/// Tout le reste sans {profile} lui est refusé (cours de tous les profils,
/// partages, export…).
const LIMITED_GLOBAL_ROUTES: &[&str] = &["/api/profiles", "/api/whoami", "/api/search-ticker"];

#[derive(Deserialize)]
struct TokenQuery {
    token: Option<String>,
}

async fn auth_middleware(
    AxumState(expected_token): AxumState<Arc<String>>,
    Query(query): Query<TokenQuery>,
    matched: Option<MatchedPath>,
    params: Result<RawPathParams, RawPathParamsRejection>,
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

    let (scope, perimeter) = if provided == *expected_token {
        (Scope::Owner, Perimeter::default())
    } else {
        let shares = storage::load_shares().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let Some(share) = shares.find_valid(&provided, chrono::Utc::now()) else {
            return Err(StatusCode::UNAUTHORIZED);
        };
        let households = if share.household_id.is_some() {
            storage::load_households().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?.households
        } else {
            Vec::new()
        };
        let perimeter = Perimeter {
            profiles: share.visible_profiles(&households),
            household: share.household_id.clone(),
        };
        (Scope::ReadOnly, perimeter)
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

    // Lien limité : chaque {profile} du chemin doit être dans son périmètre
    // (403 avant même de savoir si le profil existe : rien à énumérer), et
    // une route sans {profile} doit être explicitement lisible.
    if perimeter.is_limited() {
        let mut has_profile = false;
        if let Ok(params) = &params {
            for (key, value) in params {
                if key == "profile" {
                    has_profile = true;
                    if !perimeter.allows(value) {
                        return Err(StatusCode::FORBIDDEN);
                    }
                }
            }
        }
        let path = matched.as_ref().map(|m| m.as_str()).unwrap_or_default();
        if !has_profile && !LIMITED_GLOBAL_ROUTES.contains(&path) {
            return Err(StatusCode::FORBIDDEN);
        }
    }

    req.extensions_mut().insert(scope);
    req.extensions_mut().insert(perimeter);
    Ok(next.run(req).await)
}

fn storage_err(e: storage::StorageError) -> (StatusCode, String) {
    use storage::StorageError as E;
    let status = match &e {
        E::InvalidProfile(_) | E::Invalid(_) => StatusCode::BAD_REQUEST,
        E::NotFound(_) => StatusCode::NOT_FOUND,
        E::Conflict(_) | E::TooNew { .. } => StatusCode::CONFLICT,
        E::Io(_) | E::Json(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, e.to_string())
}

/// Garde de toutes les routes {profile} : l'id devient un nom de dossier, donc
/// motif sûr exigé (400, contre le path traversal ..%2F..) et profil existant
/// (404) — sinon un GET, même en lecture seule, finissait par créer
/// <id>/data.json. Placée sous l'auth pour qu'un appel anonyme reste un 401.
async fn profile_guard(
    params: Result<RawPathParams, RawPathParamsRejection>,
    req: Request,
    next: Next,
) -> Result<Response, (StatusCode, String)> {
    match params {
        Ok(params) => {
            for (key, value) in &params {
                if key == "profile" && !storage::profile_exists(value).map_err(storage_err)? {
                    return Err((StatusCode::NOT_FOUND, format!("Profil introuvable : « {value} »")));
                }
            }
        }
        Err(RawPathParamsRejection::InvalidUtf8InPathParam(e)) => {
            return Err((StatusCode::BAD_REQUEST, e.body_text()));
        }
        Err(_) => {} // route sans paramètre de chemin
    }
    Ok(next.run(req).await)
}

// ---------------------------------------------------------------------------
// GET handlers
// ---------------------------------------------------------------------------

async fn get_profiles(
    Extension(perimeter): Extension<Perimeter>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let config = storage::load_profiles().map_err(storage_err)?;
    let visible: Vec<_> = config.profiles.into_iter().filter(|p| perimeter.allows(&p.id)).collect();
    Ok(Json(visible))
}

/// Qui appelle : le propriétaire, ou un lien de partage (lecture seule) avec
/// son périmètre. Le front s'y règle (boutons d'écriture, Réglages).
async fn get_whoami(
    Extension(scope): Extension<Scope>,
    Extension(perimeter): Extension<Perimeter>,
) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "owner": scope == Scope::Owner,
        "profile_ids": perimeter.profiles,
        "household_id": perimeter.household,
    }))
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
    Extension(perimeter): Extension<Perimeter>,
    Path(profile): Path<String>,
    AxumState(cache): AxumState<quotes::QuoteCache>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let mut result = crate::commands::build_dashboard_data(&profile, &cache, scope)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    restrict_households(&mut result, &perimeter);
    Ok(Json(result))
}

/// Un foyer porte les revenus et les versements PER de chaque déclarant :
/// un lien limité à un profil ne voit aucun foyer (le conjoint resterait
/// visible), un lien foyer ne voit que le sien.
fn restrict_households(data: &mut crate::commands::DashboardData, perimeter: &Perimeter) {
    if !perimeter.is_limited() {
        return;
    }
    let keep = |id: &str| perimeter.household.as_deref() == Some(id);
    data.households.retain(|h| keep(&h.id));
    data.tax_savings.retain(|s| keep(&s.household_id));
    data.ceiling_status.retain(|c| keep(&c.household_id));
}

// ---------------------------------------------------------------------------
// POST handlers
// ---------------------------------------------------------------------------

async fn post_profile(
    Json(payload): Json<storage::Profile>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::add_profile(payload.clone()).map_err(storage_err)?;
    Ok(Json(payload))
}

#[derive(Deserialize)]
struct RenameProfilePayload {
    name: String,
}

async fn put_profile(
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
    Json(payload): Json<RenameProfilePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let profile = storage::rename_profile(&id, &payload.name).map_err(storage_err)?;
    Ok(Json(profile))
}

async fn delete_profile_handler(
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let trash = storage::delete_profile(&id).map_err(storage_err)?;
    Ok(Json(serde_json::json!({ "deleted": id, "trash": trash })))
}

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

#[derive(Deserialize)]
struct AddEntriesPayload {
    entries: Vec<storage::NewEntry>,
}

/// Batch of operations (CSV import): one atomic write, duplicates skipped.
async fn post_entries(
    Path(profile): Path<String>,
    Json(payload): Json<AddEntriesPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let report = storage::add_entries(&profile, payload.entries).map_err(storage_err)?;
    Ok(Json(report))
}

async fn get_simulate_per(
    Extension(perimeter): Extension<Perimeter>,
    Path(_profile): Path<String>,
    Query(q): Query<SimulatePerQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    // Read-only PER simulation ("si je verse en plus"). Households are global,
    // so the profile path segment is accepted for URL consistency but unused.
    // Un lien limité ne simule que pour le foyer qu'il partage (le résultat
    // dépend des revenus de chaque déclarant).
    if perimeter.is_limited() && perimeter.household.as_deref() != Some(q.household_id.as_str()) {
        return Err((StatusCode::FORBIDDEN, "hors du périmètre de ce lien".into()));
    }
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
    /// Exactement une cible : un profil, ou un foyer.
    #[serde(default)]
    profile_id: Option<String>,
    #[serde(default)]
    household_id: Option<String>,
}

/// Cible d'un nouveau lien : un profil ou un foyer, jamais « tout ».
pub fn share_target(profile_id: Option<String>, household_id: Option<String>) -> Result<storage::ShareTarget, String> {
    match (profile_id.filter(|p| !p.is_empty()), household_id.filter(|h| !h.is_empty())) {
        (Some(p), None) => Ok(storage::ShareTarget::Profile(p)),
        (None, Some(h)) => Ok(storage::ShareTarget::Household(h)),
        _ => Err("Un lien de partage vise un profil ou un foyer.".into()),
    }
}

async fn post_shares(
    Extension(scope): Extension<Scope>,
    Json(body): Json<CreateShareReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let target = share_target(body.profile_id, body.household_id).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let share = storage::add_share(body.label, body.expires_at, target).map_err(storage_err)?;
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
// Export / restore (owner-only)
// ---------------------------------------------------------------------------

/// Upper bound for a restore upload (axum's default is 2 MB, too small for
/// years of history over several profiles).
const IMPORT_BODY_LIMIT: usize = 64 * 1024 * 1024;

/// Whole instance as one versioned JSON file, served as a download.
async fn get_export(
    Extension(scope): Extension<Scope>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let bundle = crate::backup::export_bundle().map_err(storage_err)?;
    let body = serde_json::to_vec_pretty(&bundle)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let filename = format!("scrat-sauvegarde-{}.json", Local::now().format("%Y-%m-%d"));
    Ok((
        [
            (CONTENT_TYPE, "application/json".to_string()),
            (axum::http::header::CONTENT_DISPOSITION, format!("attachment; filename=\"{filename}\"")),
        ],
        body,
    ))
}

/// Restores an export. The raw body is parsed here (not by the Json
/// extractor) so a wrong or too-recent file gets a French, actionable error.
async fn post_import(
    Extension(scope): Extension<Scope>,
    body: axum::body::Bytes,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let bundle = crate::backup::parse_bundle(&body).map_err(storage_err)?;
    let report = crate::backup::import_bundle(bundle).map_err(storage_err)?;
    Ok(Json(report))
}

// ---------------------------------------------------------------------------
// Health + startup configuration
// ---------------------------------------------------------------------------

/// Public liveness probe (no token): Docker HEALTHCHECK, reverse proxies,
/// uptime monitors. Reveals only the version numbers.
async fn healthz() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "schema_version": storage::SCHEMA_VERSION,
    }))
}

/// Default listen interface: loopback only (unchanged behavior). The Docker
/// image sets SCRAT_BIND=0.0.0.0 so that a `ports:` mapping can reach it.
pub const DEFAULT_BIND: &str = "127.0.0.1";

/// `SCRAT_BIND` (interface) and `SCRAT_PORT` (overrides config.json's port).
/// Empty values count as unset. PURE: the caller passes the env values.
pub fn listen_addr(bind: Option<String>, port_env: Option<String>, config_port: u16) -> Result<(String, u16), String> {
    let bind = bind.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| DEFAULT_BIND.to_string());
    let port = match port_env.filter(|p| !p.trim().is_empty()) {
        Some(p) => p.trim().parse::<u16>().map_err(|_| format!("SCRAT_PORT invalide : « {p} »"))?,
        None => config_port,
    };
    Ok((bind.trim().to_string(), port))
}

/// Link printed ONCE, when config.json (and so the access code) is created.
/// `SCRAT_PUBLIC_URL` (e.g. the Tailscale address) replaces the default.
pub fn first_login_url(public_url: Option<&str>, port: u16, token: &str) -> String {
    let base = public_url
        .map(|u| u.trim().trim_end_matches('/').to_string())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| format!("http://localhost:{port}"));
    format!("{base}/?token={token}")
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
        .route("/api/profiles", post(post_profile))
        .route("/api/whoami", get(get_whoami))
        .route("/api/profiles/{id}", axum::routing::put(put_profile).delete(delete_profile_handler))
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
        .route(
            "/api/entries/{profile}",
            post(post_entries).layer(axum::extract::DefaultBodyLimit::max(IMPORT_BODY_LIMIT)),
        )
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
        .route("/api/export", get(get_export))
        .route(
            "/api/import",
            post(post_import).layer(axum::extract::DefaultBodyLimit::max(IMPORT_BODY_LIMIT)),
        )
        .with_state(quote_cache)
        // Ordre : la dernière couche s'exécute en premier → auth, puis profile_guard.
        .route_layer(middleware::from_fn(profile_guard))
        .route_layer(middleware::from_fn_with_state(token, auth_middleware))
        // Added after route_layer → outside the auth middleware (and the guard).
        .route("/healthz", get(healthz));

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
            let (config, created) = storage::load_or_init_config().expect("Failed to load config.json at startup");
            let (bind, port) = match listen_addr(
                std::env::var("SCRAT_BIND").ok(),
                std::env::var("SCRAT_PORT").ok(),
                config.port,
            ) {
                Ok(addr) => addr,
                Err(e) => {
                    eprintln!("{e}");
                    std::process::exit(2);
                }
            };

            // Host-agnostic: stdout lands in `docker logs` when containerized.
            // The access code is printed ONCE, when it is generated (first
            // start on an empty data dir) — never again on later starts.
            println!("Scrat web server starting ({bind}:{port})...");
            if created {
                let url = first_login_url(std::env::var("SCRAT_PUBLIC_URL").ok().as_deref(), port, &config.web_token);
                println!("Première connexion : {url}");
                println!("  (ouvre ce lien une fois : le navigateur garde le code d'accès ; il est aussi dans config.json)");
            }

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

            let addr = if bind.contains(':') { format!("[{bind}]:{port}") } else { format!("{bind}:{port}") };
            match tokio::net::TcpListener::bind(&addr).await {
                Ok(listener) => {
                    println!("Scrat web server listening on {addr}");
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
    use tower::ServiceExt; // for `oneshot`

    /// Process-wide lock for env-mutating tests (env::set_var is not thread-safe),
    /// shared with storage's tests.
    use crate::TEST_ENV_LOCK as ENV_LOCK;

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

    /// Registers a profile the way the onboarding does: a fresh install has
    /// none, and profile_guard answers 404 for any unknown {profile}.
    fn known_profile(id: &str) {
        storage::add_profile(storage::Profile { id: id.into(), name: id.into(), color: "#000".into() }).unwrap();
    }

    /// Un lien d'avant le périmètre (ni profil ni foyer), tel qu'il existe
    /// encore dans shares.json : on ne peut plus en créer par l'API.
    fn legacy_share(label: String, expires_at: Option<chrono::DateTime<chrono::Utc>>) -> storage::ShareToken {
        let token = storage::ShareToken {
            id: format!("legacy-{label}"),
            token: format!("legacy-token-{label}"),
            label,
            created_at: chrono::Utc::now(),
            expires_at,
            profile_id: None,
            household_id: None,
        };
        let mut shares = storage::load_shares().unwrap();
        shares.tokens.push(token.clone());
        storage::save_shares(&shares).unwrap();
        token
    }

    fn get_as(uri: &str, token: &str) -> Request<Body> {
        Request::builder()
            .method("GET").uri(uri)
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty()).unwrap()
    }

    async fn body_text(resp: axum::response::Response) -> String {
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        String::from_utf8_lossy(&bytes).into_owned()
    }

    fn decl(p: &str) -> storage::Declarant {
        storage::Declarant { profile_id: p.into(), taxable_income: 42_000.0, ceiling_mode: Default::default(), ceiling_amount: None }
    }

    /// Trois profils ; eva et regis forment le foyer « f ».
    fn three_profiles_and_a_household() {
        for p in ["eva", "regis", "bianca"] {
            known_profile(p);
        }
        storage::set_household(storage::Household {
            id: "f".into(), label: "Foyer".into(), parts: 2.0, declarants: vec![decl("eva"), decl("regis")],
            mutualize_ceilings: false, modified_at: chrono::Utc::now(),
        }).unwrap();
    }

    // --- Liens de partage limités (comm04) ---

    #[tokio::test]
    async fn profile_share_reads_its_profile_only() {
        let (_dir, _guard) = set_temp_data_dir("share-profile-perimeter");
        three_profiles_and_a_household();
        let share = storage::add_share("Parents".into(), None, storage::ShareTarget::Profile("eva".into())).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        for uri in ["/api/all/eva", "/api/accounts/eva", "/api/portfolio/eva/acc", "/api/search-ticker?q=cw8"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_ne!(resp.status(), StatusCode::FORBIDDEN, "{uri} doit rester lisible");
        }
        // Hors périmètre : 403, profil connu ou non (rien à énumérer).
        for uri in [
            "/api/all/regis", "/api/accounts/bianca", "/api/portfolio/regis/acc", "/api/net-worth/regis",
            "/api/all/zzz", "/api/accounts/..%2F..%2Fescaped", "/api/quotes", "/api/shares", "/api/export",
            "/api/simulate-per/eva?household_id=f&extra=100",
        ] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::FORBIDDEN, "{uri}");
        }
    }

    #[tokio::test]
    async fn profile_share_lists_only_its_profile_and_sees_no_household() {
        let (_dir, _guard) = set_temp_data_dir("share-profile-lists");
        three_profiles_and_a_household();
        let share = storage::add_share("Parents".into(), None, storage::ShareTarget::Profile("eva".into())).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let resp = router.clone().oneshot(get_as("/api/profiles", &share.token)).await.unwrap();
        let profiles: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        let ids: Vec<_> = profiles.as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(ids, ["eva"]);

        // Le foyer porte les revenus du conjoint : jamais vu par un lien « profil ».
        let resp = router.clone().oneshot(get_as("/api/all/eva", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let all: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(all["households"], serde_json::json!([]));
        assert_eq!(all["tax_savings"], serde_json::json!([]));
        assert_eq!(all["ceiling_status"], serde_json::json!([]));

        // Le propriétaire, lui, voit le foyer.
        let resp = router.oneshot(get_as("/api/all/eva", "owner-token")).await.unwrap();
        let all: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(all["households"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn household_share_reads_its_declarants_and_their_household() {
        let (_dir, _guard) = set_temp_data_dir("share-household-perimeter");
        three_profiles_and_a_household();
        let share = storage::add_share("Conseiller".into(), None, storage::ShareTarget::Household("f".into())).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        for uri in ["/api/all/eva", "/api/all/regis"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK, "{uri}");
            let all: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
            assert_eq!(all["households"][0]["id"], "f", "{uri} : le foyer partagé reste visible");
        }
        let resp = router.clone().oneshot(get_as("/api/all/bianca", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        let resp = router.clone().oneshot(get_as("/api/simulate-per/eva?household_id=other&extra=1", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN, "simulation d'un autre foyer");

        let resp = router.oneshot(get_as("/api/profiles", &share.token)).await.unwrap();
        let profiles: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(profiles.as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn legacy_share_still_reads_every_profile() {
        let (_dir, _guard) = set_temp_data_dir("share-legacy");
        three_profiles_and_a_household();
        let share = legacy_share("Marie".to_string(), None);
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        for uri in ["/api/all/eva", "/api/all/bianca", "/api/quotes"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK, "{uri}");
        }
        let resp = router.oneshot(get_as("/api/profiles", &share.token)).await.unwrap();
        let profiles: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(profiles.as_array().unwrap().len(), 3);
    }

    #[tokio::test]
    async fn whoami_tells_owner_from_a_limited_share() {
        let (_dir, _guard) = set_temp_data_dir("share-whoami");
        three_profiles_and_a_household();
        let share = storage::add_share("Parents".into(), None, storage::ShareTarget::Profile("eva".into())).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let resp = router.clone().oneshot(get_as("/api/whoami", "owner-token")).await.unwrap();
        let me: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(me, serde_json::json!({ "owner": true, "profile_ids": null, "household_id": null }));

        let resp = router.clone().oneshot(get_as("/api/whoami", &share.token)).await.unwrap();
        let me: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(me, serde_json::json!({ "owner": false, "profile_ids": ["eva"], "household_id": null }));

        let resp = router.oneshot(get_as("/api/whoami", "nope")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn owner_creates_a_profile_or_household_share_never_an_open_one() {
        let (_dir, _guard) = set_temp_data_dir("share-create-target");
        three_profiles_and_a_household();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let post = |body: &'static str| {
            Request::builder()
                .method("POST").uri("/api/shares")
                .header("content-type", "application/json")
                .header("authorization", "Bearer owner-token")
                .body(Body::from(body)).unwrap()
        };
        let resp = router.clone().oneshot(post(r#"{"label":"Parents","profile_id":"eva","expires_at":"2099-01-01T00:00:00Z"}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let created: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(created["profile_id"], "eva");
        assert_eq!(created["expires_at"], "2099-01-01T00:00:00Z");

        let resp = router.clone().oneshot(post(r#"{"label":"Conseiller","household_id":"f"}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);

        for (body, status) in [
            (r#"{"label":"Tout"}"#, StatusCode::BAD_REQUEST),
            (r#"{"label":"Les deux","profile_id":"eva","household_id":"f"}"#, StatusCode::BAD_REQUEST),
            (r#"{"label":"Inconnu","profile_id":"zzz"}"#, StatusCode::NOT_FOUND),
            (r#"{"label":"Inconnu","household_id":"zzz"}"#, StatusCode::NOT_FOUND),
        ] {
            let resp = router.clone().oneshot(post(body)).await.unwrap();
            assert_eq!(resp.status(), status, "{body}");
        }
        assert_eq!(storage::load_shares().unwrap().tokens.len(), 2);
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
        known_profile("regis");
        // add_entry refuse un compte inconnu : le PER doit exister.
        let per = storage::add_account("regis", "PER".into(), storage::EnvelopeType::Per, 0.0, 0.0, None, None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let body = format!(r#"{{"account_id":"{}","date":"2026-07-30","contribution":300.0,"balance":3264.0,"deductible":true}}"#, per.id);
        let post = Request::builder()
            .method("POST").uri("/api/entry/regis")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "POST /api/entry → 200");
        let data = storage::load_data("regis").unwrap();
        let e = data.entries.iter()
            .find(|e| e.account_id == per.id && (e.contribution - 300.0).abs() < 1e-9)
            .expect("entry persisted");
        assert!(e.deductible, "deductible must survive the web API (handler used to hardcode false)");
    }

    #[tokio::test]
    async fn simulate_per_route_is_wired() {
        // Regression: the PER simulator was missing from the web/iOS path entirely.
        // A wired route + handler returns 400 for an unknown household (handler ran),
        // NOT 404 (which would mean the route doesn't exist).
        let (_dir, _guard) = set_temp_data_dir("simulate-per-wired");
        known_profile("regis");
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
        let share = legacy_share("Marie".to_string(), None);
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
        let share = legacy_share("Old".to_string(), expired);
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
        known_profile("regis");
        let share = legacy_share("Marie".to_string(), None);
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
        known_profile("regis");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let create = Request::builder()
            .method("POST").uri("/api/shares")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(r#"{"label":"Marie","profile_id":"regis"}"#)).unwrap();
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
        let share = legacy_share("Marie".to_string(), None);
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
        let share = legacy_share("Marie".to_string(), None);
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
    async fn post_profiles_creates_profile() {
        // Regression: add_profile is a Tauri command but had no web/iOS route,
        // so "add a profile" only worked from the Mac desktop app.
        let (_dir, _guard) = set_temp_data_dir("post-profiles-create");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let body = r##"{"id":"eva","name":"Eva","color":"#f472b6"}"##;
        let post = Request::builder()
            .method("POST").uri("/api/profiles")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "POST /api/profiles → 200");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let created: storage::Profile = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(created.id, "eva");

        let config = storage::load_profiles().unwrap();
        assert!(config.profiles.iter().any(|p| p.id == "eva" && p.name == "Eva"),
                "le profil créé via l'API doit être persisté");
    }

    #[tokio::test]
    async fn post_profiles_rejects_duplicate_id() {
        // Cross-device race: two clients (Mac desktop + iPhone PWA) both
        // derive the new profile's id from their own local list and can
        // race to POST the same id. storage::add_profile is the chokepoint
        // that must refuse the second write; the HTTP handler must surface
        // that as a non-200 rather than silently returning OK.
        let (_dir, _guard) = set_temp_data_dir("post-profiles-duplicate");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let body = r##"{"id":"eva","name":"Eva","color":"#f472b6"}"##;

        let first = Request::builder()
            .method("POST").uri("/api/profiles")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body)).unwrap();
        assert_eq!(router.clone().oneshot(first).await.unwrap().status(), StatusCode::OK);

        let dup_body = r##"{"id":"eva","name":"Eva bis","color":"#000000"}"##;
        let second = Request::builder()
            .method("POST").uri("/api/profiles")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(dup_body)).unwrap();
        let resp = router.oneshot(second).await.unwrap();
        assert_ne!(resp.status(), StatusCode::OK, "id dupliqué → non-200, pas un succès silencieux");

        let config = storage::load_profiles().unwrap();
        assert_eq!(config.profiles.iter().filter(|p| p.id == "eva").count(), 1,
                   "aucune deuxième entrée ne doit avoir été créée");
    }

    #[tokio::test]
    async fn fresh_install_lists_no_profile_and_writes_nothing() {
        let (dir, _guard) = set_temp_data_dir("fresh-install");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder()
            .method("GET").uri("/api/profiles")
            .header("authorization", "Bearer owner-token")
            .body(Body::empty()).unwrap();
        let resp = router.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&bytes[..], b"[]", "installation neuve : aucun profil semé");

        let accounts = |router: Router| async move {
            let req = Request::builder()
                .method("GET").uri("/api/accounts/camille")
                .header("authorization", "Bearer owner-token")
                .body(Body::empty()).unwrap();
            router.oneshot(req).await.unwrap()
        };
        // Aucun profil implicite : un profil jamais créé est inconnu (profile_guard).
        assert_eq!(accounts(router.clone()).await.status(), StatusCode::NOT_FOUND);

        let written: Vec<_> = std::fs::read_dir(&dir).unwrap().collect();
        assert!(written.is_empty(), "une lecture ne crée aucun fichier : {written:?}");

        // Profil créé par l'onboarding, sans données : aucun compte semé, rien d'écrit
        // à la lecture (seul profiles.json existe).
        storage::add_profile(storage::Profile { id: "camille".into(), name: "Camille".into(), color: "#000".into() }).unwrap();
        let resp = accounts(router).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&bytes[..], b"[]", "profil sans données : aucun compte semé");
        assert!(!dir.join("camille").exists(), "la lecture ne crée pas le dossier du profil");
    }

    #[tokio::test]
    async fn traversal_profile_id_is_rejected_without_writing() {
        let (dir, _guard) = set_temp_data_dir("traversal");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        for uri in ["/api/accounts/..%2F..%2Fescaped", "/api/entry/..%2Fescaped"] {
            let method = if uri.starts_with("/api/entry") { "POST" } else { "GET" };
            let req = Request::builder()
                .method(method).uri(uri)
                .header("content-type", "application/json")
                .header("authorization", "Bearer owner-token")
                .body(Body::from(r#"{"account_id":"a","date":"2026-01-01","contribution":1.0,"balance":1.0}"#)).unwrap();
            let resp = router.clone().oneshot(req).await.unwrap();
            assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "{uri} → 400");
        }
        assert!(!dir.parent().unwrap().join("escaped").exists());
        assert!(std::fs::read_dir(&dir).unwrap().next().is_none(), "rien d'écrit dans le data dir");
    }

    fn owner_req(method: &str, uri: &str, body: &str) -> Request<Body> {
        Request::builder()
            .method(method).uri(uri)
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body.to_string())).unwrap()
    }

    #[tokio::test]
    async fn put_and_delete_profile_routes() {
        let (dir, _guard) = set_temp_data_dir("profiles-put-delete");
        storage::add_profile(storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into() }).unwrap();
        storage::add_profile(storage::Profile { id: "bob".into(), name: "Bob".into(), color: "#000".into() }).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let resp = router.clone().oneshot(owner_req("PUT", "/api/profiles/alice", r#"{"name":"Alice M."}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(storage::load_profiles().unwrap().profiles[0].name, "Alice M.");

        let resp = router.clone().oneshot(owner_req("PUT", "/api/profiles/zoe", r#"{"name":"Zoé"}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND, "profil inconnu → 404");

        let resp = router.clone().oneshot(owner_req("DELETE", "/api/profiles/bob", "")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert!(dir.join(storage::TRASH_DIR).exists(), "dossier déplacé en corbeille");

        let resp = router.oneshot(owner_req("DELETE", "/api/profiles/alice", "")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CONFLICT, "dernier profil → 409");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("dernier profil"), "message lisible pour l'UI");
    }

    #[tokio::test]
    async fn export_is_a_download_and_import_restores_it() {
        let (_dir, _guard) = set_temp_data_dir("export-import");
        storage::add_profile(storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into() }).unwrap();
        storage::add_account("alice", "PEA".into(), storage::EnvelopeType::Pea, 100.0, 0.0, None, None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

        let resp = router.clone().oneshot(owner_req("GET", "/api/export", "")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let disposition = resp.headers().get("content-disposition").unwrap().to_str().unwrap().to_string();
        assert!(disposition.starts_with("attachment; filename=\"scrat-sauvegarde-"), "{disposition}");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let exported = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(!exported.contains("owner-token"));

        storage::rename_profile("alice", "Changé").unwrap();
        let resp = router.clone().oneshot(owner_req("POST", "/api/import", &exported)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(storage::load_profiles().unwrap().profiles[0].name, "Alice", "état restauré");

        let resp = router.clone().oneshot(owner_req("POST", "/api/import", "{\"nope\":1}")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let newer = exported.replacen(
            &format!("\"schema_version\": {}", storage::SCHEMA_VERSION),
            &format!("\"schema_version\": {}", storage::SCHEMA_VERSION + 1), 1);
        let resp = router.oneshot(owner_req("POST", "/api/import", &newer)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CONFLICT, "fichier plus récent → 409");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("mets Scrat à jour"));
    }

    #[tokio::test]
    async fn healthz_is_public_and_reveals_no_data() {
        let (_dir, _guard) = set_temp_data_dir("healthz");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let req = Request::builder().method("GET").uri("/healthz").body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "sans token");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["status"], "ok");
        assert_eq!(v["schema_version"], storage::SCHEMA_VERSION);
    }

    #[test]
    fn listen_addr_defaults_to_loopback_and_config_port() {
        assert_eq!(listen_addr(None, None, 3001).unwrap(), ("127.0.0.1".into(), 3001), "comportement inchangé");
        assert_eq!(listen_addr(Some("".into()), Some(" ".into()), 4000).unwrap(), ("127.0.0.1".into(), 4000), "vide = absent");
        assert_eq!(listen_addr(Some("0.0.0.0".into()), Some("8080".into()), 3001).unwrap(), ("0.0.0.0".into(), 8080));
        assert!(listen_addr(None, Some("80a".into()), 3001).is_err());
    }

    #[test]
    fn first_login_url_uses_public_url_when_given() {
        assert_eq!(first_login_url(None, 3001, "abc"), "http://localhost:3001/?token=abc");
        assert_eq!(first_login_url(Some("https://scrat.example.ts.net/"), 3001, "abc"), "https://scrat.example.ts.net/?token=abc");
        assert_eq!(first_login_url(Some(""), 3002, "abc"), "http://localhost:3002/?token=abc");
    }

    #[test]
    fn config_is_created_once_then_reused() {
        let (_dir, _guard) = set_temp_data_dir("config-once");
        let (first, created) = storage::load_or_init_config().unwrap();
        assert!(created, "1er démarrage : code d'accès généré (→ lien imprimé)");
        let (again, created_again) = storage::load_or_init_config().unwrap();
        assert!(!created_again, "démarrages suivants : rien n'est réimprimé");
        assert_eq!(first.web_token, again.web_token);
    }

    #[tokio::test]
    async fn post_entries_batch_route() {
        let (_dir, _guard) = set_temp_data_dir("entries-batch");
        let acc = storage::add_account("alice", "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let body = format!(
            r#"{{"entries":[{{"account_id":"{0}","date":"2026-01-31","contribution":50.0,"balance":50.0}},{{"account_id":"{0}","date":"2026-01-31","balance":50.0}}]}}"#,
            acc.id
        );
        let resp = router.clone().oneshot(owner_req("POST", "/api/entries/alice", &body)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert_eq!(String::from_utf8_lossy(&bytes), r#"{"added":1,"skipped":1}"#);

        let bad = r#"{"entries":[{"account_id":"nope","date":"2026-01-31","balance":1.0}]}"#;
        let resp = router.oneshot(owner_req("POST", "/api/entries/alice", bad)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn readonly_token_cannot_export_or_import() {
        let (_dir, _guard) = set_temp_data_dir("export-ro");
        let share = legacy_share("Marie".to_string(), None);
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        for method in ["GET", "POST"] {
            let uri = if method == "GET" { "/api/export" } else { "/api/import" };
            let req = Request::builder()
                .method(method).uri(uri)
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from("{}")).unwrap();
            assert_eq!(router.clone().oneshot(req).await.unwrap().status(), StatusCode::FORBIDDEN, "{method} {uri}");
        }
    }

    #[tokio::test]
    async fn readonly_token_cannot_rename_or_delete_profiles() {
        let (_dir, _guard) = set_temp_data_dir("profiles-ro");
        storage::add_profile(storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into() }).unwrap();
        storage::add_profile(storage::Profile { id: "bob".into(), name: "Bob".into(), color: "#000".into() }).unwrap();
        let share = legacy_share("Marie".to_string(), None);
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        for (method, body) in [("PUT", r#"{"name":"X"}"#), ("DELETE", "")] {
            let req = Request::builder()
                .method(method).uri("/api/profiles/bob")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(body)).unwrap();
            assert_eq!(router.clone().oneshot(req).await.unwrap().status(), StatusCode::FORBIDDEN);
        }
        assert_eq!(storage::load_profiles().unwrap().profiles.len(), 2);
    }

    #[tokio::test]
    async fn post_profiles_rejects_missing_auth() {
        let (_dir, _guard) = set_temp_data_dir("post-profiles-auth");
        let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
        let post = Request::builder()
            .method("POST").uri("/api/profiles")
            .header("content-type", "application/json")
            .body(Body::from(r##"{"id":"eva","name":"Eva","color":"#f472b6"}"##)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "POST sans Authorization → 401");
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
