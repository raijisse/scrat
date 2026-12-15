//! Écritures des projets (format 10) : créer, modifier, supprimer, terminer
//! (« C'est fait ? ») ; l'argent mis de côté par compte (parts) ; et la
//! réserve de précaution du profil. Seul « Dépensé » touche aux comptes, par
//! un retrait par compte.

use super::model::{
    validate_profile_id, LoanTerms, Project, ProjectKind, ProjectPart, ProjectPin, ProjectStatus, PropertyRef, StorageError,
};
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
    /// Prix ou montant visé ; absent : seulement pour un bien avec une date.
    #[serde(default)]
    pub amount: Option<f64>,
    /// « AAAA-MM » ; absent ou `null` : sans date.
    #[serde(default)]
    pub month: Option<String>,
    #[serde(default)]
    pub shared: bool,
    /// L'argent est conservé par défaut (spec §5.7).
    #[serde(default = "kept")]
    pub keeps_value: bool,
    #[serde(default)]
    pub kind: ProjectKind,
    #[serde(default)]
    pub notary_rate: Option<f64>,
    #[serde(default)]
    pub loan: Option<LoanTerms>,
    #[serde(default)]
    pub sale: Option<PropertyRef>,
}

/// Frais de notaire par défaut d'un projet de bien.
const DEFAULT_NOTARY_RATE: f64 = 0.075;
const LOAN_MONTHS_MAX: u32 = 420;
const RATE_MAX: f64 = 0.2;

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

/// Crédit : durée 1 à 420 mois, taux 0 à 20 %, exactement un de la
/// mensualité / du montant emprunté, positif.
fn valid_loan(l: &LoanTerms) -> Result<LoanTerms, StorageError> {
    if !(1..=LOAN_MONTHS_MAX).contains(&l.months) {
        return Err(invalid("Durée du crédit : 1 à 420 mois"));
    }
    if !l.rate.is_finite() || !(0.0..=RATE_MAX).contains(&l.rate) {
        return Err(invalid("Taux du crédit : entre 0 et 20 %"));
    }
    let positive = |x: Option<f64>| x.map(|v| cents(v).filter(|v| *v > 0.0).ok_or_else(|| invalid("Mensualité ou montant emprunté : positif"))).transpose();
    match (l.payment, l.principal) {
        (Some(_), None) | (None, Some(_)) => {}
        _ => return Err(invalid("Crédit : la mensualité ou le montant emprunté, pas les deux")),
    }
    Ok(LoanTerms { rate: l.rate, months: l.months, payment: positive(l.payment)?, principal: positive(l.principal)? })
}

