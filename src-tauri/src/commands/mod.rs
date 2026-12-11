#[cfg(feature = "tauri-app")] pub mod offline_cache;
pub mod portfolio;
pub mod tax;

use crate::aggregation::compute_monthly_snapshots;
use crate::projection::compute_projection;
use crate::net_worth::compute_net_worth;
use crate::quotes;
use crate::storage::{ops, Account, AppData, Entry, Household, Position, Property, BadgeUnlock, StorageError, UltimateTarget};
use crate::loans::{Loan, LoanAdjustment, LoanInsurancePeriod, LoanView};
use crate::property_equity::PropertyUpdateView;
use crate::aggregation::MonthlySnapshot;
use crate::projection::Projection;
use crate::net_worth::NetWorth;
use crate::history::{DailyPoint, DividendReceived, PerfStat, PeriodPerf};
use crate::price_history::PriceHistory;
use crate::ctx::AppCtx;
use chrono::{Datelike, Local, NaiveDate};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};

use portfolio::{Portfolio, build_portfolio};
use crate::web_server::Scope;

fn se(e: StorageError) -> String { e.to_string() }

#[derive(Debug, Clone, Serialize)]
pub struct DashboardData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    pub projection: Projection,
    pub snapshots: Vec<MonthlySnapshot>,
    pub properties: Vec<Property>,
    pub net_worth: NetWorth,
    pub ultimate_target: Option<UltimateTarget>,
    pub projection_interest_enabled: bool,
    pub projection_interest_rate: f64,
    pub currency: String,
    pub badges: HashMap<String, BadgeUnlock>,
    pub positions: Vec<Position>,
    pub portfolios: HashMap<String, Portfolio>,
    /// Relevés des biens, CRD effectif à leur date (`crd_source` : échéancier
    /// des prêts du bien, ou relevés).
    pub property_updates: Vec<PropertyUpdateView>,
    pub portfolio_snapshots: HashMap<String, f64>,
    pub envelope_summaries: Vec<crate::envelopes::EnvelopeSummary>,
    pub allocation: crate::allocation::Allocation,
    pub maturities: Vec<crate::envelopes::MaturityStatus>,
    pub tax_savings: Vec<crate::tax::TaxSaving>,
    pub ceiling_status: Vec<crate::tax::CeilingStatus>,
    pub households: Vec<crate::storage::Household>,
    pub history: Vec<crate::history::DailyPoint>,
    pub period_perf: crate::history::PeriodPerf,
    pub dividends_received: Vec<crate::history::DividendReceived>,
    /// Daily value per account, from each account's grounded date onwards.
    pub account_history: HashMap<String, Vec<crate::history::DailyPoint>>,
    /// Rendement money-weighted (XIRR) « Tout » par compte d'investissement.
    pub account_returns: HashMap<String, crate::history::PerfStat>,
    /// Niveaux (dividendes réinvestis) de chaque indice de référence aux dates
    /// où le front rejoue des flux lui-même : ticker → date → niveau.
    pub benchmark_levels: HashMap<String, std::collections::BTreeMap<chrono::NaiveDate, f64>>,
    /// Journal des opérations du profil (modifiables, supprimables).
    pub operations: Vec<crate::storage::Operation>,
    /// Prêts du profil, dans leur ordre, avec leur échéancier calculé.
    pub loans: Vec<DashboardLoan>,
    /// Versements programmés du profil, dans leur ordre.
    pub plans: Vec<crate::plans::RecurringPlan>,
    /// Échéances à confirmer (ni confirmées ni passées), par date, avec leur
    /// proposition (cours, parts, frais).
    pub due_occurrences: Vec<crate::plans::DueOccurrence>,
    /// Zones géographiques saisies, par ticker (le reste suit la table du front).
    pub ticker_zones: std::collections::BTreeMap<String, Vec<crate::storage::ZoneWeight>>,
    /// Abonnements de consommation du profil, dans l'ordre de saisie.
    pub subscriptions: Vec<crate::storage::Subscription>,
    /// Projets du profil (v9), dans l'ordre de saisie.
    pub projects: Vec<crate::storage::Project>,
    /// Réserve de précaution : ce que les projets ne touchent pas.
    pub project_reserve: f64,
    /// Projet épinglé du profil (v12).
    pub pinned_project: Option<crate::storage::ProjectPin>,
    /// Argent mis de côté par ce profil, sur ses comptes (v10).
    pub project_parts: Vec<crate::storage::ProjectPart>,
    /// Titres suivis dans Marchés (v11), dans l'ordre d'ajout.
    pub watchlist: Vec<crate::storage::WatchItem>,
    /// Alertes de prix (v11).
    pub price_alerts: Vec<crate::storage::PriceAlert>,
    /// Cours des titres suivis et sous alerte.
    pub market_quotes: HashMap<String, quotes::QuoteData>,
}

