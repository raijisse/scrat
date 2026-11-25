//! Répartition du patrimoine par classes d'actifs réelles.
//!
//! Convention (net_worth.rs) : latest_balance = cash hors titres ; les
//! positions valorisées s'ajoutent par-dessus. Précédence : override
//! explicite > règle d'enveloppe > « À classer ».

use crate::commands::portfolio::Portfolio;
use crate::storage::{self, AppData, AssetClass, EnvelopeType};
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
        match account.asset_class.or_else(|| cash_class(account.envelope_type)) {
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
            let value = line
                .market_value
                .unwrap_or(line.position.shares * line.position.avg_cost);
            if value <= 0.0 {
                continue;
            }
            let class = line.position.asset_class.unwrap_or(AssetClass::Stocks);
            *by_class.entry(class).or_insert(0.0) += value;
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

    Allocation { slices, unclassified, total }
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
            ticker_zones: Default::default(),
            seen_insights: Default::default(), manual_quotes: Default::default(),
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
}