/// La revente vise un bien du profil indiqué.
fn check_sale(uow: &mut Uow<'_>, sale: &Option<PropertyRef>) -> Result<(), StorageError> {
    if let Some(s) = sale {
        let owned = validate_profile_id(&s.profile_id)
            .and_then(|_| uow.data(&s.profile_id))
            .map(|d| d.properties.iter().any(|p| p.id == s.property_id && p.share > 0.0))
            .unwrap_or(false);
        if !owned {
            return Err(invalid("Bien à vendre introuvable"));
        }
    }
    Ok(())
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
    let amount = match fields.amount {
        Some(a) => Some(cents(a).filter(|a| *a > 0.0).ok_or_else(|| invalid("Le montant doit être positif"))?),
        None => None,
    };
    if fields.month.as_deref().is_some_and(|m| !valid_month(m)) {
        return Err(invalid("Mois du projet : AAAA-MM"));
    }
    let loan = fields.loan.as_ref().map(valid_loan).transpose()?;
    let notary_rate = match fields.kind {
        ProjectKind::Property => {
            if amount.is_none() && fields.month.is_none() {
                return Err(invalid("Un bien demande un prix ou une date"));
            }
            let rate = fields.notary_rate.unwrap_or(DEFAULT_NOTARY_RATE);
            if !(0.0..=RATE_MAX).contains(&rate) {
                return Err(invalid("Frais de notaire : entre 0 et 20 %"));
            }
            Some(rate)
        }
        ProjectKind::Other | ProjectKind::NetWorth => {
            if amount.is_none() {
                return Err(invalid("Le montant doit être positif"));
            }
            if fields.notary_rate.is_some() {
                return Err(invalid("Frais de notaire : réservés aux biens"));
            }
            if fields.loan.is_some() || fields.sale.is_some() {
                return Err(invalid("Crédit et revente : réservés aux biens"));
            }
            None
        }
    };
    let sale = fields.sale.clone();
    Ok(Project {
        id: id.to_string(),
        label: label.to_string(),
        amount,
        kind: fields.kind,
        notary_rate,
        loan,
        sale,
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
        check_sale(uow, &project.sale)?;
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
        if !uow.data(profile)?.projects.iter().any(|p| p.id == id) {
            return Err(not_found(id));
        }
        check_sale(uow, &project.sale)?;
        let data = uow.data_mut(profile)?;
        let at = data.projects.iter().position(|p| p.id == id).ok_or_else(|| not_found(id))?;
        let unshared = data.projects[at].shared && !project.shared;
        project.status = data.projects[at].status;
        project.done_at = data.projects[at].done_at;
        data.projects[at] = project.clone();
        if project.kind == ProjectKind::NetWorth {
            drop_parts(uow, profile, id, true)?;
        } else if unshared {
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

/// Lâche l'épingle du profil si elle vise son propre projet `id`.
fn unpin_own(uow: &mut Uow<'_>, profile: &str, id: &str) -> Result<(), StorageError> {
    let data = uow.data_mut(profile)?;
    if data.pinned_project.as_ref().is_some_and(|p| p.project_profile_id.is_none() && p.project_id == id) {
        data.pinned_project = None;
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
        unpin_own(uow, profile, id)?;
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
        if project.kind == ProjectKind::NetWorth {
            return Err(invalid("Un objectif patrimoine n'a pas de parts"));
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
        let done = p.clone();
        unpin_own(uow, profile, id)?;
        Ok(done)
    })
}

/// Épingle un projet sur l'Accueil du profil (`None` : aucun). Le projet doit
/// être en cours chez son titulaire, et commun s'il est à l'autre profil.
/// Une épingle qui nomme le profil lui-même vise son propre projet. Rend
/// l'épingle enregistrée.
pub fn set_pinned_project(store: &dyn Store, profile: &str, pin: Option<ProjectPin>) -> Result<Option<ProjectPin>, StorageError> {
    validate_profile_id(profile)?;
    let pin = pin.map(|p| ProjectPin {
        project_profile_id: p.project_profile_id.filter(|id| id != profile),
        project_id: p.project_id,
    });
    if let Some(Some(owner)) = pin.as_ref().map(|p| &p.project_profile_id) {
        validate_profile_id(owner)?;
    }
    write_with(store, |uow| {
        if let Some(p) = &pin {
            let owner = p.project_profile_id.as_deref().unwrap_or(profile);
            let project = uow.data(owner)?.projects.iter().find(|x| x.id == p.project_id).cloned().ok_or_else(|| not_found(&p.project_id))?;
            if project.status != ProjectStatus::Active {
                return Err(invalid("Projet terminé"));
            }
            if owner != profile && !project.shared {
                return Err(invalid("Projet personnel d'un autre profil"));
            }
        }
        let data = uow.data_mut(profile)?;
        data.pinned_project = pin.clone();
        data.modified_at = Utc::now();
        Ok(pin)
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
    use crate::storage::model::{epoch, Account, AppData, EnvelopeType, Profile, Property};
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
            abroad: false, for_projects: None,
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
        ProjectFields {
            label: label.into(),
            amount: Some(amount),
            month: Some(month.into()),
            shared: false,
            keeps_value: false,
            kind: ProjectKind::Other,
            notary_rate: None,
            loan: None,
            sale: None,
        }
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

    fn property(amount: Option<f64>, month: Option<&str>) -> ProjectFields {
        ProjectFields { amount, month: month.map(Into::into), kind: ProjectKind::Property, ..fields("Maison", 1.0, "2030-01") }
    }

    fn loan(rate: f64, months: u32, payment: Option<f64>, principal: Option<f64>) -> LoanTerms {
        LoanTerms { rate, months, payment, principal }
    }

    fn refused(s: &dyn Store, f: ProjectFields, what: &str) {
        assert!(matches!(add_project(s, "regis", f), Err(StorageError::Invalid(_))), "{what}");
    }

    fn other_requires_amount_and_no_funding(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = h.fingerprint();
        refused(s, ProjectFields { amount: None, ..fields("A", 1.0, "2030-01") }, "sans montant");
        refused(s, ProjectFields { loan: Some(loan(0.04, 240, Some(900.0), None)), ..fields("A", 1.0, "2030-01") }, "crédit");
        refused(s, ProjectFields { notary_rate: Some(0.05), ..fields("A", 1.0, "2030-01") }, "frais de notaire");
        refused(
            s,
            ProjectFields { sale: Some(PropertyRef { profile_id: "regis".into(), property_id: "m".into() }), ..fields("A", 1.0, "2030-01") },
            "revente",
        );
        assert_eq!(h.fingerprint(), before, "aucune écriture");
    }

    fn property_needs_price_or_month(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        refused(s, property(None, None), "ni prix ni mois");
        let p = add_project(s, "regis", property(None, Some("2031-05"))).unwrap();
        assert_eq!((p.amount, p.notary_rate, p.kind), (None, Some(0.075), ProjectKind::Property));
        let q = add_project(s, "regis", ProjectFields { notary_rate: Some(0.02), ..property(Some(300_000.0), None) }).unwrap();
        assert_eq!((q.amount, q.notary_rate, q.month), (Some(300_000.0), Some(0.02), None));
        refused(s, ProjectFields { notary_rate: Some(-0.01), ..property(Some(1.0), None) }, "frais négatifs");
        refused(s, ProjectFields { notary_rate: Some(0.3), ..property(Some(1.0), None) }, "frais > 20 %");
        refused(s, property(Some(0.0), None), "prix nul");
        assert_eq!(s.load_data("regis").unwrap().projects.len(), 2);
    }

    fn loan_terms_are_checked(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let with = |l: LoanTerms| ProjectFields { loan: Some(l), ..property(Some(300_000.0), None) };
        let ok = add_project(s, "regis", with(loan(0.04, 240, Some(1_500.0), None))).unwrap();
        assert_eq!(ok.loan, Some(loan(0.04, 240, Some(1_500.0), None)));
        add_project(s, "regis", with(loan(0.0, 420, None, Some(250_000.0)))).unwrap();
        add_project(s, "regis", with(loan(0.2, 1, None, Some(1.0)))).unwrap();
        for (what, l) in [
            ("mensualité et montant", loan(0.04, 240, Some(1_500.0), Some(250_000.0))),
            ("ni l'un ni l'autre", loan(0.04, 240, None, None)),
            ("0 mois", loan(0.04, 0, Some(1_500.0), None)),
            ("421 mois", loan(0.04, 421, Some(1_500.0), None)),
            ("taux négatif", loan(-0.01, 240, Some(1_500.0), None)),
            ("taux > 20 %", loan(0.21, 240, Some(1_500.0), None)),
            ("taux NaN", loan(f64::NAN, 240, Some(1_500.0), None)),
            ("mensualité nulle", loan(0.04, 240, Some(0.0), None)),
            ("montant négatif", loan(0.04, 240, None, Some(-5.0))),
        ] {
            refused(s, with(l), what);
        }
        assert_eq!(s.load_data("regis").unwrap().projects.len(), 3);
    }

    fn net_worth_refuses_funding(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let nw = ProjectFields { kind: ProjectKind::NetWorth, ..fields("Objectif patrimoine", 1_000_000.0, "2040-01") };
        let p = add_project(s, "regis", nw.clone()).unwrap();
        assert_eq!((p.kind, p.notary_rate), (ProjectKind::NetWorth, None));
        refused(s, ProjectFields { amount: None, ..nw.clone() }, "sans montant");
        refused(s, ProjectFields { loan: Some(loan(0.04, 240, Some(900.0), None)), ..nw.clone() }, "crédit");
        refused(
            s,
            ProjectFields { sale: Some(PropertyRef { profile_id: "regis".into(), property_id: "m".into() }), ..nw },
            "revente",
        );
        assert!(matches!(
            set_project_parts(s, "regis", "regis", &p.id, vec![part("livret-a", 100.0, "2026-11", 0.0)]),
            Err(StorageError::Invalid(_))
        ), "pas de parts");
        assert!(s.load_data("regis").unwrap().project_parts.is_empty());
    }

    fn sale_must_target_an_owned_property(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut d = s.load_data("eva").unwrap();
        d.properties.push(Property {
            id: "appart".into(),
            label: "Appart".into(),
            purchase_price: 200_000.0,
            share: 1.0,
            modified_at: epoch(),
            purchase_date: None,
            usage: None,
        });
        ops::replace_data(s, "eva", d).unwrap();
        let sale = |profile: &str, id: &str| ProjectFields {
            sale: Some(PropertyRef { profile_id: profile.into(), property_id: id.into() }),
            ..property(Some(400_000.0), None)
        };
        let p = add_project(s, "regis", sale("eva", "appart")).unwrap();
        assert_eq!(p.sale, Some(PropertyRef { profile_id: "eva".into(), property_id: "appart".into() }));
        refused(s, sale("regis", "appart"), "bien d'un autre profil");
        refused(s, sale("eva", "zzz"), "bien inconnu");
        assert!(matches!(update_project(s, "regis", &p.id, sale("eva", "zzz")), Err(StorageError::Invalid(_))));
        assert_eq!(s.load_data("regis").unwrap().projects[0], p);
    }

    fn pin(owner: Option<&str>, id: &str) -> Option<ProjectPin> {
        Some(ProjectPin { project_profile_id: owner.map(Into::into), project_id: id.into() })
    }

    fn pin_own_active_project(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        assert_eq!(set_pinned_project(s, "regis", pin(None, &p.id)).unwrap(), pin(None, &p.id));
        assert_eq!(s.load_data("regis").unwrap().pinned_project, pin(None, &p.id));
        // Son propre id épelé : normalisé.
        assert_eq!(set_pinned_project(s, "regis", pin(Some("regis"), &p.id)).unwrap(), pin(None, &p.id));
        assert_eq!(s.load_data("regis").unwrap().pinned_project, pin(None, &p.id));
    }

    fn pin_refuses_done_or_missing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let q = add_project(s, "regis", fields("Vélo", 1_000.0, "2027-09")).unwrap();
        finish_project(s, "regis", &q.id, kept(day(2026, 12, 1)), day(2026, 12, 3)).unwrap();
        set_pinned_project(s, "regis", pin(None, &p.id)).unwrap();
        let before = h.fingerprint();
        assert!(matches!(set_pinned_project(s, "regis", pin(None, &q.id)), Err(StorageError::Invalid(_))));
        assert!(matches!(set_pinned_project(s, "regis", pin(None, "zzz")), Err(StorageError::NotFound(_))));
        assert!(matches!(set_pinned_project(s, "regis", pin(Some("zoe"), &p.id)), Err(StorageError::NotFound(_))));
        assert!(matches!(set_pinned_project(s, "regis", pin(Some("../x"), &p.id)), Err(StorageError::InvalidProfile(_))));
        assert_eq!(h.fingerprint(), before, "l'épingle d'avant reste");
    }

    fn pin_other_requires_shared(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let common = add_project(s, "eva", shared("Cuisine")).unwrap();
        let mine = add_project(s, "eva", fields("Montre", 500.0, "2027-01")).unwrap();
        assert_eq!(set_pinned_project(s, "regis", pin(Some("eva"), &common.id)).unwrap(), pin(Some("eva"), &common.id));
        assert_eq!(s.load_data("regis").unwrap().pinned_project, pin(Some("eva"), &common.id));
        assert!(matches!(set_pinned_project(s, "regis", pin(Some("eva"), &mine.id)), Err(StorageError::Invalid(_))));
        assert!(s.load_data("eva").unwrap().pinned_project.is_none(), "l'épingle est celle du profil qui écrit");
    }

    fn pin_none_clears(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        set_pinned_project(s, "regis", pin(None, &p.id)).unwrap();
        assert_eq!(set_pinned_project(s, "regis", None).unwrap(), None);
        assert!(s.load_data("regis").unwrap().pinned_project.is_none());
    }

    fn delete_and_finish_clear_own_pin(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let a = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let b = add_project(s, "regis", fields("Vélo", 1_000.0, "2027-09")).unwrap();
        let theirs = add_project(s, "eva", shared("Cuisine")).unwrap();
        set_pinned_project(s, "regis", pin(None, &a.id)).unwrap();
        delete_project(s, "regis", &b.id).unwrap();
        assert_eq!(s.load_data("regis").unwrap().pinned_project, pin(None, &a.id), "un autre projet ne la lâche pas");
        finish_project(s, "regis", &a.id, kept(day(2026, 12, 1)), day(2026, 12, 3)).unwrap();
        assert!(s.load_data("regis").unwrap().pinned_project.is_none());
        let c = add_project(s, "regis", fields("Piano", 2_000.0, "2027-09")).unwrap();
        set_pinned_project(s, "regis", pin(None, &c.id)).unwrap();
        delete_project(s, "regis", &c.id).unwrap();
        assert!(s.load_data("regis").unwrap().pinned_project.is_none());
        // L'épingle vers l'autre profil n'est pas nettoyée à l'écriture.
        set_pinned_project(s, "regis", pin(Some("eva"), &theirs.id)).unwrap();
        delete_project(s, "eva", &theirs.id).unwrap();
        assert_eq!(s.load_data("regis").unwrap().pinned_project, pin(Some("eva"), &theirs.id));
    }

    fn updates_are_validated_like_creations(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", fields("Voiture", 15_000.0, "2027-09")).unwrap();
        let e = update_project(s, "regis", &p.id, property(Some(300_000.0), None)).unwrap();
        assert_eq!((e.kind, e.notary_rate), (ProjectKind::Property, Some(0.075)));
        let before = h.fingerprint();
        let bad = ProjectFields { loan: Some(loan(0.04, 421, Some(900.0), None)), ..property(Some(300_000.0), None) };
        assert!(matches!(update_project(s, "regis", &p.id, bad), Err(StorageError::Invalid(_))));
        assert_eq!(h.fingerprint(), before);
    }

    fn turning_a_project_into_net_worth_drops_its_parts_everywhere(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let p = add_project(s, "regis", shared("Cuisine")).unwrap();
        set_project_parts(s, "regis", "regis", &p.id, vec![part("livret-a", 100.0, "2026-11", 0.0)]).unwrap();
        set_project_parts(s, "eva", "regis", &p.id, vec![part("livret-a", 100.0, "2026-11", 0.0)]).unwrap();
        update_project(s, "regis", &p.id, ProjectFields { kind: ProjectKind::NetWorth, ..shared("Cuisine") }).unwrap();
        assert!(parts_of(s, "regis").is_empty() && parts_of(s, "eva").is_empty());
    }

    fn sale_needs_a_known_profile_and_a_share(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut d = s.load_data("regis").unwrap();
        d.properties.push(Property { id: "vide".into(), label: "Vide".into(), purchase_price: 1.0, share: 0.0, modified_at: epoch(), purchase_date: None, usage: None });
        ops::replace_data(s, "regis", d).unwrap();
        let sale = |profile: &str| ProjectFields {
            sale: Some(PropertyRef { profile_id: profile.into(), property_id: "vide".into() }),
            ..property(Some(1.0), None)
        };
        refused(s, sale("regis"), "part nulle");
        refused(s, sale("zoe"), "profil inconnu");
        refused(s, sale("../x"), "profil illisible");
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
        other_requires_amount_and_no_funding,
        property_needs_price_or_month,
        loan_terms_are_checked,
        net_worth_refuses_funding,
        sale_must_target_an_owned_property,
        pin_own_active_project,
        pin_refuses_done_or_missing,
        pin_other_requires_shared,
        pin_none_clears,
        delete_and_finish_clear_own_pin,
        updates_are_validated_like_creations,
        turning_a_project_into_net_worth_drops_its_parts_everywhere,
        sale_needs_a_known_profile_and_a_share,
    );
}