/// Un prêt tel que saisi (corrections du restant dû et périodes d'assurance
/// comprises) et son calcul au jour du tableau de bord.
#[derive(Debug, Clone, Serialize)]
pub struct DashboardLoan {
    pub loan: Loan,
    pub adjustments: Vec<LoanAdjustment>,
    pub insurance_periods: Vec<LoanInsurancePeriod>,
    pub view: LoanView,
}

pub fn dashboard_loans(data: &AppData, today: NaiveDate) -> Vec<DashboardLoan> {
    data.loans
        .iter()
        .map(|loan| {
            let adjustments: Vec<LoanAdjustment> =
                data.loan_adjustments.iter().filter(|a| a.loan_id == loan.id).cloned().collect();
            let insurance_periods: Vec<LoanInsurancePeriod> =
                data.loan_insurance_periods.iter().filter(|p| p.loan_id == loan.id).cloned().collect();
            let view = crate::loans::loan_view(loan, &adjustments, &insurance_periods, today);
            DashboardLoan { loan: loan.clone(), adjustments, insurance_periods, view }
        })
        .collect()
}

/// Séries quotidiennes du profil, calculées sur le cache de clôtures complété
/// pour ses lignes. Le tableau de bord en a besoin avant d'aller chercher
/// l'historique des indices (les dates à couvrir en dépendent) : elles sont
/// donc calculées une fois, dans `gather_inputs`, et passées telles quelles.
#[derive(Debug, Clone)]
pub struct HistoryParts {
    pub history: Vec<DailyPoint>,
    pub period_perf: PeriodPerf,
    pub account_history: HashMap<String, Vec<DailyPoint>>,
    pub dividends_received: Vec<DividendReceived>,
    pub account_returns: HashMap<String, PerfStat>,
}

impl HistoryParts {
    /// Pur : `prices` = clôtures et dividendes des lignes détenues,
    /// `portfolio_values` = valeur du jour de chaque compte à positions.
    pub fn compute(data: &AppData, prices: &PriceHistory, portfolio_values: &HashMap<String, f64>, today: NaiveDate) -> Self {
        // Cours saisis des lignes sans cotation : des clôtures pour la courbe,
        // sur une copie (le cache des cours est public, ils n'y vont jamais).
        let typed;
        let prices = if data.manual_quotes.is_empty() {
            prices
        } else {
            typed = prices.with_manual(&data.manual_quotes);
            &typed
        };
        let (history, period_perf, account_history) = crate::history::compute_history(data, prices, portfolio_values, today);
        let dividends_received = crate::history::compute_dividends(data, prices);
        let account_returns = crate::history::account_returns(data, &account_history, today);
        HistoryParts { history, period_perf, account_history, dividends_received, account_returns }
    }
}

/// Comparaison aux indices de référence : leur historique (après le
/// complément de l'indice) et leur cours en direct en euros.
#[derive(Debug, Clone)]
pub struct BenchmarkInputs {
    pub prices: PriceHistory,
    pub live: HashMap<String, f64>,
}

/// Tout ce que le tableau de bord lit du monde extérieur (stockage, cours,
/// caches), figé. `assemble_dashboard` n'en tire que du calcul.
#[derive(Debug, Clone)]
pub struct DashboardInputs {
    pub profile: String,
    /// Données du profil, relues après les écritures du propriétaire
    /// (instantanés de fin de mois, historique de parts semé).
    pub data: AppData,
    /// Lignes de chaque compte valorisées aux cours en direct, au chargement.
    pub portfolios: HashMap<String, Portfolio>,
    pub history: HistoryParts,
    /// None : pas de comparaison (hors euro, ou aucun compte d'investissement).
    pub benchmark: Option<BenchmarkInputs>,
    /// Tous les foyers fiscaux de l'instance, dans l'ordre du fichier
    /// (vide si illisible).
    pub households: Vec<Household>,
    /// Données des déclarants des foyers du profil.
    pub declarants: crate::tax::Declarants,
    /// Échéances dues, proposées sur le cache des clôtures.
    pub due: Vec<crate::plans::DueOccurrence>,
    /// Cours des titres suivis et des titres sous alerte (Marchés).
    pub market_quotes: HashMap<String, quotes::QuoteData>,
}

