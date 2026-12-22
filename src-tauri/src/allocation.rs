//! Répartition du patrimoine par classes d'actifs réelles.
//!
//! Convention (net_worth.rs) : latest_balance = cash hors titres ; les
//! positions valorisées s'ajoutent par-dessus. Précédence : override
//! explicite > règle d'enveloppe > « À classer ».

use crate::commands::portfolio::{Portfolio, PortfolioLine};
use crate::storage::{self, Account, AppData, AssetClass, EnvelopeType};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
pub struct AllocationSlice {
    pub asset_class: AssetClass,
    pub amount: f64,
    /// Pourcentage du patrimoine total (« À classer » inclus au dénominateur).
    pub pct: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UnclassifiedKind {
    Account,
    Position,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnclassifiedItem {
    pub id: String,
    pub kind: UnclassifiedKind,
    pub label: String,
    pub amount: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Allocation {
    /// Une tranche par classe non vide, triées par montant décroissant.
    pub slices: Vec<AllocationSlice>,
    /// Éléments sans règle fiable ni override, en attente de classement.
    pub unclassified: Vec<UnclassifiedItem>,
    pub total: f64,
    /// Écart à l'allocation cible et coût d'une vente pour la rejoindre ;
    /// None sans cible (lot D, P5).
    pub rebalance: Option<Rebalance>,
}

/// Une classe d'actifs face à sa cible, sur le patrimoine financier classé.
#[derive(Debug, Clone, Serialize)]
pub struct RebalanceRow {
    pub asset_class: AssetClass,
    pub amount: f64,
    /// Part actuelle de la base, en %.
    pub pct: f64,
    /// Part visée, en % (0 : classe détenue sans cible).
    pub target_pct: f64,
    /// Montant − cible : négatif sous la cible, positif au-dessus.
    pub gap: f64,
    /// Impôt si l'on vendait l'excédent (gap > 0), au moins cher : rien dans
    /// une enveloppe (arbitrage dans un PEA, une AV, un PER, un PEE) ni sur un
    /// livret ou des espèces ; le PFU sur la part de plus-value d'une ligne de
    /// CTO ou d'un compte crypto.
    pub sale_tax: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Rebalance {
    /// Patrimoine financier classé : hors immobilier (on ne vend pas un bien
    /// pour rééquilibrer) et hors « à classer » (contenu inconnu).
    pub base: f64,
    /// Classes ciblées ou détenues, par part visée puis montant décroissants.
    pub rows: Vec<RebalanceRow>,
    pub sale_tax: f64,
}

/// Classe automatique de la part cash d'un compte. None = pas de règle
/// fiable (PER/PEE/Other : contenu réel inconnaissable) → « À classer ».
fn cash_class(envelope: EnvelopeType) -> Option<AssetClass> {
    match envelope {
        EnvelopeType::LivretA | EnvelopeType::Ldds | EnvelopeType::Lep | EnvelopeType::Pel => {
            Some(AssetClass::MoneyMarket)
        }
        EnvelopeType::AssuranceVie => Some(AssetClass::FundsEuro),
        EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::Cto => Some(AssetClass::Cash),
        EnvelopeType::Per | EnvelopeType::Pee | EnvelopeType::Other => None,
    }
}

/// Classe de la part cash d'un compte : override, sinon règle d'enveloppe.
fn account_class(account: &Account) -> Option<AssetClass> {
    account.asset_class.or_else(|| cash_class(account.envelope_type))
}

/// Classe d'une ligne : override, sinon actions.
fn line_class(line: &PortfolioLine) -> AssetClass {
    line.position.asset_class.unwrap_or(AssetClass::Stocks)
}

/// Valeur d'une ligne (repli prix de revient quand la quote manque).
fn line_value(line: &PortfolioLine) -> f64 {
    line.market_value.unwrap_or(line.position.shares * line.position.avg_cost)
}

pub fn compute_allocation(
    data: &AppData,
    portfolios: &HashMap<String, Portfolio>,
    total_equity: f64,
) -> Allocation {
    let mut by_class: HashMap<AssetClass, f64> = HashMap::new();
    let mut unclassified: Vec<UnclassifiedItem> = Vec::new();

    // Part cash de chaque compte.
    for account in &data.accounts {
        let cash = storage::latest_balance(data, account);
        if cash <= 0.0 {
            continue;
        }
        match account_class(account) {
            Some(class) => *by_class.entry(class).or_insert(0.0) += cash,
            None => unclassified.push(UnclassifiedItem {
                id: account.id.clone(),
                kind: UnclassifiedKind::Account,
                label: account.label.clone(),
                amount: cash,
            }),
        }
    }

    // Positions valorisées (repli prix de revient quand la quote manque).
    for portfolio in portfolios.values() {
        for line in &portfolio.lines {
            let value = line_value(line);
            if value <= 0.0 {
                continue;
            }
            *by_class.entry(line_class(line)).or_insert(0.0) += value;
        }
    }

    // Immobilier net — même convention que net_worth (équité déjà calculée).
    if total_equity > 0.0 {
        *by_class.entry(AssetClass::RealEstate).or_insert(0.0) += total_equity;
    }

    let unclassified_total: f64 = unclassified.iter().map(|u| u.amount).sum();
    let total: f64 = by_class.values().sum::<f64>() + unclassified_total;

    let mut slices: Vec<AllocationSlice> = by_class
        .into_iter()
        .map(|(asset_class, amount)| AllocationSlice {
            asset_class,
            amount,
            pct: if total > 0.0 { amount / total * 100.0 } else { 0.0 },
        })
        .collect();
    slices.sort_by(|a, b| b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal));
    unclassified.sort_by(|a, b| b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal));

    Allocation { slices, unclassified, total, rebalance: None }
}

/// Un avoir financier classé et la part de sa valeur qu'une vente imposerait
/// (None : vente sans impôt).
struct Held {
    class: AssetClass,
    amount: f64,
    taxed_share: Option<f64>,
}

/// Impôt de la vente de `amount` parmi `held` (une seule classe), au moins
/// cher : d'abord ce qui se vend sans impôt, puis les lignes imposables par
/// part de plus-value croissante.
fn sale_tax(amount: f64, held: &[&Held]) -> f64 {
    let free: f64 = held.iter().filter(|h| h.taxed_share.is_none()).map(|h| h.amount).sum();
    let mut left = amount - free;
    let mut taxed: Vec<(f64, f64)> = held.iter().filter_map(|h| h.taxed_share.map(|s| (s, h.amount))).collect();
    taxed.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut tax = 0.0;
    for (share, value) in taxed {
        if left <= 0.0 {
            break;
        }
        let sold = left.min(value);
        tax += sold * share * crate::exit_tax::PFU_RATE;
        left -= sold;
    }
    tax
}

/// Écart à l'allocation cible du profil (lot D, P5) : par classe, la part
/// actuelle et la part visée du patrimoine financier classé, l'écart en euros,
/// et l'impôt d'une vente de l'excédent. On montre l'écart et son coût, jamais
/// quoi acheter. `gain_by_account` : base imposable d'un compte crypto
/// (exit_tax::taxable_gain_by_account). None sans cible.
pub fn rebalance(
    data: &AppData,
    portfolios: &HashMap<String, Portfolio>,
    gain_by_account: &HashMap<String, f64>,
) -> Option<Rebalance> {
    if data.allocation_targets.is_empty() {
        return None;
    }
    let portfolio_value = |id: &str| portfolios.get(id).map_or(0.0, |p| p.lines.iter().map(line_value).sum::<f64>());
    let mut held: Vec<Held> = Vec::new();
    for account in &data.accounts {
        let cash = storage::latest_balance(data, account);
        let Some(class) = account_class(account) else { continue };
        if cash <= 0.0 {
            continue;
        }
        // Espèces, livret, enveloppe : sans impôt. Compte crypto : sa plus-value.
        let taxed_share = crate::exit_tax::is_crypto(account).then(|| {
            let value = cash + portfolio_value(&account.id);
            let gain = gain_by_account.get(&account.id).copied().unwrap_or(0.0);
            if value > 0.0 { (gain.max(0.0) / value).min(1.0) } else { 0.0 }
        });
        held.push(Held { class, amount: cash, taxed_share });
    }
    for portfolio in portfolios.values() {
        for line in &portfolio.lines {
            let value = line_value(line);
            if value <= 0.0 {
                continue;
            }
            let account = data.accounts.iter().find(|a| a.id == line.position.account_id);
            let taxed = account.is_some_and(|a| a.envelope_type == EnvelopeType::Cto || crate::exit_tax::is_crypto(a));
            let cost = line.position.shares * line.position.avg_cost;
            let taxed_share = taxed.then(|| ((value - cost).max(0.0) / value).min(1.0));
            held.push(Held { class: line_class(line), amount: value, taxed_share });
        }
    }
    held.retain(|h| h.class != AssetClass::RealEstate);

    let base: f64 = held.iter().map(|h| h.amount).sum();
    let mut classes: Vec<AssetClass> = data.allocation_targets.iter().map(|t| t.asset_class).collect();
    for h in &held {
        if !classes.contains(&h.class) {
            classes.push(h.class);
        }
    }
    classes.retain(|c| *c != AssetClass::RealEstate);
    let mut rows: Vec<RebalanceRow> = classes
        .into_iter()
        .map(|asset_class| {
            let of_class: Vec<&Held> = held.iter().filter(|h| h.class == asset_class).collect();
            let amount: f64 = of_class.iter().map(|h| h.amount).sum();
            let target_pct = data.allocation_targets.iter().find(|t| t.asset_class == asset_class).map_or(0.0, |t| t.pct);
            let gap = amount - target_pct / 100.0 * base;
            RebalanceRow {
                asset_class,
                amount,
                pct: if base > 0.0 { amount / base * 100.0 } else { 0.0 },
                target_pct,
                gap,
                sale_tax: if gap > 0.0 { sale_tax(gap, &of_class) } else { 0.0 },
            }
        })
        .collect();
    rows.sort_by(|a, b| {
        b.target_pct
            .partial_cmp(&a.target_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal))
    });
    let sale_tax = rows.iter().map(|r| r.sale_tax).sum();
    Some(Rebalance { base, rows, sale_tax })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::portfolio::PortfolioLine;
    use crate::storage::{Account, Position};
    use chrono::{NaiveDate, Utc};

    fn base_data() -> AppData {
        AppData {
            schema_version: 0,
            accounts: vec![],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            pinned_project: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: Utc::now(),
            operations: vec![],
            loans: vec![],
            loan_adjustments: vec![],
            loan_insurance_periods: vec![],
            plans: vec![],
            plan_occurrences: vec![],
            imports: vec![],
            ticker_zones: Default::default(),
            seen_insights: Default::default(),
            allocation_targets: Default::default(),
            subscriptions: Default::default(),
            projects: Default::default(),
            project_reserve: 0.0,
            project_parts: Default::default(),
            watchlist: Default::default(),
            price_alerts: Default::default(),
            manual_quotes: Default::default(),
        }
    }

    fn account(id: &str, envelope: EnvelopeType, initial: f64, class: Option<AssetClass>) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance: initial,
            target: 0.0,
            color: "#fff".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type: envelope,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: class,
            modified_at: Utc::now(),
            abroad: false, for_projects: None,
        }
    }

    fn position(id: &str, account_id: &str, shares: f64, avg_cost: f64, class: Option<AssetClass>) -> Position {
        Position {
            id: id.into(),
            account_id: account_id.into(),
            ticker: id.into(),
            label: id.into(),
            shares,
            avg_cost,
            shares_history: vec![],
            asset_class: class,
            modified_at: Utc::now(),
        }
    }

    /// Portfolio minimal : (position, market_value éventuel) par ligne.
    fn portfolio_of(lines: Vec<(Position, Option<f64>)>) -> Portfolio {
        let lines: Vec<PortfolioLine> = lines
            .into_iter()
            .map(|(position, market_value)| PortfolioLine {
                position,
                current_price: None,
                change_pct: None,
                market_value,
                unrealized_gain: None,
                unrealized_gain_pct: None,
                manual_price_date: None,
            })
            .collect();
        Portfolio { lines, total_cost: 0.0, total_value: 0.0, total_gain: 0.0, total_gain_pct: 0.0 }
    }

    fn amount_of(alloc: &Allocation, class: AssetClass) -> f64 {
        alloc.slices.iter().find(|s| s.asset_class == class).map(|s| s.amount).unwrap_or(0.0)
    }

    #[test]
    fn livret_cash_is_money_market() {
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 10_000.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::MoneyMarket), 10_000.0);
        assert_eq!(alloc.total, 10_000.0);
        assert!(alloc.unclassified.is_empty());
    }

    #[test]
    fn av_cash_is_funds_euro_and_pea_cash_is_cash() {
        let mut data = base_data();
        data.accounts.push(account("av", EnvelopeType::AssuranceVie, 5_000.0, None));
        data.accounts.push(account("pea", EnvelopeType::Pea, 300.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::FundsEuro), 5_000.0);
        assert_eq!(amount_of(&alloc, AssetClass::Cash), 300.0);
    }

    #[test]
    fn positions_default_to_stocks_unless_overridden() {
        let mut data = base_data();
        data.accounts.push(account("cto", EnvelopeType::Cto, 0.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![
                (position("etf-monde", "cto", 10.0, 100.0, None), Some(1_500.0)),
                (position("etf-oblig", "cto", 10.0, 50.0, Some(AssetClass::Bonds)), Some(600.0)),
            ]),
        );
        let alloc = compute_allocation(&data, &portfolios, 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Stocks), 1_500.0);
        assert_eq!(amount_of(&alloc, AssetClass::Bonds), 600.0);
    }

    #[test]
    fn account_override_beats_envelope_rule() {
        let mut data = base_data();
        data.accounts.push(account("coinbase", EnvelopeType::Other, 800.0, Some(AssetClass::Crypto)));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Crypto), 800.0);
        assert!(alloc.unclassified.is_empty());
    }

    #[test]
    fn per_without_override_is_unclassified_and_counts_in_total() {
        let mut data = base_data();
        data.accounts.push(account("per", EnvelopeType::Per, 4_000.0, None));
        data.accounts.push(account("livret", EnvelopeType::LivretA, 6_000.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(alloc.unclassified.len(), 1);
        assert_eq!(alloc.unclassified[0].kind, UnclassifiedKind::Account);
        assert_eq!(alloc.unclassified[0].amount, 4_000.0);
        assert_eq!(alloc.total, 10_000.0);
        // pct des tranches calculé sur le total « À classer » inclus
        assert_eq!(amount_of(&alloc, AssetClass::MoneyMarket), 6_000.0);
        assert!((alloc.slices[0].pct - 60.0).abs() < 1e-9);
    }

    #[test]
    fn missing_quote_falls_back_to_cost_basis() {
        let mut data = base_data();
        data.accounts.push(account("cto", EnvelopeType::Cto, 0.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![(position("illiquide", "cto", 4.0, 25.0, None), None)]),
        );
        let alloc = compute_allocation(&data, &portfolios, 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Stocks), 100.0);
    }

    #[test]
    fn property_equity_is_real_estate() {
        let data = base_data();
        let alloc = compute_allocation(&data, &HashMap::new(), 150_000.0);
        assert_eq!(amount_of(&alloc, AssetClass::RealEstate), 150_000.0);
    }

    #[test]
    fn zero_cash_produces_no_slice_and_no_unclassified() {
        let mut data = base_data();
        data.accounts.push(account("per-vide", EnvelopeType::Per, 0.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert!(alloc.slices.is_empty());
        assert!(alloc.unclassified.is_empty());
        assert_eq!(alloc.total, 0.0);
    }

    #[test]
    fn pcts_sum_to_100_including_unclassified() {
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 3_000.0, None));
        data.accounts.push(account("per", EnvelopeType::Per, 1_000.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![(position("etf", "cto", 10.0, 100.0, None), Some(2_000.0))]),
        );
        let alloc = compute_allocation(&data, &portfolios, 4_000.0);
        let slices_pct: f64 = alloc.slices.iter().map(|s| s.pct).sum();
        let unclassified_pct = alloc.unclassified.iter().map(|u| u.amount).sum::<f64>() / alloc.total * 100.0;
        assert!((slices_pct + unclassified_pct - 100.0).abs() < 1e-9);
        // triées par montant décroissant
        assert_eq!(alloc.slices[0].asset_class, AssetClass::RealEstate);
    }

    // --- allocation cible (lot D, P5) ---

    use crate::storage::AllocationTarget;

    fn target(class: AssetClass, pct: f64) -> AllocationTarget {
        AllocationTarget { asset_class: class, pct }
    }

    fn row(r: &Rebalance, class: AssetClass) -> &RebalanceRow {
        r.rows.iter().find(|x| x.asset_class == class).unwrap()
    }

    #[test]
    fn no_target_no_rebalance() {
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 10_000.0, None));
        assert!(rebalance(&data, &HashMap::new(), &HashMap::new()).is_none());
    }

    #[test]
    fn gap_is_on_the_classified_financial_base_without_real_estate_nor_unclassified() {
        // Livret 42 000, PEA 29 000 en actions, AV 16 000, PER 13 000 « à classer ».
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 42_000.0, None));
        data.accounts.push(account("pea", EnvelopeType::Pea, 0.0, None));
        data.accounts.push(account("av", EnvelopeType::AssuranceVie, 16_000.0, None));
        data.accounts.push(account("per", EnvelopeType::Per, 13_000.0, None));
        data.allocation_targets = vec![target(AssetClass::Stocks, 50.0), target(AssetClass::MoneyMarket, 30.0), target(AssetClass::FundsEuro, 20.0)];
        let mut portfolios = HashMap::new();
        portfolios.insert("pea".to_string(), portfolio_of(vec![(position("cw8", "pea", 50.0, 400.0, None), Some(29_000.0))]));
        let r = rebalance(&data, &portfolios, &HashMap::new()).unwrap();
        assert_eq!(r.base, 87_000.0, "hors « à classer » (PER) et hors immobilier");
        let stocks = row(&r, AssetClass::Stocks);
        assert!((stocks.pct - 29_000.0 / 87_000.0 * 100.0).abs() < 1e-9);
        assert!((stocks.gap - (29_000.0 - 43_500.0)).abs() < 1e-9, "sous la cible : négatif");
        assert_eq!(stocks.sale_tax, 0.0);
        let mm = row(&r, AssetClass::MoneyMarket);
        assert!((mm.gap - (42_000.0 - 26_100.0)).abs() < 1e-9);
        assert_eq!(mm.sale_tax, 0.0, "un livret se vide sans impôt");
        assert_eq!(r.rows[0].asset_class, AssetClass::Stocks, "par part visée décroissante");
        assert_eq!(r.sale_tax, 0.0);
    }

    #[test]
    fn selling_in_a_pea_or_an_av_costs_nothing_but_a_cto_pays_the_flat_tax_on_its_gain() {
        // Actions : 10 000 dans le PEA, 10 000 dans un CTO dont 4 000 de plus-value.
        // Cible 25 % d'actions sur 40 000 → 10 000 € de trop.
        let mut data = base_data();
        data.accounts.push(account("pea", EnvelopeType::Pea, 0.0, None));
        data.accounts.push(account("cto", EnvelopeType::Cto, 0.0, None));
        data.accounts.push(account("livret", EnvelopeType::LivretA, 20_000.0, None));
        data.allocation_targets = vec![target(AssetClass::Stocks, 25.0), target(AssetClass::MoneyMarket, 75.0)];
        let mut portfolios = HashMap::new();
        portfolios.insert("pea".to_string(), portfolio_of(vec![(position("a", "pea", 100.0, 80.0, None), Some(10_000.0))]));
        portfolios.insert("cto".to_string(), portfolio_of(vec![(position("b", "cto", 100.0, 60.0, None), Some(10_000.0))]));
        let r = rebalance(&data, &portfolios, &HashMap::new()).unwrap();
        let stocks = row(&r, AssetClass::Stocks);
        assert!((stocks.gap - 10_000.0).abs() < 1e-9);
        assert_eq!(stocks.sale_tax, 0.0, "l'excédent se vend dans le PEA, sans impôt");

        // Cible 0 % d'actions : 20 000 à vendre, 10 000 dans le CTO dont 40 % de plus-value.
        data.allocation_targets = vec![target(AssetClass::MoneyMarket, 100.0)];
        let r = rebalance(&data, &portfolios, &HashMap::new()).unwrap();
        let stocks = row(&r, AssetClass::Stocks);
        assert_eq!(stocks.target_pct, 0.0, "classe détenue sans cible");
        assert!((stocks.sale_tax - 10_000.0 * 0.4 * crate::exit_tax::PFU_RATE).abs() < 1e-6, "{}", stocks.sale_tax);
        assert!((r.sale_tax - stocks.sale_tax).abs() < 1e-9);
    }

    #[test]
    fn a_crypto_account_pays_the_flat_tax_on_its_gain() {
        let mut data = base_data();
        data.accounts.push(account("btc", EnvelopeType::Other, 5_000.0, Some(AssetClass::Crypto)));
        data.accounts.push(account("livret", EnvelopeType::LivretA, 5_000.0, None));
        data.allocation_targets = vec![target(AssetClass::MoneyMarket, 100.0)];
        let gains: HashMap<String, f64> = [("btc".to_string(), 2_000.0)].into();
        let r = rebalance(&data, &HashMap::new(), &gains).unwrap();
        assert!((row(&r, AssetClass::Crypto).sale_tax - 2_000.0 * crate::exit_tax::PFU_RATE).abs() < 1e-6);
    }
}
