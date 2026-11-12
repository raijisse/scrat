use crate::property_equity::{self, CrdSource};
use crate::storage::{self, AppData};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PropertySummary {
    pub property_id: String,
    pub label: String,
    pub purchase_price: f64,
    pub estimated_value: f64,
    /// CRD du bien entier au jour du calcul.
    pub crd: f64,
    /// `default` : rétro-compat cache offline.
    #[serde(default)]
    pub crd_source: CrdSource,
    pub share: f64,
    pub equity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetWorth {
    pub total_savings: f64,
    pub total_equity: f64,
    pub total: f64,
    /// Impôt de sortie latent estimé sur les titres (CTO/PEA) — 0.0 quand les
    /// portefeuilles ne sont pas fournis. `default` : rétro-compat cache offline.
    #[serde(default)]
    pub latent_exit_tax: f64,
    pub properties: Vec<PropertySummary>,
}

/// Patrimoine net au jour `today` (CRD des prêts à cette date).
pub fn compute_net_worth(data: &AppData, portfolio_values: &HashMap<String, f64>, today: NaiveDate) -> NetWorth {
    let total_savings: f64 = data
        .accounts
        .iter()
        .map(|account| {
            let cash = storage::latest_balance(data, account);
            let portfolio = portfolio_values.get(&account.id).copied().unwrap_or(0.0);
            cash + portfolio
        })
        .sum::<f64>()
        // Somme vide = -0.0 en Rust, que le front affiche « -0 € » ; `+ 0.0` le ramène à 0.
        + 0.0;

    let properties: Vec<PropertySummary> = data
        .properties
        .iter()
        .map(|prop| {
            let (estimated_value, crd, crd_source) = property_equity::current(data, prop, today);
            let full_equity = estimated_value - crd;
            let equity = full_equity * prop.share;

            PropertySummary {
                property_id: prop.id.clone(),
                label: prop.label.clone(),
                purchase_price: prop.purchase_price,
                estimated_value,
                crd,
                crd_source,
                share: prop.share,
                equity,
            }
        })
        .collect();

    let total_equity: f64 = properties.iter().map(|p| p.equity).sum::<f64>() + 0.0; // cf. -0.0 ci-dessus

    NetWorth {
        total_savings,
        total_equity,
        total: total_savings + total_equity,
        latent_exit_tax: 0.0,
        properties,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType, Property, PropertyUpdate};
    use std::collections::HashMap;

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 11, 12).unwrap()
    }

    fn base_data() -> AppData {
        AppData {
            schema_version: 0,
            accounts: vec![Account {
                id: "pea".into(),
                label: "PEA".into(),
                initial_balance: 12500.0,
                target: 23000.0,
                color: "#00d4ff".into(),
                target_history: HashMap::new(),
                total_deposits: None,
                envelope_type: EnvelopeType::Pea,
                opening_date: None,
                needs_typing: false,
                legacy_category: None,
                asset_class: None,
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            }],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: std::collections::HashMap::new(),
            ultimate_target: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: std::collections::HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operations: vec![],
            loans: vec![],
            loan_adjustments: vec![],
            loan_insurance_periods: vec![],
        }
    }

    #[test]
    fn test_no_properties() {
        let data = base_data();
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        assert_eq!(nw.total_savings, 12500.0);
        assert_eq!(nw.total_equity, 0.0);
        assert_eq!(nw.total, 12500.0);
        assert!(nw.properties.is_empty());
    }

    #[test]
    fn test_empty_sums_are_positive_zero() {
        // La somme f64 d'un itérateur vide vaut -0.0 en Rust : le front l'affichait
        // « -0 € ». Ni l'immo absent ni un profil sans compte ne doivent en produire.
        let mut data = base_data();
        data.accounts.clear();
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        assert!(nw.total_equity.is_sign_positive(), "total_equity = {:?}", nw.total_equity);
        assert!(nw.total_savings.is_sign_positive(), "total_savings = {:?}", nw.total_savings);
        assert!(nw.total.is_sign_positive());
        let json = serde_json::to_string(&nw).unwrap();
        assert!(!json.contains("-0.0"), "{json}");
    }

    #[test]
    fn test_property_no_updates() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        });
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        assert_eq!(nw.properties.len(), 1);
        assert_eq!(nw.properties[0].estimated_value, 290000.0);
        assert_eq!(nw.properties[0].crd, 0.0);
        assert_eq!(nw.properties[0].equity, 290000.0);
    }

    #[test]
    fn test_property_with_updates() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        });
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
            estimated_value: 300000.0,
            crd: Some(250000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.property_updates.push(PropertyUpdate {
            id: "u2".into(),
            property_id: "prop-1".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(),
            estimated_value: 320000.0,
            crd: Some(245000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        assert_eq!(nw.properties[0].estimated_value, 320000.0);
        assert_eq!(nw.properties[0].crd, 245000.0);
        assert_eq!(nw.properties[0].equity, 75000.0);
        assert_eq!(nw.total, 12500.0 + 75000.0);
    }

    #[test]
    fn test_property_share() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 0.55,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        });
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(),
            estimated_value: 320000.0,
            crd: Some(245000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        // full equity = 320000 - 245000 = 75000, share = 55% → 41250
        assert_eq!(nw.properties[0].equity, 41250.0);
        assert_eq!(nw.properties[0].share, 0.55);
        assert_eq!(nw.total_equity, 41250.0);
        assert_eq!(nw.total, 12500.0 + 41250.0);
    }

    #[test]
    fn test_savings_uses_latest_entry() {
        let mut data = base_data();
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
            contribution: 500.0,
            balance: 13200.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let nw = compute_net_worth(&data, &HashMap::new(), today());
        assert_eq!(nw.total_savings, 13200.0);
    }
}