/// Titres suivis, sous alerte et détenus du profil, chacun une fois : leurs
/// cours du jour (et leur devise) vont dans `market_quotes`.
pub fn market_tickers(data: &AppData) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let held = data.positions.iter().map(|p| &p.ticker);
    for t in data.watchlist.iter().map(|w| &w.ticker).chain(data.price_alerts.iter().map(|a| &a.ticker)).chain(held) {
        if !out.contains(t) {
            out.push(t.clone());
        }
    }
    out
}

fn market_quotes_of(data: &AppData, quotes: &HashMap<String, quotes::QuoteData>) -> HashMap<String, quotes::QuoteData> {
    market_tickers(data).into_iter().filter_map(|t| quotes.get(&t).map(|q| (t, q.clone()))).collect()
}

/// Dates où le front peut avoir à rejouer des flux sur un indice, plus celles
/// des flux de chaque rendement calculé (fenêtres + comptes).
pub fn benchmark_dates(
    data: &AppData,
    account_history: &HashMap<String, Vec<DailyPoint>>,
    period_perf: &PeriodPerf,
    account_returns: &HashMap<String, PerfStat>,
    today: NaiveDate,
) -> BTreeSet<NaiveDate> {
    let mut dates = crate::benchmark::replay_dates(data, account_history, today);
    let windows = [&period_perf.m1, &period_perf.m3, &period_perf.y1, &period_perf.ytd, &period_perf.all];
    dates.extend(crate::benchmark::flow_dates(windows.into_iter().flatten().chain(account_returns.values())));
    dates
}

/// Lignes de chaque compte à positions, valorisées avec `quotes`.
pub fn build_portfolios(data: &AppData, quotes: &HashMap<String, quotes::QuoteData>) -> HashMap<String, Portfolio> {
    let mut portfolios: HashMap<String, Portfolio> = HashMap::new();
    for account in &data.accounts {
        let positions: Vec<_> = data.positions.iter()
            .filter(|p| p.account_id == account.id)
            .cloned()
            .collect();
        if !positions.is_empty() {
            let portfolio = build_portfolio(positions, quotes, &data.manual_quotes, &data.currency);
            portfolios.insert(account.id.clone(), portfolio);
        }
    }
    portfolios
}

fn portfolio_values(portfolios: &HashMap<String, Portfolio>) -> HashMap<String, f64> {
    portfolios.iter().map(|(id, p)| (id.clone(), p.total_value)).collect()
}

fn in_profile_households<'a>(all: &'a [Household], profile: &str) -> Vec<&'a Household> {
    all.iter().filter(|h| h.declarants.iter().any(|d| d.profile_id == profile)).collect()
}

/// The full `DashboardData` payload served by `GET /api/all/{profile}`:
/// `gather_inputs` (I/O) then `assemble_dashboard` (pure).
///
/// `scope` is the caller's access: owner vs a read-only share link. Read-only
/// scope must skip all owner-only side effects (snapshot persistence,
/// price-history save) — everything else runs identically regardless of scope.
pub async fn build_dashboard_data(ctx: &AppCtx, profile: &str, scope: Scope) -> Result<DashboardData, String> {
    let today = Local::now().date_naive();
    let inputs = gather_inputs(ctx, profile, scope, today).await?;
    Ok(assemble_dashboard(inputs, today))
}

