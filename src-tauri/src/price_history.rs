//! Persistent cache of daily closing prices and dividend events.
//!
//! Lives OUTSIDE iCloud (it is public, immutable, reconstructible data):
//! past closes never change, so there is no invalidation and no TTL.
//! Today's live price stays in the in-memory 60s quote cache (quotes.rs).

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::PathBuf;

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

fn cache_file_path() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("SCRAT_CACHE_DIR") {
        return Some(PathBuf::from(custom).join("price_history.json"));
    }
    dirs::cache_dir().map(|d| d.join("scrat").join("price_history.json"))
}

pub fn load() -> PriceHistory {
    let Some(path) = cache_file_path() else { return PriceHistory::default() };
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => PriceHistory::default(),
    }
}

/// Best-effort persist; a cache write failure must never break the dashboard.
pub fn save(history: &PriceHistory) {
    let Some(path) = cache_file_path() else { return };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() { return; }
    }
    let Ok(json) = serde_json::to_string(history) else { return };
    let tmp = path.with_extension("json.scrat-tmp");
    if fs::write(&tmp, json).is_ok() {
        let _ = fs::rename(&tmp, &path);
    }
}

impl PriceHistory {
    /// First date still needing a fetch for `ticker` to cover up to `until`.
    /// None when the cache already covers the range.
    pub fn missing_from(&self, ticker: &str, earliest: NaiveDate, until: NaiveDate) -> Option<NaiveDate> {
        match self.prices.get(ticker).and_then(|m| m.keys().next_back()) {
            Some(&last) if last >= until => None,
            Some(&last) => Some(last + chrono::Duration::days(1)),
            None => Some(earliest),
        }
    }

    pub fn merge_prices(&mut self, ticker: &str, points: BTreeMap<NaiveDate, f64>) {
        self.prices.entry(ticker.to_string()).or_default().extend(points);
    }

    pub fn merge_dividends(&mut self, ticker: &str, events: Vec<DividendEvent>) {
        let existing = self.dividends.entry(ticker.to_string()).or_default();
        for ev in events {
            if !existing.iter().any(|e| e.date == ev.date) {
                existing.push(ev);
            }
        }
        existing.sort_by_key(|e| e.date);
    }

    /// Close at `date`, forward-filling from the last known close (weekends, holidays).
    pub fn close_on(&self, ticker: &str, date: NaiveDate) -> Option<f64> {
        self.prices.get(ticker)?.range(..=date).next_back().map(|(_, &v)| v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;
    use std::sync::{Mutex, MutexGuard};

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    /// Process-wide lock for env-mutating tests (env::set_var is not thread-safe).
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn set_temp_cache_dir(tag: &str) -> (std::path::PathBuf, MutexGuard<'static, ()>) {
        let guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("scrat-cache-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("SCRAT_CACHE_DIR", &dir);
        (dir, guard)
    }

    #[test]
    fn missing_from_empty_ticker_is_earliest() {
        let h = PriceHistory::default();
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-01-01")));
    }

    #[test]
    fn missing_from_partial_is_day_after_last_cached() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-01"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), Some(d("2026-06-02")));
    }

    #[test]
    fn missing_from_complete_is_none() {
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-11"), 70.0)].into_iter().collect());
        assert_eq!(h.missing_from("BNP.PA", d("2026-01-01"), d("2026-06-11")), None);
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
    fn save_and_load_roundtrip() {
        let (tmp, _guard) = set_temp_cache_dir("roundtrip");
        let mut h = PriceHistory::default();
        h.merge_prices("BNP.PA", [(d("2026-06-05"), 71.0)].into_iter().collect());
        save(&h);
        let loaded = load();
        assert_eq!(loaded.close_on("BNP.PA", d("2026-06-05")), Some(71.0));
        std::fs::remove_dir_all(&tmp).ok();
    }
}
