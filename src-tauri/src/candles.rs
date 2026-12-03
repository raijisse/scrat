//! Chandeliers quotidiens d'un titre (Marchés, page d'un titre) : un an de
//! bougies ouverture / plus haut / plus bas / clôture, demandé à Yahoo et gardé
//! en mémoire, redemandé une fois par jour. Rien n'est écrit sur disque.

use chrono::{Duration, NaiveDate};
use serde::Serialize;
use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::{RwLock, Semaphore};
use yahoo_finance_api as yahoo;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Candle {
    pub date: NaiveDate,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CandleSeries {
    pub ticker: String,
    /// Devise de cotation donnée par Yahoo ; vide si inconnue.
    pub currency: String,
    pub candles: Vec<Candle>,
}

/// Séries en mémoire, échecs récents et nombre d'appels Yahoo simultanés.
pub struct CandleStore {
    /// Ticker → (jour du dernier appel réussi, série).
    series: RwLock<HashMap<String, (NaiveDate, CandleSeries)>>,
    /// Ticker → moment du dernier échec : pas de nouvel appel avant `RETRY_AFTER`.
    failed: RwLock<HashMap<String, Instant>>,
    gate: Semaphore,
}

pub type CandleCache = Arc<CandleStore>;

const RETRY_AFTER: std::time::Duration = std::time::Duration::from_secs(5 * 60);
const MAX_FETCHES: usize = 4;

pub fn new_cache() -> CandleCache {
    Arc::new(CandleStore { series: RwLock::new(HashMap::new()), failed: RwLock::new(HashMap::new()), gate: Semaphore::new(MAX_FETCHES) })
}

/// Bougies lisibles : horodatage connu, prix finis et positifs ; une par jour
/// (la dernière gagne), dans l'ordre des dates. Un plus haut ou un plus bas
/// absent prend l'ouverture et la clôture.
pub fn candles_from(rows: &[(i64, f64, f64, f64, f64)]) -> Vec<Candle> {
    let mut by_day: std::collections::BTreeMap<NaiveDate, Candle> = std::collections::BTreeMap::new();
    for &(ts, open, high, low, close) in rows {
        if ts == 0 || !(close.is_finite() && close > 0.0) {
            continue;
        }
        let Some(date) = chrono::DateTime::from_timestamp(ts, 0).map(|d| d.date_naive()) else { continue };
        let open = if open.is_finite() && open > 0.0 { open } else { close };
        let high = if high.is_finite() && high > 0.0 { high.max(open).max(close) } else { open.max(close) };
        let low = if low.is_finite() && low > 0.0 { low.min(open).min(close) } else { open.min(close) };
        by_day.insert(date, Candle { date, open, high, low, close });
    }
    by_day.into_values().collect()
}

async fn fetch(ticker: &str, today: NaiveDate) -> Option<CandleSeries> {
    let provider = yahoo::YahooConnector::new().ok()?;
    let at = |d: NaiveDate| {
        let ts = d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
        time::OffsetDateTime::from_unix_timestamp(ts).unwrap()
    };
    let response = match provider.get_quote_history(ticker, at(today - Duration::days(366)), at(today + Duration::days(1))).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to fetch candles for {ticker}: {e}");
            return None;
        }
    };
    let currency = response.chart.result.first().and_then(|r| r.meta.currency.clone()).unwrap_or_default();
    let rows: Vec<(i64, f64, f64, f64, f64)> = response
        .quotes()
        .map(|qs| qs.iter().map(|q| (q.timestamp as i64, q.open, q.high, q.low, q.close)).collect())
        .unwrap_or_default();
    Some(CandleSeries { ticker: ticker.to_string(), currency, candles: candles_from(&rows) })
}

/// La série d'un an du titre : en cache si demandée aujourd'hui, sinon redemandée.
/// Yahoo injoignable : la dernière série connue, ou une série vide.
pub async fn get(cache: &CandleCache, ticker: &str, today: NaiveDate) -> CandleSeries {
    get_with(cache, ticker, today, |t: String| async move { fetch(&t, today).await }).await
}

