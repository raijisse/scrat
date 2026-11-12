//! Comparaison à un indice : les mêmes flux qu'un rendement (mêmes dates, mêmes
//! montants, même fenêtre) rejoués sur un ETF coté en euros, dividendes
//! réinvestis. « Si tu avais tout mis sur … ».
//!
//! Le calcul est money-weighted comme le rendement comparé : chaque apport
//! (−cf) achète des parts au niveau de l'indice du jour, la valeur finale est
//! `parts × niveau(fin)`, puis le même XIRR donne le cumulé sur la même durée.

use crate::history::{xirr, PerfStat};
use crate::price_history::PriceHistory;
use chrono::NaiveDate;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// ETF en euros éligibles PEA, vérifiés sur Yahoo :
/// - CW8.PA  : Amundi MSCI World Swap UCITS ETF EUR Acc (capitalisant) ;
/// - CAC.PA  : Amundi CAC 40 UCITS ETF Dist (distribuant → dividendes réinvestis
///   ici ; Yahoo n'a pas d'historique du CAC 40 GR, et ^FCHI ignore les dividendes) ;
/// - PSP5.PA : Amundi PEA S&P 500 UCITS ETF Acc (S&P 500 en euros, capitalisant).
pub const BENCHMARK_TICKERS: [&str; 3] = ["CW8.PA", "CAC.PA", "PSP5.PA"];

/// Les mêmes flux placés sur un indice.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BenchmarkStat {
    /// Ce que vaudraient aujourd'hui les mêmes apports placés sur l'indice.
    pub value_end: f64,
    /// `value_end` − apports (valeur de départ + versements de la fenêtre).
    pub gain_eur: f64,
    /// Cumulé sur la même durée que le rendement comparé (pourcents).
    pub return_cumulative: Option<f64>,
    /// XIRR annualisé (pourcents).
    pub return_annualized: Option<f64>,
}

/// Niveau « dividendes réinvestis » de `ticker` à `date` : cours × Π(1 + div /
/// cours à la date ex) pour chaque détachement jusqu'à `date`. Seuls les
/// rapports de niveaux comptent. `price_today` remplace le cours (forward-fill)
/// quand il est fourni (cours en direct du jour).
pub fn tr_level(prices: &PriceHistory, ticker: &str, date: NaiveDate, price_today: Option<f64>) -> Option<f64> {
    let price = price_today.or_else(|| prices.close_on(ticker, date))?;
    if !(price > 0.0) {
        return None;
    }
    let mut factor = 1.0;
    for ev in prices.dividends.get(ticker).map(Vec::as_slice).unwrap_or(&[]) {
        if ev.date > date {
            break; // triés par date (merge_dividends)
        }
        if let Some(close) = prices.close_on(ticker, ev.date).filter(|c| *c > 0.0) {
            factor *= 1.0 + ev.amount / close;
        }
    }
    Some(price * factor)
}

/// Niveaux de chaque indice aux `dates` demandées (celles où le front peut
/// avoir à rejouer des flux : foyer fusionné, fenêtres 1M/3M/1A d'un compte).
/// `today` prend le cours en direct quand il est connu.
pub fn levels_at(
    prices: &PriceHistory,
    dates: &BTreeSet<NaiveDate>,
    today: NaiveDate,
    live: &HashMap<String, f64>,
) -> HashMap<String, BTreeMap<NaiveDate, f64>> {
    BENCHMARK_TICKERS
        .iter()
        .map(|t| {
            let series: BTreeMap<NaiveDate, f64> = dates
                .iter()
                .filter(|d| **d <= today)
                .filter_map(|d| {
                    let live_px = if *d == today { live.get(*t).copied() } else { None };
                    tr_level(prices, t, *d, live_px).map(|l| (*d, l))
                })
                .collect();
            (t.to_string(), series)
        })
        .collect()
}

/// Rejoue des flux XIRR (apports négatifs, dernier flux = valeur finale à la
/// date de fin) sur une série de niveaux. None si un apport tombe à une date
/// sans niveau (historique de l'indice trop court), ou sans apport net.
pub fn replay(flows: &[(NaiveDate, f64)], levels: &BTreeMap<NaiveDate, f64>) -> Option<BenchmarkStat> {
    let ((end, _), contributions) = flows.split_last()?;
    let mut units = 0.0;
    let mut put_in = 0.0;
    let mut cfs: Vec<(NaiveDate, f64)> = Vec::with_capacity(flows.len());
    for (date, cf) in contributions {
        if *cf == 0.0 {
            continue;
        }
        let level = *levels.get(date)?;
        units += -cf / level;
        put_in += -cf;
        cfs.push((*date, *cf));
    }
    if put_in <= 0.0 || cfs.is_empty() {
        return None;
    }
    let value_end = units * levels.get(end)?;
    if value_end < 0.0 {
        return None;
    }
    cfs.push((*end, value_end));
    let raw = xirr(&cfs);
    let t0 = cfs.iter().map(|(d, _)| *d).min()?;
    let span_years = (*end - t0).num_days() as f64 / 365.0;
    Some(BenchmarkStat {
        value_end,
        gain_eur: value_end - put_in,
        return_cumulative: raw.map(|r| ((1.0 + r).powf(span_years) - 1.0) * 100.0),
        return_annualized: raw.map(|r| r * 100.0),
    })
}

