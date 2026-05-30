# Portfolio Temps Réel — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Allow users to track stock/ETF positions per account with real-time price updates from Yahoo Finance, showing live portfolio valuation and unrealized gains.

**Architecture:** New `Position` model stored in `data.json` per profile. New `quotes` module in Rust handles Yahoo Finance API calls (search + quotes) using `yahoo_finance_api` crate. A background Tokio task refreshes prices every 60s into a shared in-memory cache (`Arc<RwLock<HashMap>>`). Frontend gets portfolio data via existing `get_all_data` augmented with quote info. New `PositionForm` component with ticker autocompletion via Yahoo search endpoint.

**Tech Stack:** `yahoo_finance_api` crate (async, tokio-based), `reqwest` (already a transitive dep), React 19

---

## Task 1: Add `yahoo_finance_api` dependency

**Files:**
- Modify: `src-tauri/Cargo.toml`

**Step 1: Add dependency**

Add to `[dependencies]` in Cargo.toml:

```toml
yahoo_finance_api = { version = "2", features = ["tokio-connector"] }
reqwest = { version = "0.12", features = ["json"] }
```

`reqwest` is needed for the search endpoint (yahoo_finance_api doesn't cover search).

**Step 2: Verify it compiles**

Run: `cargo check --manifest-path src-tauri/Cargo.toml`
Expected: compiles (may take a while to download deps)

**Step 3: Commit**

```
feat: add yahoo_finance_api and reqwest dependencies
```

---

## Task 2: Position data model + CRUD (backend)

**Files:**
- Modify: `src-tauri/src/storage.rs`

**Step 1: Add Position struct**

After `PropertyUpdate` struct:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Position {
    pub id: String,
    pub account_id: String,
    pub ticker: String,
    pub label: String,
    pub shares: f64,
    pub avg_cost: f64,
}
```

**Step 2: Add `positions` field to AppData**

```rust
#[serde(default)]
pub positions: Vec<Position>,
```

**Step 3: Add CRUD functions**

```rust
pub fn add_position(profile: &str, account_id: String, ticker: String, label: String, shares: f64, avg_cost: f64) -> Position {
    let mut data = load_data(profile);
    let position = Position {
        id: Uuid::new_v4().to_string(),
        account_id,
        ticker,
        label,
        shares,
        avg_cost,
    };
    data.positions.push(position.clone());
    save_data(profile, &data);
    position
}

pub fn delete_position(profile: &str, position_id: &str) -> bool {
    let mut data = load_data(profile);
    let len_before = data.positions.len();
    data.positions.retain(|p| p.id != position_id);
    let deleted = data.positions.len() < len_before;
    if deleted {
        save_data(profile, &data);
    }
    deleted
}
```

**Step 4: Add test**

```rust
#[test]
fn test_position_serde() {
    let pos = Position {
        id: "pos-1".into(),
        account_id: "pea".into(),
        ticker: "CW8.PA".into(),
        label: "Amundi MSCI World".into(),
        shares: 12.0,
        avg_cost: 450.0,
    };
    let json = serde_json::to_string(&pos).unwrap();
    let parsed: Position = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.ticker, "CW8.PA");
    assert_eq!(parsed.shares, 12.0);
}

#[test]
fn test_backward_compat_no_positions() {
    let old_json = r#"{
        "accounts": [],
        "entries": [],
        "objective_deadline": "2026-12-31"
    }"#;
    let parsed: AppData = serde_json::from_str(old_json).unwrap();
    assert!(parsed.positions.is_empty());
}
```

**Step 5: Run tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All pass

**Step 6: Commit**

```
feat: add Position model with CRUD operations
```

---

## Task 3: Quotes module (Yahoo Finance fetch + cache)

**Files:**
- Create: `src-tauri/src/quotes.rs`
- Modify: `src-tauri/src/lib.rs` (declare module + start background task)

**Step 1: Create `src-tauri/src/quotes.rs`**

```rust
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use yahoo_finance_api as yahoo;

#[derive(Debug, Clone, Serialize)]
pub struct QuoteData {
    pub price: f64,
    pub change_pct: f64,
    pub currency: String,
    pub updated_at: String,
}

pub type QuoteCache = Arc<RwLock<HashMap<String, QuoteData>>>;

pub fn new_cache() -> QuoteCache {
    Arc::new(RwLock::new(HashMap::new()))
}

