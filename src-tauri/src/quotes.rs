use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use urlencoding::encode;
use yahoo_finance_api as yahoo;

#[derive(Debug, Clone, Serialize)]
pub struct QuoteData {
    pub price: f64,
    pub change_pct: f64,
    pub currency: String,
    pub updated_at: String,
}

/// Cache des cours : la map de cours + l'instant de dernier fetch par ticker
/// (pour la péremption / TTL — un cours en cache mais périmé est re-fetché).
#[derive(Default)]
pub struct CacheInner {
    pub quotes: HashMap<String, QuoteData>,
    pub fetched: HashMap<String, Instant>,
}
pub type QuoteCache = Arc<RwLock<CacheInner>>;

pub fn new_cache() -> QuoteCache {
    Arc::new(RwLock::new(CacheInner::default()))
}

/// Durée de validité d'un cours en cache. Au-delà, ensure_loaded le re-fetch.
const QUOTE_TTL: Duration = Duration::from_secs(60);

/// PUR/TESTABLE : répartit `tickers` en `(absents, périmés)` selon le TTL.
/// - **absents** (jamais fetchés) → à charger de façon SYNCHRONE (sinon rien à afficher) ;
/// - **périmés** (> ttl) → à re-fetcher EN ARRIÈRE-PLAN (stale-while-revalidate) ;
/// - **frais** (< ttl) → dans aucune des deux listes.
pub(crate) fn classify(
    fetched: &HashMap<String, Instant>,
    tickers: &[String],
    now: Instant,
    ttl: Duration,
) -> (Vec<String>, Vec<String>) {
    let mut missing = Vec::new();
    let mut stale = Vec::new();
    for t in tickers {
        match fetched.get(t) {
            None => missing.push(t.clone()),
            Some(&at) if now.duration_since(at) >= ttl => stale.push(t.clone()),
            _ => {}
        }
    }
    (missing, stale)
}

/// Thin listings (e.g. Stuttgart .SG tickers) return a chart response whose
/// `timestamp` array is absent, causing the yahoo_finance_api crate's
/// deserializer to fail before we can even call `last_quote()`.  This helper
/// fetches the raw JSON and extracts `regularMarketPrice`, `chartPreviousClose`,
/// and `currency` directly from the chart metadata object.
async fn fetch_quote_from_raw_meta(
    ticker: &str,
) -> Option<QuoteData> {
    let enc = encode(ticker);
    let url = format!(
        "https://query1.finance.yahoo.com/v8/finance/chart/{}?symbol={}&interval=1d&range=1d",
        enc, enc,
    );
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .ok()?;
    let json: serde_json::Value = client.get(&url).send().await.ok()?.json().await.ok()?;

    let meta = json.pointer("/chart/result/0/meta")?;
    let price = meta.get("regularMarketPrice")?.as_f64()?;
    let prev_close = meta
        .get("chartPreviousClose")
        .and_then(|v| v.as_f64())
        .unwrap_or(price);
    let currency = meta
        .get("currency")
        .and_then(|v| v.as_str())
        .unwrap_or("EUR")
        .to_string();

    let change_pct = if prev_close > 0.0 {
        ((price - prev_close) / prev_close) * 100.0
    } else {
        0.0
    };
    let updated_at = chrono::Utc::now().format("%H:%M:%S").to_string();
    Some(QuoteData { price, change_pct, currency, updated_at })
}

/// Fetch quotes for a list of tickers from Yahoo Finance.
pub async fn fetch_quotes(tickers: &[String]) -> HashMap<String, QuoteData> {
    let provider = match yahoo::YahooConnector::new() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Failed to create Yahoo connector: {}", e);
            return HashMap::new();
        }
    };
    let mut results = HashMap::new();
    let now = chrono::Utc::now().format("%H:%M:%S").to_string();

    for ticker in tickers {
        let mut last_err = None;
        for attempt in 0..3 {
            if attempt > 0 {
                tokio::time::sleep(tokio::time::Duration::from_millis(500 * attempt as u64)).await;
            }
            match provider.get_latest_quotes(ticker, "1d").await {
                Ok(response) => {
                    // Access meta directly (bypasses check_consistency so it works for thin
                    // listings like .SG tickers whose candle/timestamp array is empty).
                    let meta = response.chart.result.first().map(|r| &r.meta);

                    // Prefer the latest candle close; fall back to the chart's regular market
                    // price for thin listings (e.g. Stuttgart .SG) whose candle array is empty.
                    let close_opt = response.last_quote().ok().map(|q| q.close)
                        .or_else(|| meta.map(|m| m.regular_market_price));

                    if let Some(close) = close_opt {
                        let (prev_close, currency) = match meta {
                            Some(m) => (
                                m.previous_close.unwrap_or(close),
                                m.currency.clone().unwrap_or_else(|| "EUR".into()),
                            ),
                            None => (close, "EUR".into()),
                        };
                        let change_pct = if prev_close > 0.0 {
                            ((close - prev_close) / prev_close) * 100.0
                        } else {
                            0.0
                        };
                        results.insert(
                            ticker.clone(),
                            QuoteData { price: close, change_pct, currency, updated_at: now.clone() },
                        );
                    }
                    last_err = None;
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                }
            }
        }
        if last_err.is_some() {
            // The yahoo_finance_api crate's deserializer fails for thin listings
            // (e.g. Stuttgart .SG tickers) whose response omits the `timestamp`
            // array.  Fall back to parsing the chart metadata directly via a raw
            // HTTP request, which always carries `regularMarketPrice`.
            if let Some(data) = fetch_quote_from_raw_meta(ticker).await {
                eprintln!(
                    "Resolved {} via raw-meta fallback (price={}, currency={})",
                    ticker, data.price, data.currency
                );
                results.insert(ticker.clone(), data);
            } else {
                eprintln!(
                    "Failed to fetch quote for {} after 3 attempts + raw-meta fallback",
                    ticker
                );
            }
        }
    }
    results
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    pub symbol: String,
    pub name: String,
    pub exchange: String,
    pub quote_type: String,
}

