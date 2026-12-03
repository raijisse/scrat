//! Écritures des projets (format 9) : créer, modifier, supprimer ; et la
//! réserve de précaution du profil. Un projet n'est ni un compte ni une
//! opération : il ne touche à rien d'autre du profil.

use super::model::{validate_profile_id, Project, ProjectStatus, StorageError};
use super::store::{write_with, Store};
use chrono::Utc;
use serde::Deserialize;
use uuid::Uuid;

/// Ce que l'utilisateur saisit d'un projet (`POST` et `PUT /api/projects/{profile}`).
#[derive(Debug, Clone, Deserialize)]
pub struct ProjectFields {
    pub label: String,
    pub amount: f64,
    /// « AAAA-MM ».
    pub month: String,
    #[serde(default)]
    pub shared: bool,
    #[serde(default)]
    pub keeps_value: bool,
}

const LABEL_MAX: usize = 80;

fn invalid(msg: &str) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Projet introuvable : « {id} »"))
}

/// « AAAA-MM », mois de 01 à 12.
fn valid_month(m: &str) -> bool {
    let b = m.as_bytes();
    b.len() == 7
        && b[4] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || c.is_ascii_digit())
        && matches!(m[5..7].parse::<u32>(), Ok(1..=12))
}

/// Au centime ; une valeur illisible ou hors bornes est refusée.
fn cents(x: f64) -> Option<f64> {
    x.is_finite().then(|| (x * 100.0).round() / 100.0)
}

/// Le projet tel qu'il sera enregistré.
fn project_from(fields: &ProjectFields, id: &str) -> Result<Project, StorageError> {
    let label = fields.label.trim();
    if label.is_empty() {
        return Err(invalid("Nom du projet manquant"));
    }
    if label.chars().count() > LABEL_MAX || label.chars().any(char::is_control) {
        return Err(invalid("Nom du projet trop long ou illisible"));
    }
    let amount = cents(fields.amount).filter(|a| *a > 0.0).ok_or_else(|| invalid("Le montant doit être positif"))?;
    if !valid_month(&fields.month) {
        return Err(invalid("Mois du projet : AAAA-MM"));
    }
    Ok(Project {
        id: id.to_string(),
        label: label.to_string(),
        amount,
        month: Some(fields.month.clone()),
        shared: fields.shared,
        keeps_value: fields.keeps_value,
        status: ProjectStatus::Active,
        done_at: None,
        modified_at: Utc::now(),
    })
}

/// Ajoute un projet en fin de liste.
pub fn add_project(store: &dyn Store, profile: &str, fields: ProjectFields) -> Result<Project, StorageError> {
    validate_profile_id(profile)?;
    let project = project_from(&fields, &Uuid::new_v4().to_string())?;
    write_with(store, |uow| {
        uow.data_mut(profile)?.projects.push(project.clone());
        Ok(project)
    })
}

/// Remplace un projet, à sa place dans la liste.
pub fn update_project(store: &dyn Store, profile: &str, id: &str, fields: ProjectFields) -> Result<Project, StorageError> {
    validate_profile_id(profile)?;
    let project = project_from(&fields, id)?;
    write_with(store, |uow| {
        let at = uow.data(profile)?.projects.iter().position(|p| p.id == id).ok_or_else(|| not_found(id))?;
        uow.data_mut(profile)?.projects[at] = project.clone();
        Ok(project)
    })
}

/// Retire un projet (fait, abandonné, ou saisi par erreur).
pub fn delete_project(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        if !uow.data(profile)?.projects.iter().any(|p| p.id == id) {
            return Err(not_found(id));
        }
        uow.data_mut(profile)?.projects.retain(|p| p.id != id);
        Ok(())
    })
}

