//! Écritures des abonnements de consommation (format 8) : créer, modifier,
//! supprimer. Un abonnement n'est ni un compte ni une opération : il ne
//! touche à rien d'autre du profil.

use super::model::{validate_profile_id, StorageError, Subscription};
use super::store::{write_with, Store};
use crate::plans::CADENCES;
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use uuid::Uuid;

/// Ce que l'utilisateur saisit d'un abonnement (`POST` et `PUT /api/subscriptions/{profile}`).
#[derive(Debug, Clone, Deserialize)]
pub struct SubscriptionFields {
    pub label: String,
    pub amount: f64,
    /// 1, 2, 3, 6 ou 12 mois entre deux prélèvements ; absent : chaque mois.
    #[serde(default = "crate::plans::every_month")]
    pub every_months: u32,
    pub debit_date: NaiveDate,
    #[serde(default)]
    pub shared: bool,
}

const LABEL_MAX: usize = 80;

fn invalid(msg: &str) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Abonnement introuvable : « {id} »"))
}

/// L'abonnement tel qu'il sera enregistré.
fn subscription_from(fields: &SubscriptionFields, id: &str) -> Result<Subscription, StorageError> {
    let label = fields.label.trim();
    if label.is_empty() {
        return Err(invalid("Nom de l'abonnement manquant"));
    }
    if label.chars().count() > LABEL_MAX || label.chars().any(char::is_control) {
        return Err(invalid("Nom de l'abonnement trop long ou illisible"));
    }
    let amount = (fields.amount * 100.0).round() / 100.0;
    if !fields.amount.is_finite() || amount <= 0.0 {
        return Err(invalid("Le montant doit être positif"));
    }
    if !CADENCES.contains(&fields.every_months) {
        return Err(invalid("Rythme : tous les 1, 2, 3, 6 ou 12 mois"));
    }
    Ok(Subscription {
        id: id.to_string(),
        label: label.to_string(),
        amount,
        every_months: fields.every_months,
        debit_date: fields.debit_date,
        shared: fields.shared,
        modified_at: Utc::now(),
    })
}

/// Ajoute un abonnement en fin de liste.
pub fn add_subscription(store: &dyn Store, profile: &str, fields: SubscriptionFields) -> Result<Subscription, StorageError> {
    validate_profile_id(profile)?;
    let sub = subscription_from(&fields, &Uuid::new_v4().to_string())?;
    write_with(store, |uow| {
        uow.data_mut(profile)?.subscriptions.push(sub.clone());
        Ok(sub)
    })
}

/// Remplace un abonnement, à sa place dans la liste.
pub fn update_subscription(
    store: &dyn Store,
    profile: &str,
    id: &str,
    fields: SubscriptionFields,
) -> Result<Subscription, StorageError> {
    validate_profile_id(profile)?;
    let sub = subscription_from(&fields, id)?;
    write_with(store, |uow| {
        let at = uow.data(profile)?.subscriptions.iter().position(|s| s.id == id).ok_or_else(|| not_found(id))?;
        uow.data_mut(profile)?.subscriptions[at] = sub.clone();
        Ok(sub)
    })
}

/// Retire un abonnement (résilié, ou saisi par erreur).
pub fn delete_subscription(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        if !uow.data(profile)?.subscriptions.iter().any(|s| s.id == id) {
            return Err(not_found(id));
        }
        uow.data_mut(profile)?.subscriptions.retain(|s| s.id != id);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::Profile;
    use crate::storage::ops;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn setup(s: &dyn Store) {
        for (id, name) in [("regis", "Régis"), ("eva", "Eva")] {
            ops::add_profile(s, Profile { id: id.into(), name: name.into(), color: "#000".into(), birth_year: None }).unwrap();
        }
    }

    fn fields(label: &str, amount: f64) -> SubscriptionFields {
        SubscriptionFields { label: label.into(), amount, every_months: 1, debit_date: d("2026-11-17"), shared: false }
    }

    fn labels(s: &dyn Store, profile: &str) -> Vec<String> {
        s.load_data(profile).unwrap().subscriptions.into_iter().map(|x| x.label).collect()
    }

    fn add_edit_delete_in_order_and_only_in_that_profile(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let netflix = add_subscription(s, "regis", fields("  Netflix ", 13.494)).unwrap();
        assert_eq!((netflix.label.as_str(), netflix.amount), ("Netflix", 13.49));
        let box_ = add_subscription(
            s,
            "regis",
            SubscriptionFields { every_months: 12, shared: true, debit_date: d("2026-12-14"), ..fields("Box", 39.99) },
        )
        .unwrap();
        add_subscription(s, "regis", fields("Spotify", 10.99)).unwrap();
        assert_eq!(labels(s, "regis"), ["Netflix", "Box", "Spotify"]);
        assert!(labels(s, "eva").is_empty(), "un abonnement reste dans le profil qui le saisit");

        let stored = s.load_data("regis").unwrap().subscriptions[1].clone();
        assert_eq!((stored.every_months, stored.shared, stored.debit_date), (12, true, d("2026-12-14")));

        let edited = update_subscription(s, "regis", &netflix.id, fields("Netflix Standard", 13.49)).unwrap();
        assert_eq!(edited.id, netflix.id);
        assert_eq!(labels(s, "regis"), ["Netflix Standard", "Box", "Spotify"], "modifié à sa place");

        delete_subscription(s, "regis", &box_.id).unwrap();
        assert_eq!(labels(s, "regis"), ["Netflix Standard", "Spotify"]);
    }

    fn invalid_input_and_unknown_ids_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let kept = add_subscription(s, "regis", fields("Netflix", 13.49)).unwrap();
        let before = h.fingerprint();
        let cases = [
            ("nom vide", fields("   ", 10.0)),
            ("nom trop long", fields(&"x".repeat(81), 10.0)),
            ("montant nul", fields("Spotify", 0.0)),
            ("montant arrondi à zéro", fields("Spotify", 0.004)),
            ("montant négatif", fields("Spotify", -1.0)),
            ("montant infini", fields("Spotify", f64::INFINITY)),
            ("rythme inconnu", SubscriptionFields { every_months: 5, ..fields("Spotify", 10.0) }),
        ];
        for (what, f) in cases {
            assert!(matches!(add_subscription(s, "regis", f.clone()), Err(StorageError::Invalid(_))), "{what}");
            assert!(matches!(update_subscription(s, "regis", &kept.id, f), Err(StorageError::Invalid(_))), "{what}");
        }
        assert!(matches!(update_subscription(s, "regis", "zzz", fields("A", 1.0)), Err(StorageError::NotFound(_))));
        assert!(matches!(delete_subscription(s, "regis", "zzz"), Err(StorageError::NotFound(_))));
        assert!(matches!(add_subscription(s, "../x", fields("A", 1.0)), Err(StorageError::InvalidProfile(_))));
        assert_eq!(h.fingerprint(), before, "aucune écriture");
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

    on_both_backends!(add_edit_delete_in_order_and_only_in_that_profile, invalid_input_and_unknown_ids_write_nothing);
}