/// Types de cotation Yahoo qu'on propose dans la recherche de position :
/// titres/fonds + crypto. On exclut les paires FX (CURRENCY) et les indices (INDEX).
fn is_searchable_quote_type(quote_type: &str) -> bool {
    matches!(quote_type, "EQUITY" | "ETF" | "MUTUALFUND" | "CRYPTOCURRENCY")
}

/// Search for tickers matching a query (name, ISIN, etc.)
pub async fn search_ticker(query: &str) -> Vec<SearchResult> {
    let provider = match yahoo::YahooConnector::new() {
        Ok(p) => p,
        Err(_) => return vec![],
    };
    match provider.search_ticker(query).await {
        Ok(result) => result
            .quotes
            .into_iter()
            .filter(|q| is_searchable_quote_type(&q.quote_type))
            .map(|q| SearchResult {
                symbol: q.symbol,
                name: if q.long_name.is_empty() { q.short_name } else { q.long_name },
                exchange: q.exchange,
                quote_type: q.quote_type,
            })
            .collect(),
        Err(_) => vec![],
    }
}

/// Fetch closing prices for a list of tickers at a specific date.
/// Looks back up to 5 days to handle weekends/holidays.
pub async fn fetch_historical_quotes(tickers: &[String], date: chrono::NaiveDate) -> HashMap<String, f64> {
    let provider = match yahoo::YahooConnector::new() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Failed to create Yahoo connector for historical quotes: {}", e);
            return HashMap::new();
        }
    };

    // Convert NaiveDate to time::OffsetDateTime range: [date-5days, date+1day]
    let end_date = date + chrono::Duration::days(1);
    let start_date = date - chrono::Duration::days(5);

    let to_offset_dt = |d: chrono::NaiveDate| -> time::OffsetDateTime {
        let midnight = d.and_hms_opt(0, 0, 0).unwrap();
        let ts = midnight.and_utc().timestamp();
        time::OffsetDateTime::from_unix_timestamp(ts).unwrap()
    };

    let start = to_offset_dt(start_date);
    let end = to_offset_dt(end_date);

    let mut results = HashMap::new();
    for ticker in tickers {
        match provider.get_quote_history(ticker, start, end).await {
            Ok(response) => {
                if let Ok(quotes) = response.quotes() {
                    // Take the last quote (closest to target date)
                    if let Some(q) = quotes.last() {
                        results.insert(ticker.clone(), q.close);
                    }
                }
            }
            Err(e) => {
                eprintln!("Failed to fetch historical quote for {}: {}", ticker, e);
            }
        }
    }
    results
}

/// Fetch daily closes + dividend events for one ticker over [from, to] inclusive.
/// Returns None on network/provider failure (caller degrades gracefully).
pub async fn fetch_daily_history(
    ticker: &str,
    from: chrono::NaiveDate,
    to: chrono::NaiveDate,
) -> Option<(std::collections::BTreeMap<chrono::NaiveDate, f64>, Vec<crate::price_history::DividendEvent>)> {
    let provider = yahoo::YahooConnector::new().ok()?;
    let to_offset_dt = |d: chrono::NaiveDate| -> time::OffsetDateTime {
        let ts = d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
        time::OffsetDateTime::from_unix_timestamp(ts).unwrap()
    };
    let start = to_offset_dt(from);
    let end = to_offset_dt(to + chrono::Duration::days(1));

    let response = match provider.get_quote_history(ticker, start, end).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to fetch daily history for {}: {}", ticker, e);
            return None;
        }
    };

    let mut prices = std::collections::BTreeMap::new();
    if let Ok(quotes) = response.quotes() {
        for q in quotes {
            if q.timestamp == 0 {
                continue;
            }
            if let Some(dt) = chrono::DateTime::<chrono::Utc>::from_timestamp(q.timestamp as i64, 0) {
                prices.insert(dt.date_naive(), q.close);
            }
        }
    }
    let dividends = response
        .dividends()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|d| {
            let date = chrono::DateTime::<chrono::Utc>::from_timestamp(d.date as i64, 0)?.date_naive();
            Some(crate::price_history::DividendEvent { date, amount: d.amount })
        })
        .collect();
    Some((prices, dividends))
}

