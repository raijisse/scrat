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