/// Règle la réserve de précaution du profil (0 : aucune). Rend le montant
/// enregistré, au centime.
pub fn set_project_reserve(store: &dyn Store, profile: &str, amount: f64) -> Result<f64, StorageError> {
    validate_profile_id(profile)?;
    let amount = cents(amount).filter(|a| *a >= 0.0).ok_or_else(|| invalid("La réserve doit être positive ou nulle"))?;
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.project_reserve = amount;
        data.modified_at = Utc::now();
        Ok(amount)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::Profile;
    use crate::storage::ops;

    fn setup(s: &dyn Store) {
        for (id, name) in [("regis", "Régis"), ("eva", "Eva")] {
            ops::add_profile(s, Profile { id: id.into(), name: name.into(), color: "#000".into(), birth_year: None }).unwrap();
        }
    }

    fn fields(label: &str, amount: f64, month: &str) -> ProjectFields {
        ProjectFields { label: label.into(), amount, month: month.into(), shared: false, keeps_value: false }
    }

    fn labels(s: &dyn Store, profile: &str) -> Vec<String> {
        s.load_data(profile).unwrap().projects.into_iter().map(|x| x.label).collect()
    }

    fn add_edit_delete_in_order_and_only_in_that_profile(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let car = add_project(s, "regis", fields("  Voiture ", 15_000.004, "2027-09")).unwrap();
        assert_eq!((car.label.as_str(), car.amount, car.month.as_deref().unwrap()), ("Voiture", 15_000.0, "2027-09"));
        let home = add_project(
            s,
            "regis",
            ProjectFields { shared: true, keeps_value: true, ..fields("Apport maison", 100_000.0, "2028-03") },
        )
        .unwrap();
        add_project(s, "regis", fields("Mariage", 30_000.0, "2028-09")).unwrap();
        assert_eq!(labels(s, "regis"), ["Voiture", "Apport maison", "Mariage"]);
        assert!(labels(s, "eva").is_empty(), "un projet reste dans le profil qui le saisit");

        let stored = s.load_data("regis").unwrap().projects[1].clone();
        assert_eq!((stored.shared, stored.keeps_value), (true, true));

        let edited = update_project(s, "regis", &car.id, fields("Voiture électrique", 22_000.0, "2027-10")).unwrap();
        assert_eq!(edited.id, car.id);
        assert_eq!(labels(s, "regis"), ["Voiture électrique", "Apport maison", "Mariage"], "modifié à sa place");

        delete_project(s, "regis", &home.id).unwrap();
        assert_eq!(labels(s, "regis"), ["Voiture électrique", "Mariage"]);
    }

    fn invalid_input_and_unknown_ids_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let kept = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let before = h.fingerprint();
        let cases = [
            ("nom vide", fields("   ", 10.0, "2027-09")),
            ("nom trop long", fields(&"x".repeat(81), 10.0, "2027-09")),
            ("montant nul", fields("A", 0.0, "2027-09")),
            ("montant négatif", fields("A", -1.0, "2027-09")),
            ("montant infini", fields("A", f64::INFINITY, "2027-09")),
            ("mois illisible", fields("A", 10.0, "sept 2027")),
            ("mois 13", fields("A", 10.0, "2027-13")),
            ("mois 00", fields("A", 10.0, "2027-00")),
            ("jour en trop", fields("A", 10.0, "2027-09-01")),
        ];
        for (what, f) in cases {
            assert!(matches!(add_project(s, "regis", f.clone()), Err(StorageError::Invalid(_))), "{what}");
            assert!(matches!(update_project(s, "regis", &kept.id, f), Err(StorageError::Invalid(_))), "{what}");
        }
        assert!(matches!(update_project(s, "regis", "zzz", fields("A", 1.0, "2027-09")), Err(StorageError::NotFound(_))));
        assert!(matches!(delete_project(s, "regis", "zzz"), Err(StorageError::NotFound(_))));
        assert!(matches!(add_project(s, "../x", fields("A", 1.0, "2027-09")), Err(StorageError::InvalidProfile(_))));
        for bad in [-1.0, f64::NAN, f64::INFINITY] {
            assert!(matches!(set_project_reserve(s, "regis", bad), Err(StorageError::Invalid(_))), "réserve {bad}");
        }
        assert_eq!(h.fingerprint(), before, "aucune écriture");
    }

    fn the_reserve_is_set_per_profile_in_cents(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        assert_eq!(set_project_reserve(s, "regis", 5_000.004).unwrap(), 5_000.0);
        assert_eq!(s.load_data("regis").unwrap().project_reserve, 5_000.0);
        assert_eq!(s.load_data("eva").unwrap().project_reserve, 0.0);
        set_project_reserve(s, "regis", 0.0).unwrap();
        assert_eq!(s.load_data("regis").unwrap().project_reserve, 0.0);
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
        add_edit_delete_in_order_and_only_in_that_profile,
        invalid_input_and_unknown_ids_write_nothing,
        the_reserve_is_set_per_profile_in_cents,
    );
}
