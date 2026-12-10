//! Écritures des projets (format 10) : créer, modifier, supprimer, terminer
//! (« C'est fait ? ») ; l'argent mis de côté par compte (parts) ; et la
//! réserve de précaution du profil. Seul « Dépensé » touche aux comptes, par
//! un retrait par compte.

use super::model::{validate_profile_id, Project, ProjectKind, ProjectPart, ProjectStatus, StorageError};
use super::operations::{apply_op, Op};
use super::store::{write_with, Store, Uow};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use std::collections::HashSet;
use uuid::Uuid;

/// Ce que l'utilisateur saisit d'un projet (`POST` et `PUT /api/projects/{profile}`).
#[derive(Debug, Clone, Deserialize)]
pub struct ProjectFields {
    pub label: String,
    pub amount: f64,
    /// « AAAA-MM » ; absent ou `null` : sans date.
    #[serde(default)]
    pub month: Option<String>,
    #[serde(default)]
    pub shared: bool,
    /// L'argent est conservé par défaut (spec §5.7).
    #[serde(default = "kept")]
    pub keeps_value: bool,
}

fn kept() -> bool {
    true
}

/// Une part saisie : ce qui est mis de côté sur un compte du profil.
#[derive(Debug, Clone, Deserialize)]
pub struct PartFields {
    pub account_id: String,
    pub base_amount: f64,
    /// « AAAA-MM » : mois de la dernière saisie du compte.
    pub base_month: String,
    pub monthly: f64,
}

/// Un retrait de « Dépensé », chez le titulaire du compte.
#[derive(Debug, Clone, Deserialize)]
pub struct Withdrawal {
    pub profile_id: String,
    pub account_id: String,
    pub amount: f64,
}

/// Réponse à « C'est fait ? » : dépensé (avec ses retraits) ou conservé.
#[derive(Debug, Clone, Deserialize)]
pub struct FinishRequest {
    pub spent: bool,
    pub date: NaiveDate,
    #[serde(default)]
    pub withdrawals: Vec<Withdrawal>,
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
    if fields.month.as_deref().is_some_and(|m| !valid_month(m)) {
        return Err(invalid("Mois du projet : AAAA-MM"));
    }
    Ok(Project {
        id: id.to_string(),
        label: label.to_string(),
        amount: Some(amount),
        kind: ProjectKind::Other,
        notary_rate: None,
        loan: None,
        sale: None,
        month: fields.month.clone(),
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

/// Remplace un projet, à sa place dans la liste. Son état (en cours ou
/// terminé) ne change pas. Un projet qui n'est plus commun libère l'argent
/// que les autres profils y avaient mis de côté.
pub fn update_project(store: &dyn Store, profile: &str, id: &str, fields: ProjectFields) -> Result<Project, StorageError> {
    validate_profile_id(profile)?;
    let mut project = project_from(&fields, id)?;
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        let at = data.projects.iter().position(|p| p.id == id).ok_or_else(|| not_found(id))?;
        let unshared = data.projects[at].shared && !project.shared;
        project.status = data.projects[at].status;
        project.done_at = data.projects[at].done_at;
        data.projects[at] = project.clone();
        if unshared {
            drop_parts(uow, profile, id, false)?;
        }
        Ok(project)
    })
}

/// Retire, dans chaque profil (sauf le titulaire si `owner_too` est faux),
/// les parts du projet `id` de `profile`.
fn drop_parts(uow: &mut Uow<'_>, profile: &str, id: &str, owner_too: bool) -> Result<(), StorageError> {
    let of_it = |x: &ProjectPart| x.project_profile_id == profile && x.project_id == id;
    let ids: Vec<String> = uow.profiles()?.iter().map(|p| p.id.clone()).collect();
    for pid in ids {
        if (owner_too || pid != profile) && uow.data(&pid)?.project_parts.iter().any(of_it) {
            uow.data_mut(&pid)?.project_parts.retain(|x| !of_it(x));
        }
    }
    Ok(())
}

/// Retire un projet (abandonné, ou saisi par erreur), et, dans chaque
/// profil, l'argent mis de côté pour lui.
pub fn delete_project(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        if !uow.data(profile)?.projects.iter().any(|p| p.id == id) {
            return Err(not_found(id));
        }
        uow.data_mut(profile)?.projects.retain(|p| p.id != id);
        drop_parts(uow, profile, id, true)
    })
}

