//! Écritures des prêts (plan 2026-11-12 §5) : prêt, correction du restant dû,
//! période d'assurance. Chaque geste est une écriture tout ou rien. Un prêt
//! d'un bien commun est copié dans chaque profil propriétaire sous le même id
//! (décision 9) ; ses modifications, corrections et assurances suivent dans
//! toutes les copies. Le calcul est dans `crate::loans` (pur).

use super::model::{validate_profile_id, AppData, StorageError};
use super::ops::drop_loans_where;
use super::store::{write_with, Store, Uow};
use crate::loans::{
    validate_adjustment, validate_insurance_period, validate_loan, DeferralKind, InsuranceMode, Loan, LoanAdjustment,
    LoanInsurancePeriod, LoanKind,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use uuid::Uuid;

/// Ce que l'utilisateur saisit d'un prêt.
#[derive(Debug, Clone, Deserialize)]
pub struct LoanFields {
    pub label: String,
    pub kind: LoanKind,
    pub principal: f64,
    /// Décimal (0.035 = 3,5 %), 0 pour un PTZ.
    pub annual_rate: f64,
    pub duration_months: u32,
    pub start_date: NaiveDate,
    pub first_payment_date: NaiveDate,
    #[serde(default)]
    pub deferral_months: u32,
    #[serde(default)]
    pub deferral_kind: DeferralKind,
}

/// Le bien que finance le prêt dans un profil (bien commun : un par copie).
#[derive(Debug, Clone, Deserialize)]
pub struct LoanTarget {
    pub profile_id: String,
    pub property_id: String,
}

/// `POST /api/loan/{profile}` : le prêt, les biens visés (dont un du profil),
/// et ses périodes d'assurance de départ.
#[derive(Debug, Clone, Deserialize)]
pub struct NewLoan {
    pub loan: LoanFields,
    pub targets: Vec<LoanTarget>,
    #[serde(default)]
    pub insurance: Vec<InsuranceFields>,
}

/// `PUT /api/loan/{profile}/{id}`.
#[derive(Debug, Clone, Deserialize)]
pub struct LoanEdit {
    pub loan: LoanFields,
}

/// Une période d'assurance : assureur, date d'effet, montant fixe ou taux annuel sur le CRD.
#[derive(Debug, Clone, Deserialize)]
pub struct InsuranceFields {
    pub start_date: NaiveDate,
    pub label: String,
    pub mode: InsuranceMode,
    #[serde(default)]
    pub monthly: Option<f64>,
    #[serde(default)]
    pub annual_rate: Option<f64>,
}

/// `POST /api/loan-insurance/{profile}`.
#[derive(Debug, Clone, Deserialize)]
pub struct NewInsurance {
    pub loan_id: String,
    #[serde(flatten)]
    pub period: InsuranceFields,
}

/// `POST /api/loan-adjustment/{profile}` : restant dû lu sur un relevé de la banque.
#[derive(Debug, Clone, Deserialize)]
pub struct NewAdjustment {
    pub loan_id: String,
    pub date: NaiveDate,
    pub outstanding: f64,
}

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn loan_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Prêt introuvable : « {id} »"))
}

fn clean_label(label: &str, empty: &str) -> Result<String, StorageError> {
    let label = label.trim();
    if label.is_empty() {
        return Err(invalid(empty));
    }
    Ok(label.to_string())
}

/// Le prêt tel qu'il sera enregistré (id, bien et horodatage à compléter), validé.
fn loan_from(fields: &LoanFields, id: &str, property_id: Option<String>, now: DateTime<Utc>) -> Result<Loan, StorageError> {
    let loan = Loan {
        id: id.to_string(),
        property_id,
        label: clean_label(&fields.label, "Donne un nom au prêt.")?,
        kind: fields.kind,
        principal: fields.principal,
        annual_rate: fields.annual_rate,
        duration_months: fields.duration_months,
        start_date: fields.start_date,
        first_payment_date: fields.first_payment_date,
        deferral_months: fields.deferral_months,
        deferral_kind: fields.deferral_kind,
        modified_at: now,
    };
    validate_loan(&loan).map_err(invalid)?;
    Ok(loan)
}

fn period_from(
    fields: &InsuranceFields,
    id: &str,
    loan_id: &str,
    now: DateTime<Utc>,
) -> Result<LoanInsurancePeriod, StorageError> {
    let period = LoanInsurancePeriod {
        id: id.to_string(),
        loan_id: loan_id.to_string(),
        start_date: fields.start_date,
        label: clean_label(&fields.label, "Indique l'assureur.")?,
        mode: fields.mode,
        monthly: fields.monthly,
        annual_rate: fields.annual_rate,
        modified_at: now,
    };
    validate_insurance_period(&period).map_err(invalid)?;
    Ok(period)
}

