//! MCP endpoint: `POST /mcp`, JSON-RPC 2.0 over Streamable HTTP with plain
//! JSON responses (no SSE, no sessions). The user's own AI agent connects with
//! a bearer token and imports a bank statement through five tools. Written by
//! hand: no SDK, no new dependency. Schemas, rules and prompt live in
//! `mcp_schema`.
//!
//! Business refusals (check errors, engine refusal, profile outside the
//! perimeter, unknown account) are tool results with `isError: true` whose text
//! says what to fix. JSON-RPC errors are for protocol problems only.

use crate::ctx::AppCtx;
use crate::mcp_schema as schema;
use crate::storage::imports::{self, CheckReport, ClosingLine, ImportOp, ImportRecord, ImportRequest};
use crate::quotes::SearchResult;
use crate::storage::{latest_balance, Position, StorageError};
use crate::web_server::{Perimeter, Scope};
use axum::body::Bytes;
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// No SSE stream: the endpoint only answers POST.
pub async fn method_not_allowed() -> StatusCode {
    StatusCode::METHOD_NOT_ALLOWED
}

pub async fn handle(
    State(ctx): State<AppCtx>,
    Extension(scope): Extension<Scope>,
    Extension(perimeter): Extension<Perimeter>,
    body: Bytes,
) -> Response {
    // Read links never write (the middleware already refuses them); belt and braces.
    if scope == Scope::ReadOnly {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return rpc_error(Value::Null, PARSE_ERROR, "JSON illisible");
    };
    let Some(obj) = msg.as_object() else {
        return rpc_error(Value::Null, INVALID_REQUEST, "Une requête JSON-RPC par appel");
    };
    // No `id`: a notification, nothing to answer.
    let Some(id) = obj.get("id").cloned() else {
        return StatusCode::ACCEPTED.into_response();
    };
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        return rpc_error(id, INVALID_REQUEST, "`method` manquant");
    };
    let params = obj.get("params").cloned().unwrap_or(Value::Null);
    match method {
        "initialize" => rpc_ok(id, initialize(&params)),
        "ping" => rpc_ok(id, json!({})),
        "tools/list" => rpc_ok(id, json!({ "tools": schema::tools() })),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return rpc_error(id, INVALID_PARAMS, "`name` manquant");
            };
            let args = match params.get("arguments") {
                None | Some(Value::Null) => json!({}),
                Some(a) if a.is_object() => a.clone(),
                Some(_) => return rpc_error(id, INVALID_PARAMS, "`arguments` doit être un objet"),
            };
            if !schema::TOOL_NAMES.contains(&name) {
                return rpc_error(id, INVALID_PARAMS, &format!("Outil inconnu : {name}"));
            }
            rpc_ok(id, call_tool(&ctx, &perimeter, name, args).await)
        }
        "prompts/list" => {
            let prompts: Vec<Value> = schema::PROMPTS
                .iter()
                .map(|(name, title, description)| json!({ "name": name, "title": title, "description": description }))
                .collect();
            rpc_ok(id, json!({ "prompts": prompts }))
        }
        "prompts/get" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let Some(text) = schema::prompt_by_name(name) else {
                return rpc_error(id, INVALID_PARAMS, "Prompt inconnu");
            };
            let description = schema::PROMPTS.iter().find(|p| p.0 == name).map(|p| p.2).unwrap_or_default();
            rpc_ok(
                id,
                json!({
                    "description": description,
                    "messages": [{ "role": "user", "content": { "type": "text", "text": text } }]
                }),
            )
        }
        _ => rpc_error(id, METHOD_NOT_FOUND, &format!("Méthode inconnue : {method}")),
    }
}

fn rpc_ok(id: Value, result: Value) -> Response {
    Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response()
}

fn rpc_error(id: Value, code: i64, message: &str) -> Response {
    Json(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })).into_response()
}

fn initialize(params: &Value) -> Value {
    let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or_default();
    let version = if schema::SERVER_VERSIONS.contains(&asked) { asked } else { schema::DEFAULT_VERSION };
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {}, "prompts": {} },
        "serverInfo": { "name": "scrat", "version": env!("CARGO_PKG_VERSION") },
        "instructions": schema::instructions()
    })
}

// ---------------------------------------------------------------------------
// Tool results
// ---------------------------------------------------------------------------

fn tool_result(text: String, structured: Value, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "structuredContent": structured, "isError": is_error })
}

fn tool_refusal(text: impl Into<String>) -> Value {
    let text = text.into();
    tool_result(text.clone(), json!({ "error": text }), true)
}

fn storage_refusal(e: &StorageError) -> Value {
    tool_refusal(e.to_string())
}

// ---------------------------------------------------------------------------
// Perimeter
// ---------------------------------------------------------------------------

