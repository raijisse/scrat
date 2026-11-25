//! Persistent cache of daily closing prices and dividend events.
//!
//! Lives OUTSIDE the data directory — SCRAT_CACHE_DIR, else the OS cache dir
//! (it is public, immutable, reconstructible data):
//! past closes never change, so there is no invalidation and no TTL.
//! Today's live price stays in the in-memory 60s quote cache (quotes.rs).
//! Its location is passed explicitly (`PriceCache`, in `AppCtx`): nothing
//! here reads the environment.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DividendEvent {
    /// Ex-dividend date (what Yahoo reports — NOT the payment date).
    pub date: NaiveDate,
    /// Gross amount per share.
    pub amount: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PriceHistory {
    #[serde(default)]
    pub prices: HashMap<String, BTreeMap<NaiveDate, f64>>,
    #[serde(default)]
    pub dividends: HashMap<String, Vec<DividendEvent>>,
}

/// The price cache file (`price_history.json`). `None` = no cache dir could
/// be determined: loads are empty, saves are skipped (logged).
#[derive(Debug, Clone)]
pub struct PriceCache {
    path: Option<PathBuf>,
}

impl PriceCache {
    /// From the value of `SCRAT_CACHE_DIR` (read by the caller), else the OS
    /// cache dir (`<cache>/scrat/`).
    pub fn from_cache_dir(value: Option<String>) -> Self {
        let path = match value {
            Some(custom) => Some(PathBuf::from(custom).join("price_history.json")),
            None => dirs::cache_dir().map(|d| d.join("scrat").join("price_history.json")),
        };
        PriceCache { path }
    }

    /// `<dir>/price_history.json`.
    pub fn in_dir(dir: &Path) -> Self {
        PriceCache { path: Some(dir.join("price_history.json")) }
    }

    /// TODO: consider an in-process cache (OnceLock, like attempts()) to avoid
    /// re-parsing the JSON on every 60s dashboard reload once the file grows.
    pub fn load(&self) -> PriceHistory {
        let Some(path) = &self.path else {
            eprintln!("[scrat] price_history: cannot determine cache dir");
            return PriceHistory::default();
        };
        crate::storage::json::read_cache_file(path)
    }

    /// Best-effort persist; a cache write failure must never break the dashboard.
    /// Compact on purpose (unlike data.json): this file can hold tens of
    /// thousands of price points and is never edited by hand.
    pub fn save(&self, history: &PriceHistory) {
        let Some(path) = &self.path else {
            eprintln!("[scrat] price_history: cannot determine cache dir");
            return;
        };
        crate::storage::json::write_cache_file(path, history);
    }
}

// ---------------------------------------------------------------------------
// In-process attempt registry — prevents re-fetching the same (ticker, until)
// pair more than once per process run (e.g. empty results on weekends/holidays).
// ---------------------------------------------------------------------------

fn attempts() -> &'static Mutex<HashMap<String, NaiveDate>> {
    static ATTEMPTS: OnceLock<Mutex<HashMap<String, NaiveDate>>> = OnceLock::new();
    ATTEMPTS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn already_attempted(ticker: &str, until: NaiveDate) -> bool {
    attempts()
        .lock()
        .map(|m| m.get(ticker) == Some(&until))
        .unwrap_or(false)
}

pub(crate) fn mark_attempted(ticker: &str, until: NaiveDate) {
    if let Ok(mut m) = attempts().lock() {
        m.insert(ticker.to_string(), until);
    }
}

#[cfg(test)]
pub(crate) fn clear_attempts() {
    if let Ok(mut m) = attempts().lock() {
        m.clear();
    }
}