/// Remplace l'argent que `profile` met de côté, sur ses propres comptes,
/// pour le projet `project_id` de `project_profile` (le sien, ou un projet
/// commun stocké chez l'autre). Une part à 0 € sans mensualité n'est pas
/// gardée. Rend les parts enregistrées.
pub fn set_project_parts(
    store: &dyn Store,
    profile: &str,
    project_profile: &str,
    project_id: &str,
    parts: Vec<PartFields>,
) -> Result<Vec<ProjectPart>, StorageError> {
    validate_profile_id(profile)?;
    validate_profile_id(project_profile)?;
    let now = Utc::now();
    let mut seen = HashSet::new();
    let mut stored = Vec::new();
    for p in parts {
        if !seen.insert(p.account_id.clone()) {
            return Err(invalid("Un compte apparaît deux fois"));
        }
        let base_amount =
            cents(p.base_amount).filter(|x| *x >= 0.0).ok_or_else(|| invalid("Montant mis de côté : positif ou nul"))?;
        let monthly = cents(p.monthly).filter(|x| *x >= 0.0).ok_or_else(|| invalid("Mise de côté mensuelle : positive ou nulle"))?;
        if !valid_month(&p.base_month) {
            return Err(invalid("Mois de départ : AAAA-MM"));
        }
        if base_amount == 0.0 && monthly == 0.0 {
            continue;
        }
        stored.push(ProjectPart {
            project_profile_id: project_profile.to_string(),
            project_id: project_id.to_string(),
            account_id: p.account_id,
            base_amount,
            base_month: p.base_month,
            monthly,
            modified_at: now,
        });
    }
    write_with(store, |uow| {
        let project = uow.data(project_profile)?.projects.iter().find(|p| p.id == project_id).cloned().ok_or_else(|| not_found(project_id))?;
        if project.status != ProjectStatus::Active {
            return Err(invalid("Projet terminé"));
        }
        if project_profile != profile && !project.shared {
            return Err(invalid("Projet personnel d'un autre profil"));
        }
        let data = uow.data_mut(profile)?;
        if let Some(p) = stored.iter().find(|p| !data.accounts.iter().any(|a| a.id == p.account_id)) {
            return Err(StorageError::NotFound(format!("Compte introuvable : « {} »", p.account_id)));
        }
        data.project_parts.retain(|x| !(x.project_profile_id == project_profile && x.project_id == project_id));
        data.project_parts.extend(stored.iter().cloned());
        Ok(stored)
    })
}