fn find_loan<'a>(data: &'a AppData, id: &str) -> Option<&'a Loan> {
    data.loans.iter().find(|l| l.id == id)
}

/// Les profils qui ont une copie du prêt `loan_id` : `profile` d'abord (404
/// s'il ne l'a pas), puis les autres (listés ou « dossier seul »).
fn holders(store: &dyn Store, uow: &mut Uow<'_>, profile: &str, loan_id: &str) -> Result<Vec<String>, StorageError> {
    if find_loan(uow.data(profile)?, loan_id).is_none() {
        return Err(loan_not_found(loan_id));
    }
    let mut ids: Vec<String> = uow.profiles()?.iter().map(|p| p.id.clone()).collect();
    for id in store.data_profiles()? {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut out = vec![profile.to_string()];
    for id in ids {
        if id != profile && find_loan(uow.data(&id)?, loan_id).is_some() {
            out.push(id);
        }
    }
    Ok(out)
}

/// Crée le prêt dans chaque profil visé, sous un même id, avec ses périodes
/// d'assurance. Rend la copie du profil.
pub fn add_loan(store: &dyn Store, profile: &str, request: NewLoan) -> Result<Loan, StorageError> {
    validate_profile_id(profile)?;
    if !request.targets.iter().any(|t| t.profile_id == profile) {
        return Err(invalid("Le prêt doit financer un bien du profil."));
    }
    let id = Uuid::new_v4().to_string();
    // Mêmes ids (prêt et périodes) dans chaque copie.
    let period_ids: Vec<String> = request.insurance.iter().map(|_| Uuid::new_v4().to_string()).collect();
    let now = Utc::now();
    write_with(store, |uow| {
        for (i, t) in request.targets.iter().enumerate() {
            validate_profile_id(&t.profile_id)?;
            if request.targets[..i].iter().any(|u| u.profile_id == t.profile_id) {
                return Err(invalid(format!("Profil visé deux fois : « {} »", t.profile_id)));
            }
            if !uow.profile_exists(&t.profile_id)? {
                return Err(StorageError::NotFound(format!("Profil introuvable : « {} »", t.profile_id)));
            }
        }
        let mut created = None;
        for t in &request.targets {
            let loan = loan_from(&request.loan, &id, Some(t.property_id.clone()), now)?;
            let periods = request
                .insurance
                .iter()
                .zip(&period_ids)
                .map(|(p, pid)| period_from(p, pid, &id, now))
                .collect::<Result<Vec<_>, _>>()?;
            let data = uow.data_mut(&t.profile_id)?;
            if !data.properties.iter().any(|p| p.id == t.property_id) {
                return Err(invalid(format!("Bien inconnu : « {} »", t.property_id)));
            }
            data.loans.push(loan.clone());
            data.loan_insurance_periods.extend(periods);
            if t.profile_id == profile {
                created = Some(loan);
            }
        }
        Ok(created.expect("le profil est visé"))
    })
}

/// Modifie les champs du prêt dans chaque copie (bien et id gardés). Refusé
/// si une correction du restant dû ne tient plus (déblocage déplacé après elle).
pub fn update_loan(store: &dyn Store, profile: &str, id: &str, edit: LoanEdit) -> Result<Loan, StorageError> {
    validate_profile_id(profile)?;
    let now = Utc::now();
    write_with(store, |uow| {
        let mut updated = None;
        for p in holders(store, uow, profile, id)? {
            let data = uow.data_mut(&p)?;
            let old = find_loan(data, id).expect("copie trouvée");
            let loan = loan_from(&edit.loan, id, old.property_id.clone(), now)?;
            for a in data.loan_adjustments.iter().filter(|a| a.loan_id == id) {
                validate_adjustment(&loan, a).map_err(invalid)?;
            }
            let slot = data.loans.iter_mut().find(|l| l.id == id).expect("copie trouvée");
            *slot = loan.clone();
            if p == profile {
                updated = Some(loan);
            }
        }
        Ok(updated.expect("le profil a le prêt"))
    })
}

/// Supprime le prêt, ses corrections et ses assurances, dans chaque copie.
pub fn delete_loan(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        for p in holders(store, uow, profile, id)? {
            drop_loans_where(uow.data_mut(&p)?, |l| l.id == id);
        }
        Ok(())
    })
}

/// Enregistre le restant dû constaté à une date (au plus aujourd'hui), dans
/// chaque copie du prêt. L'échéancier est alors recalé à partir de cette date.
pub fn add_loan_adjustment(
    store: &dyn Store,
    profile: &str,
    request: NewAdjustment,
    today: NaiveDate,
) -> Result<LoanAdjustment, StorageError> {
    validate_profile_id(profile)?;
    if request.date > today {
        return Err(invalid(format!("Date dans le futur : {}", request.date.format("%d/%m/%Y"))));
    }
    let adjustment = LoanAdjustment {
        id: Uuid::new_v4().to_string(),
        loan_id: request.loan_id.clone(),
        date: request.date,
        outstanding: request.outstanding,
        modified_at: Utc::now(),
    };
    write_with(store, |uow| {
        for p in holders(store, uow, profile, &request.loan_id)? {
            let data = uow.data_mut(&p)?;
            let loan = find_loan(data, &request.loan_id).expect("copie trouvée");
            validate_adjustment(loan, &adjustment).map_err(invalid)?;
            data.loan_adjustments.push(adjustment.clone());
        }
        Ok(adjustment.clone())
    })
}

