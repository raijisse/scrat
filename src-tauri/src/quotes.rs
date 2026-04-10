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
                    if let Ok(quote) = response.last_quote() {
                        let close = quote.close;
                        let (prev_close, currency) = match response.metadata() {
                            Ok(meta) => (
                                meta.previous_close.unwrap_or(close),
                                meta.currency.unwrap_or_else(|| "EUR".into()),
                            ),
                            Err(_) => (close, "EUR".into()),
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
        if let Some(e) = last_err {
            eprintln!("Failed to fetch quote for {} after 3 attempts: {}", ticker, e);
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
            .filter(|q| q.quote_type == "EQUITY" || q.quote_type == "ETF" || q.quote_type == "MUTUALFUND")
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

/// Fetch quotes into cache if the cache doesn't have them yet.
pub async fn ensure_loaded(cache: &QuoteCache, tickers: &[String]) {
    if tickers.is_empty() {
        return;
    }
    let needs_fetch = {
        let c = cache.read().await;
        tickers.iter().any(|t| !c.contains_key(t))
    };
    if needs_fetch {
        let fresh = fetch_quotes(tickers).await;
        let mut c = cache.write().await;
        for (k, v) in fresh {
            c.insert(k, v);
        }
    }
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