/// Everything the dashboard reads: load data, ensure quotes/FX are cached,
/// build per-account portfolios, lazily persist previous-month snapshots
/// (owner), seed legacy shares histories (owner), fill the price cache's
/// missing tail, compute the daily series, fill the benchmark indices'
/// history, then the fiscal households and their declarants' data.
pub async fn gather_inputs(ctx: &AppCtx, profile: &str, scope: Scope, today: NaiveDate) -> Result<DashboardInputs, String> {
    let store = &*ctx.store;
    let cache = &ctx.quotes;
    let data = store.load_data(profile).map_err(se)?;

    // Comparaison à un indice : seulement s'il y a un rendement à comparer, et
    // en euros (les ETF de référence sont cotés en euros).
    let benchmark_on = data.currency == "EUR" && data.accounts.iter().any(|a| a.envelope_type.is_investment());

    // Ensure quotes are loaded before reading cache
    let mut tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
    if benchmark_on {
        tickers.extend(crate::benchmark::BENCHMARK_TICKERS.iter().map(|t| t.to_string()));
    }
    tickers.extend(market_tickers(&data));
    quotes::ensure_loaded(cache, &tickers).await;
    // Ensure FX pairs for any non-base quote currencies, so foreign positions
    // convert to the base currency instead of being summed at face value.
    let fx = { let c = cache.read().await; portfolio::needed_fx_tickers(&c.quotes, &data.currency) };
    if !fx.is_empty() { quotes::ensure_loaded(cache, &fx).await; }

    // Build portfolio values from quote cache
    let portfolios = { let c = cache.read().await; build_portfolios(&data, &c.quotes) };
    let portfolio_values = portfolio_values(&portfolios);

    // Lazily create portfolio snapshots for previous month if missing
    let prev_month = {
        let now = today;
        if now.month() == 1 {
            format!("{}-12", now.year() - 1)
        } else {
            format!("{}-{:02}", now.year(), now.month() - 1)
        }
    };
    let mut snapshot_created = false;
    if let Some(last_day) = crate::history::month_end(&prev_month) {
        let mut missing_tickers: Vec<String> = Vec::new();
        let mut accounts_needing_snapshot: Vec<String> = Vec::new();
        for account in &data.accounts {
            let positions: Vec<_> = data.positions.iter()
                .filter(|p| p.account_id == account.id)
                .collect();
            if positions.is_empty() { continue; }
            // No line held at month end (all typed in afterwards): nothing to
            // observe, and no Yahoo fetch for it.
            if positions.iter().all(|p| crate::history::held_at(p, last_day).is_none()) { continue; }
            let key = format!("{}_{}", prev_month, account.id);
            if data.portfolio_snapshots.contains_key(&key) { continue; }
            accounts_needing_snapshot.push(account.id.clone());
            for pos in positions {
                if !missing_tickers.contains(&pos.ticker) {
                    missing_tickers.push(pos.ticker.clone());
                }
            }
        }
        if !missing_tickers.is_empty() {
            let historical = quotes::fetch_historical_quotes(&missing_tickers, last_day).await;
            if !historical.is_empty() {
                let mut new_snapshots = std::collections::HashMap::new();
                for account_id in &accounts_needing_snapshot {
                    let positions: Vec<&Position> = data.positions.iter()
                        .filter(|p| &p.account_id == account_id)
                        .collect();
                    if let Some(value) = crate::history::month_end_snapshot_value(&positions, &historical, last_day) {
                        new_snapshots.insert(format!("{}_{}", prev_month, account_id), value);
                    }
                }
                if scope == Scope::Owner {
                    let _ = ops::insert_portfolio_snapshots(store, profile, new_snapshots);
                    snapshot_created = true;
                }
            }
        }
    }
    // Reload data if snapshots were created
    let data = if snapshot_created {
        store.load_data(profile).unwrap_or(data)
    } else {
        data
    };

    // Seed shares_history for legacy positions (one-shot, cheap no-op after)
    // For read-only tokens we skip the write (and the reload) — computation is unaffected.
    let data = if scope == Scope::Owner && data.positions.iter().any(|p| p.shares_history.is_empty()) {
        if let Err(e) = ops::seed_shares_history(store, profile) {
            eprintln!("[scrat] seed_shares_history failed: {}", e);
        }
        store.load_data(profile).unwrap_or(data)
    } else {
        data
    };

    // Daily history: fill the price cache's missing tail, then compute
    let mut price_hist = ctx.prices.load();
    if let Some(earliest) = crate::history::earliest_date(&data) {
        let mut hist_tickers: Vec<String> = data.positions.iter().map(|p| p.ticker.clone()).collect();
        hist_tickers.sort();
        hist_tickers.dedup();
        if crate::price_history::ensure_price_history(&mut price_hist, &hist_tickers, earliest, today).await
            && scope == Scope::Owner
        {
            ctx.prices.save(&price_hist);
        }
    }
    let history = HistoryParts::compute(&data, &price_hist, &portfolio_values, today);
    let due = crate::plans::due_occurrences(&data, &price_hist, today);

    // Les mêmes flux rejoués sur chaque indice (benchmark.rs), et les niveaux
    // aux dates où le front rejoue lui-même (foyer fusionné, fenêtres d'un compte).
    let benchmark = if benchmark_on {
        let dates = benchmark_dates(&data, &history.account_history, &history.period_perf, &history.account_returns, today);
        if let Some(first) = dates.first().copied() {
            if crate::benchmark::ensure_index_history(&mut price_hist, first, today).await && scope == Scope::Owner {
                ctx.prices.save(&price_hist);
            }
        }
        let live: HashMap<String, f64> = {
            let c = cache.read().await;
            crate::benchmark::BENCHMARK_TICKERS
                .iter()
                .filter_map(|t| c.quotes.get(*t).filter(|q| q.currency == "EUR").map(|q| (t.to_string(), q.price)))
                .collect()
        };
        Some(BenchmarkInputs { prices: price_hist, live })
    } else {
        None
    };

    // Foyers fiscaux : le fichier est global à l'instance ; seuls ceux dont ce
    // profil est déclarant sont gardés (assemble_dashboard), et seules les
    // données de leurs déclarants sont lues.
    let households = match ctx.store.households() {
        Ok(h) => h.households,
        Err(e) => {
            eprintln!("[scrat] tax: could not compute household savings: {e}");
            eprintln!("[scrat] tax: could not compute household ceilings: {e}");
            Vec::new()
        }
    };
    // Les foyers dont on calcule l'économie d'impôt : ceux qui portent l'id
    // d'un foyer du profil (assemble_dashboard filtre de la même façon).
    let taxed: Vec<Household> = {
        let ids: Vec<&str> = in_profile_households(&households, profile).iter().map(|h| h.id.as_str()).collect();
        households.iter().filter(|h| ids.contains(&h.id.as_str())).cloned().collect()
    };
    let declarants = tax::load_declarant_data(store, &taxed);

    let market_quotes = { let c = cache.read().await; market_quotes_of(&data, &c.quotes) };
    Ok(DashboardInputs { profile: profile.to_string(), data, portfolios, history, benchmark, households, declarants, due, market_quotes })
}