/// Retire une correction du restant dû, dans chaque copie du prêt.
pub fn delete_loan_adjustment(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let loan_id = uow
            .data(profile)?
            .loan_adjustments
            .iter()
            .find(|a| a.id == id)
            .map(|a| a.loan_id.clone())
            .ok_or_else(|| StorageError::NotFound(format!("Correction introuvable : « {id} »")))?;
        for p in holders(store, uow, profile, &loan_id)? {
            uow.data_mut(&p)?.loan_adjustments.retain(|a| a.id != id);
        }
        Ok(())
    })
}

/// Ouvre une période d'assurance (changement d'assureur), dans chaque copie du prêt.
pub fn add_loan_insurance(store: &dyn Store, profile: &str, request: NewInsurance) -> Result<LoanInsurancePeriod, StorageError> {
    validate_profile_id(profile)?;
    let period = period_from(&request.period, &Uuid::new_v4().to_string(), &request.loan_id, Utc::now())?;
    write_with(store, |uow| {
        for p in holders(store, uow, profile, &request.loan_id)? {
            uow.data_mut(&p)?.loan_insurance_periods.push(period.clone());
        }
        Ok(period.clone())
    })
}

fn insurance_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Assurance introuvable : « {id} »"))
}

fn insurance_loan(uow: &mut Uow<'_>, profile: &str, id: &str) -> Result<String, StorageError> {
    uow.data(profile)?
        .loan_insurance_periods
        .iter()
        .find(|p| p.id == id)
        .map(|p| p.loan_id.clone())
        .ok_or_else(|| insurance_not_found(id))
}

/// Modifie une période d'assurance, dans chaque copie du prêt.
pub fn update_loan_insurance(
    store: &dyn Store,
    profile: &str,
    id: &str,
    fields: InsuranceFields,
) -> Result<LoanInsurancePeriod, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let loan_id = insurance_loan(uow, profile, id)?;
        let period = period_from(&fields, id, &loan_id, Utc::now())?;
        for p in holders(store, uow, profile, &loan_id)? {
            if let Some(slot) = uow.data_mut(&p)?.loan_insurance_periods.iter_mut().find(|x| x.id == id) {
                *slot = period.clone();
            }
        }
        Ok(period)
    })
}

