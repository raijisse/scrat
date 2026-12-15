//! Écritures de Marchés (format 11) : suivre un titre, ne plus le suivre,
//! régler ou retirer une alerte de prix. Rien d'autre du profil ne bouge.

use super::model::{validate_profile_id, AlertDirection, PriceAlert, StorageError, WatchItem};
use super::store::{write_with, Store};
use chrono::{NaiveDate, Utc};

/// Titres suivis au plus, par profil.
pub const MAX_FOLLOWED: usize = 20;
const TICKER_MAX: usize = 32;
const LABEL_MAX: usize = 80;

fn invalid(msg: &str) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn clean_ticker(ticker: &str) -> Result<String, StorageError> {
    let t = ticker.trim();
    if t.is_empty() || t.chars().count() > TICKER_MAX || t.chars().any(|c| c.is_control() || c.is_whitespace() || c == '/') {
        return Err(invalid("Ticker illisible"));
    }
    Ok(t.to_string())
}

/// Suit un titre (en fin de liste). Refusé s'il est déjà suivi, ou au-delà de 20.
pub fn follow(store: &dyn Store, profile: &str, ticker: &str, label: &str, today: NaiveDate) -> Result<WatchItem, StorageError> {
    validate_profile_id(profile)?;
    let ticker = clean_ticker(ticker)?;
    let label = label.trim();
    if label.is_empty() || label.chars().count() > LABEL_MAX || label.chars().any(char::is_control) {
        return Err(invalid("Nom du titre manquant ou trop long"));
    }
    let item = WatchItem { ticker, label: label.to_string(), added_at: today, modified_at: Utc::now() };
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        if data.watchlist.iter().any(|w| w.ticker == item.ticker) {
            return Err(StorageError::Conflict("Déjà suivi".into()));
        }
        if data.watchlist.len() >= MAX_FOLLOWED {
            return Err(StorageError::Conflict(format!("{MAX_FOLLOWED} titres suivis au plus")));
        }
        data.watchlist.push(item.clone());
        Ok(item)
    })
}

/// Ne suit plus un titre. Son alerte part aussi, sauf si le profil détient
/// encore des parts du titre.
pub fn unfollow(store: &dyn Store, profile: &str, ticker: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        let before = data.watchlist.len();
        data.watchlist.retain(|w| w.ticker != ticker);
        if data.watchlist.len() == before {
            return Err(StorageError::NotFound(format!("Titre non suivi : « {ticker} »")));
        }
        if !data.positions.iter().any(|p| p.ticker == ticker && p.shares > 0.0) {
            data.price_alerts.retain(|a| a.ticker != ticker);
        }
        Ok(())
    })
}

/// Règle l'alerte d'un titre (la remplace s'il en avait une). Prix au dix-millième.
pub fn set_alert(
    store: &dyn Store,
    profile: &str,
    ticker: &str,
    direction: AlertDirection,
    price: f64,
) -> Result<PriceAlert, StorageError> {
    validate_profile_id(profile)?;
    let ticker = clean_ticker(ticker)?;
    let price = (price * 10_000.0).round() / 10_000.0;
    if !price.is_finite() || price <= 0.0 {
        return Err(invalid("Le seuil doit être positif"));
    }
    let alert = PriceAlert { ticker, direction, price, modified_at: Utc::now() };
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        match data.price_alerts.iter().position(|a| a.ticker == alert.ticker) {
            Some(at) => data.price_alerts[at] = alert.clone(),
            None => data.price_alerts.push(alert.clone()),
        }
        Ok(alert)
    })
}