/// Fetch only the missing tail of each ticker's history, up to YESTERDAY
/// (today's price comes from the live quote cache). Returns true if the
/// cache changed (caller should persist).
///
/// Weekend/holiday guard: a (ticker, until) pair is attempted at most once
/// per process run when the fetch yields nothing — otherwise a Sunday would
/// re-trigger the same empty fetch on every 60s dashboard reload.
/// Only successful fetches are registered; network failures retry on the
/// next reload.
///
/// Concurrency note: Tauri and the web server can race load→ensure→save on
/// the same file. The race is benign — both fetch identical immutable data,
/// save() is atomic (tmp+rename), and missing_from() heals any lost update
/// on the next call. Worst case: one redundant Yahoo fetch.
pub async fn ensure_price_history(
    history: &mut PriceHistory,
    tickers: &[String],
    earliest: NaiveDate,
    today: NaiveDate,
) -> bool {
    let until = today - chrono::Duration::days(1);
    let mut changed = false;
    for ticker in tickers {
        let Some(from) = history.missing_from(ticker, earliest, until) else { continue };
        if from > until {
            continue;
        }
        if already_attempted(ticker, until) {
            continue;
        }
        if let Some((prices, dividends)) = crate::quotes::fetch_daily_history(ticker, from, until).await {
            if !prices.is_empty() {
                history.merge_prices(ticker, prices);
                changed = true;
            }
            if !dividends.is_empty() {
                history.merge_dividends(ticker, dividends);
                changed = true;
            }
            mark_attempted(ticker, until);
        }
    }
    changed
}

impl PriceHistory {
    /// First date still needing a fetch for `ticker` to cover [earliest, until].
    /// None when the cache already covers the range. A cache whose first key is
    /// after `earliest` has a head gap → refetch from `earliest`.
    pub fn missing_from(&self, ticker: &str, earliest: NaiveDate, until: NaiveDate) -> Option<NaiveDate> {
        let map = match self.prices.get(ticker) {
            Some(m) if !m.is_empty() => m,
            _ => return Some(earliest),
        };
        if *map.keys().next().expect("non-empty map") > earliest {
            return Some(earliest);
        }
        match *map.keys().next_back().expect("non-empty map") {
            last if last >= until => None,
            last => Some(last + chrono::Duration::days(1)),
        }
    }

    pub fn merge_prices(&mut self, ticker: &str, points: BTreeMap<NaiveDate, f64>) {
        self.prices.entry(ticker.to_string()).or_default().extend(points);
    }

    pub fn merge_dividends(&mut self, ticker: &str, events: Vec<DividendEvent>) {
        let existing = self.dividends.entry(ticker.to_string()).or_default();
        for ev in events {
            if let Some(prev) = existing.iter_mut().find(|e| e.date == ev.date) {
                *prev = ev; // Yahoo corrected the amount for this ex-date
            } else {
                existing.push(ev);
            }
        }
        existing.sort_by_key(|e| e.date);
    }

    /// Close at `date`, forward-filling from the last known close (weekends, holidays).
    pub fn close_on(&self, ticker: &str, date: NaiveDate) -> Option<f64> {
        self.prices.get(ticker)?.range(..=date).next_back().map(|(_, &v)| v)
    }

    /// Une copie où les cours saisis à la main complètent les clôtures (une
    /// clôture de Yahoo garde la priorité le même jour) : la courbe d'une
    /// ligne sans cotation suit ses relevés au lieu de rester au PRU.
    pub fn with_manual(&self, manual: &BTreeMap<String, BTreeMap<NaiveDate, f64>>) -> PriceHistory {
        let mut out = self.clone();
        for (ticker, book) in manual {
            let series = out.prices.entry(ticker.clone()).or_default();
            for (date, price) in book {
                series.entry(*date).or_insert(*price);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    #[test]
    fn missing_from_empty_ticker_is_earliest() {
        let h = PriceHistory::default();
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-01-01")));
    }

    #[test]
    fn missing_from_partial_is_day_after_last_cached() {
        // Cache starts exactly at earliest (no head gap) but ends before until → tail fetch.
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-01-01"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-01-02")));
    }

    #[test]
    fn missing_from_complete_is_none() {
        // Cache starts at earliest and its last key covers until → nothing to fetch.
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-01-01"), 68.0), (d("2026-06-11"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), None);
    }