/// Retire une période d'assurance, dans chaque copie du prêt.
pub fn delete_loan_insurance(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let loan_id = insurance_loan(uow, profile, id)?;
        for p in holders(store, uow, profile, &loan_id)? {
            uow.data_mut(&p)?.loan_insurance_periods.retain(|x| x.id != id);
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    //! Prêts sur chaque backend (plan §6) : CRD des relevés remplacé par
    //! l'échéancier sans être réécrit, prêt supprimé = état d'avant, relevés
    //! sans CRD, PTZ et différé, correction, changement d'assurance, bien
    //! commun, validations, courbe sans saut le jour de la création.
    use super::*;
    use crate::commands::{assemble_dashboard, frozen_inputs};
    use crate::loans;
    use crate::price_history::PriceHistory;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::{epoch, AppData, Profile, Property, PropertyUpdate};
    use crate::storage::operations::{apply_batch, Batch, Op, ValuationTarget};
    use crate::storage::ops;
    use serde_json::Value;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn today() -> NaiveDate {
        d("2026-11-12")
    }

    fn property(id: &str, share: f64) -> Property {
        Property { id: id.into(), label: "Maison".into(), purchase_price: 300_000.0, share, modified_at: epoch(), purchase_date: None, usage: None }
    }

    fn statement(id: &str, property_id: &str, date: &str, value: f64, crd: f64) -> PropertyUpdate {
        PropertyUpdate {
            id: id.into(),
            property_id: property_id.into(),
            date: d(date),
            estimated_value: value,
            crd: Some(crd),
            modified_at: epoch(),
            operation_id: None,
        }
    }

    /// Régis et Eva ont chacun leur copie de la maison (moitié chacun, CRD
    /// saisis à la main) ; Régis a aussi un garage sans relevé.
    fn setup(s: &dyn Store) {
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        let mut garage = property("garage", 1.0);
        garage.purchase_price = 20_000.0;
        let regis = AppData {
            properties: vec![property("maison", 0.5), garage],
            property_updates: vec![
                statement("u1", "maison", "2025-01-01", 300_000.0, 190_000.0),
                statement("u2", "maison", "2026-06-01", 310_000.0, 181_000.0),
            ],
            ..AppData::empty()
        };
        let eva = AppData {
            properties: vec![property("maison-eva", 0.5)],
            property_updates: vec![statement("u2e", "maison-eva", "2026-06-01", 310_000.0, 181_000.0)],
            ..AppData::empty()
        };
        ops::replace_data(s, "regis", regis).unwrap();
        ops::replace_data(s, "eva", eva).unwrap();
    }

    fn main_loan() -> LoanFields {
        LoanFields {
            label: "Prêt principal".into(),
            kind: LoanKind::Amortissable,
            principal: 200_000.0,
            annual_rate: 0.035,
            duration_months: 300,
            start_date: d("2024-01-10"),
            first_payment_date: d("2024-02-05"),
            deferral_months: 0,
            deferral_kind: DeferralKind::Partiel,
        }
    }

    fn ptz() -> LoanFields {
        LoanFields {
            label: "PTZ".into(),
            principal: 40_000.0,
            annual_rate: 0.0,
            duration_months: 240,
            deferral_months: 60,
            deferral_kind: DeferralKind::Total,
            ..main_loan()
        }
    }

    fn fixed(start: &str, monthly: f64) -> InsuranceFields {
        InsuranceFields { start_date: d(start), label: "Banque".into(), mode: InsuranceMode::Fixed, monthly: Some(monthly), annual_rate: None }
    }

    fn targets(list: &[(&str, &str)]) -> Vec<LoanTarget> {
        list.iter().map(|(p, x)| LoanTarget { profile_id: p.to_string(), property_id: x.to_string() }).collect()
    }

    fn create(s: &dyn Store, on: &[(&str, &str)], loan: LoanFields, insurance: Vec<InsuranceFields>) -> Loan {
        add_loan(s, on[0].0, NewLoan { loan, targets: targets(on), insurance }).unwrap()
    }

    fn dashboard(s: &dyn Store, profile: &str) -> Value {
        let inputs = frozen_inputs(s, profile, &HashMap::new(), &PriceHistory::default(), today()).unwrap();
        serde_json::to_value(assemble_dashboard(inputs, today())).unwrap()
    }

    fn summary<'a>(dash: &'a Value, property_id: &str) -> &'a Value {
        dash["net_worth"]["properties"].as_array().unwrap().iter().find(|p| p["property_id"] == property_id).unwrap()
    }

    fn statement_view<'a>(dash: &'a Value, id: &str) -> &'a Value {
        dash["property_updates"].as_array().unwrap().iter().find(|u| u["id"] == id).unwrap()
    }

    fn crd(dash: &Value, property_id: &str) -> f64 {
        summary(dash, property_id)["crd"].as_f64().unwrap()
    }

    fn cents(x: f64) -> i64 {
        (x * 100.0).round() as i64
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
        a_loan_replaces_typed_crds_without_rewriting_them_and_deleting_it_restores_them,
        statements_typed_while_a_loan_exists_store_no_crd,
        a_ptz_adds_up_with_the_main_loan_and_stays_flat_during_its_total_deferral,
        a_correction_rescales_the_crd_from_its_date,
        switching_insurer_changes_the_cost_not_the_net_worth,
        a_shared_property_loan_lives_in_each_profile_under_one_id,
        invalid_requests_are_refused_in_french_and_write_nothing,
        the_curve_follows_the_schedule_without_a_jump_on_the_creation_day,
        a_restore_drops_orphan_loans_with_their_records_and_refuses_duplicates,
    );

    fn a_restore_drops_orphan_loans_with_their_records_and_refuses_duplicates(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let kept = create(s, &[("regis", "maison")], main_loan(), vec![fixed("2024-01-10", 30.0)]);
        let lost = create(s, &[("regis", "garage")], ptz(), vec![fixed("2024-01-10", 5.0)]);
        add_loan_adjustment(s, "regis", NewAdjustment { loan_id: lost.id.clone(), date: d("2026-01-31"), outstanding: 40_000.0 }, today())
            .unwrap();
        let mut bundle = crate::backup::export_bundle(s).unwrap();
        bundle.data.get_mut("regis").unwrap().properties.retain(|p| p.id != "garage");
        let report = crate::backup::import_bundle(s, bundle.clone()).unwrap();
        let mut dropped: Vec<&str> = report.dropped.iter().map(|o| o.kind.as_str()).collect();
        dropped.sort();
        assert_eq!(dropped, ["assurance de prêt", "correction de prêt", "prêt"]);
        let data = s.load_data("regis").unwrap();
        assert_eq!(data.loans.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), [kept.id.as_str()]);
        assert!(data.loan_adjustments.is_empty());
        assert_eq!(data.loan_insurance_periods.len(), 1);

        let mut twice = bundle;
        let regis = twice.data.get_mut("regis").unwrap();
        regis.loans.push(regis.loans[0].clone());
        let err = crate::backup::import_bundle(s, twice).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("prêt") && m.contains(&kept.id)), "{err}");
    }

    fn a_loan_replaces_typed_crds_without_rewriting_them_and_deleting_it_restores_them(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = dashboard(s, "regis");
        assert_eq!(statement_view(&before, "u1")["crd"], 190_000.0);
        assert_eq!(statement_view(&before, "u1")["crd_source"], "releve");
        assert_eq!((crd(&before, "maison"), &summary(&before, "maison")["crd_source"]), (181_000.0, &Value::from("releve")));
        assert_eq!(before["loans"], serde_json::json!([]));

        let loan = create(s, &[("regis", "maison")], main_loan(), vec![]);
        assert_eq!(loan.property_id.as_deref(), Some("maison"));
        let after = dashboard(s, "regis");
        for (id, date) in [("u1", "2025-01-01"), ("u2", "2026-06-01")] {
            let view = statement_view(&after, id);
            assert_eq!(view["crd"].as_f64().unwrap(), loans::crd_at(&loan, &[], d(date)), "{id}");
            assert_eq!(view["crd_source"], "pret");
        }
        let expected = loans::crd_at(&loan, &[], today());
        assert_eq!(crd(&after, "maison"), expected);
        assert_eq!(summary(&after, "maison")["crd_source"], "pret");
        assert_eq!(summary(&after, "maison")["equity"].as_f64().unwrap(), (310_000.0 - expected) * 0.5, "quote-part une fois");
        assert_eq!(summary(&after, "garage")["crd_source"], "releve", "un autre bien garde ses relevés");
        let view = &after["loans"][0];
        assert_eq!(view["loan"]["id"], loan.id.as_str());
        assert_eq!(view["view"]["monthly_payment"], 1001.25, "200 000 € à 3,5 % sur 25 ans");
        assert_eq!(view["view"]["schedule"].as_array().unwrap().len(), 300);
        assert_eq!(view["view"]["crd_today"].as_f64().unwrap(), expected);

        // Les CRD saisis restent stockés (l'export les garde).
        let stored: Vec<Option<f64>> = s.load_data("regis").unwrap().property_updates.iter().map(|u| u.crd).collect();
        assert_eq!(stored, [Some(190_000.0), Some(181_000.0)]);
        let export = crate::backup::export_bundle(s).unwrap();
        assert_eq!(export.data["regis"].property_updates[0].crd, Some(190_000.0));

        delete_loan(s, "regis", &loan.id).unwrap();
        assert_eq!(dashboard(s, "regis"), before, "prêt supprimé : tout comme avant");
    }

    fn statements_typed_while_a_loan_exists_store_no_crd(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = create(s, &[("regis", "maison")], main_loan(), vec![]);
        let valuation = Op::PropertyValuation {
            date: d("2026-09-01"),
            estimated_value: 315_000.0,
            crd: Some(1.0),
            targets: vec![ValuationTarget { profile_id: "regis".into(), property_id: "maison".into() }],
        };
        apply_batch(s, "regis", Batch { ops: vec![valuation], replaces: vec![], expected_cash: None }, today()).unwrap();
        let old_route = ops::add_property_update(s, "regis", "maison".into(), d("2026-10-01"), 316_000.0, Some(2.0)).unwrap();
        assert_eq!(old_route.crd, None, "CRD envoyé ignoré : le prêt fait foi");
        let data = s.load_data("regis").unwrap();
        assert!(data.property_updates[2..].iter().all(|u| u.crd.is_none()));
        let dash = dashboard(s, "regis");
        assert_eq!(statement_view(&dash, &old_route.id)["crd"].as_f64().unwrap(), loans::crd_at(&loan, &[], d("2026-10-01")));
        assert_eq!(summary(&dash, "maison")["estimated_value"], 316_000.0);

        // Sans prêt, un relevé sans CRD prend le dernier saisi avant lui.
        delete_loan(s, "regis", &loan.id).unwrap();
        let dash = dashboard(s, "regis");
        assert_eq!(statement_view(&dash, &old_route.id)["crd"], 181_000.0);
        assert_eq!(statement_view(&dash, &old_route.id)["crd_source"], "releve");
        assert_eq!(crd(&dash, "maison"), 181_000.0);
        // Et un relevé sans CRD saisi sans prêt prend aussi le dernier connu (stocké).
        let carried = ops::add_property_update(s, "regis", "maison".into(), d("2026-11-01"), 317_000.0, None).unwrap();
        assert_eq!(carried.crd, Some(181_000.0));
    }

    fn a_ptz_adds_up_with_the_main_loan_and_stays_flat_during_its_total_deferral(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let main = create(s, &[("regis", "maison")], main_loan(), vec![]);
        let zero = create(s, &[("regis", "maison")], ptz(), vec![]);
        assert_eq!(loans::crd_at(&zero, &[], today()), 40_000.0, "différé total à 0 % : rien ne bouge jusqu'en 2029");
        let dash = dashboard(s, "regis");
        assert_eq!(cents(crd(&dash, "maison")), cents(loans::crd_at(&main, &[], today()) + 40_000.0));
        assert_eq!(dash["loans"].as_array().unwrap().len(), 2);
        assert_eq!(dash["loans"][1]["view"]["monthly_payment"], 222.22, "40 000 € sur les 180 mois après le différé");
        // Un prêt in fine : intérêts seuls, CRD entier jusqu'à la dernière échéance.
        let in_fine = LoanFields { label: "In fine".into(), kind: LoanKind::InFine, principal: 50_000.0, duration_months: 120, ..main_loan() };
        let garage = create(s, &[("regis", "garage")], in_fine, vec![]);
        assert_eq!(crd(&dashboard(s, "regis"), "garage"), 50_000.0);
        assert_eq!(loans::crd_at(&garage, &[], d("2034-01-05")), 0.0);
    }

    fn a_correction_rescales_the_crd_from_its_date(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = create(s, &[("regis", "maison")], main_loan(), vec![]);
        let at = d("2026-09-30");
        let observed = loans::crd_at(&loan, &[], at) - 5_000.0;
        let request = |date: NaiveDate, outstanding: f64| NewAdjustment { loan_id: loan.id.clone(), date, outstanding };
        let adj = add_loan_adjustment(s, "regis", request(at, observed), today()).unwrap();
        let dash = dashboard(s, "regis");
        assert_eq!(crd(&dash, "maison"), loans::crd_at(&loan, std::slice::from_ref(&adj), today()));
        assert!(crd(&dash, "maison") < loans::crd_at(&loan, &[], today()) - 4_900.0);
        assert_eq!(statement_view(&dash, "u2")["crd"].as_f64().unwrap(), loans::crd_at(&loan, &[], d("2026-06-01")), "avant la correction : l'échéancier");
        assert_eq!(dash["loans"][0]["adjustments"][0]["id"], adj.id.as_str());

        let before = h.fingerprint();
        for (req, word) in [
            (request(d("2026-11-13"), 1.0), "futur"),
            (request(d("2023-12-31"), 1.0), "déblocage"),
            (request(at, -1.0), "restant dû"),
        ] {
            let err = add_loan_adjustment(s, "regis", req, today()).unwrap_err();
            assert!(matches!(&err, StorageError::Invalid(m) if m.contains(word)), "{err}");
        }
        let unknown = NewAdjustment { loan_id: "zzz".into(), date: at, outstanding: 1.0 };
        assert!(matches!(add_loan_adjustment(s, "regis", unknown, today()), Err(StorageError::NotFound(_))));
        assert_eq!(h.fingerprint(), before, "refus : rien d'écrit");

        delete_loan_adjustment(s, "regis", &adj.id).unwrap();
        assert_eq!(crd(&dashboard(s, "regis"), "maison"), loans::crd_at(&loan, &[], today()));
        assert!(matches!(delete_loan_adjustment(s, "regis", &adj.id), Err(StorageError::NotFound(_))));
    }

    fn switching_insurer_changes_the_cost_not_the_net_worth(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = create(s, &[("regis", "maison")], main_loan(), vec![fixed("2024-01-10", 45.0)]);
        let a = dashboard(s, "regis");
        assert_eq!(a["loans"][0]["insurance_periods"][0]["monthly"], 45.0);
        assert_eq!(a["loans"][0]["view"]["current_insurance"], 45.0);

        let switch = InsuranceFields {
            start_date: d("2026-12-01"),
            label: "Délégation".into(),
            mode: InsuranceMode::RateOnCrd,
            monthly: None,
            annual_rate: Some(0.0012),
        };
        let period = add_loan_insurance(s, "regis", NewInsurance { loan_id: loan.id.clone(), period: switch.clone() }).unwrap();
        let b = dashboard(s, "regis");
        for key in ["net_worth", "history", "property_updates", "allocation"] {
            assert_eq!(a[key], b[key], "{key} : l'assurance n'y entre pas");
        }
        let (va, vb) = (&a["loans"][0]["view"], &b["loans"][0]["view"]);
        assert_eq!(va["monthly_payment"], vb["monthly_payment"]);
        assert_eq!(va["crd_today"], vb["crd_today"]);
        assert!(vb["total_insurance"].as_f64().unwrap() < va["total_insurance"].as_f64().unwrap());
        assert!(vb["current_insurance"].as_f64().unwrap() < 45.0, "échéance du 05/12/2026 : nouveau contrat");
        assert_eq!(cents(vb["total_cost"].as_f64().unwrap()), cents(vb["total_interest"].as_f64().unwrap() + vb["total_insurance"].as_f64().unwrap()));

        let renamed = update_loan_insurance(s, "regis", &period.id, InsuranceFields { label: "Délégation (Lemoine)".into(), ..switch }).unwrap();
        assert_eq!((renamed.id.as_str(), renamed.label.as_str()), (period.id.as_str(), "Délégation (Lemoine)"));
        let mut bad = fixed("2027-01-01", 10.0);
        bad.monthly = None;
        let err = update_loan_insurance(s, "regis", &period.id, bad.clone()).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("montant")), "{err}");
        let err = add_loan_insurance(s, "regis", NewInsurance { loan_id: loan.id.clone(), period: bad }).unwrap_err();
        assert!(matches!(err, StorageError::Invalid(_)));
        let blank = InsuranceFields { label: " ".into(), ..fixed("2027-01-01", 10.0) };
        assert!(matches!(add_loan_insurance(s, "regis", NewInsurance { loan_id: loan.id.clone(), period: blank }), Err(StorageError::Invalid(_))));
        delete_loan_insurance(s, "regis", &period.id).unwrap();
        assert_eq!(dashboard(s, "regis"), a, "période retirée : comme avant le changement");
        assert!(matches!(delete_loan_insurance(s, "regis", &period.id), Err(StorageError::NotFound(_))));
    }

    fn a_shared_property_loan_lives_in_each_profile_under_one_id(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = create(s, &[("regis", "maison"), ("eva", "maison-eva")], main_loan(), vec![fixed("2024-01-10", 30.0)]);
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        assert_eq!((r.loans[0].id.as_str(), e.loans[0].id.as_str()), (loan.id.as_str(), loan.id.as_str()));
        assert_eq!((r.loans[0].property_id.as_deref(), e.loans[0].property_id.as_deref()), (Some("maison"), Some("maison-eva")));
        assert_eq!(r.loans[0].modified_at, e.loans[0].modified_at);
        assert_eq!(r.loan_insurance_periods[0].id, e.loan_insurance_periods[0].id, "assurance sous le même id");

        // Chacun sa moitié de (valeur − CRD du prêt entier) : la quote-part n'est appliquée qu'une fois.
        let crd_today = loans::crd_at(&loan, &[], today());
        let (dr, de) = (dashboard(s, "regis"), dashboard(s, "eva"));
        let equity = |dash: &Value, id: &str| summary(dash, id)["equity"].as_f64().unwrap();
        assert_eq!(crd(&dr, "maison"), crd_today);
        assert_eq!(crd(&de, "maison-eva"), crd_today);
        assert_eq!(equity(&dr, "maison"), (310_000.0 - crd_today) * 0.5);
        assert_eq!(cents(equity(&dr, "maison") + equity(&de, "maison-eva")), cents(310_000.0 - crd_today));

        // Correction, modification, assurance : saisies chez l'un, présentes chez les deux.
        let adj = add_loan_adjustment(
            s,
            "eva",
            NewAdjustment { loan_id: loan.id.clone(), date: d("2026-10-31"), outstanding: 170_000.0 },
            today(),
        )
        .unwrap();
        let edited = update_loan(s, "regis", &loan.id, LoanEdit { loan: LoanFields { principal: 210_000.0, ..main_loan() } }).unwrap();
        assert_eq!(edited.property_id.as_deref(), Some("maison"));
        add_loan_insurance(s, "regis", NewInsurance { loan_id: loan.id.clone(), period: fixed("2027-01-01", 20.0) }).unwrap();
        for p in ["regis", "eva"] {
            let data = s.load_data(p).unwrap();
            assert_eq!(data.loans[0].principal, 210_000.0, "{p}");
            assert_eq!(data.loan_adjustments.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), [adj.id.as_str()], "{p}");
            assert_eq!(data.loan_insurance_periods.len(), 2, "{p}");
        }
        assert_eq!(crd(&dashboard(s, "regis"), "maison"), crd(&dashboard(s, "eva"), "maison-eva"));
        delete_loan_adjustment(s, "regis", &adj.id).unwrap();
        assert!(s.load_data("eva").unwrap().loan_adjustments.is_empty());

        // Supprimer sa copie du bien ne touche pas celle de l'autre ; supprimer le prêt, si.
        ops::delete_property(s, "regis", "maison").unwrap();
        let r = s.load_data("regis").unwrap();
        assert!(r.loans.is_empty() && r.loan_insurance_periods.is_empty() && r.loan_adjustments.is_empty());
        assert_eq!(s.load_data("eva").unwrap().loans.len(), 1);
        delete_loan(s, "eva", &loan.id).unwrap();
        let e = s.load_data("eva").unwrap();
        assert!(e.loans.is_empty() && e.loan_insurance_periods.is_empty());
    }

    fn invalid_requests_are_refused_in_french_and_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = create(s, &[("regis", "maison")], main_loan(), vec![]);
        add_loan_adjustment(s, "regis", NewAdjustment { loan_id: loan.id.clone(), date: d("2025-06-30"), outstanding: 190_000.0 }, today())
            .unwrap();
        let before = h.fingerprint();
        let with = |f: fn(&mut LoanFields)| {
            let mut fields = main_loan();
            f(&mut fields);
            fields
        };
        let cases: Vec<(LoanFields, &str)> = vec![
            (with(|l| l.principal = 0.0), "montant"),
            (with(|l| l.annual_rate = 0.2), "taux"),
            (with(|l| l.duration_months = 481), "durée"),
            (with(|l| l.deferral_months = 300), "différé"),
            (with(|l| l.first_payment_date = d("2024-01-09")), "échéance"),
            (with(|l| l.label = "  ".into()), "nom"),
        ];
        for (fields, word) in cases {
            let err = add_loan(s, "regis", NewLoan { loan: fields.clone(), targets: targets(&[("regis", "maison")]), insurance: vec![] })
                .unwrap_err();
            assert!(matches!(&err, StorageError::Invalid(m) if m.contains(word)), "{word} : {err}");
            let err = update_loan(s, "regis", &loan.id, LoanEdit { loan: fields }).unwrap_err();
            assert!(matches!(&err, StorageError::Invalid(m) if m.contains(word)), "{word} : {err}");
        }
        let request = |on: &[(&str, &str)]| NewLoan { loan: main_loan(), targets: targets(on), insurance: vec![] };
        for (on, kind) in [
            (vec![("eva", "maison-eva")], "invalide"),
            (vec![("regis", "inconnu")], "invalide"),
            (vec![("regis", "maison"), ("regis", "garage")], "invalide"),
            (vec![("regis", "maison"), ("zoe", "x")], "introuvable"),
        ] {
            let err = add_loan(s, "regis", request(&on)).unwrap_err();
            let ok = match kind {
                "introuvable" => matches!(err, StorageError::NotFound(_)),
                _ => matches!(err, StorageError::Invalid(_)),
            };
            assert!(ok, "{on:?} : {err}");
        }
        let mut bad_insurance = request(&[("regis", "maison")]);
        bad_insurance.insurance = vec![InsuranceFields { monthly: None, ..fixed("2024-01-10", 1.0) }];
        assert!(matches!(add_loan(s, "regis", bad_insurance), Err(StorageError::Invalid(_))));
        // Déblocage repoussé après une correction : refusé.
        let late = with(|l| {
            l.start_date = d("2025-07-01");
            l.first_payment_date = d("2025-08-01");
        });
        let err = update_loan(s, "regis", &loan.id, LoanEdit { loan: late }).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("déblocage")), "{err}");
        for err in [
            update_loan(s, "regis", "zzz", LoanEdit { loan: main_loan() }).unwrap_err(),
            delete_loan(s, "regis", "zzz").unwrap_err(),
            delete_loan(s, "eva", &loan.id).unwrap_err(),
            add_loan_insurance(s, "regis", NewInsurance { loan_id: "zzz".into(), period: fixed("2024-01-10", 1.0) }).unwrap_err(),
            update_loan_insurance(s, "regis", "zzz", fixed("2024-01-10", 1.0)).unwrap_err(),
            delete_loan_insurance(s, "regis", "zzz").unwrap_err(),
        ] {
            assert!(matches!(err, StorageError::NotFound(_)), "{err}");
        }
        assert_eq!(h.fingerprint(), before, "refus : rien d'écrit");
    }

    fn the_curve_follows_the_schedule_without_a_jump_on_the_creation_day(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let manual = dashboard(s, "regis");
        create(s, &[("regis", "maison")], main_loan(), vec![]);
        let dash = dashboard(s, "regis");
        let points: Vec<(String, f64)> = dash["history"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| (p["date"].as_str().unwrap().to_string(), p["total"].as_f64().unwrap()))
            .collect();
        assert_eq!(points.len(), manual["history"].as_array().unwrap().len(), "même période");
        assert_eq!(points.last().unwrap().0, "2026-11-12");
        assert_eq!(points.last().unwrap().1, dash["net_worth"]["total"].as_f64().unwrap(), "aujourd'hui = patrimoine net");
        // Le CRD ne baisse qu'aux échéances (tenu entre deux) : d'un jour à
        // l'autre, la courbe bouge au plus d'une mensualité (quote-part 0,5).
        let worst = points.windows(2).map(|w| (w[1].1 - w[0].1).abs()).fold(0.0, f64::max);
        assert!(worst < 1001.25 * 0.5, "plus grand écart d'un jour : {worst}");
        let last = &points[points.len() - 2..];
        assert!((last[1].1 - last[0].1).abs() < 50.0, "aucun saut le jour de la création : {last:?}");
    }
}
