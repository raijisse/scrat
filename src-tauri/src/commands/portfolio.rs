use crate::quotes;
use crate::storage::Position;
use chrono::NaiveDate;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

/// Cours saisis à la main, par ticker puis par date (`AppData.manual_quotes`).
pub type ManualQuotes = BTreeMap<String, BTreeMap<NaiveDate, f64>>;

#[derive(Debug, Clone, Serialize)]
pub struct PortfolioLine {
    pub position: Position,
    pub current_price: Option<f64>,
    pub change_pct: Option<f64>,
    pub market_value: Option<f64>,
    pub unrealized_gain: Option<f64>,
    pub unrealized_gain_pct: Option<f64>,
    /// Sans cotation : la ligne est valorisée au dernier cours saisi, de ce jour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manual_price_date: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Portfolio {
    pub lines: Vec<PortfolioLine>,
    pub total_cost: f64,
    pub total_value: f64,
    pub total_gain: f64,
    pub total_gain_pct: f64,
}

/// Yahoo FX symbols needed to convert every cached non-base quote currency into
/// `base` (e.g. base "EUR" + a USD quote → "USDEUR=X"). FX-pair quotes carry
/// `currency == base`, so they're naturally skipped (no recursion).
pub fn needed_fx_tickers(quotes: &HashMap<String, quotes::QuoteData>, base: &str) -> Vec<String> {
    let mut set = std::collections::HashSet::new();
    for q in quotes.values() {
        if !q.currency.is_empty() && q.currency != base {
            set.insert(format!("{}{}=X", q.currency, base));
        }
    }
    set.into_iter().collect()
}

/// Build a portfolio with all money in `base_currency`. Foreign-currency
/// positions are converted via cached Yahoo FX pairs (`{C}{base}=X`, price =
/// base units per 1 C). A foreign position whose FX rate isn't cached degrades
/// to `market_value = None` and is EXCLUDED from the totals — never summed at
/// face value (that was the multi-currency bug). Cost is converted at the
/// current rate (v1 approximation: the historical purchase rate is unknown).
pub fn build_portfolio_from_cache(positions: Vec<Position>, cache: &HashMap<String, quotes::QuoteData>, base_currency: &str) -> Portfolio {
    build_portfolio(positions, cache, &ManualQuotes::new(), base_currency)
}