/// Remplit `stat.benchmarks` à partir de ses flux, pour chaque indice.
pub fn attach(stat: &mut PerfStat, levels: &HashMap<String, BTreeMap<NaiveDate, f64>>) {
    if stat.flows.is_empty() {
        return;
    }
    for (ticker, series) in levels {
        if let Some(b) = replay(&stat.flows, series) {
            stat.benchmarks.insert(ticker.clone(), b);
        }
    }
}

/// Dates des flux de tous les rendements calculés (fenêtres + comptes).
pub fn flow_dates<'a>(stats: impl IntoIterator<Item = &'a PerfStat>) -> BTreeSet<NaiveDate> {
    stats.into_iter().flat_map(|s| s.flows.iter().map(|(d, _)| *d)).collect()
}

/// Dates où le front peut avoir à rejouer des flux lui-même : un foyer
/// fusionné (householdPerf.ts) ou une fenêtre 1M/3M/1A d'un compte. Ses flux
/// tombent toujours sur l'une d'elles : début de fenêtre (calendaire, ou 1er
/// point d'un compte), 1er point de chaque compte d'investissement, date d'un
/// versement, aujourd'hui.
pub fn replay_dates(
    data: &crate::storage::AppData,
    account_history: &HashMap<String, Vec<crate::history::DailyPoint>>,
    today: NaiveDate,
) -> BTreeSet<NaiveDate> {
    use chrono::{Datelike, Months};
    let mut out: BTreeSet<NaiveDate> = [1, 3, 12]
        .into_iter()
        .filter_map(|m| today.checked_sub_months(Months::new(m)))
        .chain(NaiveDate::from_ymd_opt(today.year(), 1, 1))
        .chain([today])
        .collect();
    for account in data.accounts.iter().filter(|a| a.envelope_type.is_investment()) {
        if let Some(first) = account_history.get(&account.id).and_then(|s| s.first()) {
            out.insert(first.date);
        }
        out.extend(
            data.entries
                .iter()
                .filter(|e| e.account_id == account.id && e.date <= today)
                .map(|e| e.date),
        );
    }
    out
}

/// D'où (re)charger l'historique d'un indice pour couvrir [earliest, until].
/// La tête est couverte dès qu'un cours existe au plus tard à `earliest` :
/// un 1er janvier férié ne relance pas tout l'historique à chaque chargement
/// (contrairement à `missing_from`, pensé pour les lignes détenues). Sans
/// tête, on part 10 jours plus tôt pour attraper la clôture précédente.
pub fn index_fetch_from(prices: &PriceHistory, ticker: &str, earliest: NaiveDate, until: NaiveDate) -> Option<NaiveDate> {
    if prices.close_on(ticker, earliest).is_none() {
        return Some(earliest - chrono::Duration::days(10));
    }
    let last = *prices.prices.get(ticker)?.keys().next_back()?;
    (last < until).then(|| last + chrono::Duration::days(1))
}

/// Complète l'historique des indices pour couvrir [earliest, hier]. Même garde
/// que `ensure_price_history` : un (ticker, jour) tenté au plus une fois par
/// processus quand Yahoo répond. `true` si le cache a changé (à persister).
pub async fn ensure_index_history(prices: &mut PriceHistory, earliest: NaiveDate, today: NaiveDate) -> bool {
    let until = today - chrono::Duration::days(1);
    let mut changed = false;
    for ticker in BENCHMARK_TICKERS {
        let Some(from) = index_fetch_from(prices, ticker, earliest, until) else { continue };
        // Clé propre aux indices : une ligne détenue du même ticker (CW8 en
        // portefeuille) ne doit pas empêcher de compléter la tête de l'indice.
        let key = format!("index:{ticker}");
        if from > until || crate::price_history::already_attempted(&key, until) {
            continue;
        }
        if let Some((points, dividends)) = crate::quotes::fetch_daily_history(ticker, from, until).await {
            if !points.is_empty() {
                prices.merge_prices(ticker, points);
                changed = true;
            }
            if !dividends.is_empty() {
                prices.merge_dividends(ticker, dividends);
                changed = true;
            }
            crate::price_history::mark_attempted(&key, until);
        }
    }
    changed
}