/// The profile a call is about: the one asked for if the token may see it,
/// else the only profile of the perimeter. The middleware does not check
/// `/mcp` against the perimeter (no `{profile}` in the path): it is done here.
fn resolve_profile(ctx: &AppCtx, perimeter: &Perimeter, asked: Option<&str>) -> Result<String, String> {
    match asked.map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) if !perimeter.allows(p) => Err("Profil hors de ce jeton.".into()),
        Some(p) => match ctx.store.profile_exists(p) {
            Ok(true) => Ok(p.to_string()),
            Ok(false) => Err(format!("Profil introuvable : « {p} ».")),
            Err(e) => Err(e.to_string()),
        },
        None => {
            let allowed: Vec<String> = match &perimeter.profiles {
                Some(ids) => ids.clone(),
                None => ctx.store.profiles().map_err(|e| e.to_string())?.into_iter().map(|p| p.id).collect(),
            };
            match allowed.as_slice() {
                [only] => Ok(only.clone()),
                [] => Err("Aucun profil accessible avec ce jeton.".into()),
                many => Err(format!("Plusieurs profils : donne `profile` parmi {}.", many.join(", "))),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

async fn call_tool(ctx: &AppCtx, perimeter: &Perimeter, name: &str, args: Value) -> Value {
    let asked = args.get("profile").and_then(Value::as_str).map(str::to_owned);
    let profile = match resolve_profile(ctx, perimeter, asked.as_deref()) {
        Ok(p) => p,
        Err(text) => return tool_refusal(text),
    };
    match name {
        "list_accounts" => list_accounts(ctx, &profile).await,
        "check_import" => with_request(args, |req| check(ctx, &profile, req)).await,
        "save_import" => with_request(args, |req| save(ctx, &profile, req)).await,
        "undo_import" => undo(ctx, &profile, &args),
        "list_imports" => list(ctx, &profile),
        _ => tool_refusal(format!("Outil inconnu : {name}")),
    }
}

async fn with_request<F, Fut>(args: Value, f: F) -> Value
where
    F: FnOnce(ImportRequest) -> Fut,
    Fut: std::future::Future<Output = Value>,
{
    match parse_request(args) {
        Ok(req) => f(req).await,
        Err(text) => tool_refusal(text),
    }
}

/// Small models send `null` for what they leave out: same as absent.
fn drop_nulls(v: &mut Value) {
    match v {
        Value::Object(m) => {
            m.retain(|_, x| !x.is_null());
            m.values_mut().for_each(drop_nulls);
        }
        Value::Array(a) => a.iter_mut().for_each(drop_nulls),
        _ => {}
    }
}

/// serde's complaint, in French: a missing field, else an invalid value
/// (with the accepted ones, for a choice).
fn fr_error(e: &serde_json::Error) -> String {
    let msg = e.to_string();
    if let Some(field) = msg.strip_prefix("missing field ") {
        return format!("champ {} manquant", field.split(" at line ").next().unwrap_or(field));
    }
    match msg.split_once("expected one of ") {
        Some((_, choices)) => format!("valeur invalide, attendu : {choices}"),
        None => "valeur invalide".to_string(),
    }
}

/// `value` read as a `T`; an error names the field it is about, after
/// `at` (`operations[3]` → `operations[3].amount : valeur invalide`).
fn read_as<T: serde::de::DeserializeOwned>(value: Value, at: &str) -> Result<T, String> {
    serde_path_to_error::deserialize(value).map_err(|e| {
        let what = fr_error(e.inner());
        let field = e.path().to_string();
        match (at.is_empty(), field.as_str()) {
            (true, ".") => what,
            (true, _) => format!("{field} : {what}"),
            (false, ".") => format!("{at} : {what}"),
            (false, _) => format!("{at}.{field} : {what}"),
        }
    })
}

/// The list `key` of the arguments, item by item, so an error says which one.
fn parse_items<T: serde::de::DeserializeOwned>(args: &mut Value, key: &str) -> Result<Vec<T>, String> {
    let Some(raw) = args.as_object_mut().and_then(|m| m.remove(key)) else { return Ok(vec![]) };
    let Value::Array(items) = raw else { return Err(format!("`{key}` doit être une liste.")) };
    items.into_iter().enumerate().map(|(i, item)| read_as::<T>(item, &format!("{key}[{i}]"))).collect()
}

fn parse_request(mut args: Value) -> Result<ImportRequest, String> {
    drop_nulls(&mut args);
    let operations: Vec<ImportOp> = parse_items(&mut args, "operations")?;
    let closing_lines: Vec<ClosingLine> = parse_items(&mut args, "closing_lines")?;
    let mut req: ImportRequest = read_as(
        match args {
            Value::Object(mut m) => {
                m.insert("operations".into(), json!([]));
                Value::Object(m)
            }
            other => other,
        },
        "",
    )
    .map_err(|e| format!("Arguments invalides : {e}"))?;
    req.operations = operations;
    req.closing_lines = closing_lines;
    Ok(req)
}

/// Position id → ISIN: the one the ticker carries, else asked to Euronext
/// (network), all in parallel. A line whose ISIN is unknown is left out.
async fn resolve_isins(positions: &[Position]) -> HashMap<String, String> {
    let mut found = HashMap::new();
    let mut tasks = tokio::task::JoinSet::new();
    for p in positions {
        if let Some(isin) = crate::isin::isin_in_ticker(&p.ticker) {
            found.insert(p.id.clone(), isin);
        } else {
            let (id, ticker) = (p.id.clone(), p.ticker.clone());
            tasks.spawn(async move { (id, crate::isin::isin_of(&ticker).await) });
        }
    }
    while let Some(done) = tasks.join_next().await {
        if let Ok((id, Some(isin))) = done {
            found.insert(id, isin);
        }
    }
    found
}

/// `2026-11-03` -> `le 03/11/2026`; none -> `aucune`.
fn fr_date(iso: Option<&str>) -> String {
    match iso.and_then(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()) {
        Some(d) => format!("le {}", d.format("%d/%m/%Y")),
        None => "aucune".to_string(),
    }
}

fn today() -> chrono::NaiveDate {
    chrono::Local::now().date_naive()
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

async fn list_accounts(ctx: &AppCtx, profile: &str) -> Value {
    let data = match ctx.store.load_data(profile) {
        Ok(d) => d,
        Err(e) => return storage_refusal(&e),
    };
    let isins = resolve_isins(&data.positions).await;
    let accounts: Vec<Value> = data
        .accounts
        .iter()
        .map(|a| {
            let last_point = data
                .entries
                .iter()
                .filter(|e| e.account_id == a.id && e.operation_id.is_none())
                .map(|e| e.date)
                .max();
            let lines: Vec<Value> = data
                .positions
                .iter()
                .filter(|p| p.account_id == a.id)
                .map(|p| {
                    json!({
                        "position_id": p.id, "ticker": p.ticker, "label": p.label,
                        "isin": isins.get(&p.id), "shares": p.shares,
                    })
                })
                .collect();
            json!({
                "id": a.id, "label": a.label, "envelope": a.envelope_type,
                "cash": latest_balance(&data, a), "last_point": last_point, "lines": lines,
            })
        })
        .collect();
    let mut text = format!("{} compte(s) du profil {profile} :", accounts.len());
    for a in &accounts {
        text.push_str(&format!(
            "\n- {} (id {}, {}) : espèces {}, dernière saisie {}",
            a["label"].as_str().unwrap_or_default(),
            a["id"].as_str().unwrap_or_default(),
            a["envelope"].as_str().unwrap_or_default(),
            imports::fmt_eur(a["cash"].as_f64().unwrap_or_default()),
            fr_date(a["last_point"].as_str()),
        ));
        for l in a["lines"].as_array().into_iter().flatten() {
            text.push_str(&format!(
                "\n    · {} (position_id {}, {}, ISIN {}) : {} parts aujourd'hui",
                l["label"].as_str().unwrap_or_default(),
                l["position_id"].as_str().unwrap_or_default(),
                l["ticker"].as_str().unwrap_or_default(),
                l["isin"].as_str().unwrap_or("?"),
                l["shares"].as_f64().unwrap_or_default(),
            ));
        }
    }
    tool_result(text, json!({ "profile": profile, "accounts": accounts }), false)
}

/// ISINs of the lines of the request's account (the only ones a statement can name).
async fn account_isins(ctx: &AppCtx, profile: &str, account: &str) -> HashMap<String, String> {
    match ctx.store.load_data(profile) {
        Ok(data) => {
            let lines: Vec<Position> = data.positions.into_iter().filter(|p| p.account_id == account).collect();
            resolve_isins(&lines).await
        }
        Err(_) => HashMap::new(),
    }
}

async fn check(ctx: &AppCtx, profile: &str, req: ImportRequest) -> Value {
    let isins = account_isins(ctx, profile, &req.account).await;
    let prices = ctx.prices.load();
    let report = match imports::check_import(&*ctx.store, profile, &req, &isins, &prices, today()) {
        Ok(r) => r,
        Err(e) => return storage_refusal(&e),
    };
    let candidates = new_line_candidates(&report, &req).await;
    let text = check_text(&report, &candidates);
    let mut structured = serde_json::to_value(&report).unwrap_or(Value::Null);
    if !candidates.is_empty() {
        let by_index: serde_json::Map<String, Value> = candidates
            .iter()
            .map(|(i, list)| {
                let items: Vec<Value> =
                    list.iter().map(|c| json!({ "ticker": c.symbol, "name": c.name, "exchange": c.exchange })).collect();
                (i.to_string(), Value::Array(items))
            })
            .collect();
        structured["candidates"] = Value::Object(by_index);
    }
    tool_result(text, structured, !report.errors.is_empty())
}

/// What the check says: the summary first (shown to the user as is), then
/// what to fix and what to look at.
fn check_text(report: &CheckReport, candidates: &HashMap<usize, Vec<SearchResult>>) -> String {
    let mut text = report.summary.clone();
    if !report.errors.is_empty() {
        text.push_str("\n\nErreurs à corriger, puis rappelle check_import :");
        for e in &report.errors {
            text.push_str(&format!("\n- {}", issue_line(e.index, &e.message)));
            if let Some(list) = e.index.and_then(|i| candidates.get(&i)) {
                let names: Vec<String> = list.iter().map(|c| format!("{} ({}, {})", c.symbol, c.name, c.exchange)).collect();
                text.push_str(&format!("\n  Candidats : {}. Reprends le bon dans `ticker`.", names.join(" ; ")));
            }
        }
    }
    if !report.warnings.is_empty() {
        text.push_str("\n\nÀ signaler à l'utilisateur :");
        for w in &report.warnings {
            text.push_str(&format!("\n- {}", issue_line(w.index, &w.message)));
        }
    }
    if report.errors.is_empty() {
        text.push_str("\n\nMontre ce résumé tel quel à l'utilisateur et attends son go avant save_import.");
    }
    text
}

fn issue_line(index: Option<usize>, message: &str) -> String {
    match index {
        Some(i) => format!("operations[{i}] : {message}"),
        None => message.to_string(),
    }
}

/// For a new line the statement names by ISIN only: up to 3 tickers to pick
/// from, by operation index. Network, so best effort: one search per ISIN, all
/// in parallel, 15 s in all; no answer, no candidates.
async fn new_line_candidates(report: &CheckReport, req: &ImportRequest) -> HashMap<usize, Vec<SearchResult>> {
    let mut wanted: Vec<(usize, String)> = Vec::new();
    for e in &report.errors {
        let Some(i) = e.index else { continue };
        let Some(isin) = req.operations.get(i).and_then(|o| o.isin.as_deref()) else { continue };
        if e.message.contains(imports::NEEDS_TICKER) {
            wanted.push((i, isin.to_string()));
        }
    }
    let mut isins: Vec<&String> = wanted.iter().map(|w| &w.1).collect();
    isins.sort();
    isins.dedup();
    let mut tasks = tokio::task::JoinSet::new();
    for isin in isins {
        let isin = isin.clone();
        tasks.spawn(async move {
            let found = crate::quotes::search_ticker(&isin).await;
            (isin, found)
        });
    }
    let mut found: HashMap<String, Vec<SearchResult>> = HashMap::new();
    let _ = tokio::time::timeout(Duration::from_secs(15), async {
        while let Some(done) = tasks.join_next().await {
            if let Ok((isin, list)) = done {
                found.insert(isin, list.into_iter().take(3).collect());
            }
        }
    })
    .await;
    tasks.abort_all();
    wanted
        .into_iter()
        .filter_map(|(i, isin)| found.get(&isin).filter(|l| !l.is_empty()).map(|l| (i, l.clone())))
        .collect()
}

async fn save(ctx: &AppCtx, profile: &str, req: ImportRequest) -> Value {
    let isins = account_isins(ctx, profile, &req.account).await;
    let prices = ctx.prices.load();
    let saved = match imports::save_import(&*ctx.store, profile, &req, &isins, &prices, today()) {
        Ok(s) => s,
        Err(e @ (StorageError::Invalid(_) | StorageError::Conflict(_) | StorageError::NotFound(_))) => {
            return tool_refusal(format!("Import refusé, rien n'est écrit : {e}\nAppelle check_import pour la liste complète."));
        }
        Err(e) => return storage_refusal(&e),
    };
    let status = match (&saved.import_id, saved.already) {
        (Some(id), true) => format!("Déjà enregistré (import {id}) : rien n'est écrit en double."),
        (Some(id), false) => format!("Enregistré (import {id})."),
        (None, _) if saved.report.all_right() => "Rien à écrire : tout est déjà juste.".to_string(),
        (None, _) => "Rien à écrire.".to_string(),
    };
    let text = format!("{}\n\n{status}", saved.report.summary);
    tool_result(text, serde_json::to_value(&saved).unwrap_or(Value::Null), false)
}

fn undo(ctx: &AppCtx, profile: &str, args: &Value) -> Value {
    let Some(id) = args.get("import_id").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
        return tool_refusal("`import_id` manquant : prends-le dans list_imports.");
    };
    match imports::undo_import(&*ctx.store, profile, id) {
        Ok(record) => {
            let text = format!("Import annulé : {}", first_line(&record.summary));
            tool_result(text, json!({ "import": record }), false)
        }
        Err(e) => storage_refusal(&e),
    }
}

fn list(ctx: &AppCtx, profile: &str) -> Value {
    let records = match imports::list_imports(&*ctx.store, profile) {
        Ok(r) => r,
        Err(e) => return storage_refusal(&e),
    };
    let mut text = format!("{} import(s) du profil {profile}", records.len());
    for r in &records {
        text.push_str(&format!("\n- {}", record_line(r)));
    }
    tool_result(text, json!({ "profile": profile, "imports": records }), false)
}

fn record_line(r: &ImportRecord) -> String {
    let undone = if r.undone_at.is_some() { " [annulé]" } else { "" };
    format!(
        "{} · {} · {} → {} · {}{undone}",
        r.id, r.source, r.period_from, r.period_to, first_line(&r.summary)
    )
}

fn first_line(s: &str) -> &str {
    s.lines().next().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::price_history::PriceCache;
    use crate::storage::model::{epoch, Account, AppData, EnvelopeType, Entry, Position, Profile, SharesAt};
    use crate::storage::{ops, JsonStore, Store};
    use crate::testutil::TempDir;
    use crate::web_server::build_router;
    use axum::body::Body;
    use axum::http::Request;
    use axum::Router;
    use serde_json::{json, Value};
    use std::sync::Arc;
    use tower::ServiceExt;

    const TICKER: &str = "IE000BI8OT95.SG";
    const ISIN: &str = "IE000BI8OT95";

    struct Fixture {
        _dir: TempDir,
        ctx: AppCtx,
    }

    fn d(m: u32, day: u32) -> chrono::NaiveDate {
        chrono::NaiveDate::from_ymd_opt(2026, m, day).unwrap()
    }

    /// Two profiles (regis, eva), each with a PEA of 10 shares and 500 EUR typed on 31/01.
    fn fixture(tag: &str) -> Fixture {
        let dir = TempDir::new(tag);
        let data = dir.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let store: Arc<dyn Store> = Arc::new(JsonStore::new(&data));
        for id in ["regis", "eva"] {
            ops::add_profile(&*store, Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }).unwrap();
            let pea = Account {
                id: "pea".into(), label: "PEA".into(), initial_balance: 0.0, target: 0.0, color: "#7c6fd8".into(),
                target_history: Default::default(), total_deposits: Some(500.0), envelope_type: EnvelopeType::Pea,
                opening_date: None, needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
                modified_at: epoch(), abroad: false, for_projects: None,
            };
            let line = Position {
                id: "line".into(), account_id: "pea".into(), ticker: TICKER.into(), label: "Amundi MSCI World".into(),
                shares: 10.0, avg_cost: 400.0, shares_history: vec![SharesAt { date: d(1, 15), shares: 10.0 }],
                asset_class: None, modified_at: epoch(),
            };
            let entry = Entry {
                id: "e0".into(), account_id: "pea".into(), date: d(1, 31), contribution: 0.0, balance: 500.0,
                deductible: false, modified_at: epoch(), operation_id: None,
            };
            let app = AppData { accounts: vec![pea], entries: vec![entry], positions: vec![line], ..AppData::empty() };
            ops::replace_data(&*store, id, app).unwrap();
        }
        let ctx = AppCtx::new(store, PriceCache::in_dir(&dir.path().join("cache")));
        Fixture { _dir: dir, ctx }
    }

    impl Fixture {
        fn router(&self) -> Router {
            build_router("owner-token".into(), self.ctx.clone(), None)
        }
        fn agent_for(&self, profile: &str) -> String {
            ops::add_share(
                &*self.ctx.store, "Agent".into(), None,
                crate::storage::ShareTarget::Profile(profile.into()), crate::storage::ShareKind::Agent,
            ).unwrap().token
        }
    }

    fn post(token: &str, body: &str) -> Request<Body> {
        Request::builder().method("POST").uri("/mcp")
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json")
            .body(Body::from(body.to_string())).unwrap()
    }

    async fn rpc_raw(router: &Router, token: &str, body: Value) -> (StatusCode, String) {
        let resp = router.clone().oneshot(post(token, &body.to_string())).await.unwrap();
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    async fn rpc(router: &Router, token: &str, body: Value) -> Value {
        let (status, text) = rpc_raw(router, token, body).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    async fn call(router: &Router, token: &str, tool: &str, args: Value) -> Value {
        let v = rpc(router, token, json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":tool,"arguments":args}})).await;
        assert!(v.get("error").is_none(), "business refusals are tool results: {v}");
        v["result"].clone()
    }

    fn statement() -> Value {
        json!({
            "account": "pea", "source": "Relevé novembre", "period_from": "2026-11-01", "period_to": "2026-11-30",
            "operations": [{"date": "2026-11-05", "kind": "deposit", "amount": 100.0}],
            "closing_cash": 600.0,
            "closing_lines": [{"isin": ISIN, "shares": 10.0}]
        })
    }

    #[tokio::test]
    async fn initialize_negotiates_version() {
        let f = fixture("mcp-init");
        let router = f.router();
        for (asked, expected) in [("2025-06-18", "2025-06-18"), ("2025-11-25", "2025-11-25"), ("1999-01-01", "2025-06-18")] {
            let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":asked,"capabilities":{},"clientInfo":{"name":"t","version":"1"}}})).await;
            assert_eq!(v["result"]["protocolVersion"], expected);
            assert_eq!(v["result"]["serverInfo"]["name"], "scrat");
            assert!(v["result"]["capabilities"]["tools"].is_object());
            assert!(v["result"]["capabilities"]["prompts"].is_object());
            assert!(v["result"]["instructions"].as_str().unwrap().contains("check_import"));
        }
    }

    #[tokio::test]
    async fn notification_returns_202() {
        let f = fixture("mcp-notif");
        let (status, body) = rpc_raw(&f.router(), "owner-token", json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn protocol_errors() {
        let f = fixture("mcp-proto");
        let router = f.router();
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":3,"method":"nope"})).await;
        assert_eq!(v["error"]["code"], -32601);
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":4,"method":"ping"})).await;
        assert_eq!(v["result"], json!({}));
        let resp = router.clone().oneshot(post("owner-token", "{not json")).await.unwrap();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let v: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["error"]["code"], -32700);
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"arguments":{}}})).await;
        assert_eq!(v["error"]["code"], -32602);
    }

    #[tokio::test]
    async fn tools_list_has_five_tools_with_hints() {
        let f = fixture("mcp-tools");
        let v = rpc(&f.router(), "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"tools/list"})).await;
        let tools = v["result"]["tools"].as_array().unwrap();
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["list_accounts", "check_import", "save_import", "undo_import", "list_imports"]);
        let hint = |n: &str, k: &str| tools.iter().find(|t| t["name"] == n).unwrap()["annotations"][k].clone();
        assert_eq!(hint("list_accounts", "readOnlyHint"), true);
        assert_eq!(hint("check_import", "readOnlyHint"), true);
        assert_eq!(hint("list_imports", "readOnlyHint"), true);
        assert_eq!(hint("save_import", "readOnlyHint"), false);
        assert_eq!(hint("save_import", "destructiveHint"), false);
        assert_eq!(hint("save_import", "idempotentHint"), true);
        assert_eq!(hint("undo_import", "readOnlyHint"), false);
        assert_eq!(hint("undo_import", "destructiveHint"), true);
        for t in tools {
            let n = t["name"].as_str().unwrap();
            assert!(n.chars().all(|c| c.is_ascii_lowercase() || c == '_'), "{n}");
            assert!(!t["description"].as_str().unwrap().is_empty());
        }
    }

    /// Walks a schema: no combinators, every `type` a string, at most 2 levels of objects.
    fn walk(schema: &Value, objects: usize, path: &str) {
        let Some(map) = schema.as_object() else { return };
        for banned in ["oneOf", "anyOf", "allOf", "$ref", "not"] {
            assert!(!map.contains_key(banned), "{banned} at {path}");
        }
        let mut depth = objects;
        if let Some(t) = map.get("type") {
            let t = t.as_str().unwrap_or_else(|| panic!("type is not a string at {path}"));
            if t == "object" {
                depth += 1;
                assert!(depth <= 2, "more than 2 object levels at {path}");
            }
        }
        for (k, v) in map {
            match k.as_str() {
                "properties" => {
                    for (name, sub) in v.as_object().unwrap() {
                        walk(sub, depth, &format!("{path}.{name}"));
                    }
                }
                "items" => walk(v, depth, &format!("{path}[]")),
                _ => {}
            }
        }
    }

    #[tokio::test]
    async fn schemas_use_common_subset() {
        let f = fixture("mcp-schemas");
        let v = rpc(&f.router(), "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"tools/list"})).await;
        for t in v["result"]["tools"].as_array().unwrap() {
            assert_eq!(t["inputSchema"]["type"], "object");
            walk(&t["inputSchema"], 0, t["name"].as_str().unwrap());
        }
    }

    #[tokio::test]
    async fn prompts_list_has_two_prompts() {
        let f = fixture("mcp-prompts");
        let router = f.router();
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"prompts/list"})).await;
        let names: Vec<&str> = v["result"]["prompts"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["import-statement", "boursobank-pea"]);
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":2,"method":"prompts/get","params":{"name":"boursobank-pea"}})).await;
        let text = v["result"]["messages"][0]["content"]["text"].as_str().unwrap();
        assert!(text.contains("COUPONS ECHEANCE") && text.contains("closing_lines") && text.contains("Date opération"));
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":3,"method":"prompts/get","params":{"name":"nope"}})).await;
        assert!(v["error"].is_object());
    }

    #[tokio::test]
    async fn prompt_import_statement() {
        let f = fixture("mcp-prompt");
        let router = f.router();
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"prompts/list"})).await;
        assert_eq!(v["result"]["prompts"][0]["name"], "import-statement");
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":2,"method":"prompts/get","params":{"name":"import-statement"}})).await;
        let text = v["result"]["messages"][0]["content"]["text"].as_str().unwrap();
        assert!(text.contains("check_import") && text.contains("save_import"));
    }

    #[tokio::test]
    async fn list_accounts_gives_lines_with_isin() {
        let f = fixture("mcp-accounts");
        let r = call(&f.router(), "owner-token", "list_accounts", json!({"profile": "regis"})).await;
        assert_eq!(r["isError"], false);
        let acc = &r["structuredContent"]["accounts"][0];
        assert_eq!(acc["id"], "pea");
        assert_eq!(acc["envelope"], "pea");
        assert_eq!(acc["cash"], 500.0);
        assert_eq!(acc["last_point"], "2026-01-31");
        assert_eq!(acc["lines"][0]["position_id"], "line");
        assert_eq!(acc["lines"][0]["isin"], ISIN);
        assert_eq!(acc["lines"][0]["shares"], 10.0);
    }

    #[tokio::test]
    async fn check_import_returns_summary_and_writes_nothing() {
        let f = fixture("mcp-check");
        let mut args = statement();
        args["profile"] = json!("regis");
        let r = call(&f.router(), "owner-token", "check_import", args).await;
        assert_eq!(r["isError"], false, "{r}");
        let summary = r["structuredContent"]["summary"].as_str().unwrap();
        assert!(!summary.is_empty());
        assert!(r["content"][0]["text"].as_str().unwrap().starts_with(summary));
        let data = f.ctx.store.load_data("regis").unwrap();
        assert!(data.operations.is_empty() && data.imports.is_empty());
    }

    #[tokio::test]
    async fn save_import_writes_then_undo_and_list() {
        let f = fixture("mcp-save");
        let router = f.router();
        let mut args = statement();
        args["profile"] = json!("regis");
        let r = call(&router, "owner-token", "save_import", args).await;
        assert_eq!(r["isError"], false, "{r}");
        let id = r["structuredContent"]["import_id"].as_str().unwrap().to_string();
        let l = call(&router, "owner-token", "list_imports", json!({"profile": "regis"})).await;
        assert_eq!(l["structuredContent"]["imports"][0]["id"], id.as_str());
        let u = call(&router, "owner-token", "undo_import", json!({"profile": "regis", "import_id": id})).await;
        assert_eq!(u["isError"], false, "{u}");
        assert!(f.ctx.store.load_data("regis").unwrap().operations.is_empty());
    }

    #[tokio::test]
    async fn save_import_error_is_tool_error() {
        let f = fixture("mcp-save-err");
        let router = f.router();
        let mut args = statement();
        args["profile"] = json!("regis");
        args["account"] = json!("nope");
        let v = rpc(&router, "owner-token", json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"save_import","arguments":args}})).await;
        assert!(v.get("error").is_none());
        assert_eq!(v["result"]["isError"], true);
        assert!(!v["result"]["content"][0]["text"].as_str().unwrap().is_empty());
    }

    #[tokio::test]
    async fn profile_outside_perimeter_is_refused() {
        let f = fixture("mcp-perimeter");
        let router = f.router();
        let token = f.agent_for("eva");
        for tool in ["list_accounts", "list_imports"] {
            let r = call(&router, &token, tool, json!({"profile": "regis"})).await;
            assert_eq!(r["isError"], true);
            assert!(r["content"][0]["text"].as_str().unwrap().contains("Profil hors de ce jeton"));
        }
        let mut args = statement();
        args["profile"] = json!("regis");
        let r = call(&router, &token, "save_import", args).await;
        assert_eq!(r["isError"], true);
        assert!(f.ctx.store.load_data("regis").unwrap().imports.is_empty());
        // Profile omitted: the only one of the perimeter.
        let r = call(&router, &token, "list_accounts", json!({})).await;
        assert_eq!(r["isError"], false, "{r}");
        // The owner has several profiles: it must say which.
        let r = call(&router, "owner-token", "list_accounts", json!({})).await;
        assert_eq!(r["isError"], true);
    }

    #[tokio::test]
    async fn get_mcp_is_405() {
        let f = fixture("mcp-get");
        let req = Request::builder().method("GET").uri("/mcp").header("authorization", "Bearer owner-token").body(Body::empty()).unwrap();
        assert_eq!(f.router().oneshot(req).await.unwrap().status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[tokio::test]
    async fn read_token_cannot_post_mcp() {
        let f = fixture("mcp-read");
        let share = ops::add_share(
            &*f.ctx.store, "Lien".into(), None,
            crate::storage::ShareTarget::Profile("eva".into()), crate::storage::ShareKind::Read,
        ).unwrap();
        let resp = f.router().oneshot(post(&share.token, r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#)).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn agent_token_can_post_mcp() {
        let f = fixture("mcp-agent");
        let token = f.agent_for("eva");
        let v = rpc(&f.router(), &token, json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}})).await;
        assert_eq!(v["result"]["serverInfo"]["name"], "scrat");
    }

    #[tokio::test]
    async fn argument_errors_name_the_operation() {
        let f = fixture("mcp-args");
        let router = f.router();
        let mut args = statement();
        args["profile"] = json!("regis");
        args["operations"] = json!([
            {"date": "2026-11-05", "kind": "deposit", "amount": 100.0},
            {"date": "2026-11-06", "amount": 5.0}
        ]);
        let r = call(&router, "owner-token", "check_import", args).await;
        assert_eq!(r["isError"], true);
        assert_eq!(r["content"][0]["text"], "operations[1] : champ `kind` manquant");
        // A wrong value: its field, in French.
        let mut args = statement();
        args["profile"] = json!("regis");
        args["operations"][0]["amount"] = json!("cent");
        let r = call(&router, "owner-token", "check_import", args).await;
        assert_eq!(r["content"][0]["text"], "operations[0].amount : valeur invalide");
        let mut args = statement();
        args["profile"] = json!("regis");
        args["operations"][0]["kind"] = json!("versement");
        let r = call(&router, "owner-token", "check_import", args).await;
        assert_eq!(
            r["content"][0]["text"],
            "operations[0].kind : valeur invalide, attendu : `deposit`, `withdrawal`, `buy`, `sell`, `dividend`, `fee`"
        );
        let mut args = statement();
        args["profile"] = json!("regis");
        args["period_from"] = json!("hier");
        let r = call(&router, "owner-token", "check_import", args).await;
        assert_eq!(r["content"][0]["text"], "Arguments invalides : period_from : valeur invalide");
        // null for a left-out field is the same as absent.
        let mut args = statement();
        args["profile"] = json!("regis");
        args["opening_cash"] = Value::Null;
        args["operations"][0]["isin"] = Value::Null;
        let r = call(&router, "owner-token", "check_import", args).await;
        assert_eq!(r["isError"], false, "{r}");
    }

    #[tokio::test]
    async fn nothing_to_write_with_a_warning_is_not_all_right() {
        let f = fixture("mcp-nothing");
        let mut args = statement();
        args["profile"] = json!("regis");
        args["operations"] = json!([]);
        args.as_object_mut().unwrap().remove("closing_cash");
        args.as_object_mut().unwrap().remove("closing_lines");
        let r = call(&f.router(), "owner-token", "save_import", args).await;
        let text = r["content"][0]["text"].as_str().unwrap();
        assert!(text.ends_with("\n\nRien à écrire."), "{text}");
        assert!(!text.contains("tout est déjà juste"), "{text}");
    }

    #[tokio::test]
    async fn undo_of_another_profiles_import_is_refused() {
        let f = fixture("mcp-undo-other");
        let router = f.router();
        let mut args = statement();
        args["profile"] = json!("regis");
        let saved = call(&router, "owner-token", "save_import", args).await;
        let id = saved["structuredContent"]["import_id"].as_str().unwrap().to_string();
        let eva = f.agent_for("eva");
        let r = call(&router, &eva, "undo_import", json!({"import_id": id})).await;
        assert_eq!(r["isError"], true);
        let r = call(&router, &eva, "undo_import", json!({"profile": "regis", "import_id": id})).await;
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("Profil hors de ce jeton"));
        assert!(f.ctx.store.load_data("regis").unwrap().imports[0].undone_at.is_none());
    }

    #[tokio::test]
    async fn household_perimeter_must_name_its_profile() {
        let f = fixture("mcp-household");
        ops::add_profile(&*f.ctx.store, Profile { id: "bianca".into(), name: "bianca".into(), color: "#000".into(), birth_year: None }).unwrap();
        let decl = |p: &str| crate::storage::Declarant { profile_id: p.into(), taxable_income: 1.0, ceiling_mode: Default::default(), ceiling_amount: None, ..Default::default() };
        ops::set_household(&*f.ctx.store, crate::storage::Household {
            id: "f".into(), label: "Foyer".into(), parts: 2.0, declarants: vec![decl("eva"), decl("regis")],
            mutualize_ceilings: false, modified_at: chrono::Utc::now(), ..Default::default()
        }).unwrap();
        let token = ops::add_share(
            &*f.ctx.store, "Agent".into(), None,
            crate::storage::ShareTarget::Household("f".into()), crate::storage::ShareKind::Agent,
        ).unwrap().token;
        let router = f.router();
        let r = call(&router, &token, "list_accounts", json!({})).await;
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("Plusieurs profils"));
        let r = call(&router, &token, "list_accounts", json!({"profile": "bianca"})).await;
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("Profil hors de ce jeton"));
        let r = call(&router, &token, "list_accounts", json!({"profile": "eva"})).await;
        assert_eq!(r["isError"], false, "{r}");
    }

    #[tokio::test]
    async fn list_accounts_text_says_last_entry_and_shares_today() {
        let f = fixture("mcp-accounts-text");
        let r = call(&f.router(), "owner-token", "list_accounts", json!({"profile": "regis"})).await;
        let text = r["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("dernière saisie le 31/01/2026"), "{text}");
        assert!(text.contains("10 parts aujourd'hui"), "{text}");
    }
}