/// Fetch quotes for a list of tickers from Yahoo Finance.
/// Uses the v8 chart endpoint per ticker (yahoo_finance_api crate).
pub async fn fetch_quotes(tickers: &[String]) -> HashMap<String, QuoteData> {
    let provider = yahoo::YahooConnector::new().unwrap();
    let mut results = HashMap::new();
    let now = chrono::Utc::now().format("%H:%M:%S").to_string();

    for ticker in tickers {
        match provider.get_latest_quotes(ticker, "1d").await {
            Ok(response) => {
                if let Ok(quote) = response.last_quote() {
                    let close = quote.close;
                    let prev_close = response
                        .metadata()
                        .map(|m| m.previous_close)
                        .unwrap_or(Some(close))
                        .unwrap_or(close);
                    let change_pct = if prev_close > 0.0 {
                        ((close - prev_close) / prev_close) * 100.0
                    } else {
                        0.0
                    };
                    let currency = response
                        .metadata()
                        .and_then(|m| m.currency.clone())
                        .unwrap_or_else(|| "EUR".into());
                    results.insert(
                        ticker.clone(),
                        QuoteData { price: close, change_pct, currency, updated_at: now.clone() },
                    );
                }
            }
            Err(e) => {
                eprintln!("Failed to fetch quote for {}: {}", ticker, e);
            }
        }
    }
    results
}