/// Étape du tableau de bord : niveaux des indices aux dates utiles, et
/// comparaison attachée à chaque rendement (fenêtres + comptes). Rien en
/// dehors de l'euro : les ETF de référence sont cotés en euros.
pub fn attach_all(
    currency: &str,
    prices: &PriceHistory,
    dates: &BTreeSet<NaiveDate>,
    today: NaiveDate,
    live: &HashMap<String, f64>,
    stats: Vec<&mut PerfStat>,
) -> HashMap<String, BTreeMap<NaiveDate, f64>> {
    if currency != "EUR" {
        return HashMap::new();
    }
    let levels = levels_at(prices, dates, today, live);
    for stat in stats {
        attach(stat, &levels);
    }
    levels
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::price_history::DividendEvent;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn levels(points: &[(&str, f64)]) -> BTreeMap<NaiveDate, f64> {
        points.iter().map(|(s, v)| (d(s), *v)).collect()
    }

    #[test]
    fn single_contribution_follows_the_index() {
        // 1 000 € le 1er janv., l'indice passe de 100 à 110 : +10 %.
        let flows = vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1234.0)];
        let b = replay(&flows, &levels(&[("2025-01-01", 100.0), ("2026-01-01", 110.0)])).unwrap();
        assert!((b.value_end - 1100.0).abs() < 1e-6);
        assert!((b.gain_eur - 100.0).abs() < 1e-6);
        assert!((b.return_cumulative.unwrap() - 10.0).abs() < 1e-3);
    }

    #[test]
    fn later_contribution_buys_at_its_own_date_level() {
        // 1 000 € à 100, puis 1 000 € à 200 ; fin à 200 → 20 + 5 parts = 5 000 €.
        let flows = vec![
            (d("2025-01-01"), -1000.0),
            (d("2025-07-01"), -1000.0),
            (d("2026-01-01"), 0.0),
        ];
        let lv = levels(&[("2025-01-01", 100.0), ("2025-07-01", 200.0), ("2026-01-01", 200.0)]);
        let b = replay(&flows, &lv).unwrap();
        assert!((b.value_end - 3000.0).abs() < 1e-6);
        assert!((b.gain_eur - 1000.0).abs() < 1e-6);
        // Money-weighted : la valeur finale et les flux donnent un XIRR positif.
        assert!(b.return_cumulative.unwrap() > 0.0);
    }

    #[test]
    fn withdrawal_sells_units() {
        let flows = vec![
            (d("2025-01-01"), -1000.0),
            (d("2025-07-01"), 500.0), // retrait : vend 5 parts à 100
            (d("2026-01-01"), 0.0),
        ];
        let lv = levels(&[("2025-01-01", 100.0), ("2025-07-01", 100.0), ("2026-01-01", 100.0)]);
        let b = replay(&flows, &lv).unwrap();
        assert!((b.value_end - 500.0).abs() < 1e-6);
        assert!(b.gain_eur.abs() < 1e-6);
    }

    #[test]
    fn missing_level_on_a_flow_date_gives_none() {
        let flows = vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1100.0)];
        assert!(replay(&flows, &levels(&[("2026-01-01", 110.0)])).is_none());
        assert!(replay(&flows, &levels(&[("2025-01-01", 110.0)])).is_none());
    }

    #[test]
    fn zero_flows_are_skipped_and_empty_is_none() {
        let flows = vec![(d("2025-01-01"), 0.0), (d("2026-01-01"), 0.0)];
        assert!(replay(&flows, &levels(&[("2026-01-01", 110.0)])).is_none());
        assert!(replay(&[], &BTreeMap::new()).is_none());
    }

    #[test]
    fn same_span_as_the_compared_return() {
        // Cumulé recomposé sur la durée réelle (1er flux → fin), pas sur un an.
        let flows = vec![(d("2026-01-01"), -1000.0), (d("2026-04-01"), 0.0)];
        let lv = levels(&[("2026-01-01", 100.0), ("2026-04-01", 105.0)]);
        let b = replay(&flows, &lv).unwrap();
        assert!((b.return_cumulative.unwrap() - 5.0).abs() < 1e-3);
        assert!(b.return_annualized.unwrap() > 5.0); // annualisé > cumulé sur 3 mois
    }

    fn history() -> PriceHistory {
        let mut h = PriceHistory::default();
        h.merge_prices("CAC.PA", levels(&[("2025-01-02", 100.0), ("2025-06-02", 96.0), ("2025-12-31", 100.0)]));
        h.merge_dividends("CAC.PA", vec![DividendEvent { date: d("2025-06-02"), amount: 4.0 }]);
        h
    }

    #[test]
    fn tr_level_reinvests_dividends_at_ex_date_close() {
        let h = history();
        assert_eq!(tr_level(&h, "CAC.PA", d("2025-01-02"), None), Some(100.0));
        // Ex-date : cours 96, dividende 4 réinvesti → 96 × (1 + 4/96) = 100.
        let ex = tr_level(&h, "CAC.PA", d("2025-06-02"), None).unwrap();
        assert!((ex - 100.0).abs() < 1e-9);
        // Fin : cours revenu à 100, avec le dividende réinvesti → 104,17.
        let end = tr_level(&h, "CAC.PA", d("2025-12-31"), None).unwrap();
        assert!((end - 100.0 * (1.0 + 4.0 / 96.0)).abs() < 1e-9);
        // Avant le 1er cours : rien d'inventé.
        assert_eq!(tr_level(&h, "CAC.PA", d("2024-12-31"), None), None);
    }

    #[test]
    fn tr_level_uses_the_live_price_when_given() {
        let h = history();
        let live = tr_level(&h, "CAC.PA", d("2026-01-05"), Some(110.0)).unwrap();
        assert!((live - 110.0 * (1.0 + 4.0 / 96.0)).abs() < 1e-9);
    }

    #[test]
    fn levels_at_covers_each_index_and_today_live() {
        let mut h = PriceHistory::default();
        h.merge_prices("CW8.PA", levels(&[("2026-01-02", 500.0)]));
        let dates: BTreeSet<NaiveDate> = [d("2026-01-02"), d("2026-02-02")].into_iter().collect();
        let live: HashMap<String, f64> = [("CW8.PA".to_string(), 520.0)].into_iter().collect();
        let lv = levels_at(&h, &dates, d("2026-02-02"), &live);
        assert_eq!(lv.len(), BENCHMARK_TICKERS.len());
        let cw8 = &lv["CW8.PA"];
        assert_eq!(cw8.get(&d("2026-01-02")), Some(&500.0));
        assert_eq!(cw8.get(&d("2026-02-02")), Some(&520.0)); // cours en direct
        assert!(lv["PSP5.PA"].is_empty()); // pas d'historique : aucun niveau inventé
    }

    #[test]
    fn index_fetch_from_does_not_refetch_for_a_holiday_start() {
        let mut h = PriceHistory::default();
        h.merge_prices("CW8.PA", levels(&[("2025-12-31", 500.0), ("2026-06-10", 520.0)]));
        // 1er janvier férié : la clôture du 31 déc. couvre la tête.
        assert_eq!(index_fetch_from(&h, "CW8.PA", d("2026-01-01"), d("2026-06-10")), None);
        // Queue manquante : à partir du lendemain du dernier cours.
        assert_eq!(index_fetch_from(&h, "CW8.PA", d("2026-01-01"), d("2026-06-12")), Some(d("2026-06-11")));
        // Tête manquante : 10 jours plus tôt, pour la clôture précédente.
        assert_eq!(index_fetch_from(&h, "CW8.PA", d("2025-06-01"), d("2026-06-10")), Some(d("2025-05-22")));
        assert_eq!(index_fetch_from(&h, "PSP5.PA", d("2026-01-01"), d("2026-06-10")), Some(d("2025-12-22")));
    }

    #[test]
    fn attach_fills_one_benchmark_per_index_with_levels() {
        let mut stat = PerfStat {
            gain_eur: 50.0,
            gain_pct: Some(5.0),
            flows: vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1050.0)],
            ..Default::default()
        };
        let mut lv: HashMap<String, BTreeMap<NaiveDate, f64>> = HashMap::new();
        lv.insert("CW8.PA".into(), levels(&[("2025-01-01", 100.0), ("2026-01-01", 120.0)]));
        lv.insert("PSP5.PA".into(), BTreeMap::new());
        attach(&mut stat, &lv);
        assert_eq!(stat.benchmarks.len(), 1);
        assert!((stat.benchmarks["CW8.PA"].return_cumulative.unwrap() - 20.0).abs() < 1e-3);
    }

    #[test]
    fn attach_all_skips_non_euro_profiles() {
        let mut h = PriceHistory::default();
        h.merge_prices("CW8.PA", levels(&[("2025-01-01", 100.0), ("2026-01-01", 120.0)]));
        let dates: BTreeSet<NaiveDate> = [d("2025-01-01"), d("2026-01-01")].into_iter().collect();
        let flows = vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1050.0)];
        let mut usd = PerfStat { flows: flows.clone(), ..Default::default() };
        let lv = attach_all("USD", &h, &dates, d("2026-01-01"), &HashMap::new(), vec![&mut usd]);
        assert!(lv.is_empty() && usd.benchmarks.is_empty());
        let mut eur = PerfStat { flows, ..Default::default() };
        let lv = attach_all("EUR", &h, &dates, d("2026-01-01"), &HashMap::new(), vec![&mut eur]);
        assert_eq!(lv["CW8.PA"].len(), 2);
        assert!(eur.benchmarks.contains_key("CW8.PA"));
    }
}