/// Les entrées du tableau de bord sans réseau ni écriture : données lues du
/// store, cours (`quotes`) et clôtures (`prices`) fournis tels quels. Pour
/// comparer deux backends (`--verify-storage`) : mêmes cours, mêmes clôtures,
/// même jour → un écart ne peut venir que des données.
pub fn frozen_inputs(
    store: &dyn crate::storage::Store,
    profile: &str,
    quotes: &HashMap<String, quotes::QuoteData>,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<DashboardInputs, StorageError> {
    let data = store.load_data(profile)?;
    let benchmark_on = data.currency == "EUR" && data.accounts.iter().any(|a| a.envelope_type.is_investment());
    let portfolios = build_portfolios(&data, quotes);
    let history = HistoryParts::compute(&data, prices, &portfolio_values(&portfolios), today);
    let benchmark = benchmark_on.then(|| BenchmarkInputs {
        prices: prices.clone(),
        live: crate::benchmark::BENCHMARK_TICKERS
            .iter()
            .filter_map(|t| quotes.get(*t).filter(|q| q.currency == "EUR").map(|q| (t.to_string(), q.price)))
            .collect(),
    });
    let households = store.households()?.households;
    let taxed: Vec<Household> = {
        let ids: Vec<&str> = in_profile_households(&households, profile).iter().map(|h| h.id.as_str()).collect();
        households.iter().filter(|h| ids.contains(&h.id.as_str())).cloned().collect()
    };
    let declarants = tax::load_declarant_data(store, &taxed);
    let due = crate::plans::due_occurrences(&data, prices, today);
    let market_quotes = market_quotes_of(&data, quotes);
    Ok(DashboardInputs { profile: profile.to_string(), data, portfolios, history, benchmark, households, declarants, due, market_quotes })
}

/// Pure: the dashboard of `inputs.profile` on `today`. Same inputs, same
/// output — whatever the storage backend they were read from.
pub fn assemble_dashboard(inputs: DashboardInputs, today: NaiveDate) -> DashboardData {
    let DashboardInputs { profile, data, portfolios, history, benchmark, households: all_households, declarants, due, market_quotes } = inputs;
    let HistoryParts { history, mut period_perf, account_history, dividends_received, mut account_returns } = history;
    let portfolio_values = portfolio_values(&portfolios);

    let benchmark_levels = match &benchmark {
        Some(b) => {
            let dates = benchmark_dates(&data, &account_history, &period_perf, &account_returns, today);
            let PeriodPerf { m1, m3, y1, ytd, all } = &mut period_perf;
            let stats: Vec<&mut PerfStat> = [m1, m3, y1, ytd, all]
                .into_iter()
                .filter_map(|w| w.as_mut())
                .chain(account_returns.values_mut())
                .collect();
            crate::benchmark::attach_all(&data.currency, &b.prices, &dates, today, &b.live, stats)
        }
        None => HashMap::new(),
    };

    let maturities = crate::envelopes::compute_maturities(&data, today);
    let line_gains: HashMap<String, f64> =
        portfolios.iter().map(|(id, p)| (id.clone(), p.total_gain)).collect();
    let gain_by_account = crate::exit_tax::taxable_gain_by_account(&data, &portfolio_values, &line_gains);
    let matured: std::collections::HashSet<String> =
        maturities.iter().filter(|m| m.matured).map(|m| m.account_id.clone()).collect();
    let mut net_worth = compute_net_worth(&data, &portfolio_values, today);

    let mut allocation = crate::allocation::compute_allocation(&data, &portfolios, net_worth.total_equity);
    allocation.rebalance = crate::allocation::rebalance(&data, &portfolios, &gain_by_account);

    // Foyers fiscaux : seulement ceux dont ce profil est déclarant. Le fichier
    // est global à l'instance ; sans ce filtre, le payload d'un profil exposait
    // les revenus imposables des autres foyers (le front n'utilise que les siens).
    let households: Vec<Household> = in_profile_households(&all_households, &profile).into_iter().cloned().collect();
    let year = today.year();
    // Foyers fiscaux du profil : son foyer marié, ou le sien seul en couple
    // (foyer_fiscal.rs). La vue foyer réunit ceux de chaque membre.
    let units: Vec<Household> = households.iter().filter_map(|h| crate::foyer_fiscal::unit_of(h, &profile)).collect();
    let tax_savings: Vec<_> = units.iter().map(|u| crate::tax::compute_tax_saving(u, &declarants, year)).collect();
    let ceiling_status: Vec<_> = units.iter().map(|u| crate::tax::ceiling_status(u, &declarants, year)).collect();

    // TMI du foyer fiscal du profil (PER : versements déduits imposés au barème à la sortie).
    let tmi = tax_savings.first().filter(|s| s.complete).map(|s| s.marginal_rate);
    // Comptes, puis plus-value des biens (résidence secondaire, locatif).
    net_worth.latent_exit_tax = crate::exit_tax::latent_exit_tax(&data, &gain_by_account, &matured, tmi)
        + crate::exit_tax::property_exit_tax(&data, today).values().sum::<f64>();

    DashboardData {
        accounts: data.accounts.clone(),
        entries: data.entries.clone(),
        projection: compute_projection(&data, today, &portfolio_values),
        snapshots: compute_monthly_snapshots(&data),
        properties: data.properties.clone(),
        net_worth,
        ultimate_target: data.ultimate_target.clone(),
        projection_interest_enabled: data.projection_interest_enabled,
        projection_interest_rate: data.projection_interest_rate,
        currency: data.currency.clone(),
        badges: data.badges.clone(),
        positions: data.positions.clone(),
        portfolios,
        property_updates: crate::property_equity::statement_views(&data),
        portfolio_snapshots: data.portfolio_snapshots.clone(),
        envelope_summaries: crate::envelopes::compute_envelope_summaries(&data),
        allocation,
        maturities,
        tax_savings,
        ceiling_status,
        households,
        history, period_perf, dividends_received, account_history, account_returns, benchmark_levels,
        operations: data.operations.clone(),
        loans: dashboard_loans(&data, today),
        plans: data.plans.clone(),
        due_occurrences: due,
        ticker_zones: data.ticker_zones.clone(),
        subscriptions: data.subscriptions.clone(),
        projects: data.projects.clone(),
        project_reserve: data.project_reserve,
        pinned_project: data.pinned_project.clone(),
        project_parts: data.project_parts.clone(),
        watchlist: data.watchlist.clone(),
        price_alerts: data.price_alerts.clone(),
        market_quotes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{ops, CeilingMode, Declarant, EnvelopeType, JsonStore, Profile, Store};
    use crate::testutil::TempDir;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn market_quotes_carry_held_lines_too() {
        use crate::storage::{Position, WatchItem};
        let pos = |t: &str| Position {
            id: t.into(), account_id: "pea".into(), ticker: t.into(), label: t.into(), shares: 1.0, avg_cost: 1.0,
            shares_history: vec![], asset_class: None, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        };
        let data = AppData {
            positions: vec![pos("CW8.PA")],
            watchlist: vec![WatchItem { ticker: "AI.PA".into(), label: "Air Liquide".into(), added_at: d("2026-09-01"), modified_at: chrono::Utc::now() }],
            ..AppData::empty()
        };
        let q = |p: f64| quotes::QuoteData { price: p, change_pct: 0.0, currency: "EUR".into(), updated_at: String::new() };
        let all: HashMap<String, quotes::QuoteData> = [("CW8.PA".to_string(), q(500.0)), ("AI.PA".to_string(), q(190.0)), ("TTE.PA".to_string(), q(60.0))].into();
        let mut got: Vec<String> = market_quotes_of(&data, &all).into_keys().collect();
        got.sort();
        assert_eq!(got, ["AI.PA", "CW8.PA"]);
    }

    fn household(id: &str, members: &[&str]) -> Household {
        Household {
            id: id.into(),
            label: id.into(),
            parts: members.len() as f64,
            declarants: members
                .iter()
                .map(|p| Declarant { profile_id: (*p).into(), taxable_income: 40_000.0, ceiling_mode: CeilingMode::Estimated, ceiling_amount: None, ..Default::default() })
                .collect(),
            mutualize_ceilings: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            ..Default::default()
        }
    }

    /// Entrées figées (sans réseau) : aucun cours en direct, cache de clôtures
    /// vide — comme le vérificateur (`--verify-storage --offline`).
    fn frozen_inputs(store: &dyn Store, profile: &str, today: NaiveDate) -> DashboardInputs {
        super::frozen_inputs(store, profile, &HashMap::new(), &PriceHistory::default(), today).unwrap()
    }

    #[test]
    fn assemble_dashboard_is_a_pure_function_of_its_inputs() {
        let dir = TempDir::new("assemble-pure");
        let s = JsonStore::new(dir.path());
        for id in ["eva", "regis", "bianca"] {
            ops::add_profile(&s, Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }).unwrap();
        }
        let pea = ops::add_account(&s, "eva", "PEA".into(), EnvelopeType::Pea, 1000.0, 0.0, None, Some(1000.0)).unwrap();
        let per = ops::add_account(&s, "eva", "PER".into(), EnvelopeType::Per, 0.0, 0.0, None, None).unwrap();
        ops::add_entry(&s, "eva", pea.id.clone(), d("2026-03-31"), 200.0, 1250.0, false).unwrap();
        ops::add_entry(&s, "eva", per.id.clone(), d("2026-06-30"), 3000.0, 3000.0, true).unwrap();
        ops::add_position(&s, "eva", pea.id.clone(), "CW8.PA".into(), "MSCI World".into(), 2.0, 500.0).unwrap();
        ops::set_household(&s, household("couple", &["eva", "regis"])).unwrap();
        ops::set_household(&s, household("solo", &["bianca"])).unwrap();
        let before = std::fs::read(dir.path().join("eva").join("data.json")).unwrap();

        let today = d("2026-11-12");
        let first = serde_json::to_value(assemble_dashboard(frozen_inputs(&s, "eva", today), today)).unwrap();
        let again = serde_json::to_value(assemble_dashboard(frozen_inputs(&s, "eva", today), today)).unwrap();
        assert_eq!(first, again, "mêmes entrées, même tableau de bord");
        assert_eq!(std::fs::read(dir.path().join("eva").join("data.json")).unwrap(), before, "aucune écriture");

        // Seuls les foyers du profil, et leur économie d'impôt (versement PER déductible).
        assert_eq!(first["households"].as_array().unwrap().len(), 1);
        assert_eq!(first["households"][0]["id"], "couple");
        assert_eq!(first["tax_savings"].as_array().unwrap().len(), 1);
        assert_eq!(first["tax_savings"][0]["total_deductible"], 3000.0);
        assert_eq!(first["ceiling_status"][0]["household_id"], "couple");
        assert!(first["households"][0].get("status").is_none(), "mariés ou pacsés : statut par défaut, non écrit");
        // Sans cours ni historique : la ligne est valorisée à son coût.
        assert_eq!(first["portfolios"][pea.id.as_str()]["total_value"], 1000.0);
        assert_eq!((first["plans"].as_array().unwrap().len(), first["due_occurrences"].as_array().unwrap().len()), (0, 0));
    }

    /// En couple : le profil reçoit son foyer fiscal seul (ses parts, sa TMI,
    /// son plafond sans mutualisation) ; le foyer, lui, reste entier.
    #[test]
    fn a_cohabiting_profile_gets_its_own_tax_household() {
        let dir = TempDir::new("dashboard-cohabiting");
        let s = JsonStore::new(dir.path());
        for id in ["eva", "regis"] {
            ops::add_profile(&s, Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }).unwrap();
        }
        let per = ops::add_account(&s, "eva", "PER".into(), EnvelopeType::Per, 0.0, 0.0, None, None).unwrap();
        ops::add_entry(&s, "eva", per.id.clone(), d("2026-06-30"), 1000.0, 1000.0, true).unwrap();
        let mut h = household("couple", &["eva", "regis"]);
        h.declarants[0].taxable_income = 20_000.0;
        h.declarants[1].taxable_income = 60_000.0;
        h.declarants[1].children = Some(1);
        h.mutualize_ceilings = true;
        h.status = crate::storage::CoupleStatus::Cohabiting;
        ops::set_household(&s, h).unwrap();

        let today = d("2026-11-12");
        let eva = serde_json::to_value(assemble_dashboard(frozen_inputs(&s, "eva", today), today)).unwrap();
        assert_eq!(eva["households"][0]["status"], "cohabiting");
        assert_eq!(eva["households"][0]["declarants"].as_array().unwrap().len(), 2);
        assert_eq!(eva["tax_savings"].as_array().unwrap().len(), 1);
        assert_eq!(eva["tax_savings"][0]["household_id"], "couple/eva");
        assert_eq!(eva["tax_savings"][0]["marginal_rate"], 0.11);
        assert_eq!(eva["tax_savings"][0]["total_deductible"], 1000.0);
        assert_eq!(eva["ceiling_status"][0]["mutualized"], false);
        let regis = serde_json::to_value(assemble_dashboard(frozen_inputs(&s, "regis", today), today)).unwrap();
        assert_eq!(regis["tax_savings"][0]["household_id"], "couple/regis");
        assert_eq!(regis["tax_savings"][0]["marginal_rate"], 0.30);
        assert_eq!(regis["tax_savings"][0]["total_deductible"], 0.0);
    }

    #[test]
    fn the_dashboard_lists_plans_and_their_due_dates_with_the_proposal() {
        let dir = TempDir::new("dashboard-plans");
        let s = JsonStore::new(dir.path());
        ops::add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::replace_data(&s, "eva", crate::storage::contract::rich_data()).unwrap();
        let mut prices = PriceHistory::default();
        prices.merge_prices("CW8.PA", [(d("2026-01-30"), 50.0), (d("2026-04-29"), 60.0)].into_iter().collect());
        let today = d("2026-05-15");
        let dash = assemble_dashboard(super::frozen_inputs(&s, "eva", &HashMap::new(), &prices, today).unwrap(), today);
        assert_eq!(dash.plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["dca", "a-versement"]);
        // Fins de mois depuis janvier, février et mars enregistrés ; le plan en pause ne propose rien.
        let due: Vec<(&str, NaiveDate)> = dash.due_occurrences.iter().map(|o| (o.plan_id.as_str(), o.date)).collect();
        assert_eq!(due, [("dca", d("2026-01-31")), ("dca", d("2026-04-30"))]);
        // 250 € sur PEA : 4 parts à 50 €, Découverte plafonné à 0,5 % de l'ordre de 200 € : 1 €.
        let p = &dash.due_occurrences[0].proposal;
        assert_eq!((p.price, p.shares, p.fees, p.cost, p.remainder), (Some(50.0), Some(4.0), 1.0, 201.0, 49.0));
        assert_eq!(dash.due_occurrences[1].proposal.price_date, Some(d("2026-04-29")));
        // Les abonnements passent tels quels, dans l'ordre de saisie.
        assert_eq!(dash.subscriptions.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["box", "prime"]);
        // Les projets aussi, avec la réserve.
        assert_eq!(dash.projects.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["apport", "voiture", "residence", "montre"]);
        assert_eq!(dash.project_reserve, 5_000.0);
        assert_eq!(dash.pinned_project.as_ref().map(|p| p.project_id.as_str()), Some("cuisine"));
    }
}