/// Search for tickers matching a query (name, ISIN, etc.)
pub async fn search_ticker(query: &str) -> Vec<SearchResult> {
    let url = format!(
        "https://query2.finance.yahoo.com/v1/finance/search?q={}&quotesCount=8&newsCount=0",
        urlencoding::encode(query)
    );
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await;

    match resp {
        Ok(r) => {
            if let Ok(data) = r.json::<SearchResponse>().await {
                data.quotes
                    .into_iter()
                    .filter(|q| q.quote_type == "EQUITY" || q.quote_type == "ETF" || q.quote_type == "MUTUALFUND")
                    .map(|q| SearchResult {
                        symbol: q.symbol,
                        name: q.long_name.or(q.short_name).unwrap_or_default(),
                        exchange: q.exchange.unwrap_or_default(),
                        quote_type: q.quote_type,
                    })
                    .collect()
            } else {
                vec![]
            }
        }
        Err(_) => vec![],
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    pub symbol: String,
    pub name: String,
    pub exchange: String,
    pub quote_type: String,
}

#[derive(Debug, serde::Deserialize)]
struct SearchResponse {
    #[serde(default)]
    quotes: Vec<SearchQuote>,
}

#[derive(Debug, serde::Deserialize)]
struct SearchQuote {
    symbol: String,
    #[serde(rename = "longname")]
    long_name: Option<String>,
    #[serde(rename = "shortname")]
    short_name: Option<String>,
    exchange: Option<String>,
    #[serde(rename = "quoteType")]
    quote_type: String,
}

/// Start background task that refreshes quotes every 60 seconds.
pub fn start_refresh_loop(cache: QuoteCache, get_tickers: impl Fn() -> Vec<String> + Send + 'static) {
    tokio::spawn(async move {
        loop {
            let tickers = get_tickers();
            if !tickers.is_empty() {
                let fresh = fetch_quotes(&tickers).await;
                let mut c = cache.write().await;
                for (k, v) in fresh {
                    c.insert(k, v);
                }
            }
            tokio::time::sleep(tokio::time::Duration::from_secs(60)).await;
        }
    });
}
```

**Step 2: Add `urlencoding` to Cargo.toml**

```toml
urlencoding = "2"
```

**Step 3: Declare module in `lib.rs`**

Add `pub mod quotes;` near other module declarations.

**Step 4: Verify it compiles**

Run: `cargo check --manifest-path src-tauri/Cargo.toml`

**Step 5: Commit**

```
feat: add quotes module with Yahoo Finance fetch, search, and cache
```

---

## Task 4: Tauri commands + web routes for positions and quotes

**Files:**
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/web_server.rs`

**Step 1: Add QuoteCache to AppState**

In `commands.rs`, update `AppState`:

```rust
pub struct AppState {
    pub current_profile: Mutex<String>,
    pub quote_cache: crate::quotes::QuoteCache,
}
```

**Step 2: Add PortfolioLine and Portfolio types**

```rust
#[derive(Debug, Clone, Serialize)]
pub struct PortfolioLine {
    pub position: storage::Position,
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
```

**Step 3: Add commands**

```rust
#[tauri::command]
pub fn add_position(state: State<'_, AppState>, account_id: String, ticker: String, label: String, shares: f64, avg_cost: f64) -> storage::Position {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::add_position(&profile, account_id, ticker, label, shares, avg_cost)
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
    Ok(build_portfolio(positions, &cache))
}

#[tauri::command]
pub async fn search_ticker(query: String) -> Vec<crate::quotes::SearchResult> {
    crate::quotes::search_ticker(&query).await
}

#[tauri::command]
pub async fn get_quotes(state: State<'_, AppState>) -> Result<std::collections::HashMap<String, crate::quotes::QuoteData>, String> {
    let cache = state.quote_cache.read().await;
    Ok(cache.clone())
}
```

Helper:

```rust
fn build_portfolio(positions: Vec<storage::Position>, cache: &std::collections::HashMap<String, crate::quotes::QuoteData>) -> Portfolio {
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
            total_value += cost; // fallback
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
```

**Step 4: Add positions to DashboardData**

```rust
pub struct DashboardData {
    // ... existing fields ...
    pub positions: Vec<storage::Position>,
}
```

And in `get_all_data`: `positions: data.positions.clone(),`

Wait — `positions` already exists in DashboardData but refers to Property positions. We need to rename to avoid collision. Actually, looking at the existing code:
- `data.properties` = real estate properties
- `data.positions` = new stock positions

These are different. DashboardData already has `properties: Vec<Property>`. We add `positions: Vec<Position>`.

**Step 5: Register commands in lib.rs**

Add to `generate_handler!`:
```
commands::add_position,
commands::delete_position,
commands::get_portfolio,
commands::search_ticker,
commands::get_quotes,
```

Update AppState initialization:
```rust
.manage(AppState {
    current_profile: Mutex::new("regis".into()),
    quote_cache: quotes::new_cache(),
})
```

Start the refresh loop in the web_server thread (since it already has a tokio runtime):
```rust
// In web_server::start(), after binding
let cache = quote_cache.clone();
quotes::start_refresh_loop(cache, || {
    // Collect all tickers across all profiles
    let config = storage::load_profiles();
    let mut tickers = Vec::new();
    for profile in &config.profiles {
        let data = storage::load_data(&profile.id);
        for pos in &data.positions {
            if !tickers.contains(&pos.ticker) {
                tickers.push(pos.ticker.clone());
            }
        }
    }
    tickers
});
```

**Step 6: Add web server routes**

Payloads:
```rust
#[derive(Deserialize)]
struct AddPositionPayload {
    account_id: String,
    ticker: String,
    label: String,
    shares: f64,
    avg_cost: f64,
}
```

Handlers for: `post_position`, `delete_position_handler`, `get_portfolio_handler`, `search_ticker_handler`, `get_quotes_handler`.

Routes:
```
.route("/api/position/{profile}", post(post_position))
.route("/api/position/{profile}/{id}", axum::routing::delete(delete_position_handler))
.route("/api/portfolio/{profile}/{account_id}", get(get_portfolio_handler))
.route("/api/search-ticker", get(search_ticker_handler))
.route("/api/quotes", get(get_quotes_handler))
```

The web server needs access to the QuoteCache. Pass it via Axum state:
```rust
let shared_cache = quotes::new_cache();
// start refresh loop with shared_cache.clone()
// pass shared_cache into router via .with_state() or Extension
```

**Step 7: Run tests + compile check**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

**Step 8: Commit**

```
feat: add position commands, portfolio calculation, and quote routes
```

---

## Task 5: Frontend types + API layer

**Files:**
- Modify: `src/types.ts`
- Modify: `src/web-api.ts`
- Modify: `src/web-main.tsx`

**Step 1: Add TypeScript types**

In `types.ts`:

```typescript
export interface Position {
  id: string;
  account_id: string;
  ticker: string;
  label: string;
  shares: number;
  avg_cost: number;
}

export interface PortfolioLine {
  position: Position;
  current_price: number | null;
  change_pct: number | null;
  market_value: number | null;
  unrealized_gain: number | null;
  unrealized_gain_pct: number | null;
}

export interface Portfolio {
  lines: PortfolioLine[];
  total_cost: number;
  total_value: number;
  total_gain: number;
  total_gain_pct: number;
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
  quote_type: string;
}
```

Add `positions: Position[]` to `DashboardData`.

**Step 2: Add web-api functions**

```typescript
export function addPosition(profile: string, accountId: string, ticker: string, label: string, shares: number, avgCost: number): Promise<Position> {
  return postJson(`/api/position/${profile}`, { account_id: accountId, ticker, label, shares, avg_cost: avgCost });
}

export function deletePosition(profile: string, positionId: string): Promise<boolean> {
  return fetch(`${API}/api/position/${profile}/${positionId}`, { method: "DELETE" }).then(r => r.json());
}

export function getPortfolio(profile: string, accountId: string): Promise<Portfolio> {
  return get(`/api/portfolio/${profile}/${accountId}`);
}

export function searchTicker(query: string): Promise<SearchResult[]> {
  return get(`/api/search-ticker?q=${encodeURIComponent(query)}`);
}
```

**Step 3: Add invoke mappings in `web-main.tsx`**

```typescript
case "add_position":
  return api.addPosition(_currentProfile, args!.accountId, args!.ticker, args!.label, args!.shares, args!.avgCost);
case "delete_position":
  return api.deletePosition(_currentProfile, args!.positionId);
case "get_portfolio":
  return api.getPortfolio(_currentProfile, args!.accountId);
case "search_ticker":
  return api.searchTicker(args!.query);
```

**Step 4: Commit**

```
feat: add frontend types and API layer for positions and portfolio
```

---

## Task 6: PositionForm component with ticker search

**Files:**
- Create: `src/components/PositionForm.tsx`
- Create: `src/components/PositionForm.css`
- Modify: `src/components/TabbedForm.tsx` (add tab)

**Step 1: Create PositionForm**

A form with:
1. Account selector (dropdown)
2. Ticker search field with debounced autocompletion (calls `search_ticker`)
3. Shares input (number)
4. PRU / avg cost input (number)
5. Submit button

The ticker field shows a dropdown of search results. Selecting a result fills in ticker + label.

**Step 2: Create CSS**

Style the autocomplete dropdown and results.

**Step 3: Add "Portefeuille" tab in TabbedForm**

Add a new tab value `"portfolio"` that renders `PositionForm`.

**Step 4: Commit**

```
feat: add PositionForm with ticker autocompletion
```

---

## Task 7: Portfolio display in AccountCard

**Files:**
- Modify: `src/components/AccountCard.tsx`
- Modify: `src/components/AccountCard.css`
- Modify: `src/App.tsx` (pass positions + portfolio data)

**Step 1: Fetch portfolio data**

In `App.tsx`, after loading data, fetch portfolio for accounts that have positions. Store in state as `Record<string, Portfolio>`.

Use a polling interval (60s) to refresh portfolio data:
```tsx
useEffect(() => {
  const interval = setInterval(async () => {
    // Refetch portfolios for accounts with positions
  }, 60000);
  return () => clearInterval(interval);
}, [accounts, positions]);
```

**Step 2: Display positions in AccountCard**

When an account has a portfolio, show below the sparkline:

```tsx
{portfolio && portfolio.lines.length > 0 && (
  <div className="portfolio-section">
    {portfolio.lines.map((line) => (
      <div key={line.position.id} className="portfolio-line">
        <span className="portfolio-ticker">{line.position.ticker}</span>
        <span className="portfolio-label">{line.position.label}</span>
        <span className="portfolio-value">{formatCurrency(line.market_value ?? 0, currency)}</span>
        <span className={`portfolio-gain ${(line.unrealized_gain ?? 0) >= 0 ? "" : "negative"}`}>
          {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{formatCurrency(line.unrealized_gain ?? 0, currency)}
          ({(line.unrealized_gain_pct ?? 0).toFixed(1)}%)
        </span>
      </div>
    ))}
    <div className="portfolio-total">
      PV: {portfolio.total_gain >= 0 ? "+" : ""}{formatCurrency(portfolio.total_gain, currency)}
      ({portfolio.total_gain_pct.toFixed(1)}%)
    </div>
  </div>
)}
```

**Step 3: Add CSS for portfolio lines**

Style the portfolio section: ticker in account color, value right-aligned, gain green/red.

**Step 4: Commit**

```
feat: display live portfolio in AccountCard
```

---

## Task 8: Integration + polish

**Step 1: Run full test suite**

```bash
cargo test --manifest-path src-tauri/Cargo.toml
npx tsc --noEmit
```

**Step 2: Build web version**

```bash
npm run build:web
```

**Step 3: Manual test checklist**

- [ ] Add a position (search "MSCI World", select CW8.PA, set shares + PRU)
- [ ] Portfolio appears in AccountCard with live price
- [ ] Price refreshes after 60s
- [ ] Delete a position
- [ ] App works without any positions (backward compat)
- [ ] Web server serves updated version

**Step 4: Commit**

```
feat: portfolio real-time tracking complete
```