    #[test]
    fn missing_from_detects_head_gap() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-10"), 70.0)].into_iter().collect());
        // earliest is months before the only cached point → head gap → refetch all
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-01-01")));
    }

    #[test]
    fn close_on_forward_fills_weekends() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-05"), 71.0), (d("2026-06-08"), 72.0)].into_iter().collect());
        assert_eq!(h.close_on("BNP.PA", d("2026-06-07")), Some(71.0)); // sunday → friday close
        assert_eq!(h.close_on("BNP.PA", d("2026-06-04")), None);       // before first
        assert_eq!(h.close_on("BNP.PA", d("2026-06-09")), Some(72.0));
    }

    #[test]
    fn typed_prices_fill_in_without_overriding_a_close() {
        let mut h = PriceHistory::default();
        h.merge_prices("AI.PA", [(d("2026-06-05"), 71.0)].into_iter().collect());
        let mut manual = BTreeMap::new();
        manual.insert("AI.PA".to_string(), [(d("2026-06-05"), 1.0)].into_iter().collect::<BTreeMap<_, _>>());
        manual.insert("FR0010148981".to_string(), [(d("2026-06-03"), 300.0)].into_iter().collect::<BTreeMap<_, _>>());
        let m = h.with_manual(&manual);
        assert_eq!(m.close_on("AI.PA", d("2026-06-05")), Some(71.0));
        assert_eq!(m.close_on("FR0010148981", d("2026-06-10")), Some(300.0));
        assert!(h.close_on("FR0010148981", d("2026-06-10")).is_none(), "le cache public reste intact");
    }

    #[test]
    fn merge_dividends_dedups_by_date_and_sorts() {
        let mut h = PriceHistory::default();
        h.merge_dividends("BNP.PA", vec![DividendEvent { date: d("2026-05-20"), amount: 4.6 }]);
        h.merge_dividends("BNP.PA", vec![
            DividendEvent { date: d("2026-05-20"), amount: 4.6 },
            DividendEvent { date: d("2025-05-21"), amount: 4.3 },
        ]);
        let divs = h.dividends.get("BNP.PA").unwrap();
        assert_eq!(divs.len(), 2);
        assert_eq!(divs[0].date, d("2025-05-21"));
    }

    #[test]
    fn merge_dividends_updates_corrected_amount() {
        let mut h = PriceHistory::default();
        h.merge_dividends("BNP.PA", vec![DividendEvent { date: d("2026-05-20"), amount: 4.6 }]);
        h.merge_dividends("BNP.PA", vec![DividendEvent { date: d("2026-05-20"), amount: 4.8 }]);
        let divs = h.dividends.get("BNP.PA").unwrap();
        assert_eq!(divs.len(), 1);
        assert!((divs[0].amount - 4.8).abs() < 1e-9);
    }

    #[test]
    fn save_and_load_roundtrip() {
        let tmp = crate::testutil::TempDir::new("price-cache-roundtrip");
        let cache = PriceCache::in_dir(tmp.path());
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-05"), 71.0)].into_iter().collect());
        cache.save(&h);
        let loaded = cache.load();
        assert_eq!(loaded.close_on("BNP.PA", d("2026-06-05")), Some(71.0));
    }

    #[test]
    fn cache_location_follows_the_given_dir() {
        let custom = PriceCache::from_cache_dir(Some("/data/cache".into()));
        assert_eq!(custom.path.as_deref(), Some(Path::new("/data/cache/price_history.json")));
    }

    #[test]
    fn attempt_registry_throttles_same_until_only() {
        clear_attempts();
        let until1 = d("2026-06-07");
        let until2 = d("2026-06-08");
        mark_attempted("TEST.REG", until1);
        assert!(already_attempted("TEST.REG", until1));
        assert!(!already_attempted("TEST.REG", until2)); // new day → retry allowed
        assert!(!already_attempted("OTHER.REG", until1));
    }
}
