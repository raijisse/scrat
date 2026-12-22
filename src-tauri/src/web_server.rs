use crate::ctx::AppCtx;
use crate::storage::Store;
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
    /// Ignoré si le bien a un prêt ; absent : le dernier CRD connu.
    #[serde(default)]
    crd: Option<f64>,
}

/// Avec `owners` : le bien et ses copies chez chaque propriétaire. Sans :
/// l'ancien corps (une quote-part), celui de l'app Mac déjà installée.
#[derive(Deserialize)]
struct AddPropertyPayload {
    label: String,
    purchase_price: f64,
    #[serde(default)]
    share: Option<f64>,
    #[serde(default)]
    owners: Option<Vec<storage::property_ops::PropertyOwner>>,
    #[serde(default)]
    purchase_date: Option<chrono::NaiveDate>,
    #[serde(default)]
    usage: Option<storage::PropertyUsage>,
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
    /// Règle choisie à la main (lot D, P3) : chaque mois, chaque année, une fois.
    #[serde(default)]
    rule: Option<storage::PaceRule>,
}

#[derive(Deserialize)]
struct SetAllocationTargetsPayload {
    targets: Vec<storage::AllocationTarget>,
}

#[derive(Deserialize)]
struct SetTickerZonesPayload {
    ticker: String,
    zones: Vec<storage::ZoneWeight>,
}

#[derive(Deserialize)]
struct MarkInsightsPayload {
    #[serde(default)]
    add: Vec<String>,
    #[serde(default)]
    remove: Vec<String>,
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
struct SetAccountEuroRatePayload {
    account_id: String,
    rate: Option<f64>,
}

#[derive(Deserialize)]
struct SetAccountForProjectsPayload {
    account_id: String,
    /// null : selon le type du compte.
    for_projects: Option<bool>,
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
    /// Compte hors de France (3916) ; absent : inchangé.
    #[serde(default)]
    abroad: Option<bool>,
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
struct IsinQuery {
    ticker: String,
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
    /// Read-only share link.
    ReadOnly,
    /// Agent token: reads like a share link, writes only through `POST /mcp`.
    Agent,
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
const LIMITED_GLOBAL_ROUTES: &[&str] = &["/api/profiles", "/api/whoami", "/api/search-ticker", "/api/isin", "/api/candles", "/mcp"];

#[derive(Deserialize)]
struct TokenQuery {
    token: Option<String>,
}

/// État du middleware d'auth : le code d'accès du propriétaire et le store
/// (liens de partage, foyers).
#[derive(Clone)]
struct AuthState {
    token: Arc<String>,
    store: Arc<dyn Store>,
}

async fn auth_middleware(
    AxumState(auth): AxumState<AuthState>,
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

    let (scope, perimeter) = if provided == *auth.token {
        (Scope::Owner, Perimeter::default())
    } else {
        let found = auth.store.find_share(&provided, chrono::Utc::now()).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let Some(share) = found else {
            return Err(StatusCode::UNAUTHORIZED);
        };
        let households = if share.household_id.is_some() {
            auth.store.households().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?.households
        } else {
            Vec::new()
        };
        let perimeter = Perimeter {
            profiles: share.visible_profiles(&households),
            household: share.household_id.clone(),
        };
        let scope = match share.kind {
            storage::ShareKind::Read => Scope::ReadOnly,
            storage::ShareKind::Agent => Scope::Agent,
        };
        (scope, perimeter)
    };

    let is_write = matches!(
        *req.method(),
        axum::http::Method::POST | axum::http::Method::PUT | axum::http::Method::DELETE | axum::http::Method::PATCH
    );
    if is_write {
        let is_mcp_post = *req.method() == axum::http::Method::POST
            && matched.as_ref().map(|m| m.as_str()) == Some("/mcp");
        match scope {
            Scope::Owner => {}
            // Read link: reads only. Agent token: reads + POST /mcp only.
            Scope::ReadOnly => return Err(StatusCode::FORBIDDEN),
            Scope::Agent if !is_mcp_post => return Err(StatusCode::FORBIDDEN),
            Scope::Agent => {}
        }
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
        E::Io(_) | E::Json(_) | E::Database(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, e.to_string())
}

/// Garde de toutes les routes {profile} : l'id devient un nom de dossier, donc
/// motif sûr exigé (400, contre le path traversal ..%2F..) et profil existant
/// (404) — sinon un GET, même en lecture seule, finissait par créer
/// <id>/data.json. Placée sous l'auth pour qu'un appel anonyme reste un 401.
async fn profile_guard(
    AxumState(store): AxumState<Arc<dyn Store>>,
    params: Result<RawPathParams, RawPathParamsRejection>,
    req: Request,
    next: Next,
) -> Result<Response, (StatusCode, String)> {
    match params {
        Ok(params) => {
            for (key, value) in &params {
                if key == "profile" && !store.profile_exists(value).map_err(storage_err)? {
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
    AxumState(ctx): AxumState<AppCtx>,
    Extension(perimeter): Extension<Perimeter>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let profiles = ctx.store.profiles().map_err(storage_err)?;
    let visible: Vec<_> = profiles.into_iter().filter(|p| perimeter.allows(&p.id)).collect();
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
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.accounts))
}

async fn get_projection_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    let today = Local::now().date_naive();
    let proj = projection::compute_projection(&data, today, &std::collections::HashMap::new());
    Ok(Json(proj))
}

async fn get_snapshots(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    let snapshots = aggregation::compute_monthly_snapshots(&data);
    Ok(Json(snapshots))
}

async fn get_properties(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.properties))
}

async fn get_net_worth_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    let nw = net_worth::compute_net_worth(&data, &std::collections::HashMap::new(), Local::now().date_naive());
    Ok(Json(nw))
}

async fn get_badges(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.badges))
}

async fn get_ultimate_target(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.ultimate_target))
}

async fn get_currency(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(data.currency))
}

async fn post_currency(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetCurrencyPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::set_currency(&*ctx.store, &profile, payload.currency.clone()).map_err(storage_err)?;
    Ok(Json(payload.currency))
}

async fn get_all_data(
    Extension(scope): Extension<Scope>,
    Extension(perimeter): Extension<Perimeter>,
    Path(profile): Path<String>,
    AxumState(ctx): AxumState<AppCtx>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let mut result = crate::commands::build_dashboard_data(&ctx, &profile, scope)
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
    AxumState(ctx): AxumState<AppCtx>,
    Json(payload): Json<storage::Profile>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::add_profile(&*ctx.store, payload.clone()).map_err(storage_err)?;
    Ok(Json(payload))
}

#[derive(Deserialize)]
struct RenameProfilePayload {
    name: String,
}

async fn put_profile(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
    Json(payload): Json<RenameProfilePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let profile = storage::ops::rename_profile(&*ctx.store, &id, &payload.name).map_err(storage_err)?;
    Ok(Json(profile))
}

#[derive(Deserialize)]
struct BirthYearPayload {
    #[serde(default)]
    birth_year: Option<i32>,
}

/// Année de naissance d'un profil (Réglages › Profils) ; `null` l'efface.
async fn put_profile_birth_year(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
    Json(payload): Json<BirthYearPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let profile = storage::ops::set_profile_birth_year(&*ctx.store, &id, payload.birth_year).map_err(storage_err)?;
    Ok(Json(profile))
}

async fn delete_profile_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let trash = storage::ops::delete_profile(&*ctx.store, &id).map_err(storage_err)?;
    Ok(Json(serde_json::json!({ "deleted": id, "trash": trash })))
}

async fn post_entry(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddEntryPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let entry = storage::ops::add_entry(&*ctx.store, 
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
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddEntriesPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let report = storage::ops::add_entries(&*ctx.store, &profile, payload.entries).map_err(storage_err)?;
    Ok(Json(report))
}

async fn get_simulate_per(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(perimeter): Extension<Perimeter>,
    Path(_profile): Path<String>,
    Query(q): Query<SimulatePerQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    // Read-only PER simulation ("si je verse en plus"). Households are global,
    // so the profile path segment is accepted for URL consistency but unused.
    // Un lien limité ne simule que pour le foyer qu'il partage (le résultat
    // dépend des revenus de chaque déclarant).
    // Foyer fiscal d'un couple « en couple » : « <foyer>/<profil> », dans le foyer partagé.
    if perimeter.is_limited() && perimeter.household.as_deref() != Some(crate::foyer_fiscal::household_of(&q.household_id)) {
        return Err((StatusCode::FORBIDDEN, "hors du périmètre de ce lien".into()));
    }
    let sim = crate::commands::tax::simulate_per(&*ctx.store, &q.household_id, q.extra)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(sim))
}