/// Retire l'alerte d'un titre.
pub fn delete_alert(store: &dyn Store, profile: &str, ticker: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        let before = data.price_alerts.len();
        data.price_alerts.retain(|a| a.ticker != ticker);
        if data.price_alerts.len() == before {
            return Err(StorageError::NotFound(format!("Pas d'alerte sur « {ticker} »")));
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::{epoch, Account, AppData, EnvelopeType, Position, Profile};
    use std::collections::HashMap;
    use crate::storage::ops;

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    /// « camille » détient AI.PA sur son PEA.
    fn setup(s: &dyn Store) {
        ops::add_profile(s, Profile { id: "camille".into(), name: "Camille".into(), color: "#000".into(), birth_year: None }).unwrap();
        let line = Position {
            id: "ai".into(), account_id: "pea".into(), ticker: "AI.PA".into(), label: "Air Liquide".into(), shares: 11.0,
            avg_cost: 166.0, shares_history: vec![], asset_class: None, modified_at: epoch(),
        };
        let pea = Account {
            id: "pea".into(), label: "PEA".into(), initial_balance: 0.0, target: 0.0, color: "#000".into(),
            target_history: HashMap::new(), total_deposits: Some(0.0), envelope_type: EnvelopeType::Pea, opening_date: None,
            needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None, modified_at: epoch(), abroad: false, for_projects: None,
        };
        ops::replace_data(s, "camille", AppData { accounts: vec![pea], positions: vec![line], ..AppData::empty() }).unwrap();
    }

    fn tickers(s: &dyn Store) -> Vec<String> {
        s.load_data("camille").unwrap().watchlist.into_iter().map(|w| w.ticker).collect()
    }

    fn follow_unfollow_in_order_and_refuse_duplicates_and_the_21st(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let su = follow(s, "camille", " SU.PA ", " Schneider Electric ", day(2026, 9, 14)).unwrap();
        assert_eq!((su.ticker.as_str(), su.label.as_str(), su.added_at), ("SU.PA", "Schneider Electric", day(2026, 9, 14)));
        follow(s, "camille", "TTE.PA", "TotalEnergies", day(2026, 10, 5)).unwrap();
        assert_eq!(tickers(s), ["SU.PA", "TTE.PA"]);
        assert!(matches!(follow(s, "camille", "SU.PA", "Schneider", day(2026, 11, 1)), Err(StorageError::Conflict(_))));
        for i in 2..MAX_FOLLOWED {
            follow(s, "camille", &format!("T{i}.PA"), "Titre", day(2026, 11, 1)).unwrap();
        }
        let before = h.fingerprint();
        assert!(matches!(follow(s, "camille", "X.PA", "Un de trop", day(2026, 11, 1)), Err(StorageError::Conflict(_))));
        for (t, l) in [("", "A"), ("A B", "A"), ("a/b", "A"), ("X.PA", " ")] {
            assert!(matches!(follow(s, "camille", t, l, day(2026, 11, 1)), Err(StorageError::Invalid(_))), "{t:?} {l:?}");
        }
        assert_eq!(h.fingerprint(), before, "refus : rien d'écrit");
        unfollow(s, "camille", "SU.PA").unwrap();
        assert_eq!(tickers(s)[0], "TTE.PA");
        assert!(matches!(unfollow(s, "camille", "SU.PA"), Err(StorageError::NotFound(_))));
    }

    fn unfollow_keeps_the_alert_of_a_held_stock(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        follow(s, "camille", "AI.PA", "Air Liquide", day(2026, 9, 1)).unwrap();
        follow(s, "camille", "SU.PA", "Schneider Electric", day(2026, 9, 1)).unwrap();
        set_alert(s, "camille", "AI.PA", AlertDirection::Below, 185.0).unwrap();
        set_alert(s, "camille", "SU.PA", AlertDirection::Above, 260.0).unwrap();
        unfollow(s, "camille", "AI.PA").unwrap();
        unfollow(s, "camille", "SU.PA").unwrap();
        let alerts: Vec<String> = s.load_data("camille").unwrap().price_alerts.into_iter().map(|a| a.ticker).collect();
        assert_eq!(alerts, ["AI.PA"], "détenu : l'alerte reste ; seulement suivi : elle part");
    }

    fn a_sold_out_line_does_not_keep_the_alert_and_tiny_thresholds_are_refused(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        write_with(s, |uow| {
            uow.data_mut("camille")?.positions[0].shares = 0.0;
            Ok(())
        })
        .unwrap();
        follow(s, "camille", "AI.PA", "Air Liquide", day(2026, 9, 1)).unwrap();
        set_alert(s, "camille", "AI.PA", AlertDirection::Below, 185.0).unwrap();
        unfollow(s, "camille", "AI.PA").unwrap();
        assert!(s.load_data("camille").unwrap().price_alerts.is_empty(), "ligne vendue : l'alerte part avec le suivi");
        assert!(matches!(set_alert(s, "camille", "AI.PA", AlertDirection::Below, 0.00001), Err(StorageError::Invalid(_))));
    }

    fn alerts_are_validated_and_replaced(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let a = set_alert(s, "camille", "AI.PA", AlertDirection::Below, 185.123456).unwrap();
        assert_eq!(a.price, 185.1235);
        set_alert(s, "camille", "AI.PA", AlertDirection::Above, 200.0).unwrap();
        let stored = s.load_data("camille").unwrap().price_alerts;
        assert_eq!(stored.len(), 1);
        assert_eq!((stored[0].direction, stored[0].price), (AlertDirection::Above, 200.0));
        let before = h.fingerprint();
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(matches!(set_alert(s, "camille", "AI.PA", AlertDirection::Below, bad), Err(StorageError::Invalid(_))), "{bad}");
        }
        assert!(matches!(delete_alert(s, "camille", "SU.PA"), Err(StorageError::NotFound(_))));
        assert_eq!(h.fingerprint(), before);
        delete_alert(s, "camille", "AI.PA").unwrap();
        assert!(s.load_data("camille").unwrap().price_alerts.is_empty());
    }

    macro_rules! on_both_backends {
        ($($name:ident),* $(,)?) => {
            mod json_backend {
                $( #[test] fn $name() { super::$name(&super::JsonHarness::new(stringify!($name))); } )*
            }
            #[cfg(feature = "sqlite")]
            mod sqlite_backend {
                $( #[test] fn $name() { super::$name(&crate::storage::contract::SqliteHarness::new(stringify!($name))); } )*
            }
        };
    }

    on_both_backends!(
        follow_unfollow_in_order_and_refuse_duplicates_and_the_21st,
        unfollow_keeps_the_alert_of_a_held_stock,
        alerts_are_validated_and_replaced,
        a_sold_out_line_does_not_keep_the_alert_and_tiny_thresholds_are_refused,
    );
}