/// « C'est fait ? » : le projet est terminé. Dépensé : un retrait par compte,
/// chez son titulaire, à `req.date`. Conservé : rien ne bouge, les parts ne
/// comptent plus. Tout ou rien : un retrait refusé (espèces insuffisantes,
/// 409) n'écrit rien.
pub fn finish_project(
    store: &dyn Store,
    profile: &str,
    id: &str,
    req: FinishRequest,
    today: NaiveDate,
) -> Result<Project, StorageError> {
    validate_profile_id(profile)?;
    if !req.spent && !req.withdrawals.is_empty() {
        return Err(invalid("Rien à retirer : l'argent est conservé"));
    }
    for w in &req.withdrawals {
        validate_profile_id(&w.profile_id)?;
    }
    write_with(store, |uow| {
        let at = uow.data(profile)?.projects.iter().position(|p| p.id == id).ok_or_else(|| not_found(id))?;
        let project = uow.data(profile)?.projects[at].clone();
        if project.status != ProjectStatus::Active {
            return Err(invalid("Projet déjà terminé"));
        }
        let now = Utc::now();
        for w in &req.withdrawals {
            if w.profile_id != profile && !project.shared {
                return Err(invalid("Projet personnel d'un autre profil"));
            }
            let op = Op::Withdrawal { account_id: w.account_id.clone(), date: req.date, amount: w.amount };
            apply_op(uow, &w.profile_id, Uuid::new_v4().to_string(), &op, today, now, None)?;
        }
        let p = &mut uow.data_mut(profile)?.projects[at];
        p.status = ProjectStatus::Done;
        p.done_at = Some(req.date);
        p.modified_at = now;
        Ok(p.clone())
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
    use crate::storage::model::{epoch, Account, AppData, EnvelopeType, Profile};
    use crate::storage::ops;
    use chrono::NaiveDate;
    use std::collections::HashMap;

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    fn livret(id: &str, initial: f64) -> Account {
        Account {
            id: id.into(),
            label: id.to_uppercase(),
            initial_balance: initial,
            target: 0.0,
            color: "#7c6fd8".into(),
            target_history: HashMap::new(),
            total_deposits: Some(initial),
            envelope_type: EnvelopeType::LivretA,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
            euro_fund_rate: None,
            asset_class: None,
            modified_at: epoch(),
            abroad: false,
        }
    }

    /// « regis » et « eva », chacun un Livret A à 2 000 € et un LDDS à 500 €.
    fn setup(s: &dyn Store) {
        for (id, name) in [("regis", "Régis"), ("eva", "Eva")] {
            ops::add_profile(s, Profile { id: id.into(), name: name.into(), color: "#000".into(), birth_year: None }).unwrap();
            let data = AppData { accounts: vec![livret("livret-a", 2_000.0), livret("ldds", 500.0)], ..AppData::empty() };
            ops::replace_data(s, id, data).unwrap();
        }
    }

    fn fields(label: &str, amount: f64, month: &str) -> ProjectFields {
        ProjectFields { label: label.into(), amount, month: Some(month.into()), shared: false, keeps_value: false }
    }

    fn shared(label: &str) -> ProjectFields {
        ProjectFields { shared: true, ..fields(label, 10_000.0, "2028-06") }
    }

    fn part(account_id: &str, base_amount: f64, base_month: &str, monthly: f64) -> PartFields {
        PartFields { account_id: account_id.into(), base_amount, base_month: base_month.into(), monthly }
    }

    fn parts_of(s: &dyn Store, profile: &str) -> Vec<(String, String, f64, f64)> {
        s.load_data(profile)
            .unwrap()
            .project_parts
            .into_iter()
            .map(|p| (p.project_id, p.account_id, p.base_amount, p.monthly))
            .collect()
    }

    fn kept(date: NaiveDate) -> FinishRequest {
        FinishRequest { spent: false, date, withdrawals: vec![] }
    }

    fn take(profile_id: &str, account_id: &str, amount: f64) -> Withdrawal {
        Withdrawal { profile_id: profile_id.into(), account_id: account_id.into(), amount }
    }

    fn an_undated_project_is_kept_by_default_and_keeps_its_status_on_edit(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", serde_json::from_str(r#"{"label":"Voyage","amount":3000}"#).unwrap()).unwrap();
        assert_eq!((p.month.clone(), p.keeps_value, p.status), (None, true, ProjectStatus::Active));
        finish_project(s, "regis", &p.id, kept(day(2026, 12, 3)), day(2026, 12, 3)).unwrap();
        let e = update_project(s, "regis", &p.id, fields("Voyage Japon", 3500.0, "2027-04")).unwrap();
        assert_eq!((e.status, e.done_at), (ProjectStatus::Done, Some(day(2026, 12, 3))));
        assert_eq!(s.load_data("regis").unwrap().projects[0], e);
    }

    fn parts_replace_this_profiles_parts_on_one_project_only(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let home = add_project(s, "regis", shared("Cuisine")).unwrap();
        let car = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let two = set_project_parts(
            s,
            "regis",
            "regis",
            &home.id,
            vec![part("livret-a", 1_000.0, "2026-11", 100.0), part("ldds", 200.0, "2026-11", 0.0)],
        )
        .unwrap();
        assert_eq!(two.len(), 2);
        set_project_parts(s, "regis", "regis", &car.id, vec![part("livret-a", 50.0, "2026-11", 0.0)]).unwrap();
        set_project_parts(s, "eva", "regis", &home.id, vec![part("livret-a", 300.0, "2026-11", 50.0)]).unwrap();

        let one = set_project_parts(
            s,
            "regis",
            "regis",
            &home.id,
            vec![part("ldds", 100.004, "2026-12", 0.0), part("livret-a", 0.0, "2026-12", 0.0)],
        )
        .unwrap();
        assert_eq!(one.len(), 1, "une part 0 / 0 n'est pas gardée");
        assert_eq!((one[0].project_profile_id.as_str(), one[0].base_month.as_str()), ("regis", "2026-12"));
        assert_eq!(
            parts_of(s, "regis"),
            [(car.id.clone(), "livret-a".into(), 50.0, 0.0), (home.id.clone(), "ldds".into(), 100.0, 0.0)],
            "les parts de l'autre projet restent, les nouvelles s'ajoutent à la fin"
        );
        assert_eq!(parts_of(s, "eva"), [(home.id.clone(), "livret-a".into(), 300.0, 50.0)], "celles d'Eva restent");
        assert_eq!(s.load_data("eva").unwrap().project_parts[0].project_profile_id, "regis");
    }

    fn parts_are_refused_on_unknown_ids_on_a_partners_personal_project_and_on_bad_amounts(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mine = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let done = add_project(s, "regis", shared("Montre")).unwrap();
        finish_project(s, "regis", &done.id, kept(day(2026, 12, 1)), day(2026, 12, 3)).unwrap();
        let ok = || vec![part("livret-a", 100.0, "2026-11", 0.0)];
        let before = h.fingerprint();
        let not_found = [
            ("projet inconnu", set_project_parts(s, "regis", "regis", "zzz", ok())),
            ("compte inconnu", set_project_parts(s, "regis", "regis", &mine.id, vec![part("pea", 1.0, "2026-11", 0.0)])),
        ];
        for (what, r) in not_found {
            assert!(matches!(r, Err(StorageError::NotFound(_))), "{what}");
        }
        let invalid = [
            ("projet perso de l'autre", set_project_parts(s, "eva", "regis", &mine.id, ok())),
            ("projet terminé", set_project_parts(s, "eva", "regis", &done.id, ok())),
            (
                "compte en double",
                set_project_parts(
                    s,
                    "regis",
                    "regis",
                    &mine.id,
                    vec![part("livret-a", 1.0, "2026-11", 0.0), part("livret-a", 2.0, "2026-11", 0.0)],
                ),
            ),
            ("montant négatif", set_project_parts(s, "regis", "regis", &mine.id, vec![part("livret-a", -1.0, "2026-11", 0.0)])),
            ("mensualité illisible", set_project_parts(s, "regis", "regis", &mine.id, vec![part("livret-a", 1.0, "2026-11", f64::NAN)])),
            ("mois 13", set_project_parts(s, "regis", "regis", &mine.id, vec![part("livret-a", 1.0, "2026-13", 0.0)])),
        ];
        for (what, r) in invalid {
            assert!(matches!(r, Err(StorageError::Invalid(_))), "{what}");
        }
        assert!(matches!(set_project_parts(s, "regis", "../x", &mine.id, ok()), Err(StorageError::InvalidProfile(_))));
        assert_eq!(h.fingerprint(), before, "aucune écriture");
    }

    fn spending_a_shared_project_withdraws_on_both_profiles_and_marks_it_done(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", shared("Cuisine")).unwrap();
        let req = FinishRequest {
            spent: true,
            date: day(2026, 12, 3),
            withdrawals: vec![take("regis", "livret-a", 1_000.0), take("eva", "livret-a", 400.0)],
        };
        let done = finish_project(s, "regis", &p.id, req, day(2026, 12, 3)).unwrap();
        assert_eq!((done.status, done.done_at), (ProjectStatus::Done, Some(day(2026, 12, 3))));
        assert_eq!(s.load_data("regis").unwrap().projects[0], done);
        for (profile, amount, left) in [("regis", 1_000.0, 1_000.0), ("eva", 400.0, 1_600.0)] {
            let entries = s.load_data(profile).unwrap().entries;
            assert_eq!(entries.len(), 1, "{profile}");
            let e = &entries[0];
            assert_eq!((e.account_id.as_str(), e.date, e.contribution, e.balance), ("livret-a", day(2026, 12, 3), -amount, left));
        }
    }

    fn a_withdrawal_above_cash_writes_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", shared("Cuisine")).unwrap();
        let solo = add_project(s, "regis", fields("Montre", 5_000.0, "2027-01")).unwrap();
        let before = h.fingerprint();
        let too_much = FinishRequest {
            spent: true,
            date: day(2026, 12, 3),
            withdrawals: vec![take("regis", "livret-a", 1_000.0), take("eva", "livret-a", 5_000.0)],
        };
        assert!(matches!(finish_project(s, "regis", &p.id, too_much, day(2026, 12, 3)), Err(StorageError::Conflict(_))));
        let kept_with_withdrawals =
            FinishRequest { spent: false, date: day(2026, 12, 3), withdrawals: vec![take("regis", "livret-a", 10.0)] };
        assert!(matches!(finish_project(s, "regis", &p.id, kept_with_withdrawals, day(2026, 12, 3)), Err(StorageError::Invalid(_))));
        let partner_on_personal =
            FinishRequest { spent: true, date: day(2026, 12, 3), withdrawals: vec![take("eva", "livret-a", 10.0)] };
        assert!(matches!(finish_project(s, "regis", &solo.id, partner_on_personal, day(2026, 12, 3)), Err(StorageError::Invalid(_))));
        assert!(matches!(finish_project(s, "regis", "zzz", kept(day(2026, 12, 3)), day(2026, 12, 3)), Err(StorageError::NotFound(_))));
        assert_eq!(h.fingerprint(), before, "aucune écriture");
        assert_eq!(s.load_data("regis").unwrap().projects[0].status, ProjectStatus::Active);
        finish_project(s, "regis", &p.id, kept(day(2026, 12, 3)), day(2026, 12, 3)).unwrap();
        assert!(matches!(
            finish_project(s, "regis", &p.id, kept(day(2026, 12, 3)), day(2026, 12, 3)),
            Err(StorageError::Invalid(_))
        ), "déjà terminé");
    }

    fn deleting_a_project_removes_its_parts_in_every_profile(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let home = add_project(s, "regis", shared("Cuisine")).unwrap();
        let trip = add_project(s, "eva", fields("Voyage", 3_000.0, "2027-05")).unwrap();
        set_project_parts(s, "regis", "regis", &home.id, vec![part("livret-a", 1_000.0, "2026-11", 0.0)]).unwrap();
        set_project_parts(s, "eva", "regis", &home.id, vec![part("livret-a", 300.0, "2026-11", 0.0)]).unwrap();
        set_project_parts(s, "eva", "eva", &trip.id, vec![part("ldds", 200.0, "2026-11", 0.0)]).unwrap();
        delete_project(s, "regis", &home.id).unwrap();
        assert!(parts_of(s, "regis").is_empty());
        assert_eq!(parts_of(s, "eva"), [(trip.id.clone(), "ldds".into(), 200.0, 0.0)]);
    }

    fn labels(s: &dyn Store, profile: &str) -> Vec<String> {
        s.load_data(profile).unwrap().projects.into_iter().map(|x| x.label).collect()
    }

    fn add_edit_delete_in_order_and_only_in_that_profile(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let car = add_project(s, "regis", fields("  Voiture ", 15_000.004, "2027-09")).unwrap();
        assert_eq!((car.label.as_str(), car.amount.unwrap(), car.month.as_deref().unwrap()), ("Voiture", 15_000.0, "2027-09"));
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
            ("mois vide", fields("A", 10.0, "")),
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

    fn unsharing_a_project_drops_the_other_profiles_parts(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let home = add_project(s, "regis", shared("Cuisine")).unwrap();
        let trip = add_project(s, "eva", fields("Voyage", 3_000.0, "2027-05")).unwrap();
        set_project_parts(s, "regis", "regis", &home.id, vec![part("livret-a", 1_000.0, "2026-11", 0.0)]).unwrap();
        set_project_parts(s, "eva", "regis", &home.id, vec![part("livret-a", 300.0, "2026-11", 50.0)]).unwrap();
        set_project_parts(s, "eva", "eva", &trip.id, vec![part("ldds", 200.0, "2026-11", 0.0)]).unwrap();
        update_project(s, "regis", &home.id, fields("Cuisine", 10_000.0, "2028-06")).unwrap();
        assert_eq!(parts_of(s, "regis"), [(home.id.clone(), "livret-a".into(), 1_000.0, 0.0)], "celles du titulaire restent");
        assert_eq!(parts_of(s, "eva"), [(trip.id.clone(), "ldds".into(), 200.0, 0.0)], "celles de l'autre partent");
    }

    fn deleting_an_account_drops_its_parts(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let trip = add_project(s, "eva", fields("Voyage", 3_000.0, "2027-05")).unwrap();
        set_project_parts(
            s,
            "eva",
            "eva",
            &trip.id,
            vec![part("livret-a", 500.0, "2026-11", 50.0), part("ldds", 200.0, "2026-11", 0.0)],
        )
        .unwrap();
        ops::delete_account(s, "eva", "livret-a").unwrap();
        assert_eq!(parts_of(s, "eva"), [(trip.id.clone(), "ldds".into(), 200.0, 0.0)]);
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
        an_undated_project_is_kept_by_default_and_keeps_its_status_on_edit,
        parts_replace_this_profiles_parts_on_one_project_only,
        parts_are_refused_on_unknown_ids_on_a_partners_personal_project_and_on_bad_amounts,
        spending_a_shared_project_withdraws_on_both_profiles_and_marks_it_done,
        a_withdrawal_above_cash_writes_nothing,
        deleting_a_project_removes_its_parts_in_every_profile,
        unsharing_a_project_drops_the_other_profiles_parts,
        deleting_an_account_drops_its_parts,
    );
}