async fn post_property_update(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddPropertyUpdatePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let update = storage::ops::add_property_update(&*ctx.store, 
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
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddPropertyPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let property = match (payload.owners, payload.share) {
        (Some(owners), _) => {
            let fields = storage::property_ops::PropertyFields {
                label: payload.label,
                purchase_price: payload.purchase_price,
                owners,
                purchase_date: Some(payload.purchase_date),
                usage: Some(payload.usage),
            };
            storage::property_ops::create_property(&*ctx.store, &profile, fields)
        }
        (None, Some(share)) => storage::property_ops::add_own_copy(&*ctx.store, &profile, payload.label, payload.purchase_price, share),
        (None, None) => return Err((StatusCode::BAD_REQUEST, "Indique au moins un propriétaire.".into())),
    }
    .map_err(storage_err)?;
    Ok(Json(property))
}

/// Les copies du bien (quote-parts) et les profils qui peuvent en être propriétaires.
async fn get_property_owners(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    Ok(Json(storage::property_ops::property_owners(&*ctx.store, &profile, &id).map_err(storage_err)?))
}

/// Rend la copie du profil, `null` s'il n'est plus propriétaire.
async fn put_property(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(edit): Json<storage::property_ops::PropertyEdit>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    Ok(Json(storage::property_ops::update_property(&*ctx.store, &profile, &id, edit).map_err(storage_err)?))
}

async fn post_account_target(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountTargetPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_account_target(&*ctx.store, &profile, &payload.account_id, payload.target).map_err(storage_err)?;
    if updated {
        // Dashboard will be refreshed on next get_all_data with full portfolio values
    }
    Ok(Json(updated))
}

async fn post_pace_override(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetPaceOverridePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    match payload.rule {
        Some(rule) => storage::ops::set_pace_rule(&*ctx.store, &profile, &payload.account_id, &payload.month, rule),
        None => storage::ops::set_pace_override(&*ctx.store, &profile, &payload.account_id, &payload.month, payload.included),
    }
    .map_err(storage_err)?;
    Ok(Json(true))
}

/// Allocation cible du profil (lot D, P5), remplacée en entier.
async fn post_allocation_targets(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAllocationTargetsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::ops::set_allocation_targets(&*ctx.store, &profile, payload.targets).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_ticker_zones(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(payload): Json<SetTickerZonesPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::ops::set_ticker_zones(&*ctx.store, &profile, &payload.ticker, payload.zones).map_err(storage_err)?;
    Ok(Json(true))
}

/// Alertes « À surveiller » déjà ouvertes par cette personne (clé → date).
async fn get_seen_insights(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    Ok(Json(serde_json::json!({ "seen": data.seen_insights })))
}

async fn post_seen_insights(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(payload): Json<MarkInsightsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let seen = storage::ops::mark_insights(&*ctx.store, &profile, payload.add, payload.remove, today).map_err(storage_err)?;
    Ok(Json(serde_json::json!({ "seen": seen })))
}

async fn post_projection_interest(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetProjectionInterestPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::set_projection_interest(&*ctx.store, &profile, payload.enabled, payload.rate)
        .map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_account_envelope(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountEnvelopePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_account_envelope(&*ctx.store, &profile, &payload.account_id, payload.envelope_type, payload.opening_date)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_position_asset_class(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetPositionAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_position_asset_class(&*ctx.store, &profile, &payload.position_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account_asset_class(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_account_asset_class(&*ctx.store, &profile, &payload.account_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account_euro_rate(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountEuroRatePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_account_euro_rate(&*ctx.store, &profile, &payload.account_id, payload.rate)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account_for_projects(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountForProjectsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::set_account_for_projects(&*ctx.store, &profile, &payload.account_id, payload.for_projects)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let account = storage::ops::add_account(&*ctx.store, 
        &profile, payload.label, payload.envelope_type,
        payload.initial_balance, payload.target, payload.opening_date, payload.total_deposits,
    ).map_err(storage_err)?;
    Ok(Json(account))
}

async fn put_account(
    AxumState(ctx): AxumState<AppCtx>,
    Path((profile, id)): Path<(String, String)>,
    Json(payload): Json<UpdateAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::update_account(&*ctx.store, 
        &profile, &id, payload.label, payload.envelope_type,
        payload.opening_date, payload.initial_balance, payload.total_deposits, payload.abroad,
    ).map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_ultimate_target(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetUltimateTargetPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::set_ultimate_target(&*ctx.store, &profile, payload.amount, payload.target_date).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(true))
}

async fn delete_ultimate_target(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::clear_ultimate_target(&*ctx.store, &profile).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_yearly_targets(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<SetYearlyTargetsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let pairs: Vec<(String, f64)> = payload.targets.into_iter().map(|t| (t.account_id, t.target)).collect();
    storage::ops::set_yearly_targets(&*ctx.store, &profile, payload.archive_year, &pairs).map_err(storage_err)?;
    // Dashboard will be refreshed on next get_all_data with full portfolio values
    Ok(Json(true))
}

async fn post_position(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
    Json(payload): Json<AddPositionPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let position = storage::ops::add_position(&*ctx.store, 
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
    AxumState(ctx): AxumState<AppCtx>,
    Path((profile, id)): Path<(String, String)>,
    Json(payload): Json<UpdatePositionPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::ops::update_position(&*ctx.store, &profile, &id, payload.shares, payload.avg_cost).map_err(storage_err)?;
    Ok(Json(updated))
}

async fn delete_position_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::ops::delete_position(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

async fn delete_entry_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::ops::delete_entry(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

async fn delete_account_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let deleted = storage::ops::delete_account(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(deleted))
}

// ---------------------------------------------------------------------------
// Opérations atomiques (owner-only) : un geste = une écriture
// ---------------------------------------------------------------------------

async fn post_operation(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(request): Json<storage::plan_ops::BatchRequest>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let prices = ctx.prices.load();
    let created =
        storage::plan_ops::apply_with_confirms(&*ctx.store, &profile, request, &prices, today).map_err(storage_err)?;
    Ok(Json(created))
}

async fn put_operation(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(replay): Json<storage::operations::Replay>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let updated = storage::operations::update_operation(&*ctx.store, &profile, &id, replay, today).map_err(storage_err)?;
    Ok(Json(updated))
}

async fn delete_operation_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::operations::delete_operation(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

// ---------------------------------------------------------------------------
// Prêts (owner-only) : bien commun = une copie par profil, même id
// ---------------------------------------------------------------------------

async fn post_loan(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(request): Json<storage::loan_ops::NewLoan>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let loan = storage::loan_ops::add_loan(&*ctx.store, &profile, request).map_err(storage_err)?;
    Ok(Json(loan))
}

async fn put_loan(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(edit): Json<storage::loan_ops::LoanEdit>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let loan = storage::loan_ops::update_loan(&*ctx.store, &profile, &id, edit).map_err(storage_err)?;
    Ok(Json(loan))
}

async fn delete_loan_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::loan_ops::delete_loan(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_loan_adjustment(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(request): Json<storage::loan_ops::NewAdjustment>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let adjustment = storage::loan_ops::add_loan_adjustment(&*ctx.store, &profile, request, today).map_err(storage_err)?;
    Ok(Json(adjustment))
}

async fn delete_loan_adjustment_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::loan_ops::delete_loan_adjustment(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_loan_insurance(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(request): Json<storage::loan_ops::NewInsurance>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let period = storage::loan_ops::add_loan_insurance(&*ctx.store, &profile, request).map_err(storage_err)?;
    Ok(Json(period))
}

async fn put_loan_insurance(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(fields): Json<storage::loan_ops::InsuranceFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let period = storage::loan_ops::update_loan_insurance(&*ctx.store, &profile, &id, fields).map_err(storage_err)?;
    Ok(Json(period))
}

async fn delete_loan_insurance_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::loan_ops::delete_loan_insurance(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

// ---------------------------------------------------------------------------
// Versements programmés : échéances proposées, confirmées d'un geste
// ---------------------------------------------------------------------------

/// `GET /api/plans/{profile}` : les plans, leurs échéances enregistrées et
/// celles à confirmer (proposées sur le cache des clôtures, sans réseau).
#[derive(serde::Serialize)]
struct PlansView {
    plans: Vec<crate::plans::RecurringPlan>,
    occurrences: Vec<crate::plans::PlanOccurrence>,
    due: Vec<crate::plans::DueOccurrence>,
}

async fn get_plans(
    Path(profile): Path<String>,
    AxumState(ctx): AxumState<AppCtx>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    let today = Local::now().date_naive();
    let due = crate::plans::due_occurrences(&data, &ctx.prices.load(), today);
    Ok(Json(PlansView { plans: data.plans, occurrences: data.plan_occurrences, due }))
}

async fn post_plan(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(fields): Json<storage::plan_ops::PlanFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let plan = storage::plan_ops::add_plan(&*ctx.store, &profile, fields).map_err(storage_err)?;
    Ok(Json(plan))
}

async fn put_plan(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(fields): Json<storage::plan_ops::PlanFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let plan = storage::plan_ops::update_plan(&*ctx.store, &profile, &id, fields, today).map_err(storage_err)?;
    Ok(Json(plan))
}

async fn delete_plan_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::plan_ops::delete_plan(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_subscription(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(fields): Json<storage::subscription_ops::SubscriptionFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let sub = storage::subscription_ops::add_subscription(&*ctx.store, &profile, fields).map_err(storage_err)?;
    Ok(Json(sub))
}

async fn put_subscription(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(fields): Json<storage::subscription_ops::SubscriptionFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let sub = storage::subscription_ops::update_subscription(&*ctx.store, &profile, &id, fields).map_err(storage_err)?;
    Ok(Json(sub))
}

async fn delete_subscription_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::subscription_ops::delete_subscription(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_project(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(fields): Json<storage::project_ops::ProjectFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let project = storage::project_ops::add_project(&*ctx.store, &profile, fields).map_err(storage_err)?;
    Ok(Json(project))
}

async fn put_project(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(fields): Json<storage::project_ops::ProjectFields>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let project = storage::project_ops::update_project(&*ctx.store, &profile, &id, fields).map_err(storage_err)?;
    Ok(Json(project))
}

async fn delete_project_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::project_ops::delete_project(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(true))
}

#[derive(Deserialize)]
struct FollowPayload {
    ticker: String,
    label: String,
}

async fn post_watchlist(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(p): Json<FollowPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let item = storage::market_ops::follow(&*ctx.store, &profile, &p.ticker, &p.label, today).map_err(storage_err)?;
    Ok(Json(item))
}

async fn delete_watchlist(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, ticker)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::market_ops::unfollow(&*ctx.store, &profile, &ticker).map_err(storage_err)?;
    Ok(Json(true))
}

#[derive(Deserialize)]
struct AlertPayload {
    direction: storage::AlertDirection,
    price: f64,
}

async fn put_price_alert(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, ticker)): Path<(String, String)>,
    Json(p): Json<AlertPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let alert = storage::market_ops::set_alert(&*ctx.store, &profile, &ticker, p.direction, p.price).map_err(storage_err)?;
    Ok(Json(alert))
}

async fn delete_price_alert(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, ticker)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::market_ops::delete_alert(&*ctx.store, &profile, &ticker).map_err(storage_err)?;
    Ok(Json(true))
}

#[derive(Deserialize)]
struct CandlesQuery {
    ticker: String,
}

/// `GET /api/candles?ticker=SU.PA` : un an de bougies quotidiennes (lecture, liens de partage compris).
async fn candles_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Query(q): Query<CandlesQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let ticker = q.ticker.trim();
    if ticker.is_empty() || ticker.len() > 32 {
        return Err((StatusCode::BAD_REQUEST, "Ticker illisible".into()));
    }
    Ok(Json(crate::candles::get(&ctx.candles, ticker, Local::now().date_naive()).await))
}

#[derive(Deserialize)]
struct ProjectPartsPayload {
    parts: Vec<storage::project_ops::PartFields>,
}

async fn put_project_parts(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, project_profile, project_id)): Path<(String, String, String)>,
    Json(payload): Json<ProjectPartsPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let parts = storage::project_ops::set_project_parts(&*ctx.store, &profile, &project_profile, &project_id, payload.parts)
        .map_err(storage_err)?;
    Ok(Json(parts))
}

async fn post_project_finish(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(request): Json<storage::project_ops::FinishRequest>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let project = storage::project_ops::finish_project(&*ctx.store, &profile, &id, request, today).map_err(storage_err)?;
    Ok(Json(project))
}

#[derive(Deserialize)]
struct ProjectReservePayload {
    amount: f64,
}

async fn put_project_reserve(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(payload): Json<ProjectReservePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let amount = storage::project_ops::set_project_reserve(&*ctx.store, &profile, payload.amount).map_err(storage_err)?;
    Ok(Json(amount))
}

#[derive(Deserialize)]
struct PinnedProjectPayload {
    pin: Option<storage::ProjectPin>,
}

async fn put_pinned_project(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(payload): Json<PinnedProjectPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let pin = storage::project_ops::set_pinned_project(&*ctx.store, &profile, payload.pin).map_err(storage_err)?;
    Ok(Json(pin))
}

async fn post_plan_confirm(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(request): Json<storage::plan_ops::ConfirmRequest>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let prices = ctx.prices.load();
    let confirmed =
        storage::plan_ops::confirm_occurrence(&*ctx.store, &profile, &id, request, &prices, today).map_err(storage_err)?;
    Ok(Json(confirmed))
}

/// « Tout confirmer » : les échéances (de plusieurs profils en foyer) en une écriture.
async fn post_plan_confirmations(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(profile): Path<String>,
    Json(batch): Json<storage::plan_ops::ConfirmBatch>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let prices = ctx.prices.load();
    let confirmed =
        storage::plan_ops::confirm_occurrences(&*ctx.store, &profile, batch, &prices, today).map_err(storage_err)?;
    Ok(Json(confirmed))
}

async fn post_plan_skip(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(request): Json<storage::plan_ops::SkipRequest>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let today = Local::now().date_naive();
    let skipped =
        storage::plan_ops::skip_occurrence(&*ctx.store, &profile, &id, request.date, today).map_err(storage_err)?;
    Ok(Json(skipped))
}

/// « Annuler » après « Pas cette fois » : l'échéance redevient due.
async fn post_plan_unskip(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
    Json(request): Json<storage::plan_ops::SkipRequest>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    storage::plan_ops::unskip_occurrence(&*ctx.store, &profile, &id, request.date).map_err(storage_err)?;
    Ok(Json(true))
}

async fn post_household(
    AxumState(ctx): AxumState<AppCtx>,
    Json(payload): Json<SetHouseholdPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    crate::commands::tax::validate_household(&payload.household).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    storage::ops::set_household(&*ctx.store, payload.household).map_err(storage_err)?;
    Ok(Json(true))
}

async fn delete_household_handler(
    AxumState(ctx): AxumState<AppCtx>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::ops::delete_household(&*ctx.store, &id).map_err(storage_err)?;
    Ok(Json(true))
}

async fn get_portfolio_handler(
    Path((profile, account_id)): Path<(String, String)>,
    AxumState(ctx): AxumState<AppCtx>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let data = ctx.store.load_data(&profile).map_err(storage_err)?;
    let positions: Vec<_> = data.positions.into_iter().filter(|p| p.account_id == account_id).collect();
    let cache_read = ctx.quotes.read().await;
    let portfolio = crate::commands::portfolio::build_portfolio(positions, &cache_read.quotes, &data.manual_quotes, &data.currency);
    Ok(Json(portfolio))
}

async fn search_ticker_handler(
    Query(query): Query<SearchQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let results = quotes::search_ticker(&query.q).await;
    Ok(Json(results))
}

/// `GET /api/isin?ticker=CW8.PA` : l'ISIN de la ligne, ou null.
async fn isin_handler(Query(query): Query<IsinQuery>) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    Ok(Json(crate::isin::isin_of(&query.ticker).await))
}

async fn get_quotes_handler(
    AxumState(ctx): AxumState<AppCtx>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let cache_read = ctx.quotes.read().await;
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
    /// `read` (default) or `agent`.
    #[serde(default)]
    kind: storage::ShareKind,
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
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Json(body): Json<CreateShareReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let target = share_target(body.profile_id, body.household_id).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let share = storage::ops::add_share(&*ctx.store, body.label, body.expires_at, target, body.kind).map_err(storage_err)?;
    Ok(Json(share))
}

async fn get_shares(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let shares = ctx.store.shares().map_err(storage_err)?;
    Ok(Json(shares.tokens))
}

async fn delete_share(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let removed = storage::ops::remove_share(&*ctx.store, &id).map_err(storage_err)?;
    if !removed { return Err((StatusCode::NOT_FOUND, "share not found".into())); }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Imports (agent-driven entries): list, undo
// ---------------------------------------------------------------------------

/// Owner, or a read/agent token whose perimeter includes `{profile}`
/// (enforced by `auth_middleware`).
async fn get_imports(
    AxumState(ctx): AxumState<AppCtx>,
    Path(profile): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let records = storage::imports::list_imports(&*ctx.store, &profile).map_err(storage_err)?;
    Ok(Json(records))
}

/// Owner only: an agent token cannot undo its own imports.
async fn post_undo_import(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    Path((profile, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let record = storage::imports::undo_import(&*ctx.store, &profile, &id).map_err(storage_err)?;
    Ok(Json(record))
}

// ---------------------------------------------------------------------------
// Export / restore (owner-only)
// ---------------------------------------------------------------------------

/// Upper bound for a restore upload (axum's default is 2 MB, too small for
/// years of history over several profiles).
const IMPORT_BODY_LIMIT: usize = 64 * 1024 * 1024;

/// Whole instance as one versioned JSON file, served as a download.
async fn get_export(
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let bundle = crate::backup::export_bundle(&*ctx.store).map_err(storage_err)?;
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
    AxumState(ctx): AxumState<AppCtx>,
    Extension(scope): Extension<Scope>,
    body: axum::body::Bytes,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    require_owner(scope)?;
    let bundle = crate::backup::parse_bundle(&body).map_err(storage_err)?;
    let report = crate::backup::import_bundle(&*ctx.store, bundle).map_err(storage_err)?;
    Ok(Json(report))
}

// ---------------------------------------------------------------------------
// Health + startup configuration
// ---------------------------------------------------------------------------

/// Public liveness probe (no token): Docker HEALTHCHECK, reverse proxies,
/// uptime monitors. Reveals only the version numbers and the storage backend
/// (`json` | `sqlite`, checked after a cutover).
async fn healthz(backend: storage::Backend) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "schema_version": storage::SCHEMA_VERSION,
        "storage": backend.as_str(),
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
/// `dist_dir = None` skips static serving (used by tests). Every handler, the
/// auth middleware and the profile guard read through `ctx.store`.
pub fn build_router(token: String, ctx: AppCtx, dist_dir: Option<PathBuf>) -> Router {
    let auth = AuthState { token: Arc::new(token), store: ctx.store.clone() };
    let guard_store = ctx.store.clone();
    let backend = ctx.store.backend();

    let api = Router::new()
        .route("/api/profiles", get(get_profiles))
        .route("/api/profiles", post(post_profile))
        .route("/api/whoami", get(get_whoami))
        .route("/api/profiles/{id}", axum::routing::put(put_profile).delete(delete_profile_handler))
        .route("/api/profiles/{id}/birth-year", axum::routing::put(put_profile_birth_year))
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
        .route("/api/property/{profile}/{id}", get(get_property_owners).put(put_property))
        .route("/api/account-target/{profile}", post(post_account_target))
        .route("/api/pace-override/{profile}", post(post_pace_override))
        .route("/api/allocation-targets/{profile}", post(post_allocation_targets))
        .route("/api/ticker-zones/{profile}", post(post_ticker_zones))
        .route("/api/seen-insights/{profile}", get(get_seen_insights).post(post_seen_insights))
        .route("/api/projection-interest/{profile}", post(post_projection_interest))
        .route("/api/account-envelope/{profile}", post(post_account_envelope))
        .route("/api/position-asset-class/{profile}", post(post_position_asset_class))
        .route("/api/account-asset-class/{profile}", post(post_account_asset_class))
        .route("/api/account-euro-rate/{profile}", post(post_account_euro_rate))
        .route("/api/account-for-projects/{profile}", post(post_account_for_projects))
        .route("/api/ultimate-target/{profile}", post(post_ultimate_target))
        .route("/api/ultimate-target/{profile}", axum::routing::delete(delete_ultimate_target))
        .route("/api/yearly-targets/{profile}", post(post_yearly_targets))
        .route("/api/position/{profile}", post(post_position))
        .route("/api/position/{profile}/{id}", axum::routing::delete(delete_position_handler).put(put_position_handler))
        .route("/api/operation/{profile}", post(post_operation))
        .route(
            "/api/operation/{profile}/{id}",
            axum::routing::put(put_operation).delete(delete_operation_handler),
        )
        .route("/api/loan/{profile}", post(post_loan))
        .route("/api/loan/{profile}/{id}", axum::routing::put(put_loan).delete(delete_loan_handler))
        .route("/api/loan-adjustment/{profile}", post(post_loan_adjustment))
        .route("/api/loan-adjustment/{profile}/{id}", axum::routing::delete(delete_loan_adjustment_handler))
        .route("/api/loan-insurance/{profile}", post(post_loan_insurance))
        .route(
            "/api/loan-insurance/{profile}/{id}",
            axum::routing::put(put_loan_insurance).delete(delete_loan_insurance_handler),
        )
        .route("/api/plans/{profile}", get(get_plans).post(post_plan))
        .route("/api/plans/{profile}/{id}", axum::routing::put(put_plan).delete(delete_plan_handler))
        .route("/api/plans/{profile}/{id}/confirm", post(post_plan_confirm))
        .route("/api/plans/{profile}/{id}/skip", post(post_plan_skip))
        .route("/api/plans/{profile}/{id}/unskip", post(post_plan_unskip))
        .route("/api/plan-confirmations/{profile}", post(post_plan_confirmations))
        .route("/api/projects/{profile}", post(post_project))
        .route("/api/projects/{profile}/{id}", axum::routing::put(put_project).delete(delete_project_handler))
        .route("/api/project-reserve/{profile}", axum::routing::put(put_project_reserve))
        .route("/api/pinned-project/{profile}", axum::routing::put(put_pinned_project))
        .route("/api/projects/{profile}/{id}/finish", post(post_project_finish))
        .route("/api/project-parts/{profile}/{project_profile}/{project_id}", axum::routing::put(put_project_parts))
        .route("/api/watchlist/{profile}", post(post_watchlist))
        .route("/api/watchlist/{profile}/{ticker}", axum::routing::delete(delete_watchlist))
        .route("/api/price-alerts/{profile}/{ticker}", axum::routing::put(put_price_alert).delete(delete_price_alert))
        .route("/api/candles", get(candles_handler))
        .route("/api/subscriptions/{profile}", post(post_subscription))
        .route(
            "/api/subscriptions/{profile}/{id}",
            axum::routing::put(put_subscription).delete(delete_subscription_handler),
        )
        .route("/api/portfolio/{profile}/{account_id}", get(get_portfolio_handler))
        .route("/api/household", post(post_household))
        .route("/api/household/{id}", axum::routing::delete(delete_household_handler))
        .route("/api/search-ticker", get(search_ticker_handler))
        .route("/api/isin", get(isin_handler))
        .route("/api/quotes", get(get_quotes_handler))
        .route("/mcp", post(crate::mcp::handle).get(crate::mcp::method_not_allowed))
        .route("/api/imports/{profile}", get(get_imports))
        .route("/api/imports/{profile}/{id}/undo", post(post_undo_import))
        .route("/api/shares", post(post_shares).get(get_shares))
        .route("/api/shares/{id}", axum::routing::delete(delete_share))
        .route("/api/export", get(get_export))
        .route(
            "/api/import",
            post(post_import).layer(axum::extract::DefaultBodyLimit::max(IMPORT_BODY_LIMIT)),
        )
        .with_state(ctx)
        // Ordre : la dernière couche s'exécute en premier → auth, puis profile_guard.
        .route_layer(middleware::from_fn_with_state(guard_store, profile_guard))
        .route_layer(middleware::from_fn_with_state(auth, auth_middleware))
        // Added after route_layer → outside the auth middleware (and the guard).
        .route("/healthz", get(move || healthz(backend)));

    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            // Fichiers versionnés : jamais l'index à leur place (404). Sinon une page restée ouverte sur
            // une version précédente reçoit du HTML pour son script et reste blanche après un déploiement.
            api.nest_service("/assets", ServeDir::new(dir.join("assets")))
                .fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
                .layer(middleware::from_fn(static_cache_headers))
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

/// En-têtes de cache des fichiers du front (l'API n'est pas touchée) : les fichiers versionnés de
/// `/assets` sont immuables ; l'index et la page servie à sa place sont revérifiés à chaque visite,
/// pour qu'un déploiement soit vu tout de suite (Safari garde sinon l'ancien index).
async fn static_cache_headers(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let mut res = next.run(req).await;
    if path.starts_with("/api/") || path == "/healthz" {
        return res;
    }
    let value = if path.starts_with("/assets/") && res.status().is_success() {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    res.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static(value));
    res
}


// ---------------------------------------------------------------------------
// Public: run the web server until a shutdown signal
// ---------------------------------------------------------------------------

/// Time left to in-flight requests after a shutdown signal; `docker compose
/// stop` kills the container 10 s after SIGTERM.
pub const SHUTDOWN_GRACE: std::time::Duration = std::time::Duration::from_secs(5);

/// Serves the API until `shutdown` resolves, then stops accepting
/// connections and gives in-flight requests at most `SHUTDOWN_GRACE`. Returns
/// once the router (and its clones of `ctx`) is dropped; background tasks
/// (quote refresh) end with the caller's runtime.
pub async fn serve(ctx: AppCtx, shutdown: impl std::future::Future<Output = ()> + Send + 'static) -> Result<(), String> {
    let (config, created) = ctx.store.config_or_init().map_err(|e| format!("configuration illisible : {e}"))?;
    let (bind, port) = match listen_addr(std::env::var("SCRAT_BIND").ok(), std::env::var("SCRAT_PORT").ok(), config.port) {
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
        match ctx.store.backend() {
            storage::Backend::Json => {
                println!("  (ouvre ce lien une fois : le navigateur garde le code d'accès ; il est aussi dans config.json)")
            }
            storage::Backend::Sqlite => println!(
                "  (ouvre ce lien une fois : le navigateur garde le code d'accès ; \
                 scrat-server --print-login-url le réaffiche)"
            ),
        }
    }

    // Start the quote refresh loop (tickers of the listed profiles)
    quotes::start_refresh_loop(ctx.quotes.clone(), ctx.store.clone());

    // Note: when dist/ is missing we serve no static files (build_router(None)),
    // rather than the old ServeDir::new(".") fallback — safer (never serves the cwd).
    let dist = find_dist();
    match &dist {
        Some(dir) => println!("Serving static files from: {}", dir.display()),
        None => eprintln!("Warning: dist/ not found — static files will not be served."),
    }
    let app = build_router(config.web_token.clone(), ctx, dist);

    let addr = if bind.contains(':') { format!("[{bind}]:{port}") } else { format!("{bind}:{port}") };
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("Could not bind to :{port} (maybe already running?): {e}"))?;
    println!("Scrat web server listening on {addr}");

    let stop = Arc::new(tokio::sync::Notify::new());
    let stopped = stop.clone();
    let server = std::future::IntoFuture::into_future(
        axum::serve(listener, app).with_graceful_shutdown(async move { stopped.notified().await }),
    );
    tokio::pin!(server);
    tokio::select! {
        done = &mut server => return done.map_err(|e| format!("Web server error: {e}")),
        () = shutdown => {}
    }
    println!("Arrêt demandé : fin des requêtes en cours ({} s au plus)…", SHUTDOWN_GRACE.as_secs());
    // A stored permit: the graceful-shutdown future may not be waiting yet.
    stop.notify_one();
    match tokio::time::timeout(SHUTDOWN_GRACE, &mut server).await {
        Ok(done) => done.map_err(|e| format!("Web server error: {e}")),
        Err(_) => {
            eprintln!("Requêtes encore en cours après {} s : arrêt sans les attendre.", SHUTDOWN_GRACE.as_secs());
            Ok(())
        }
    }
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
    use crate::price_history::PriceCache;
    use crate::storage::{ops, JsonStore};
    use crate::testutil::TempDir;

    /// Un serveur de test sur son propre dossier de données et son propre cache
    /// des cours (aucune variable d'environnement) : les tests tournent en
    /// parallèle.
    struct TestServer {
        dir: TempDir,
        ctx: AppCtx,
    }

    impl TestServer {
        fn new(tag: &str) -> Self {
            let dir = TempDir::new(tag);
            let data = dir.path().join("data");
            std::fs::create_dir_all(&data).unwrap();
            let store: Arc<dyn Store> = Arc::new(JsonStore::new(&data));
            let ctx = AppCtx::new(store, PriceCache::in_dir(&dir.path().join("cache")));
            TestServer { dir, ctx }
        }

        fn data_dir(&self) -> std::path::PathBuf {
            self.dir.path().join("data")
        }

        fn store(&self) -> &dyn Store {
            &*self.ctx.store
        }

        fn router(&self, token: &str) -> Router {
            build_router(token.to_string(), self.ctx.clone(), None)
        }
    }

    #[tokio::test]
    async fn front_files_cache_headers_and_missing_asset_is_a_404() {
        let t = TestServer::new("front-cache");
        let dist = t.dir.path().join("dist");
        std::fs::create_dir_all(dist.join("assets")).unwrap();
        std::fs::write(dist.join("index.html"), "<html>index</html>").unwrap();
        std::fs::write(dist.join("assets/index-new.js"), "console.log(1)").unwrap();
        let app = build_router("tok".into(), t.ctx.clone(), Some(dist));
        let get = |uri: &str| {
            let app = app.clone();
            let req = axum::http::Request::builder().uri(uri).body(axum::body::Body::empty()).unwrap();
            async move { app.oneshot(req).await.unwrap() }
        };
        let cc = |r: &Response| r.headers().get("cache-control").map(|v| v.to_str().unwrap().to_string());

        let asset = get("/assets/index-new.js").await;
        assert_eq!(asset.status(), StatusCode::OK);
        assert_eq!(cc(&asset).as_deref(), Some("public, max-age=31536000, immutable"));

        // Ancien fichier d'un front précédent : une vraie 404, pas l'index en HTML.
        let old = get("/assets/index-old.js").await;
        assert_eq!(old.status(), StatusCode::NOT_FOUND);
        assert_eq!(cc(&old).as_deref(), Some("no-cache"));

        for uri in ["/", "/patrimoine/biens/abc"] {
            let page = get(uri).await;
            assert_eq!(page.status(), StatusCode::OK, "{uri}");
            assert_eq!(cc(&page).as_deref(), Some("no-cache"), "{uri}");
        }
        // L'API garde ses propres en-têtes.
        let api = get("/api/profiles").await;
        assert!(cc(&api).is_none());
    }

    /// Registers a profile the way the onboarding does: a fresh install has
    /// none, and profile_guard answers 404 for any unknown {profile}.
    fn known_profile(t: &TestServer, id: &str) {
        ops::add_profile(t.store(), storage::Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }).unwrap();
    }

    /// Un lien d'avant le périmètre (ni profil ni foyer), tel qu'il existe
    /// encore dans shares.json : on ne peut plus en créer par l'API.
    fn legacy_share(t: &TestServer, label: String, expires_at: Option<chrono::DateTime<chrono::Utc>>) -> storage::ShareToken {
        let token = storage::ShareToken {
            id: format!("legacy-{label}"),
            token: format!("legacy-token-{label}"),
            label,
            created_at: chrono::Utc::now(),
            expires_at,
            profile_id: None,
            household_id: None,
            kind: Default::default(),
        };
        storage::write_with(t.store(), |uow| {
            uow.shares_mut()?.tokens.push(token.clone());
            Ok(())
        })
        .unwrap();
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
        storage::Declarant { profile_id: p.into(), taxable_income: 42_000.0, ceiling_mode: Default::default(), ceiling_amount: None, ..Default::default() }
    }

    /// Trois profils ; eva et regis forment le foyer « f ».
    fn three_profiles_and_a_household(t: &TestServer) {
        for p in ["eva", "regis", "bianca"] {
            known_profile(t, p);
        }
        ops::set_household(t.store(), storage::Household {
            id: "f".into(), label: "Foyer".into(), parts: 2.0, declarants: vec![decl("eva"), decl("regis")],
            mutualize_ceilings: false, modified_at: chrono::Utc::now(),
            ..Default::default()
        }).unwrap();
    }

    // --- Liens de partage limités (comm04) ---

    #[tokio::test]
    async fn profile_share_reads_its_profile_only() {
        let t = TestServer::new("share-profile-perimeter");
        three_profiles_and_a_household(&t);
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("eva".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");

        for uri in ["/api/all/eva", "/api/accounts/eva", "/api/portfolio/eva/acc", "/api/search-ticker?q=cw8"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_ne!(resp.status(), StatusCode::FORBIDDEN, "{uri} doit rester lisible");
        }
        // ISIN d'une ligne (porté par le ticker : sans réseau), lisible par le lien.
        let resp = router.clone().oneshot(get_as("/api/isin?ticker=IE000BI8OT95.SG", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(body_text(resp).await, r#""IE000BI8OT95""#);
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
        let t = TestServer::new("share-profile-lists");
        three_profiles_and_a_household(&t);
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("eva".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");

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
        let t = TestServer::new("share-household-perimeter");
        three_profiles_and_a_household(&t);
        let share = ops::add_share(t.store(), "Conseiller".into(), None, storage::ShareTarget::Household("f".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");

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
        let resp = router.clone().oneshot(get_as("/api/simulate-per/eva?household_id=other%2Feva&extra=1", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN, "foyer fiscal d'un autre foyer");
        // En couple : le foyer fiscal de chacun (« f/eva ») est dans le foyer partagé.
        let mut f = t.store().households().unwrap().households.remove(0);
        f.status = storage::CoupleStatus::Cohabiting;
        ops::set_household(t.store(), f).unwrap();
        let resp = router.clone().oneshot(get_as("/api/simulate-per/eva?household_id=f%2Feva&extra=1000", &share.token)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "foyer fiscal d'un déclarant du foyer partagé");
        let sim: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(sim["marginal_rate"], 0.30, "42 000 € sur une part");

        let resp = router.oneshot(get_as("/api/profiles", &share.token)).await.unwrap();
        let profiles: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert_eq!(profiles.as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn legacy_share_still_reads_every_profile() {
        let t = TestServer::new("share-legacy");
        three_profiles_and_a_household(&t);
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");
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
        let t = TestServer::new("share-whoami");
        three_profiles_and_a_household(&t);
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("eva".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");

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
        let t = TestServer::new("share-create-target");
        three_profiles_and_a_household(&t);
        let router = t.router("owner-token");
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
        assert_eq!(t.store().shares().unwrap().tokens.len(), 2);
    }

    #[tokio::test]
    async fn write_rejects_missing_auth() {
        let t = TestServer::new("write-auth-missing");
        let router = t.router("secret-token");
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
        let t = TestServer::new("post-entry-deductible");
        known_profile(&t, "regis");
        // add_entry refuse un compte inconnu : le PER doit exister.
        let per = ops::add_account(t.store(), "regis", "PER".into(), storage::EnvelopeType::Per, 0.0, 0.0, None, None).unwrap();
        let router = t.router("owner-token");
        let body = format!(r#"{{"account_id":"{}","date":"2026-07-30","contribution":300.0,"balance":3264.0,"deductible":true}}"#, per.id);
        let post = Request::builder()
            .method("POST").uri("/api/entry/regis")
            .header("content-type", "application/json")
            .header("authorization", "Bearer owner-token")
            .body(Body::from(body)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "POST /api/entry → 200");
        let data = t.store().load_data("regis").unwrap();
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
        let t = TestServer::new("simulate-per-wired");
        known_profile(&t, "regis");
        let router = t.router("owner-token");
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
        let t = TestServer::new("ro-read-write");
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");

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
        let t = TestServer::new("ro-expired");
        let expired = Some(chrono::Utc::now() - chrono::Duration::hours(1));
        let share = legacy_share(&t, "Old".to_string(), expired);
        let router = t.router("owner-token");

        let get = Request::builder()
            .method("GET").uri("/api/profiles")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(get).await.unwrap().status(), StatusCode::UNAUTHORIZED,
                   "token capability expiré → 401");
    }

    fn send(method: &str, uri: &str, token: &str, body: Option<&str>) -> Request<Body> {
        let mut b = Request::builder().method(method).uri(uri).header("authorization", format!("Bearer {token}"));
        if body.is_some() {
            b = b.header("content-type", "application/json");
        }
        b.body(body.map_or_else(Body::empty, |s| Body::from(s.to_string()))).unwrap()
    }

    fn agent_share(t: &TestServer, profile: &str) -> storage::ShareToken {
        ops::add_share(t.store(), "Agent".into(), None, storage::ShareTarget::Profile(profile.into()), storage::ShareKind::Agent).unwrap()
    }

    #[tokio::test]
    async fn agent_token_can_read() {
        let t = TestServer::new("agent-read");
        three_profiles_and_a_household(&t);
        let share = agent_share(&t, "eva");
        let router = t.router("owner-token");
        for uri in ["/api/all/eva", "/api/accounts/eva", "/api/imports/eva", "/api/profiles", "/api/whoami"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK, "{uri}");
        }
        // Same perimeter as a read link: nothing outside it.
        for uri in ["/api/all/regis", "/api/imports/regis", "/api/shares", "/api/export"] {
            let resp = router.clone().oneshot(get_as(uri, &share.token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::FORBIDDEN, "{uri}");
        }
    }

    #[tokio::test]
    async fn agent_token_cannot_post_operation() {
        let t = TestServer::new("agent-no-write");
        three_profiles_and_a_household(&t);
        let share = agent_share(&t, "eva");
        let router = t.router("owner-token");
        let cases = [
            ("POST", "/api/operation/eva", Some("{}")),
            ("POST", "/api/shares", Some(r#"{"label":"x","profile_id":"eva","kind":"agent"}"#)),
            ("PUT", "/api/profiles/eva", Some("{}")),
            ("DELETE", "/api/profiles/eva", None),
            ("POST", "/api/imports/eva/whatever/undo", None),
        ];
        for (m, uri, body) in cases {
            let resp = router.clone().oneshot(send(m, uri, &share.token, body)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::FORBIDDEN, "{m} {uri}");
        }
    }

    #[tokio::test]
    async fn create_agent_share() {
        let t = TestServer::new("agent-create");
        known_profile(&t, "regis");
        let router = t.router("owner-token");
        let r = router.clone()
            .oneshot(send("POST", "/api/shares", "owner-token", Some(r#"{"label":"IA","profile_id":"regis","kind":"agent"}"#)))
            .await.unwrap();
        assert_eq!(r.status(), StatusCode::OK);
        let r = router.clone()
            .oneshot(send("POST", "/api/shares", "owner-token", Some(r#"{"label":"Lien","profile_id":"regis"}"#)))
            .await.unwrap();
        assert_eq!(r.status(), StatusCode::OK);
        let list = router.oneshot(get_as("/api/shares", "owner-token")).await.unwrap();
        let v: serde_json::Value = serde_json::from_str(&body_text(list).await).unwrap();
        let kinds: Vec<(&str, &str)> = v.as_array().unwrap().iter()
            .map(|s| (s["label"].as_str().unwrap(), s["kind"].as_str().unwrap())).collect();
        assert_eq!(kinds, [("IA", "agent"), ("Lien", "read")]);
    }

    #[tokio::test]
    async fn list_and_undo_imports_routes() {
        use storage::imports::{save_import, ImportKind, ImportOp, ImportRequest};
        let t = TestServer::new("imports-routes");
        known_profile(&t, "regis");
        let account = storage::Account {
            id: "pea".into(), label: "PEA".into(), initial_balance: 0.0, target: 0.0, color: "#7c6fd8".into(),
            target_history: Default::default(), total_deposits: Some(500.0), envelope_type: storage::EnvelopeType::Pea,
            opening_date: None, needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
            modified_at: storage::epoch(), abroad: false, for_projects: None,
        };
        ops::replace_data(t.store(), "regis", storage::AppData { accounts: vec![account], ..storage::AppData::empty() }).unwrap();
        let d = |m, day| chrono::NaiveDate::from_ymd_opt(2026, m, day).unwrap();
        let req = ImportRequest {
            profile: None, account: "pea".into(), source: "test".into(), period_from: d(11, 1), period_to: d(11, 30),
            operations: vec![ImportOp {
                date: d(11, 5), kind: ImportKind::Deposit, isin: None, position_id: None, ticker: None, label: None,
                shares: None, price: None, fees: None, amount: Some(100.0),
            }],
            opening_cash: None, closing_cash: None, closing_lines: vec![],
        };
        let saved = save_import(t.store(), "regis", &req, &Default::default(), &Default::default(), d(12, 1)).unwrap();
        let id = saved.import_id.expect("import written");
        let agent = agent_share(&t, "regis");
        let router = t.router("owner-token");

        for token in ["owner-token", agent.token.as_str()] {
            let resp = router.clone().oneshot(get_as("/api/imports/regis", token)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            let v: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
            assert_eq!(v.as_array().unwrap().len(), 1);
            assert_eq!(v[0]["id"], id.as_str());
        }
        let uri = format!("/api/imports/regis/{id}/undo");
        let resp = router.clone().oneshot(send("POST", &uri, &agent.token, None)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        assert!(t.store().load_data("regis").unwrap().imports[0].undone_at.is_none());

        let resp = router.clone().oneshot(send("POST", &uri, "owner-token", None)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let v: serde_json::Value = serde_json::from_str(&body_text(resp).await).unwrap();
        assert!(!v["undone_at"].is_null());
        // Undoing twice is idempotent (the record comes back as is).
        let resp = router.clone().oneshot(send("POST", &uri, "owner-token", None)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let resp = router.oneshot(send("POST", "/api/imports/regis/nope/undo", "owner-token", None)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn readonly_token_can_read_all_data() {
        let t = TestServer::new("ro-all-data");
        known_profile(&t, "regis");
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");
        let get = Request::builder()
            .method("GET").uri("/api/all/regis")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(get).await.unwrap().status(), StatusCode::OK,
                   "read-only token → GET /api/all OK (réponse calculée, sans écriture)");
    }

    #[tokio::test]
    async fn owner_can_create_and_list_shares() {
        let t = TestServer::new("shares-owner-crud");
        known_profile(&t, "regis");
        let router = t.router("owner-token");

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
        let t = TestServer::new("shares-ro-denied");
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");

        let list = Request::builder()
            .method("GET").uri("/api/shares")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::empty()).unwrap();
        assert_eq!(router.oneshot(list).await.unwrap().status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn delete_share_204_then_404() {
        let t = TestServer::new("shares-delete");
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");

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
        let t = TestServer::new("post-profiles-create");
        let router = t.router("owner-token");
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

        let profiles = t.store().profiles().unwrap();
        assert!(profiles.iter().any(|p| p.id == "eva" && p.name == "Eva"),
                "le profil créé via l'API doit être persisté");
    }

    #[tokio::test]
    async fn post_profiles_rejects_duplicate_id() {
        // Cross-device race: two clients (Mac desktop + iPhone PWA) both
        // derive the new profile's id from their own local list and can
        // race to POST the same id. storage::add_profile is the chokepoint
        // that must refuse the second write; the HTTP handler must surface
        // that as a non-200 rather than silently returning OK.
        let t = TestServer::new("post-profiles-duplicate");
        let router = t.router("owner-token");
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

        let profiles = t.store().profiles().unwrap();
        assert_eq!(profiles.iter().filter(|p| p.id == "eva").count(), 1,
                   "aucune deuxième entrée ne doit avoir été créée");
    }

    #[tokio::test]
    async fn fresh_install_lists_no_profile_and_writes_nothing() {
        let t = TestServer::new("fresh-install");
        let dir = t.data_dir();
        let router = t.router("owner-token");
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
        ops::add_profile(t.store(), storage::Profile { id: "camille".into(), name: "Camille".into(), color: "#000".into(), birth_year: None }).unwrap();
        let resp = accounts(router).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&bytes[..], b"[]", "profil sans données : aucun compte semé");
        assert!(!dir.join("camille").exists(), "la lecture ne crée pas le dossier du profil");
    }

    #[tokio::test]
    async fn traversal_profile_id_is_rejected_without_writing() {
        let t = TestServer::new("traversal");
        let dir = t.data_dir();
        let router = t.router("owner-token");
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
    async fn operations_are_owner_only_atomic_and_mapped_to_http_statuses() {
        let t = TestServer::new("operations-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let pea = ops::add_account(t.store(), "regis", "PEA".into(), storage::EnvelopeType::Pea, 0.0, 0.0, None, Some(0.0))
            .unwrap();
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let deposit = |amount: f64, date: &str| {
            format!(r#"{{"kind":"deposit","account_id":"{}","date":"{date}","amount":{amount}}}"#, pea.id)
        };
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };

        let (status, body) =
            call(owner_req("POST", "/api/operation/regis", &format!(r#"{{"ops":[{}]}}"#, deposit(100.0, "2020-01-02")))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let created: serde_json::Value = serde_json::from_str(&body).unwrap();
        let id = created[0]["id"].as_str().unwrap().to_string();
        assert_eq!(created[0]["kind"], "deposit");
        assert_eq!(created[0]["effects"][0]["type"], "entry");

        // Lecture seule : aucune des trois écritures.
        for (method, uri) in [
            ("POST", "/api/operation/regis".to_string()),
            ("PUT", format!("/api/operation/regis/{id}")),
            ("DELETE", format!("/api/operation/regis/{id}")),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(format!(r#"{{"ops":[{}]}}"#, deposit(1.0, "2020-01-02"))))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let before = t.store().load_data("regis").unwrap();
        for (body, status) in [
            (format!(r#"{{"ops":[{}],"expected_cash":42}}"#, deposit(1.0, "2020-01-02")), StatusCode::CONFLICT),
            (format!(r#"{{"ops":[{}]}}"#, deposit(1.0, "2999-01-01")), StatusCode::BAD_REQUEST),
            (format!(r#"{{"ops":[{},{}]}}"#, deposit(1.0, "2020-01-02"), deposit(-5.0, "2020-01-02")), StatusCode::BAD_REQUEST),
            (r#"{"ops":[],"replaces":["zzz"]}"#.to_string(), StatusCode::NOT_FOUND),
            (
                r#"{"ops":[{"kind":"property_valuation","date":"2020-01-02","estimated_value":1,"targets":[{"profile_id":"regis","property_id":"x"},{"profile_id":"zoe","property_id":"x"}]}]}"#
                    .to_string(),
                StatusCode::NOT_FOUND,
            ),
        ] {
            let (got, text) = call(owner_req("POST", "/api/operation/regis", &body)).await;
            assert_eq!(got, status, "{body} → {text}");
        }
        let (status, _) = call(owner_req("POST", "/api/operation/zoe", &format!(r#"{{"ops":[{}]}}"#, deposit(1.0, "2020-01-02")))).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "profil inconnu");
        let after = t.store().load_data("regis").unwrap();
        assert_eq!(serde_json::to_value(&after).unwrap(), serde_json::to_value(&before).unwrap(), "refus : rien d'écrit");

        // Modifier, lire le journal dans /api/all, supprimer.
        let (status, body) =
            call(owner_req("PUT", &format!("/api/operation/regis/{id}"), &format!(r#"{{"op":{}}}"#, deposit(150.0, "2020-01-02")))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = call(get_as("/api/all/regis", "owner-token")).await;
        let all: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(all["operations"][0]["id"], id.as_str());
        assert_eq!(all["entries"][0]["balance"], 150.0);
        assert_eq!(all["entries"][0]["operation_id"], id.as_str());
        let (status, _) = call(owner_req("DELETE", &format!("/api/operation/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(owner_req("DELETE", &format!("/api/operation/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let data = t.store().load_data("regis").unwrap();
        assert!(data.entries.is_empty() && data.operations.is_empty());
        assert_eq!(data.accounts[0].total_deposits, Some(0.0));
    }

    /// L'ancienne app Mac relève un bien par POST /api/property-update : deux
    /// relevés le même jour n'en laissent qu'un, le dernier.
    #[tokio::test]
    async fn the_old_property_update_route_keeps_one_statement_a_day() {
        let t = TestServer::new("property-update-same-day");
        known_profile(&t, "regis");
        let maison = ops::add_property(t.store(), "regis", "Maison".into(), 300_000.0, 1.0).unwrap();
        let router = t.router("owner-token");
        for (value, crd) in [(350_000.0, 261_526.0), (350_000.0, 262_034.0)] {
            let body = format!(r#"{{"property_id":"{}","date":"2026-11-12","estimated_value":{value},"crd":{crd}}}"#, maison.id);
            let resp = router.clone().oneshot(owner_req("POST", "/api/property-update/regis", &body)).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
        }
        let data = t.store().load_data("regis").unwrap();
        let same_day: Vec<_> = data.property_updates.iter().map(|u| (u.date.to_string(), u.crd)).collect();
        assert_eq!(same_day, [("2026-11-12".to_string(), Some(262_034.0))]);
    }

    #[tokio::test]
    async fn property_owner_routes_keep_the_old_body_and_map_refusals_to_http_statuses() {
        let t = TestServer::new("property-owners-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        known_profile(&t, "zoe");
        let declarant = |p: &str| storage::Declarant {
            profile_id: p.into(),
            taxable_income: 0.0,
            ceiling_mode: storage::CeilingMode::Disabled,
            ceiling_amount: None,
            ..Default::default()
        };
        ops::set_household(
            t.store(),
            storage::Household {
                id: "foyer".into(),
                label: "Foyer".into(),
                parts: 2.0,
                declarants: vec![declarant("regis"), declarant("eva")],
                mutualize_ceilings: false,
                modified_at: chrono::Utc::now(),
                ..Default::default()
            },
        )
        .unwrap();
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let json = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();

        // Ancien corps (app Mac installée) : une quote-part, aucun contrôle de plus.
        let (status, body) = call(owner_req("POST", "/api/property/zoe", r#"{"label":"Box","purchase_price":15000,"share":0.5}"#)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!((json(&body)["label"].clone(), json(&body)["share"].clone()), ("Box".into(), 0.5.into()));

        let body = r#"{"label":"Maison","purchase_price":300000,"owners":[{"profile_id":"regis","share":0.55},{"profile_id":"eva","share":0.45}]}"#;
        let (status, text) = call(owner_req("POST", "/api/property/regis", body)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let id = json(&text)["id"].as_str().unwrap().to_string();
        assert_eq!(json(&text)["share"], 0.55);
        assert_eq!(t.store().load_data("eva").unwrap().properties[0].share, 0.45);

        let (status, text) = call(get_as(&format!("/api/property/regis/{id}"), "owner-token")).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let owners = json(&text);
        assert_eq!(owners["members"], serde_json::json!(["regis", "eva"]));
        assert_eq!(owners["owners"][1]["profile_id"], "eva");
        assert_eq!(owners["owners"][1]["share"], 0.45);

        assert_eq!((owners["label"].as_str(), owners["purchase_price"].as_f64()), (Some("Maison"), Some(300_000.0)));
        // Ce que la fiche a lu : ses copies et leur `modified_at` le plus récent.
        let seen = |owners: &serde_json::Value| {
            let copies: Vec<_> =
                owners["owners"].as_array().unwrap().iter().map(|o| serde_json::json!({"profile_id": o["profile_id"], "property_id": o["property_id"]})).collect();
            serde_json::json!({"copies": copies, "modified_at": owners["modified_at"]}).to_string()
        };
        let read = |profile: &str, id: &str| {
            let req = get_as(&format!("/api/property/{profile}/{id}"), "owner-token");
            async move { json(&call(req).await.1) }
        };
        let edit = |label: &str, owners: &str, seen: &str| format!(r#"{{"label":"{label}","purchase_price":300000,"owners":{owners},"seen":{seen}}}"#);
        let opened = seen(&owners);
        let (status, text) = call(owner_req("PUT", &format!("/api/property/regis/{id}"), &edit("Maison", r#"[{"profile_id":"regis","share":0.6},{"profile_id":"eva","share":0.4}]"#, &opened))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(json(&text)["share"], 0.6);
        // La même fiche, périmée par son propre enregistrement : 409.
        let (status, text) = call(owner_req("PUT", &format!("/api/property/regis/{id}"), &edit("Maison", r#"[{"profile_id":"regis","share":1}]"#, &opened))).await;
        assert_eq!((status, text.as_str()), (StatusCode::CONFLICT, "Le bien a changé, rouvre la fiche."));
        let (status, _) = call(owner_req("PUT", &format!("/api/property/regis/{id}"), r#"{"label":"Maison","purchase_price":300000,"owners":[]}"#)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "sans `seen` : refusé");
        let eva_id = owners["owners"][1]["property_id"].as_str().unwrap().to_string();
        let fresh = seen(&read("eva", &eva_id).await);
        let (_, text) = call(owner_req("PUT", &format!("/api/property/eva/{eva_id}"), &edit("Maison", r#"[{"profile_id":"regis","share":1}]"#, &fresh))).await;
        assert_eq!(text, "null", "Eva n'est plus propriétaire");

        // Lecture seule : ni lecture des propriétaires, ni écriture.
        for (method, uri) in [("GET", format!("/api/property/regis/{id}")), ("PUT", format!("/api/property/regis/{id}")), ("POST", "/api/property/regis".into())] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(body))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let before = t.store().load_data("regis").unwrap();
        let regis_only = r#"[{"profile_id":"regis","share":1}]"#;
        let now = seen(&read("regis", &id).await);
        for (method, uri, body, status, word) in [
            ("PUT", format!("/api/property/regis/{id}"), edit("Maison", r#"[{"profile_id":"regis","share":0.7},{"profile_id":"eva","share":0.4}]"#, &now), StatusCode::BAD_REQUEST, "110"),
            ("PUT", format!("/api/property/regis/{id}"), edit("Maison", r#"[{"profile_id":"zoe","share":1}]"#, &now), StatusCode::BAD_REQUEST, "foyer"),
            ("PUT", format!("/api/property/regis/{id}"), edit("Maison", "[]", &now), StatusCode::BAD_REQUEST, "propriétaire"),
            ("PUT", "/api/property/regis/zzz".into(), edit("Maison", regis_only, &now), StatusCode::NOT_FOUND, "introuvable"),
            ("POST", "/api/property/regis".into(), edit("maison", regis_only, &now), StatusCode::CONFLICT, "Maison"),
            ("POST", "/api/property/regis".into(), r#"{"label":"Cave","purchase_price":1}"#.into(), StatusCode::BAD_REQUEST, "propriétaire"),
            // Ancien corps : ni copie en double, ni bien au-delà de 100 % dans le foyer.
            ("POST", "/api/property/regis".into(), r#"{"label":"maison","purchase_price":1,"share":0.1}"#.into(), StatusCode::CONFLICT, "a déjà un bien « Maison »"),
            ("POST", "/api/property/eva".into(), r#"{"label":"Maison","purchase_price":1,"share":0.45}"#.into(), StatusCode::CONFLICT, "145"),
            ("GET", "/api/property/regis/zzz".into(), String::new(), StatusCode::NOT_FOUND, "introuvable"),
        ] {
            let (got, text) = call(owner_req(method, &uri, &body)).await;
            assert_eq!(got, status, "{method} {uri} {body} → {text}");
            assert!(text.contains(word), "{text}");
        }
        let after = t.store().load_data("regis").unwrap();
        assert_eq!(serde_json::to_value(&after).unwrap(), serde_json::to_value(&before).unwrap(), "refus : rien d'écrit");
    }

    #[tokio::test]
    async fn ticker_zones_route_writes_for_the_owner_and_reaches_all_data() {
        let t = TestServer::new("ticker-zones-http");
        known_profile(&t, "regis");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let body = r#"{"ticker":"DCAM.PA","zones":[{"zone":"Amérique du Nord","weight":0.7},{"zone":"Europe","weight":0.3}]}"#;

        let (status, text) = call(owner_req("POST", "/api/ticker-zones/regis", body)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (status, text) = call(get_as("/api/all/regis", &share.token)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(all["ticker_zones"]["DCAM.PA"][0]["zone"], "Amérique du Nord", "lu par tous les appareils");
        assert_eq!(all["ticker_zones"]["DCAM.PA"][1]["weight"], 0.3);

        let req = Request::builder()
            .method("POST")
            .uri("/api/ticker-zones/regis")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from(body))
            .unwrap();
        assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "lien en lecture seule");
        let bad = r#"{"ticker":"DCAM.PA","zones":[{"zone":"Europe","weight":2}]}"#;
        assert_eq!(call(owner_req("POST", "/api/ticker-zones/regis", bad)).await.0, StatusCode::BAD_REQUEST);

        let (status, _) = call(owner_req("POST", "/api/ticker-zones/regis", r#"{"ticker":"DCAM.PA","zones":[]}"#)).await;
        assert_eq!(status, StatusCode::OK);
        assert!(t.store().load_data("regis").unwrap().ticker_zones.is_empty(), "liste vide : zones effacées");
    }

    #[tokio::test]
    async fn allocation_targets_and_pace_rules_are_written_by_the_owner_only() {
        let t = TestServer::new("lot-d-http");
        known_profile(&t, "regis");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let body = r#"{"targets":[{"asset_class":"stocks","pct":60},{"asset_class":"money_market","pct":40}]}"#;
        let (status, text) = call(owner_req("POST", "/api/allocation-targets/regis", body)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (status, text) = call(get_as("/api/all/regis", &share.token)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert!(all["allocation"]["rebalance"].is_object(), "l'écart à la cible arrive avec la répartition");
        let req = Request::builder()
            .method("POST")
            .uri("/api/allocation-targets/regis")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from(body))
            .unwrap();
        assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "lien en lecture seule");
        let bad = r#"{"targets":[{"asset_class":"stocks","pct":60}]}"#;
        assert_eq!(call(owner_req("POST", "/api/allocation-targets/regis", bad)).await.0, StatusCode::BAD_REQUEST, "pas 100 %");
        let (status, _) = call(owner_req("POST", "/api/allocation-targets/regis", r#"{"targets":[]}"#)).await;
        assert_eq!(status, StatusCode::OK);
        assert!(t.store().load_data("regis").unwrap().allocation_targets.is_empty(), "liste vide : cible effacée");

        let rule = r#"{"account_id":"pee","month":"2026-04","included":false,"rule":"yearly"}"#;
        assert_eq!(call(owner_req("POST", "/api/pace-override/regis", rule)).await.0, StatusCode::OK);
        let o = t.store().load_data("regis").unwrap().pace_overrides;
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].effective_rule(), storage::PaceRule::Yearly);
    }

    #[tokio::test]
    async fn seen_insights_routes_read_and_mark_for_the_owner_only() {
        let t = TestServer::new("seen-insights-http");
        known_profile(&t, "regis");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                let text = body_text(resp).await;
                (status, serde_json::from_str::<serde_json::Value>(&text).unwrap_or(serde_json::Value::String(text)))
            }
        };
        let uri = "/api/seen-insights/regis";
        let today = Local::now().date_naive().to_string();

        let (status, body) = call(owner_req("GET", uri, "")).await;
        assert_eq!((status, &body), (StatusCode::OK, &serde_json::json!({ "seen": {} })), "rien de vu");

        let (status, body) = call(owner_req("POST", uri, r#"{"add":["pace:pea","plafond:livret-a"]}"#)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let both = serde_json::json!({ "seen": { "pace:pea": today, "plafond:livret-a": today } });
        assert_eq!(body, both, "rend l'état après écriture");
        assert_eq!(call(owner_req("GET", uri, "")).await.1, both, "vu sur un autre appareil");

        let (status, body) = call(owner_req("POST", uri, r#"{"remove":["plafond:livret-a"]}"#)).await;
        assert_eq!((status, &body), (StatusCode::OK, &serde_json::json!({ "seen": { "pace:pea": today } })));
        let (status, body) = call(owner_req("POST", uri, "{}")).await;
        assert_eq!((status, &body), (StatusCode::OK, &serde_json::json!({ "seen": { "pace:pea": today } })), "corps vide");

        let before = t.store().load_data("regis").unwrap().seen_insights;
        let long = format!(r#"{{"add":["{}"]}}"#, "x".repeat(201));
        for bad in [r#"{"add":[""]}"#, r#"{"remove":["a\u0000b"]}"#, long.as_str()] {
            assert_eq!(call(owner_req("POST", uri, bad)).await.0, StatusCode::BAD_REQUEST, "{bad}");
        }
        assert_eq!(call(owner_req("POST", uri, r#"{"add":"pace"}"#)).await.0, StatusCode::UNPROCESSABLE_ENTITY);

        // Lien de partage : ni lecture ni écriture (propriétaire seulement).
        assert_eq!(call(get_as(uri, &share.token)).await.0, StatusCode::FORBIDDEN, "lecture réservée");
        let req = Request::builder()
            .method("POST")
            .uri(uri)
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from(r#"{"add":["x"]}"#))
            .unwrap();
        assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "lien en lecture seule");
        assert_eq!(t.store().load_data("regis").unwrap().seen_insights, before, "refus : rien d'écrit");

        assert_eq!(call(owner_req("GET", "/api/seen-insights/inconnu", "")).await.0, StatusCode::NOT_FOUND);
        assert_eq!(call(owner_req("POST", "/api/seen-insights/inconnu", r#"{"add":["x"]}"#)).await.0, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn subscription_routes_write_for_the_owner_only_and_show_in_all_data() {
        let t = TestServer::new("subscriptions-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let body = |label: &str, amount: &str| {
            format!(r#"{{"label":"{label}","amount":{amount},"every_months":12,"debit_date":"2026-12-14","shared":true}}"#)
        };

        let (status, text) = call(owner_req("POST", "/api/subscriptions/regis", &body("Prime", "69.9"))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let created: serde_json::Value = serde_json::from_str(&text).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        assert_eq!((created["every_months"].as_u64(), created["shared"].as_bool()), (Some(12), Some(true)));
        // Sans rythme ni partage : chaque mois, à ce profil seul.
        let (status, text) = call(owner_req(
            "POST",
            "/api/subscriptions/regis",
            r#"{"label":"Netflix","amount":13.49,"debit_date":"2026-11-17"}"#,
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let netflix: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!((netflix["every_months"].as_u64(), netflix["shared"].as_bool()), (Some(1), Some(false)));

        let (status, text) = call(get_as("/api/all/regis", "owner-token")).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        let labels: Vec<&str> = all["subscriptions"].as_array().unwrap().iter().map(|s| s["label"].as_str().unwrap()).collect();
        assert_eq!(labels, ["Prime", "Netflix"]);

        // Lien en lecture seule : aucune écriture.
        for (method, uri) in [
            ("POST", "/api/subscriptions/regis".to_string()),
            ("PUT", format!("/api/subscriptions/regis/{id}")),
            ("DELETE", format!("/api/subscriptions/regis/{id}")),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(body("X", "1")))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let before = t.store().load_data("regis").unwrap();
        for (method, uri, payload, status) in [
            ("POST", "/api/subscriptions/regis".to_string(), body(" ", "1"), StatusCode::BAD_REQUEST),
            ("POST", "/api/subscriptions/regis".to_string(), body("X", "0"), StatusCode::BAD_REQUEST),
            ("POST", "/api/subscriptions/zoe".to_string(), body("X", "1"), StatusCode::NOT_FOUND),
            ("PUT", "/api/subscriptions/regis/zzz".to_string(), body("X", "1"), StatusCode::NOT_FOUND),
            ("DELETE", "/api/subscriptions/regis/zzz".to_string(), String::new(), StatusCode::NOT_FOUND),
        ] {
            let (got, text) = call(owner_req(method, &uri, &payload)).await;
            assert_eq!(got, status, "{method} {uri} {payload} → {text}");
        }
        assert_eq!(
            serde_json::to_value(t.store().load_data("regis").unwrap()).unwrap(),
            serde_json::to_value(&before).unwrap(),
            "refus : rien d'écrit"
        );

        let (status, text) = call(owner_req("PUT", &format!("/api/subscriptions/regis/{id}"), &body("Prime Video", "6.99"))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (status, _) = call(owner_req("DELETE", &format!("/api/subscriptions/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::OK);
        let left: Vec<String> = t.store().load_data("regis").unwrap().subscriptions.into_iter().map(|s| s.label).collect();
        assert_eq!(left, ["Netflix"]);
    }

    #[tokio::test]
    async fn project_routes_and_reserve_write_for_the_owner_only_and_show_in_all_data() {
        let t = TestServer::new("projects-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let body = |label: &str, amount: &str| {
            format!(r#"{{"label":"{label}","amount":{amount},"month":"2028-03","shared":true,"keeps_value":true}}"#)
        };

        let (status, text) = call(owner_req("POST", "/api/projects/regis", &body("Apport maison", "100000"))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let created: serde_json::Value = serde_json::from_str(&text).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        assert_eq!((created["shared"].as_bool(), created["keeps_value"].as_bool()), (Some(true), Some(true)));
        // Sans précision : par ce profil seul, argent conservé (spec §5.7).
        let (status, text) =
            call(owner_req("POST", "/api/projects/regis", r#"{"label":"Voiture","amount":15000,"month":"2027-09"}"#)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let car: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!((car["shared"].as_bool(), car["keeps_value"].as_bool()), (Some(false), Some(true)));
        let (status, text) = call(owner_req("PUT", "/api/project-reserve/regis", r#"{"amount":5000}"#)).await;
        assert_eq!(status, StatusCode::OK, "{text}");

        let (status, text) = call(get_as("/api/all/regis", "owner-token")).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        let labels: Vec<&str> = all["projects"].as_array().unwrap().iter().map(|p| p["label"].as_str().unwrap()).collect();
        assert_eq!(labels, ["Apport maison", "Voiture"]);
        assert_eq!(all["project_reserve"].as_f64(), Some(5000.0));

        // Lien en lecture seule : aucune écriture.
        for (method, uri) in [
            ("POST", "/api/projects/regis".to_string()),
            ("PUT", format!("/api/projects/regis/{id}")),
            ("DELETE", format!("/api/projects/regis/{id}")),
            ("PUT", "/api/project-reserve/regis".to_string()),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(body("X", "1")))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let before = t.store().load_data("regis").unwrap();
        for (method, uri, payload, status) in [
            ("POST", "/api/projects/regis".to_string(), body(" ", "1"), StatusCode::BAD_REQUEST),
            ("POST", "/api/projects/regis".to_string(), body("X", "0"), StatusCode::BAD_REQUEST),
            ("POST", "/api/projects/zoe".to_string(), body("X", "1"), StatusCode::NOT_FOUND),
            ("PUT", "/api/projects/regis/zzz".to_string(), body("X", "1"), StatusCode::NOT_FOUND),
            ("DELETE", "/api/projects/regis/zzz".to_string(), String::new(), StatusCode::NOT_FOUND),
            ("PUT", "/api/project-reserve/regis".to_string(), r#"{"amount":-1}"#.to_string(), StatusCode::BAD_REQUEST),
        ] {
            let (got, text) = call(owner_req(method, &uri, &payload)).await;
            assert_eq!(got, status, "{method} {uri} {payload} → {text}");
        }
        assert_eq!(
            serde_json::to_value(t.store().load_data("regis").unwrap()).unwrap(),
            serde_json::to_value(&before).unwrap(),
            "refus : rien d'écrit"
        );

        let (status, text) = call(owner_req("PUT", &format!("/api/projects/regis/{id}"), &body("Apport", "90000"))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (status, _) = call(owner_req("DELETE", &format!("/api/projects/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::OK);
        let left: Vec<String> = t.store().load_data("regis").unwrap().projects.into_iter().map(|p| p.label).collect();
        assert_eq!(left, ["Voiture"]);
    }

    #[tokio::test]
    async fn pinned_project_writes_for_the_owner_only_and_shows_in_all_data() {
        let t = TestServer::new("pinned-project-http");
        known_profile(&t, "regis");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let (status, text) = call(owner_req("POST", "/api/projects/regis", r#"{"label":"Voiture","amount":15000}"#)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let id = serde_json::from_str::<serde_json::Value>(&text).unwrap()["id"].as_str().unwrap().to_string();

        let pin = format!(r#"{{"pin":{{"project_profile_id":null,"project_id":"{id}"}}}}"#);
        let (status, text) = call(owner_req("PUT", "/api/pinned-project/regis", &pin)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(serde_json::from_str::<serde_json::Value>(&text).unwrap()["project_id"].as_str(), Some(id.as_str()));
        let (_, text) = call(get_as("/api/all/regis", "owner-token")).await;
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(all["pinned_project"]["project_id"].as_str(), Some(id.as_str()));

        let (status, _) = call(owner_req("PUT", "/api/pinned-project/regis", r#"{"pin":{"project_id":"zzz"}}"#)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, text) = call(owner_req("PUT", "/api/pinned-project/regis", r#"{"pin":null}"#)).await;
        assert_eq!((status, text.as_str()), (StatusCode::OK, "null"));
        let (_, text) = call(get_as("/api/all/regis", "owner-token")).await;
        assert!(serde_json::from_str::<serde_json::Value>(&text).unwrap()["pinned_project"].is_null());

        let req = Request::builder()
            .method("PUT")
            .uri("/api/pinned-project/regis")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from(pin))
            .unwrap();
        assert_eq!(call(req).await.0, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn project_parts_and_finish_write_for_the_owner_only_and_show_in_all_data() {
        let t = TestServer::new("project-parts-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let livret = ops::add_account(t.store(), "eva", "Livret A".into(), storage::EnvelopeType::LivretA, 2_000.0, 0.0, None, Some(2_000.0))
            .unwrap();
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("eva".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let (status, text) = call(owner_req(
            "POST",
            "/api/projects/regis",
            r#"{"label":"Cuisine","amount":10000,"month":"2028-06","shared":true}"#,
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let id = serde_json::from_str::<serde_json::Value>(&text).unwrap()["id"].as_str().unwrap().to_string();
        let parts_uri = format!("/api/project-parts/eva/regis/{id}");
        let finish_uri = format!("/api/projects/regis/{id}/finish");
        let parts = |month: &str| {
            format!(r#"{{"parts":[{{"account_id":"{}","base_amount":300,"base_month":"{month}","monthly":50}}]}}"#, livret.id)
        };

        // Lien en lecture seule : aucune écriture.
        for (method, uri, payload) in [
            ("PUT", parts_uri.clone(), parts("2026-11")),
            ("POST", finish_uri.clone(), r#"{"spent":false,"date":"2026-12-03"}"#.to_string()),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(payload))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let (status, text) = call(owner_req("PUT", &parts_uri, &parts("2026-11"))).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(serde_json::from_str::<serde_json::Value>(&text).unwrap().as_array().unwrap().len(), 1);
        let (status, text) = call(get_as("/api/all/eva", "owner-token")).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(all["project_parts"][0]["project_profile_id"].as_str(), Some("regis"));
        assert_eq!(all["project_parts"][0]["monthly"].as_f64(), Some(50.0));

        for (method, uri, payload, status) in [
            ("PUT", "/api/project-parts/eva/regis/zzz".to_string(), parts("2026-11"), StatusCode::NOT_FOUND),
            ("PUT", parts_uri.clone(), parts("x"), StatusCode::BAD_REQUEST),
            (
                "POST",
                finish_uri.clone(),
                format!(r#"{{"spent":true,"date":"2026-12-03","withdrawals":[{{"profile_id":"eva","account_id":"{}","amount":5000}}]}}"#, livret.id),
                StatusCode::CONFLICT,
            ),
            ("POST", "/api/projects/regis/zzz/finish".to_string(), r#"{"spent":false,"date":"2026-12-03"}"#.to_string(), StatusCode::NOT_FOUND),
        ] {
            let (got, text) = call(owner_req(method, &uri, &payload)).await;
            assert_eq!(got, status, "{method} {uri} {payload} → {text}");
        }

        let (status, text) = call(owner_req("POST", &finish_uri, r#"{"spent":false,"date":"2026-12-03"}"#)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let done: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!((done["status"].as_str(), done["done_at"].as_str()), (Some("done"), Some("2026-12-03")));
    }

    #[tokio::test]
    async fn watchlist_and_alerts_write_for_the_owner_only_and_show_in_all_data() {
        let t = TestServer::new("market-http");
        known_profile(&t, "camille");
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("camille".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let follow = r#"{"ticker":"SU.PA","label":"Schneider Electric"}"#;
        let alert = r#"{"direction":"below","price":225}"#;
        // Lien en lecture seule : aucune écriture.
        for (method, uri, payload) in [
            ("POST", "/api/watchlist/camille", follow),
            ("DELETE", "/api/watchlist/camille/SU.PA", ""),
            ("PUT", "/api/price-alerts/camille/SU.PA", alert),
            ("DELETE", "/api/price-alerts/camille/SU.PA", ""),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(payload))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }
        let (status, text) = call(owner_req("POST", "/api/watchlist/camille", follow)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(call(owner_req("POST", "/api/watchlist/camille", follow)).await.0, StatusCode::CONFLICT);
        let (status, text) = call(owner_req("PUT", "/api/price-alerts/camille/SU.PA", alert)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        assert_eq!(call(owner_req("PUT", "/api/price-alerts/camille/SU.PA", r#"{"direction":"below","price":0}"#)).await.0, StatusCode::BAD_REQUEST);
        let (status, text) = call(get_as("/api/all/camille", "owner-token")).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let all: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(all["watchlist"][0]["ticker"].as_str(), Some("SU.PA"));
        assert_eq!(all["price_alerts"][0]["direction"].as_str(), Some("below"));
        assert!(all["market_quotes"].is_object());
        assert_eq!(call(owner_req("DELETE", "/api/price-alerts/camille/SU.PA", "")).await.0, StatusCode::OK);
        assert_eq!(call(owner_req("DELETE", "/api/watchlist/camille/SU.PA", "")).await.0, StatusCode::OK);
        assert_eq!(call(owner_req("DELETE", "/api/watchlist/camille/SU.PA", "")).await.0, StatusCode::NOT_FOUND);
        // Les chandeliers se lisent avec un lien de partage ; un ticker vide est refusé.
        let req = Request::builder().uri("/api/candles?ticker=").header("authorization", format!("Bearer {}", share.token)).body(Body::empty()).unwrap();
        assert_eq!(call(req).await.0, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn plan_routes_propose_confirm_skip_and_are_owner_only() {
        let t = TestServer::new("plans-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let today = Local::now().date_naive();
        let start = today - chrono::Duration::days(40);
        // Fin du mois du début : passée, donc due.
        let due_date = crate::plans::plan_date(0, chrono::Datelike::year(&start), chrono::Datelike::month(&start));
        let pea = ops::add_account(t.store(), "regis", "PEA".into(), storage::EnvelopeType::Pea, 0.0, 0.0, None, Some(0.0))
            .unwrap();
        storage::write_with(t.store(), |uow| {
            uow.data_mut("regis")?.positions.push(storage::Position {
                id: "cw8".into(),
                account_id: pea.id.clone(),
                ticker: "CW8.PA".into(),
                label: "World".into(),
                shares: 1.0,
                avg_cost: 40.0,
                shares_history: vec![storage::SharesAt { date: NaiveDate::from_ymd_opt(2020, 1, 2).unwrap(), shares: 1.0 }],
                asset_class: None,
                modified_at: chrono::Utc::now(),
            });
            Ok(())
        })
        .unwrap();
        let mut prices = crate::price_history::PriceHistory::default();
        // Clôture du jour de l'échéance : une clôture plus vieille de 5 jours ouvrés est à saisir.
        prices.merge_prices("CW8.PA", [(due_date, 50.0)].into_iter().collect());
        t.ctx.prices.save(&prices);
        let livret = ops::add_account(t.store(), "eva", "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None)
            .unwrap();
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let plan = |account: &str, kind: &str, line: &str, fees: &str| {
            format!(
                r#"{{"account_id":"{account}","kind":"{kind}",{line}"amount":200,"day_of_month":0,"start_date":"{start}","fees":{fees},"label":"DCA"}}"#
            )
        };

        let (status, body) =
            call(owner_req("POST", "/api/plans/regis", &plan(&pea.id, "buy", r#""position_id":"cw8","#, r#"{"min":1}"#))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let created: serde_json::Value = serde_json::from_str(&body).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        assert_eq!((created["kind"].as_str(), created["fees"]["min"].as_f64()), (Some("buy"), Some(1.0)));

        // Lecture (lien compris) : plans, échéances enregistrées, échéances dues et leur proposition.
        let (status, body) = call(get_as("/api/plans/regis", &share.token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let view: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(view["plans"][0]["id"], id.as_str());
        assert_eq!(view["occurrences"], serde_json::json!([]));
        let first = &view["due"][0];
        assert_eq!(first["date"], due_date.to_string());
        assert_eq!(first["proposal"]["price"], 50.0);
        assert_eq!(first["proposal"]["shares"], 3.0, "(200 − 1) / 50, parts entières");
        assert_eq!((first["proposal"]["fees"].as_f64(), first["proposal"]["remainder"].as_f64()), (Some(1.0), Some(49.0)));

        // Lien en lecture seule : aucune écriture.
        for (method, uri) in [
            ("POST", "/api/plans/regis".to_string()),
            ("PUT", format!("/api/plans/regis/{id}")),
            ("DELETE", format!("/api/plans/regis/{id}")),
            ("POST", format!("/api/plans/regis/{id}/confirm")),
            ("POST", format!("/api/plans/regis/{id}/skip")),
            ("POST", format!("/api/plans/regis/{id}/unskip")),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(format!(r#"{{"date":"{due_date}"}}"#)))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }
        let (status, _) = call(get_as("/api/plans/eva", &share.token)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "hors du périmètre du lien");

        let before = t.store().load_data("regis").unwrap();
        for (method, uri, body, status) in [
            ("POST", "/api/plans/regis".to_string(), plan("zzz", "deposit", "", "{}"), StatusCode::BAD_REQUEST),
            ("POST", "/api/plans/regis".to_string(), plan(&pea.id, "buy", "", "{}"), StatusCode::BAD_REQUEST),
            ("POST", "/api/plans/zoe".to_string(), plan(&pea.id, "deposit", "", "{}"), StatusCode::NOT_FOUND),
            ("PUT", "/api/plans/regis/zzz".to_string(), plan(&pea.id, "deposit", "", "{}"), StatusCode::NOT_FOUND),
            ("POST", format!("/api/plans/regis/{id}/confirm"), r#"{"date":"2999-01-31"}"#.to_string(), StatusCode::BAD_REQUEST),
            (
                "POST",
                format!("/api/plans/regis/{id}/confirm"),
                format!(r#"{{"date":"{due_date}","overrides":{{"shares":1.5}}}}"#),
                StatusCode::BAD_REQUEST,
            ),
            ("POST", "/api/plans/regis/zzz/skip".to_string(), format!(r#"{{"date":"{due_date}"}}"#), StatusCode::NOT_FOUND),
        ] {
            let (got, text) = call(owner_req(method, &uri, &body)).await;
            assert_eq!(got, status, "{method} {uri} {body} → {text}");
        }
        assert_eq!(
            serde_json::to_value(t.store().load_data("regis").unwrap()).unwrap(),
            serde_json::to_value(&before).unwrap(),
            "refus : rien d'écrit"
        );

        // Confirmer : l'achat (versement, frais) et l'échéance, en une requête.
        let (status, body) =
            call(owner_req("POST", &format!("/api/plans/regis/{id}/confirm"), &format!(r#"{{"date":"{due_date}"}}"#))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let done: serde_json::Value = serde_json::from_str(&body).unwrap();
        let op_id = done["operation"]["id"].as_str().unwrap().to_string();
        assert_eq!(done["occurrence"]["status"], "confirmed");
        assert_eq!(done["occurrence"]["operation_id"], op_id.as_str());
        assert_eq!(done["operation"]["request"]["shares"], 3.0);
        assert_eq!(done["operation"]["request"]["fees"], 1.0);
        let (status, _) =
            call(owner_req("POST", &format!("/api/plans/regis/{id}/confirm"), &format!(r#"{{"date":"{due_date}"}}"#))).await;
        assert_eq!(status, StatusCode::CONFLICT, "déjà confirmée");
        let data = t.store().load_data("regis").unwrap();
        assert_eq!((data.operations.len(), data.plan_occurrences.len()), (1, 1));

        // Supprimer l'opération remet l'échéance en proposition.
        let (status, _) = call(owner_req("DELETE", &format!("/api/operation/regis/{op_id}"), "")).await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = call(get_as("/api/plans/regis", "owner-token")).await;
        let view: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(view["occurrences"], serde_json::json!([]));
        assert_eq!(view["due"][0]["date"], due_date.to_string());

        // Passer, puis modifier et supprimer le plan.
        let (status, body) =
            call(owner_req("POST", &format!("/api/plans/regis/{id}/skip"), &format!(r#"{{"date":"{due_date}"}}"#))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let skipped: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(skipped["status"], "skipped");
        assert!(skipped.get("operation_id").is_none());
        // « Annuler » : de nouveau due, puis passée encore.
        let skip_body = format!(r#"{{"date":"{due_date}"}}"#);
        let (status, body) = call(owner_req("POST", &format!("/api/plans/regis/{id}/unskip"), &skip_body)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = call(get_as("/api/plans/regis", "owner-token")).await;
        let view: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(view["occurrences"], serde_json::json!([]));
        assert_eq!(view["due"][0]["date"], due_date.to_string());
        let (status, _) = call(owner_req("POST", &format!("/api/plans/regis/{id}/unskip"), &skip_body)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "rien à remettre");
        let (status, _) = call(owner_req("POST", &format!("/api/plans/regis/{id}/skip"), &skip_body)).await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = call(owner_req(
            "PUT",
            &format!("/api/plans/regis/{id}"),
            &plan(&pea.id, "buy", r#""position_id":"cw8","paused":true,"#, r#"{"preset":"boursobank-decouverte-pea"}"#),
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = call(get_as("/api/plans/regis", "owner-token")).await;
        let view: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(view["plans"][0]["paused"], true);
        assert_eq!(view["due"], serde_json::json!([]), "en pause : rien à confirmer");
        assert_eq!(view["occurrences"][0]["status"], "skipped");
        let (status, _) = call(owner_req("DELETE", &format!("/api/plans/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = call(owner_req("DELETE", &format!("/api/plans/regis/{id}"), "")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let data = t.store().load_data("regis").unwrap();
        assert!(data.plans.is_empty() && data.plan_occurrences.is_empty());

        // Le tableau de bord porte les plans et les échéances dues (livret : sans cours).
        let (status, body) =
            call(owner_req("POST", "/api/plans/eva", &plan(&livret.id, "deposit", "", "{}"))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = call(get_as("/api/all/eva", "owner-token")).await;
        let all: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(all["plans"][0]["account_id"], livret.id.as_str());
        assert_eq!(all["due_occurrences"][0]["date"], due_date.to_string());
        assert_eq!(all["due_occurrences"][0]["kind"], "deposit");
        assert_eq!(all["due_occurrences"][0]["proposal"]["remainder"], 200.0);
    }

    #[tokio::test]
    async fn confirm_all_is_one_request_across_profiles_and_owner_only() {
        let t = TestServer::new("plan-confirmations-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let today = Local::now().date_naive();
        let start = today - chrono::Duration::days(40);
        let due_date = crate::plans::plan_date(0, chrono::Datelike::year(&start), chrono::Datelike::month(&start));
        let mut ids = Vec::new();
        for profile in ["regis", "eva"] {
            let livret = ops::add_account(t.store(), profile, "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None)
                .unwrap();
            let fields: storage::plan_ops::PlanFields = serde_json::from_value(serde_json::json!({
                "account_id": livret.id, "kind": "deposit", "amount": 100, "day_of_month": 0, "start_date": start,
            }))
            .unwrap();
            ids.push(storage::plan_ops::add_plan(t.store(), profile, fields).unwrap().id);
        }
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let body = format!(
            r#"{{"items":[{{"plan_id":"{}","date":"{due_date}"}},{{"profile_id":"eva","plan_id":"{}","date":"{due_date}"}}]}}"#,
            ids[0], ids[1]
        );
        let req = Request::builder()
            .method("POST")
            .uri("/api/plan-confirmations/regis")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {}", share.token))
            .body(Body::from(body.clone()))
            .unwrap();
        assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "lien en lecture seule");
        let (status, _) = call(owner_req("POST", "/api/plan-confirmations/regis", r#"{"items":[]}"#)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        let (status, text) = call(owner_req("POST", "/api/plan-confirmations/regis", &body)).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let done: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(done.as_array().map(Vec::len), Some(2));
        for profile in ["regis", "eva"] {
            let data = t.store().load_data(profile).unwrap();
            assert_eq!((data.operations.len(), data.plan_occurrences.len()), (1, 1), "{profile}");
        }
        let (status, _) = call(owner_req("POST", "/api/plan-confirmations/regis", &body)).await;
        assert_eq!(status, StatusCode::CONFLICT, "déjà confirmées");
    }

    #[tokio::test]
    async fn loan_routes_are_owner_only_and_mapped_to_http_statuses() {
        let t = TestServer::new("loans-http");
        known_profile(&t, "regis");
        known_profile(&t, "eva");
        let maison = ops::add_property(t.store(), "regis", "Maison".into(), 300_000.0, 1.0).unwrap();
        ops::add_property_update(t.store(), "regis", maison.id.clone(), NaiveDate::from_ymd_opt(2025, 1, 1).unwrap(), 310_000.0, Some(190_000.0))
            .unwrap();
        let share = ops::add_share(t.store(), "Parents".into(), None, storage::ShareTarget::Profile("regis".into()), storage::ShareKind::Read).unwrap();
        let router = t.router("owner-token");
        let call = |req: Request<Body>| {
            let router = router.clone();
            async move {
                let resp = router.oneshot(req).await.unwrap();
                let status = resp.status();
                (status, body_text(resp).await)
            }
        };
        let loan = |principal: f64| {
            format!(
                r#"{{"label":"Prêt principal","kind":"amortissable","principal":{principal},"annual_rate":0.035,
                    "duration_months":300,"start_date":"2024-01-10","first_payment_date":"2024-02-05"}}"#
            )
        };
        let create = |principal: f64, property: &str| {
            format!(
                r#"{{"loan":{},"targets":[{{"profile_id":"regis","property_id":"{property}"}}],
                    "insurance":[{{"start_date":"2024-01-10","label":"Banque","mode":"fixed","monthly":45}}]}}"#,
                loan(principal)
            )
        };

        let (status, body) = call(owner_req("POST", "/api/loan/regis", &create(200_000.0, &maison.id))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let created: serde_json::Value = serde_json::from_str(&body).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["property_id"], maison.id.as_str());
        let (_, body) = call(get_as("/api/all/regis", "owner-token")).await;
        let all: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(all["loans"][0]["loan"]["id"], id.as_str());
        assert_eq!(all["loans"][0]["view"]["monthly_payment"], 1001.25);
        assert_eq!(all["loans"][0]["insurance_periods"][0]["monthly"], 45.0);
        assert_eq!(all["property_updates"][0]["crd_source"], "pret");
        assert_eq!(all["net_worth"]["properties"][0]["crd_source"], "pret");
        let period = all["loans"][0]["insurance_periods"][0]["id"].as_str().unwrap().to_string();

        // Lecture seule : aucune écriture de prêt.
        for (method, uri) in [
            ("POST", "/api/loan/regis".to_string()),
            ("PUT", format!("/api/loan/regis/{id}")),
            ("DELETE", format!("/api/loan/regis/{id}")),
            ("POST", "/api/loan-adjustment/regis".to_string()),
            ("DELETE", "/api/loan-adjustment/regis/x".to_string()),
            ("POST", "/api/loan-insurance/regis".to_string()),
            ("PUT", format!("/api/loan-insurance/regis/{period}")),
            ("DELETE", format!("/api/loan-insurance/regis/{period}")),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(create(1.0, &maison.id)))
                .unwrap();
            assert_eq!(call(req).await.0, StatusCode::FORBIDDEN, "{method} {uri}");
        }

        let before = t.store().load_data("regis").unwrap();
        for (method, uri, body, status) in [
            ("POST", "/api/loan/regis".to_string(), create(0.0, &maison.id), StatusCode::BAD_REQUEST),
            ("POST", "/api/loan/regis".to_string(), create(1.0, "inconnu"), StatusCode::BAD_REQUEST),
            ("POST", "/api/loan/zoe".to_string(), create(1.0, &maison.id), StatusCode::NOT_FOUND),
            ("PUT", "/api/loan/regis/zzz".to_string(), format!(r#"{{"loan":{}}}"#, loan(1.0)), StatusCode::NOT_FOUND),
            ("PUT", format!("/api/loan/regis/{id}"), format!(r#"{{"loan":{}}}"#, loan(-1.0)), StatusCode::BAD_REQUEST),
            ("DELETE", "/api/loan/eva/zzz".to_string(), String::new(), StatusCode::NOT_FOUND),
            (
                "POST",
                "/api/loan-adjustment/regis".to_string(),
                format!(r#"{{"loan_id":"{id}","date":"2999-01-01","outstanding":1}}"#),
                StatusCode::BAD_REQUEST,
            ),
            ("DELETE", "/api/loan-adjustment/regis/zzz".to_string(), String::new(), StatusCode::NOT_FOUND),
            (
                "POST",
                "/api/loan-insurance/regis".to_string(),
                format!(r#"{{"loan_id":"{id}","start_date":"2026-12-01","label":"Délégation","mode":"rate_on_crd"}}"#),
                StatusCode::BAD_REQUEST,
            ),
        ] {
            let (got, text) = call(owner_req(method, &uri, &body)).await;
            assert_eq!(got, status, "{method} {uri} {body} → {text}");
        }
        let (_, text) = call(owner_req("POST", "/api/loan/regis", &create(0.0, &maison.id))).await;
        assert!(text.contains("montant emprunté"), "message en français : {text}");
        let after = t.store().load_data("regis").unwrap();
        assert_eq!(serde_json::to_value(&after).unwrap(), serde_json::to_value(&before).unwrap(), "refus : rien d'écrit");

        // Correction, changement d'assurance, modification, puis suppressions.
        let (status, body) = call(owner_req(
            "POST",
            "/api/loan-adjustment/regis",
            &format!(r#"{{"loan_id":"{id}","date":"2026-09-30","outstanding":180000}}"#),
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let adjustment: serde_json::Value = serde_json::from_str(&body).unwrap();
        let (status, body) = call(owner_req(
            "POST",
            "/api/loan-insurance/regis",
            &format!(r#"{{"loan_id":"{id}","start_date":"2026-12-01","label":"Délégation","mode":"rate_on_crd","annual_rate":0.0012}}"#),
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let switched: serde_json::Value = serde_json::from_str(&body).unwrap();
        let (status, body) = call(owner_req(
            "PUT",
            &format!("/api/loan-insurance/regis/{}", switched["id"].as_str().unwrap()),
            r#"{"start_date":"2026-12-01","label":"Délégation Lemoine","mode":"fixed","monthly":12.5}"#,
        ))
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = call(owner_req("PUT", &format!("/api/loan/regis/{id}"), &format!(r#"{{"loan":{}}}"#, loan(210_000.0)))).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let data = t.store().load_data("regis").unwrap();
        assert_eq!(data.loans[0].principal, 210_000.0);
        assert_eq!(data.loan_insurance_periods.len(), 2);
        assert_eq!(data.loan_insurance_periods[1].label, "Délégation Lemoine");
        let adjustment_id = adjustment["id"].as_str().unwrap();
        assert_eq!(call(owner_req("DELETE", &format!("/api/loan-adjustment/regis/{adjustment_id}"), "")).await.0, StatusCode::OK);
        assert_eq!(call(owner_req("DELETE", &format!("/api/loan-insurance/regis/{period}"), "")).await.0, StatusCode::OK);
        assert_eq!(call(owner_req("DELETE", &format!("/api/loan/regis/{id}"), "")).await.0, StatusCode::OK);
        assert_eq!(call(owner_req("DELETE", &format!("/api/loan/regis/{id}"), "")).await.0, StatusCode::NOT_FOUND);
        let (_, body) = call(get_as("/api/all/regis", "owner-token")).await;
        let all: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(all["loans"], serde_json::json!([]));
        assert_eq!(all["property_updates"][0]["crd"], 190_000.0, "prêt supprimé : le CRD saisi revient");
        assert_eq!(all["property_updates"][0]["crd_source"], "releve");
        let data = t.store().load_data("regis").unwrap();
        assert!(data.loans.is_empty() && data.loan_adjustments.is_empty() && data.loan_insurance_periods.is_empty());
    }

    #[tokio::test]
    async fn birth_year_route_sets_and_clears_the_year() {
        let t = TestServer::new("profiles-birth-year");
        ops::add_profile(t.store(), storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into(), birth_year: None }).unwrap();
        let router = t.router("owner-token");

        let resp = router.clone().oneshot(owner_req("PUT", "/api/profiles/alice/birth-year", r#"{"birth_year":1955}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(t.store().profiles().unwrap()[0].birth_year, Some(1955));
        // Renommer garde l'année.
        router.clone().oneshot(owner_req("PUT", "/api/profiles/alice", r#"{"name":"Alice M."}"#)).await.unwrap();
        assert_eq!(t.store().profiles().unwrap()[0].birth_year, Some(1955));

        let resp = router.clone().oneshot(owner_req("PUT", "/api/profiles/alice/birth-year", r#"{"birth_year":1850}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let resp = router.oneshot(owner_req("PUT", "/api/profiles/alice/birth-year", r#"{"birth_year":null}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(t.store().profiles().unwrap()[0].birth_year, None);
    }

    #[tokio::test]
    async fn put_and_delete_profile_routes() {
        let t = TestServer::new("profiles-put-delete");
        let dir = t.data_dir();
        ops::add_profile(t.store(), storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(t.store(), storage::Profile { id: "bob".into(), name: "Bob".into(), color: "#000".into(), birth_year: None }).unwrap();
        let router = t.router("owner-token");

        let resp = router.clone().oneshot(owner_req("PUT", "/api/profiles/alice", r#"{"name":"Alice M."}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(t.store().profiles().unwrap()[0].name, "Alice M.");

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
        let t = TestServer::new("export-import");
        ops::add_profile(t.store(), storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_account(t.store(), "alice", "PEA".into(), storage::EnvelopeType::Pea, 100.0, 0.0, None, None).unwrap();
        let router = t.router("owner-token");

        let resp = router.clone().oneshot(owner_req("GET", "/api/export", "")).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let disposition = resp.headers().get("content-disposition").unwrap().to_str().unwrap().to_string();
        assert!(disposition.starts_with("attachment; filename=\"scrat-sauvegarde-"), "{disposition}");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let exported = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(!exported.contains("owner-token"));

        ops::rename_profile(t.store(), "alice", "Changé").unwrap();
        let resp = router.clone().oneshot(owner_req("POST", "/api/import", &exported)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(t.store().profiles().unwrap()[0].name, "Alice", "état restauré");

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
        let t = TestServer::new("healthz");
        let router = t.router("owner-token");
        let req = Request::builder().method("GET").uri("/healthz").body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "sans token");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["status"], "ok");
        assert_eq!(v["schema_version"], storage::SCHEMA_VERSION);
        assert_eq!(v["storage"], "json", "le stockage est exposé (json par défaut)");
        let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["schema_version", "status", "storage", "version"], "rien d'autre");
    }

    #[cfg(feature = "sqlite")]
    #[tokio::test]
    async fn healthz_tells_the_sqlite_backend() {
        let dir = TempDir::new("healthz-sqlite");
        let store: Arc<dyn Store> = Arc::new(storage::SqliteStore::open(dir.path()).unwrap());
        let ctx = AppCtx::new(store, PriceCache::in_dir(&dir.path().join("cache")));
        let router = build_router("owner-token".into(), ctx, None);
        let req = Request::builder().method("GET").uri("/healthz").body(Body::empty()).unwrap();
        let resp = router.oneshot(req).await.unwrap();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["storage"], "sqlite");
    }

    #[test]
    fn storage_backend_comes_from_scrat_storage_json_by_default() {
        use storage::Backend;
        assert_eq!(Backend::from_env(None), Ok(Backend::Json), "absente : json (comportement inchangé)");
        assert_eq!(Backend::from_env(Some("")), Ok(Backend::Json), "vide = absente");
        assert_eq!(Backend::from_env(Some(" json ")), Ok(Backend::Json));
        assert_eq!(Backend::from_env(Some("sqlite")), Ok(Backend::Sqlite));
        assert!(Backend::from_env(Some("SQLite")).is_err(), "valeur exacte exigée");
        assert!(Backend::from_env(Some("postgres")).is_err());
        assert_eq!(Backend::Sqlite.as_str(), "sqlite");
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

    #[tokio::test]
    async fn post_entries_batch_route() {
        let t = TestServer::new("entries-batch");
        let acc = ops::add_account(t.store(), "alice", "Livret A".into(), storage::EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();
        let router = t.router("owner-token");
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
        let t = TestServer::new("export-ro");
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");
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
        let t = TestServer::new("profiles-ro");
        ops::add_profile(t.store(), storage::Profile { id: "alice".into(), name: "Alice".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(t.store(), storage::Profile { id: "bob".into(), name: "Bob".into(), color: "#000".into(), birth_year: None }).unwrap();
        let share = legacy_share(&t, "Marie".to_string(), None);
        let router = t.router("owner-token");
        for (method, body) in [("PUT", r#"{"name":"X"}"#), ("DELETE", "")] {
            let req = Request::builder()
                .method(method).uri("/api/profiles/bob")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {}", share.token))
                .body(Body::from(body)).unwrap();
            assert_eq!(router.clone().oneshot(req).await.unwrap().status(), StatusCode::FORBIDDEN);
        }
        assert_eq!(t.store().profiles().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn post_profiles_rejects_missing_auth() {
        let t = TestServer::new("post-profiles-auth");
        let router = t.router("owner-token");
        let post = Request::builder()
            .method("POST").uri("/api/profiles")
            .header("content-type", "application/json")
            .body(Body::from(r##"{"id":"eva","name":"Eva","color":"#f472b6"}"##)).unwrap();
        let resp = router.oneshot(post).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "POST sans Authorization → 401");
    }

    #[tokio::test]
    async fn cors_preflight_allowed_without_auth() {
        let t = TestServer::new("cors-preflight");
        let router = t.router("owner-token");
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
        let t = TestServer::new("cors-get");
        let router = t.router("owner-token");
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