/// Comme `build_portfolio_from_cache`, et une ligne sans cotation prend son
/// dernier cours saisi (en devise du profil) au lieu de son PRU.
pub fn build_portfolio(
    positions: Vec<Position>,
    cache: &HashMap<String, quotes::QuoteData>,
    manual: &ManualQuotes,
    base_currency: &str,
) -> Portfolio {
    let mut lines = Vec::new();
    let mut total_cost = 0.0;
    let mut total_value = 0.0;

    for pos in positions {
        // Ligne entièrement vendue : gardée en données pour son historique de
        // parts (courbe passée), mais plus détenue — ni ligne, ni total.
        if pos.shares <= 0.0 {
            continue;
        }
        let typed = if cache.contains_key(&pos.ticker) {
            None
        } else {
            manual.get(&pos.ticker).and_then(|b| b.iter().next_back()).map(|(d, p)| (*d, *p))
        };
        let typed_quote = typed.map(|(d, price)| quotes::QuoteData {
            price,
            change_pct: 0.0,
            currency: base_currency.to_string(),
            updated_at: d.to_string(),
        });
        let quote = cache.get(&pos.ticker).or(typed_quote.as_ref());
        let change_pct = if typed.is_some() { None } else { quote.map(|q| q.change_pct) };
        let current_price = quote.map(|q| q.price); // native currency, for display

        // FX rate (native → base). Some(1.0) if no quote or already base;
        // Some(rate) if the pair is cached; None if a foreign currency lacks a rate.
        let fx: Option<f64> = match quote {
            None => Some(1.0),
            Some(q) if q.currency == base_currency => Some(1.0),
            Some(q) => cache.get(&format!("{}{}=X", q.currency, base_currency)).map(|r| r.price),
        };

        let cost_base = fx.map(|rate| pos.shares * pos.avg_cost * rate);
        let market_value = match (current_price, fx) {
            (Some(p), Some(rate)) => Some(pos.shares * p * rate),
            _ => None,
        };
        let unrealized_gain = match (market_value, cost_base) {
            (Some(mv), Some(c)) => Some(mv - c),
            _ => None,
        };
        let unrealized_gain_pct = match unrealized_gain {
            Some(g) => Some(cost_base.filter(|c| *c > 0.0).map_or(0.0, |c| (g / c) * 100.0)),
            None => None,
        };

        // Totals in base currency. A foreign position with no FX rate (cost_base
        // None) contributes nothing — excluded, never face-value.
        match (market_value, cost_base) {
            (Some(mv), Some(c)) => { total_value += mv; total_cost += c; }
            (None, Some(c)) => { total_value += c; total_cost += c; } // no price → value at cost (legacy fallback)
            (_, None) => {}
        }

        lines.push(PortfolioLine {
            position: pos,
            current_price,
            change_pct,
            market_value,
            unrealized_gain,
            unrealized_gain_pct,
            manual_price_date: typed.map(|(d, _)| d),
        });
    }

    let total_gain = total_value - total_cost;
    let total_gain_pct = if total_cost > 0.0 { (total_gain / total_cost) * 100.0 } else { 0.0 };
    Portfolio { lines, total_cost, total_value, total_gain, total_gain_pct }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quotes::QuoteData;

    fn q(price: f64, currency: &str) -> QuoteData {
        QuoteData { price, change_pct: 0.0, currency: currency.into(), updated_at: String::new() }
    }
    fn pos(ticker: &str, shares: f64, avg_cost: f64) -> Position {
        Position {
            id: ticker.into(), account_id: "acc".into(), ticker: ticker.into(), label: ticker.into(),
            shares, avg_cost, shares_history: vec![], asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    #[test]
    fn eur_position_no_conversion_no_regression() {
        let mut cache = HashMap::new();
        cache.insert("AI.PA".to_string(), q(100.0, "EUR"));
        let p = build_portfolio_from_cache(vec![pos("AI.PA", 10.0, 90.0)], &cache, "EUR");
        assert_eq!(p.lines[0].market_value, Some(1000.0)); // 10 × 100, no FX
        assert!((p.total_value - 1000.0).abs() < 1e-9);
        assert_eq!(p.lines[0].unrealized_gain, Some(100.0)); // 1000 − 900
    }

    #[test]
    fn sold_out_line_is_not_listed() {
        // Une ligne entièrement vendue reste en données (0 part) pour son
        // historique de parts (courbe passée) ; elle n'est plus une ligne détenue.
        let mut cache = HashMap::new();
        cache.insert("AI.PA".to_string(), q(100.0, "EUR"));
        cache.insert("GLE.PA".to_string(), q(60.0, "EUR"));
        let p = build_portfolio_from_cache(vec![pos("AI.PA", 10.0, 90.0), pos("GLE.PA", 0.0, 70.0)], &cache, "EUR");
        assert_eq!(p.lines.iter().map(|l| l.position.ticker.as_str()).collect::<Vec<_>>(), ["AI.PA"]);
        assert!((p.total_value - 1000.0).abs() < 1e-9);
        assert!((p.total_cost - 900.0).abs() < 1e-9);
    }

    #[test]
    fn eur_position_missing_quote_falls_back_to_cost() {
        let cache: HashMap<String, QuoteData> = HashMap::new(); // no quote at all
        let p = build_portfolio_from_cache(vec![pos("AI.PA", 10.0, 90.0)], &cache, "EUR");
        assert_eq!(p.lines[0].market_value, None);
        assert!((p.total_value - 900.0).abs() < 1e-9); // legacy fallback = valued at cost
    }

    #[test]
    fn usd_position_converted_via_fx_pair() {
        let mut cache = HashMap::new();
        cache.insert("AAPL".to_string(), q(200.0, "USD"));
        cache.insert("USDEUR=X".to_string(), q(0.90, "EUR")); // 0.90 EUR per 1 USD
        let p = build_portfolio_from_cache(vec![pos("AAPL", 10.0, 150.0)], &cache, "EUR");
        assert_eq!(p.lines[0].market_value, Some(1800.0)); // 10 × 200 × 0.90
        assert!((p.total_value - 1800.0).abs() < 1e-9);
        assert_eq!(p.lines[0].unrealized_gain, Some(450.0)); // 1800 − (10×150×0.90=1350)
    }

    #[test]
    fn foreign_position_without_fx_rate_is_excluded_not_facevalue() {
        let mut cache = HashMap::new();
        cache.insert("AAPL".to_string(), q(200.0, "USD")); // no USDEUR=X cached
        let p = build_portfolio_from_cache(vec![pos("AAPL", 10.0, 150.0)], &cache, "EUR");
        assert_eq!(p.lines[0].market_value, None); // degraded, NOT face-valued at 2000
        assert_eq!(p.total_value, 0.0);            // excluded from total (the bug was +2000)
        assert_eq!(p.total_cost, 0.0);             // and not counted at native cost either
    }

    #[test]
    fn a_line_without_quote_takes_its_last_typed_price() {
        let d = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let mut manual = ManualQuotes::new();
        manual.entry("FR0010148981".into()).or_default().extend([(d("2026-10-03"), 300.0), (d("2026-11-03"), 312.5)]);
        let p = build_portfolio(vec![pos("FR0010148981", 4.0, 280.0)], &HashMap::new(), &manual, "EUR");
        assert_eq!(p.lines[0].current_price, Some(312.5));
        assert_eq!(p.lines[0].market_value, Some(1250.0));
        assert_eq!(p.lines[0].manual_price_date, Some(d("2026-11-03")));
        assert_eq!(p.lines[0].change_pct, None, "pas de variation du jour pour un cours saisi");
        assert!((p.total_value - 1250.0).abs() < 1e-9);
    }

    #[test]
    fn a_found_quote_always_wins_over_a_typed_price() {
        let d = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let mut manual = ManualQuotes::new();
        manual.entry("AI.PA".into()).or_default().insert(d("2026-11-03"), 1.0);
        let mut cache = HashMap::new();
        cache.insert("AI.PA".to_string(), q(100.0, "EUR"));
        let p = build_portfolio(vec![pos("AI.PA", 10.0, 90.0)], &cache, &manual, "EUR");
        assert_eq!(p.lines[0].current_price, Some(100.0));
        assert_eq!(p.lines[0].manual_price_date, None);
    }

    #[test]
    fn needed_fx_tickers_collects_non_base_currencies() {
        let mut cache = HashMap::new();
        cache.insert("AAPL".to_string(), q(200.0, "USD"));
        cache.insert("AI.PA".to_string(), q(100.0, "EUR"));
        cache.insert("VOD.L".to_string(), q(70.0, "GBP"));
        let mut fx = needed_fx_tickers(&cache, "EUR");
        fx.sort();
        assert_eq!(fx, vec!["GBPEUR=X".to_string(), "USDEUR=X".to_string()]);
    }
}