/// Charge/rafraîchit les cours demandés en **stale-while-revalidate** :
/// - **absents** → fetch SYNCHRONE (on attend : il n'y a rien à afficher sinon) ;
/// - **périmés** → re-fetch EN ARRIÈRE-PLAN : on rend la main tout de suite avec le
///   cache existant (réponse instantanée), la mise à jour arrive au prochain affichage.
///
/// Pour les périmés on tamponne `fetched` à *maintenant* AVANT de spawn, afin que des
/// reloads rapprochés ne lancent pas N fetchs concurrents sur les mêmes tickers ; si le
/// fetch de fond échoue, le ticker repassera « périmé » après le TTL (auto-retry) et la
/// boucle de fond (`start_refresh_loop`, 60 s) reste le filet de sécurité.
pub async fn ensure_loaded(cache: &QuoteCache, tickers: &[String]) {
    if tickers.is_empty() {
        return;
    }
    let (missing, stale) = {
        let c = cache.read().await;
        classify(&c.fetched, tickers, Instant::now(), QUOTE_TTL)
    };

    // Absents : on attend (1er affichage).
    if !missing.is_empty() {
        let fresh = fetch_quotes(&missing).await;
        let now = Instant::now();
        let mut c = cache.write().await;
        for (k, v) in fresh {
            c.quotes.insert(k.clone(), v);
            c.fetched.insert(k, now);
        }
    }

    // Périmés : revalidation en arrière-plan, sans bloquer la réponse.
    if !stale.is_empty() {
        {
            // Anti-doublon : on marque les périmés « en cours » dès maintenant.
            let now = Instant::now();
            let mut c = cache.write().await;
            for t in &stale {
                c.fetched.insert(t.clone(), now);
            }
        }
        let cache = Arc::clone(cache);
        tokio::spawn(async move {
            let fresh = fetch_quotes(&stale).await;
            let now = Instant::now();
            let mut c = cache.write().await;
            for (k, v) in fresh {
                c.quotes.insert(k.clone(), v);
                c.fetched.insert(k, now);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_splits_missing_from_stale() {
        use std::time::{Duration, Instant};
        let now = Instant::now();
        let mut fetched = HashMap::new();
        fetched.insert("FRESH.PA".to_string(), now - Duration::from_secs(10));
        fetched.insert("OLD.PA".to_string(), now - Duration::from_secs(120));
        let tickers = vec!["FRESH.PA".to_string(), "OLD.PA".to_string(), "NEW.PA".to_string()];
        let (missing, stale) = classify(&fetched, &tickers, now, Duration::from_secs(60));
        // Absent → missing (fetch synchrone, sinon rien à afficher).
        assert_eq!(missing, vec!["NEW.PA".to_string()]);
        // Périmé → stale (re-fetch en arrière-plan, on rend le cache tout de suite).
        assert_eq!(stale, vec!["OLD.PA".to_string()]);
        // Frais → dans aucune liste.
        assert!(!missing.contains(&"FRESH.PA".to_string()));
        assert!(!stale.contains(&"FRESH.PA".to_string()));
    }

    #[test]
    fn searchable_quote_types_include_crypto_but_not_fx_or_index() {
        assert!(is_searchable_quote_type("EQUITY"));
        assert!(is_searchable_quote_type("ETF"));
        assert!(is_searchable_quote_type("MUTUALFUND"));
        assert!(is_searchable_quote_type("CRYPTOCURRENCY")); // débloqué
        assert!(!is_searchable_quote_type("CURRENCY"));      // paires FX exclues
        assert!(!is_searchable_quote_type("INDEX"));         // indices exclus
    }
}

/// Tickers held by the listed profiles, in first-seen order (profile order,
/// then position order), each once.
pub fn listed_tickers(store: &dyn crate::storage::Store) -> Vec<String> {
    let profiles = match store.profiles() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Failed to load profiles for quote refresh: {}", e);
            return Vec::new();
        }
    };
    let mut tickers = Vec::new();
    for profile in &profiles {
        if let Ok(data) = store.load_data(&profile.id) {
            // Lignes détenues, puis titres suivis et sous alerte (Marchés).
            let followed = data.watchlist.iter().map(|w| &w.ticker).chain(data.price_alerts.iter().map(|a| &a.ticker));
            for t in data.positions.iter().map(|p| &p.ticker).chain(followed) {
                if !tickers.contains(t) {
                    tickers.push(t.clone());
                }
            }
        }
    }
    tickers
}

/// Start background task that refreshes the listed profiles' quotes every 60 seconds.
pub fn start_refresh_loop(cache: QuoteCache, store: Arc<dyn crate::storage::Store>) {
    tokio::spawn(async move {
        loop {
            let tickers = listed_tickers(&*store);
            if !tickers.is_empty() {
                let fresh = fetch_quotes(&tickers).await;
                let now = Instant::now();
                let mut c = cache.write().await;
                for (k, v) in fresh {
                    c.quotes.insert(k.clone(), v);
                    c.fetched.insert(k, now);
                }
            }
            tokio::time::sleep(tokio::time::Duration::from_secs(60)).await;
        }
    });
}