/// `get` avec l'appel réseau fourni. Un échec (ou une série vide) n'est pas
/// gardé, mais le titre n'est pas redemandé avant quelques minutes ; quatre
/// appels au plus en même temps.
async fn get_with<F, Fut>(cache: &CandleCache, ticker: &str, today: NaiveDate, fetch: F) -> CandleSeries
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Option<CandleSeries>>,
{
    let fresh = |cache: &HashMap<String, (NaiveDate, CandleSeries)>| cache.get(ticker).filter(|(on, _)| *on >= today).map(|(_, s)| s.clone());
    let last_known = || async {
        cache
            .series
            .read()
            .await
            .get(ticker)
            .map(|(_, s)| s.clone())
            .unwrap_or_else(|| CandleSeries { ticker: ticker.to_string(), currency: String::new(), candles: vec![] })
    };
    if let Some(s) = fresh(&*cache.series.read().await) {
        return s;
    }
    if cache.failed.read().await.get(ticker).is_some_and(|at| at.elapsed() < RETRY_AFTER) {
        return last_known().await;
    }
    let Ok(_permit) = cache.gate.acquire().await else { return last_known().await };
    // Un autre appel a pu la remplir pendant l'attente.
    if let Some(s) = fresh(&*cache.series.read().await) {
        return s;
    }
    match fetch(ticker.to_string()).await.filter(|s| !s.candles.is_empty()) {
        Some(series) => {
            cache.failed.write().await.remove(ticker);
            cache.series.write().await.insert(ticker.to_string(), (today, series.clone()));
            series
        }
        None => {
            cache.failed.write().await.insert(ticker.to_string(), Instant::now());
            last_known().await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ts(d: &str) -> i64 {
        NaiveDate::parse_from_str(d, "%Y-%m-%d").unwrap().and_hms_opt(9, 0, 0).unwrap().and_utc().timestamp()
    }

    #[tokio::test]
    async fn a_failure_is_not_cached_but_not_retried_for_a_few_minutes() {
        let cache = new_cache();
        let today = NaiveDate::from_ymd_opt(2026, 12, 3).unwrap();
        let calls = std::sync::atomic::AtomicUsize::new(0);
        let failing = |_: String| {
            calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            async { None }
        };
        assert!(get_with(&cache, "SU.PA", today, &failing).await.candles.is_empty());
        assert!(get_with(&cache, "SU.PA", today, &failing).await.candles.is_empty());
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1, "pas de nouvel appel juste après un échec");
        let ok = |t: String| async move {
            Some(CandleSeries { ticker: t, currency: "EUR".into(), candles: vec![Candle { date: NaiveDate::from_ymd_opt(2026, 12, 2).unwrap(), open: 1.0, high: 1.0, low: 1.0, close: 1.0 }] })
        };
        assert_eq!(get_with(&cache, "TTE.PA", today, &ok).await.candles.len(), 1);
        assert_eq!(get_with(&cache, "TTE.PA", today, &failing).await.candles.len(), 1, "en cache pour la journée");
    }

    #[test]
    fn candles_skip_unreadable_rows_keep_one_per_day_and_sort_by_date() {
        let rows = [
            (ts("2026-11-03"), 10.0, 11.0, 9.5, 10.5),
            (0, 1.0, 1.0, 1.0, 1.0),
            (ts("2026-11-02"), 9.0, 9.8, 8.9, 9.5),
            (ts("2026-11-03"), 10.0, 11.2, 9.4, 10.8),
            (ts("2026-11-04"), f64::NAN, f64::NAN, f64::NAN, 11.0),
            (ts("2026-11-05"), 11.0, 11.5, 10.9, 0.0),
        ];
        let c = candles_from(&rows);
        assert_eq!(c.iter().map(|x| x.date.to_string()).collect::<Vec<_>>(), ["2026-11-02", "2026-11-03", "2026-11-04"]);
        assert_eq!(c[1].close, 10.8, "la dernière bougie du jour gagne");
        assert_eq!((c[2].open, c[2].high, c[2].low), (11.0, 11.0, 11.0), "prix absents : la clôture");
    }
}
