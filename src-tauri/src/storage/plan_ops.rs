//! Écritures des versements programmés (plan lot 5 §1) : créer, modifier,
//! supprimer un plan ; confirmer une échéance (l'opération et l'échéance dans
//! la même écriture) ou la passer. Le calcul (échéances, proposition) est dans
//! `crate::plans` (pur).

use super::model::{validate_profile_id, AppData, EnvelopeType, Operation, StorageError};
use super::operations::{apply_batch, apply_batch_with, apply_in_write, Batch, Op};
use super::store::{write_with, Store, Uow};
use crate::plans::{
    close_for, covered_by, due_dates, month_recorded, preset, propose, CoveredKind, FeeModel, OccurrenceStatus, CADENCES,
    Overrides, PlanKind, PlanOccurrence, RecurringPlan,
};
use crate::price_history::PriceHistory;
use chrono::{NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Ce que l'utilisateur saisit d'un plan (`POST` et `PUT /api/plans/{profile}`).
#[derive(Debug, Clone, Deserialize)]
pub struct PlanFields {
    pub account_id: String,
    pub kind: PlanKind,
    pub amount: f64,
    pub day_of_month: u32,
    /// 1, 2, 3, 6 ou 12 mois entre deux échéances ; absent : chaque mois.
    #[serde(default = "crate::plans::every_month")]
    pub every_months: u32,
    pub start_date: NaiveDate,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub position_id: Option<String>,
    #[serde(default)]
    pub fees: FeeModel,
    #[serde(default)]
    pub label: String,
}

/// `POST /api/plans/{profile}/{id}/confirm`.
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmRequest {
    pub date: NaiveDate,
    #[serde(default)]
    pub overrides: Overrides,
}

/// `POST /api/plans/{profile}/{id}/skip`.
#[derive(Debug, Clone, Deserialize)]
pub struct SkipRequest {
    pub date: NaiveDate,
}

/// Une échéance confirmée et l'opération qu'elle a enregistrée. Les intérêts
/// de fin d'année de « Tout confirmer » n'ont que leur opération.
#[derive(Debug, Clone, Serialize)]
pub struct Confirmed {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub occurrence: Option<PlanOccurrence>,
    pub operation: Operation,
}

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn plan_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Versement programmé introuvable : « {id} »"))
}

fn fr(d: NaiveDate) -> String {
    d.format("%d/%m/%Y").to_string()
}

fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

fn envelope_of(data: &AppData, account_id: &str) -> Result<EnvelopeType, StorageError> {
    data.accounts
        .iter()
        .find(|a| a.id == account_id)
        .map(|a| a.envelope_type)
        .ok_or_else(|| invalid(format!("Compte inconnu : « {account_id} »")))
}

fn check_fee(x: f64) -> Result<f64, StorageError> {
    if !x.is_finite() || x < 0.0 {
        return Err(invalid("Frais : nombre positif ou nul attendu"));
    }
    Ok(if x == 0.0 { 0.0 } else { x })
}

/// Le plan tel qu'il sera enregistré, validé contre les données du profil.
fn plan_from(data: &AppData, fields: &PlanFields, id: &str) -> Result<RecurringPlan, StorageError> {
    let envelope = envelope_of(data, &fields.account_id)?;
    if !fields.amount.is_finite() || round2(fields.amount) <= 0.0 {
        return Err(invalid("Le montant doit être positif"));
    }
    if fields.day_of_month > 28 {
        return Err(invalid("Jour du mois : de 1 à 28, ou le dernier jour"));
    }
    if !CADENCES.contains(&fields.every_months) {
        return Err(invalid("Cadence : tous les 1, 2, 3, 6 ou 12 mois"));
    }
    if fields.end_date.is_some_and(|end| end < fields.start_date) {
        return Err(invalid("La fin précède le début"));
    }
    let position_id = match fields.kind {
        PlanKind::Deposit => None,
        PlanKind::Buy => {
            let Some(id) = fields.position_id.as_deref() else {
                return Err(invalid("Achat programmé : choisis une ligne"));
            };
            if !data.positions.iter().any(|p| p.id == id && p.account_id == fields.account_id) {
                return Err(invalid(format!("Ligne inconnue sur ce compte : « {id} »")));
            }
            Some(id.to_string())
        }
    };
    let fees = FeeModel {
        preset: fields.fees.preset.clone().filter(|p| !p.is_empty()),
        fixed: check_fee(fields.fees.fixed)?,
        pct: check_fee(fields.fees.pct)?,
        min: check_fee(fields.fees.min)?,
    };
    if fees.pct >= 1.0 {
        return Err(invalid("Frais : pourcentage en décimal (0.005 = 0,5 %)"));
    }
    if let Some(id) = fees.preset.as_deref() {
        let p = preset(id).ok_or_else(|| invalid(format!("Préréglage de frais inconnu : « {id} »")))?;
        if !p.kinds.contains(&fields.kind) || !p.envelopes.contains(&envelope) {
            return Err(invalid(format!("Préréglage « {} » : pas pour ce compte", p.label)));
        }
    }
    // Un versement n'a pas de frais : l'opération n'en porte pas.
    if fields.kind == PlanKind::Deposit && (fees.fixed > 0.0 || fees.pct > 0.0 || fees.min > 0.0) {
        return Err(invalid("Un versement programmé n'a pas de frais"));
    }
    Ok(RecurringPlan {
        id: id.to_string(),
        account_id: fields.account_id.clone(),
        kind: fields.kind,
        amount: round2(fields.amount),
        day_of_month: fields.day_of_month,
        every_months: fields.every_months,
        start_date: fields.start_date,
        end_date: fields.end_date,
        paused: fields.paused,
        position_id,
        fees,
        label: fields.label.trim().to_string(),
        modified_at: Utc::now(),
    })
}

/// Crée un plan. Rien n'est enregistré pour ses échéances passées : elles
/// sont proposées, à confirmer.
pub fn add_plan(store: &dyn Store, profile: &str, fields: PlanFields) -> Result<RecurringPlan, StorageError> {
    validate_profile_id(profile)?;
    let id = Uuid::new_v4().to_string();
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        let plan = plan_from(data, &fields, &id)?;
        data.plans.push(plan.clone());
        Ok(plan)
    })
}

/// Modifie un plan ; ses échéances enregistrées restent. Reprendre un plan en
/// pause le fait repartir d'aujourd'hui : les mois de la pause ne sont pas
/// proposés.
pub fn update_plan(
    store: &dyn Store,
    profile: &str,
    id: &str,
    fields: PlanFields,
    today: NaiveDate,
) -> Result<RecurringPlan, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let at = uow.data(profile)?.plans.iter().position(|p| p.id == id).ok_or_else(|| plan_not_found(id))?;
        let data = uow.data_mut(profile)?;
        let mut plan = plan_from(data, &fields, id)?;
        if data.plans[at].paused && !plan.paused {
            plan.start_date = plan.start_date.max(today);
        }
        data.plans[at] = plan.clone();
        Ok(plan)
    })
}

/// Supprime un plan et ses échéances enregistrées ; les opérations confirmées
/// restent au journal du compte.
pub fn delete_plan(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        if !uow.data(profile)?.plans.iter().any(|p| p.id == id) {
            return Err(plan_not_found(id));
        }
        super::ops::drop_plans_where(uow.data_mut(profile)?, |p| p.id == id);
        Ok(())
    })
}

/// L'échéance `date` du plan doit être due aujourd'hui.
fn check_due(data: &AppData, plan: &RecurringPlan, date: NaiveDate, today: NaiveDate) -> Result<(), StorageError> {
    if month_recorded(&plan.id, &data.plan_occurrences, date) {
        return Err(StorageError::Conflict(format!("Échéance de {} déjà enregistrée", date.format("%m/%Y"))));
    }
    if !due_dates(plan, &data.plan_occurrences, today).contains(&date) {
        return Err(invalid(format!("Pas d'échéance due le {}", fr(date))));
    }
    Ok(())
}

/// Confirme l'échéance `date` : l'opération proposée (corrigée par
/// `overrides`) et l'échéance qui la lie, en une écriture. Achat : un seul
/// achat avec son versement et ses frais ; aucune part achetable : un
/// versement seul. `prices` : le cache des clôtures (jamais de réseau ici).
pub fn confirm_occurrence(
    store: &dyn Store,
    profile: &str,
    id: &str,
    request: ConfirmRequest,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<Confirmed, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| confirm_in(uow, profile, id, &request, prices, today))
}

/// Une échéance de « Tout confirmer » : `profile_id` absent = le profil de la route.
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmItem {
    #[serde(default)]
    pub profile_id: Option<String>,
    pub plan_id: String,
    pub date: NaiveDate,
    #[serde(default)]
    pub overrides: Overrides,
}

/// Les intérêts d'un livret réglementé pour l'année `year`, versés le 31/12
/// (« À confirmer » dès le 1er janvier, S2) : `amount` = l'estimation à la
/// quinzaine, ou le chiffre de la banque. `profile_id` absent = la route.
#[derive(Debug, Clone, Deserialize)]
pub struct InterestItem {
    #[serde(default)]
    pub profile_id: Option<String>,
    pub account_id: String,
    pub year: i32,
    pub amount: f64,
}

/// `POST /api/plan-confirmations/{profile}`.
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmBatch {
    pub items: Vec<ConfirmItem>,
    #[serde(default)]
    pub interest: Vec<InterestItem>,
}

/// Les intérêts `item` : une opération Intérêts au 31/12 de l'année, sur un
/// livret réglementé (Livret A, LDDS, LEP), dans l'écriture en cours.
fn interest_in(uow: &mut Uow<'_>, profile: &str, item: &InterestItem, today: NaiveDate) -> Result<Confirmed, StorageError> {
    let envelope = envelope_of(uow.data(profile)?, &item.account_id)?;
    if !matches!(envelope, EnvelopeType::LivretA | EnvelopeType::Ldds | EnvelopeType::Lep) {
        return Err(invalid("Intérêts de fin d'année : un Livret A, un LDDS ou un LEP"));
    }
    let date = NaiveDate::from_ymd_opt(item.year, 12, 31).ok_or_else(|| invalid("Année invalide"))?;
    let op = Op::Interest { account_id: item.account_id.clone(), date, amount: item.amount };
    Ok(Confirmed { occurrence: None, operation: apply_in_write(uow, profile, &op, today)? })
}

/// « Tout confirmer » : chaque échéance comme `confirm_occurrence`, toutes
/// dans la même écriture — un geste, une requête, tout ou rien (foyer : les
/// échéances de plusieurs profils).
pub fn confirm_occurrences(
    store: &dyn Store,
    profile: &str,
    batch: ConfirmBatch,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<Vec<Confirmed>, StorageError> {
    validate_profile_id(profile)?;
    if batch.items.is_empty() && batch.interest.is_empty() {
        return Err(invalid("Aucune échéance à confirmer"));
    }
    let routed = batch.items.iter().map(|i| &i.profile_id).chain(batch.interest.iter().map(|i| &i.profile_id));
    for p in routed.flatten() {
        validate_profile_id(p)?;
    }
    write_with(store, |uow| {
        let mut done = Vec::new();
        for item in &batch.items {
            let request = ConfirmRequest { date: item.date, overrides: item.overrides.clone() };
            done.push(confirm_in(uow, item.profile_id.as_deref().unwrap_or(profile), &item.plan_id, &request, prices, today)?);
        }
        for item in &batch.interest {
            done.push(interest_in(uow, item.profile_id.as_deref().unwrap_or(profile), item, today)?);
        }
        Ok(done)
    })
}

/// `POST /api/operation/{profile}` : le lot, et les échéances du même profil
/// qu'il confirme d'abord (Faire le point : l'achat programmé, puis le relevé
/// qui le contient — sans quoi le relevé « contiendrait » l'achat et l'achat
/// serait perdu).
#[derive(Debug, Clone, Deserialize)]
pub struct BatchRequest {
    #[serde(flatten)]
    pub batch: Batch,
    #[serde(default)]
    pub confirms: Vec<ConfirmItem>,
}

/// Applique `request` en une écriture : `replaces` défaits (une échéance
/// confirmée par une opération défaite redevient due), puis chaque échéance
/// de `confirms` confirmée, puis `ops`. Tout ou rien ; rend les opérations
/// des échéances, puis celles de `ops`.
pub fn apply_with_confirms(
    store: &dyn Store,
    profile: &str,
    request: BatchRequest,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<Vec<Operation>, StorageError> {
    let BatchRequest { batch, confirms } = request;
    if confirms.is_empty() {
        return apply_batch(store, profile, batch, today);
    }
    if let Some(other) = confirms.iter().find_map(|c| c.profile_id.as_deref().filter(|p| *p != profile)) {
        return Err(invalid(format!("Échéance d'un autre profil (« {other} ») : une requête par profil")));
    }
    apply_batch_with(store, profile, batch, today, |uow| {
        confirms
            .iter()
            .map(|item| {
                let request = ConfirmRequest { date: item.date, overrides: item.overrides.clone() };
                confirm_in(uow, profile, &item.plan_id, &request, prices, today).map(|c| c.operation)
            })
            .collect()
    })
}

fn confirm_in(
    uow: &mut Uow<'_>,
    profile: &str,
    id: &str,
    request: &ConfirmRequest,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<Confirmed, StorageError> {
    let data = uow.data(profile)?;
    let plan = data.plans.iter().find(|p| p.id == id).cloned().ok_or_else(|| plan_not_found(id))?;
    let date = request.date;
    check_due(data, &plan, date, today)?;
    let envelope = envelope_of(data, &plan.account_id)?;
    let ticker = match (plan.kind, plan.position_id.as_deref()) {
        (PlanKind::Buy, Some(pid)) => Some(
            data.positions
                .iter()
                .find(|p| p.id == pid && p.account_id == plan.account_id)
                .map(|p| p.ticker.clone())
                .ok_or_else(|| invalid(format!("Ligne inconnue sur ce compte : « {pid} »")))?,
        ),
        _ => None,
    };
    let close = ticker.as_deref().and_then(|t| close_for(prices, t, date));
    let proposal = propose(&plan, envelope, close, &request.overrides).map_err(invalid)?;
    let buys = plan.kind == PlanKind::Buy && proposal.shares != Some(0.0);
    if let Some(c) = covered_by(data, &plan, date, buys, today) {
        return Err(invalid(match (c.kind, c.date) {
            (CoveredKind::Statement, Some(day)) => format!("Échéance du {} déjà dans le relevé du {} : passe-la", fr(date), fr(day)),
            (_, Some(day)) => format!("Échéance du {} déjà dans les parts du {} : passe-la", fr(date), fr(day)),
            (_, None) => format!("Échéance du {} déjà dans les parts de la ligne : passe-la", fr(date)),
        }));
    }
    // Versement PER : déduit, comme une saisie de versement par défaut.
    let deductible = envelope == EnvelopeType::Per;
    let deposit = Op::Deposit { account_id: plan.account_id.clone(), date, amount: plan.amount, deductible };
    let op = match (plan.kind, proposal.shares, proposal.price) {
        (PlanKind::Deposit, _, _) => deposit,
        // Aucune part achetable (ou 0 saisi) : versement seul.
        (PlanKind::Buy, Some(n), _) if n <= 0.0 => deposit,
        (PlanKind::Buy, Some(n), Some(price)) => Op::Buy {
            account_id: plan.account_id.clone(),
            date,
            position_id: plan.position_id.clone(),
            new_line: None,
            shares: n,
            price,
            deposit: plan.amount,
            paid: true,
            fees: proposal.fees,
            deductible,
        },
        (PlanKind::Buy, _, _) => return Err(invalid(format!("Cours inconnu au {} : indique-le", fr(date)))),
    };
    let operation = apply_in_write(uow, profile, &op, today)?;
    let occurrence = PlanOccurrence {
        plan_id: plan.id.clone(),
        date,
        status: OccurrenceStatus::Confirmed,
        operation_id: Some(operation.id.clone()),
    };
    uow.data_mut(profile)?.plan_occurrences.push(occurrence.clone());
    Ok(Confirmed { occurrence: Some(occurrence), operation })
}

/// « Pas cette fois » : l'échéance `date` est enregistrée comme passée.
pub fn skip_occurrence(
    store: &dyn Store,
    profile: &str,
    id: &str,
    date: NaiveDate,
    today: NaiveDate,
) -> Result<PlanOccurrence, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let data = uow.data(profile)?;
        let plan = data.plans.iter().find(|p| p.id == id).cloned().ok_or_else(|| plan_not_found(id))?;
        check_due(data, &plan, date, today)?;
        let occurrence = PlanOccurrence { plan_id: plan.id, date, status: OccurrenceStatus::Skipped, operation_id: None };
        uow.data_mut(profile)?.plan_occurrences.push(occurrence.clone());
        Ok(occurrence)
    })
}

/// « Annuler » après « Pas cette fois » : l'échéance passée `date` redevient
/// due. Une échéance confirmée reste : c'est son opération qu'on supprime.
pub fn unskip_occurrence(store: &dyn Store, profile: &str, id: &str, date: NaiveDate) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let data = uow.data(profile)?;
        if !data.plans.iter().any(|p| p.id == id) {
            return Err(plan_not_found(id));
        }
        let at = data
            .plan_occurrences
            .iter()
            .position(|o| o.plan_id == id && o.date == date)
            .ok_or_else(|| StorageError::NotFound(format!("Pas d'échéance passée le {}", fr(date))))?;
        if data.plan_occurrences[at].status == OccurrenceStatus::Confirmed {
            return Err(StorageError::Conflict(format!(
                "Échéance du {} confirmée : supprime son opération du journal du compte",
                fr(date)
            )));
        }
        uow.data_mut(profile)?.plan_occurrences.remove(at);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    //! Les mêmes scénarios sur chaque backend : confirmer (une écriture),
    //! passer, supprimer l'opération confirmée, refus sans écriture.
    use super::*;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::{epoch, Account, Entry, OpKind, Position, Profile, SharesAt};
    use crate::storage::operations::{apply_batch, delete_operation, update_operation, Batch, Replay};
    use crate::storage::ops;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn today() -> NaiveDate {
        d("2026-11-12")
    }

    fn account(id: &str, envelope_type: EnvelopeType) -> Account {
        Account {
            id: id.into(),
            label: id.to_uppercase(),
            initial_balance: 0.0,
            target: 0.0,
            color: "#7c6fd8".into(),
            target_history: HashMap::new(),
            total_deposits: Some(0.0),
            envelope_type,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: epoch(),
            abroad: false, for_projects: None,
        }
    }

    fn line(id: &str, account_id: &str, ticker: &str) -> Position {
        Position {
            id: id.into(),
            account_id: account_id.into(),
            ticker: ticker.into(),
            label: ticker.into(),
            shares: 10.0,
            avg_cost: 90.0,
            shares_history: vec![SharesAt { date: d("2026-01-02"), shares: 10.0 }],
            asset_class: None,
            modified_at: epoch(),
        }
    }

    /// Régis : un PEA (ligne CW8, ligne sans cours), une assurance-vie (ligne
    /// de fonds), un PER.
    fn setup(s: &dyn Store) {
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        let data = AppData {
            accounts: vec![
                account("pea", EnvelopeType::Pea),
                account("av", EnvelopeType::AssuranceVie),
                account("per", EnvelopeType::Per),
            ],
            positions: vec![line("cw8", "pea", "CW8.PA"), line("fonds", "av", "FONDS.PA"), line("inconnu", "pea", "ZZZ.PA")],
            ..AppData::empty()
        };
        ops::replace_data(s, "regis", data).unwrap();
    }

    fn prices() -> PriceHistory {
        let mut p = PriceHistory::default();
        p.merge_prices(
            "CW8.PA",
            [(d("2026-09-04"), 98.5), (d("2026-10-05"), 101.0), (d("2026-11-05"), 600.0)].into_iter().collect(),
        );
        p.merge_prices("FONDS.PA", [(d("2026-09-01"), 12.3)].into_iter().collect());
        p
    }

    fn fields(account_id: &str, kind: PlanKind, position: Option<&str>) -> PlanFields {
        PlanFields {
            account_id: account_id.into(),
            kind,
            amount: 500.0,
            day_of_month: 5,
            every_months: 1,
            start_date: d("2026-09-01"),
            end_date: None,
            paused: false,
            position_id: position.map(String::from),
            fees: FeeModel::default(),
            label: "DCA".into(),
        }
    }

    fn dca(s: &dyn Store) -> RecurringPlan {
        let mut f = fields("pea", PlanKind::Buy, Some("cw8"));
        f.fees.preset = Some("boursobank-decouverte-pea".into());
        add_plan(s, "regis", f).unwrap()
    }

    fn regis(s: &dyn Store) -> AppData {
        s.load_data("regis").unwrap()
    }

    fn state(s: &dyn Store) -> String {
        serde_json::to_string_pretty(&regis(s)).unwrap()
    }

    fn due(s: &dyn Store) -> Vec<(String, NaiveDate)> {
        crate::plans::due_occurrences(&regis(s), &prices(), today()).into_iter().map(|o| (o.plan_id, o.date)).collect()
    }

    fn confirm(s: &dyn Store, id: &str, date: &str, overrides: Overrides) -> Result<Confirmed, StorageError> {
        confirm_occurrence(s, "regis", id, ConfirmRequest { date: d(date), overrides }, &prices(), today())
    }

    fn cash(data: &AppData, account_id: &str) -> f64 {
        crate::storage::model::latest_balance(data, data.accounts.iter().find(|a| a.id == account_id).unwrap())
    }

    fn of_op<'a>(data: &'a AppData, op: &Operation) -> Vec<&'a Entry> {
        data.entries.iter().filter(|e| e.operation_id.as_deref() == Some(op.id.as_str())).collect()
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
        a_new_plan_proposes_its_past_months_and_records_nothing,
        confirm_is_one_write_and_deleting_the_operation_puts_the_due_date_back,
        replacing_or_editing_the_confirmed_operation,
        skip_records_a_skipped_date_and_dates_are_checked,
        fractional_shares_on_life_insurance_and_a_deductible_deposit_on_a_per,
        no_affordable_share_is_a_plain_deposit_and_an_unknown_price_must_be_typed,
        overrides_and_a_refused_operation_write_nothing,
        pausing_proposes_nothing_and_resuming_starts_today,
        invalid_plans_are_refused_and_write_nothing,
        deleting_a_plan_its_account_or_its_line_drops_its_occurrences_only,
        confirming_all_is_one_write_across_profiles_and_all_or_nothing,
        confirming_all_writes_last_year_interest_on_the_31st_of_december,
        due_dates_inside_a_statement_are_flagged_and_only_skipped,
        a_statement_on_the_due_day_is_flagged_and_confirming_stays_possible,
        due_dates_before_the_shares_history_are_flagged,
        a_stale_close_is_not_proposed_the_price_must_be_typed,
        a_plan_does_not_outlive_its_line,
        confirm_records_what_was_shown,
        a_skipped_due_date_can_be_put_back,
        the_point_confirms_the_due_dates_then_writes_the_statement_in_one_write,
        the_point_redo_and_undo_keep_the_due_dates_and_refusals_write_nothing,
    );

    #[test]
    fn the_operation_route_reads_its_confirms_beside_the_batch() {
        let plain: BatchRequest = serde_json::from_str(r#"{"ops":[],"replaces":["o1"],"expected_cash":null}"#).unwrap();
        assert_eq!((plain.batch.replaces.len(), plain.confirms.len()), (1, 0));
        let point: BatchRequest = serde_json::from_str(
            r#"{"ops":[],"confirms":[{"plan_id":"dca","date":"2026-11-05","overrides":{"price":711.81,"shares":1,"fees":1.9}}]}"#,
        )
        .unwrap();
        assert_eq!(point.confirms[0].plan_id, "dca");
        assert_eq!(point.confirms[0].overrides.shares, Some(1.0));
    }

    fn releve(balance: f64, contribution: f64) -> Op {
        Op::Releve { account_id: "pea".into(), date: today(), balance, contribution, deductible: false, positions: vec![] }
    }

    fn point(s: &dyn Store, confirms: &[(&str, &str)], ops: Vec<Op>, replaces: Vec<String>) -> Result<Vec<Operation>, StorageError> {
        // Le point envoie ce qu'il affiche : cours, parts et frais de chaque échéance.
        let shown = Overrides { price: Some(100.0), shares: Some(4.0), fees: Some(1.0) };
        let request = BatchRequest {
            batch: Batch { ops, replaces, expected_cash: None },
            confirms: confirms
                .iter()
                .map(|(plan_id, date)| ConfirmItem {
                    profile_id: None,
                    plan_id: plan_id.to_string(),
                    date: d(date),
                    overrides: shown.clone(),
                })
                .collect(),
        };
        apply_with_confirms(s, "regis", request, &prices(), today())
    }

    /// D1 : enregistrer le relevé du point sans avoir touché « Confirmer »
    /// faisait passer l'achat programmé « dans le relevé » : il disparaissait.
    /// Le point confirme d'abord les échéances, puis écrit le relevé qui les
    /// contient, dans la même écriture.
    fn the_point_confirms_the_due_dates_then_writes_the_statement_in_one_write(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        // Deux échéances : 4 parts à 100 € + 1 € de frais chacune, 99 € restent ;
        // le relevé : 218 € de liquidités, dont 20 € versés en plus.
        let created = point(s, &[(&plan.id, "2026-09-05"), (&plan.id, "2026-10-05")], vec![releve(218.0, 20.0)], vec![]).unwrap();
        let kinds: Vec<(OpKind, NaiveDate)> = created.iter().map(|o| (o.kind, o.date)).collect();
        assert_eq!(kinds, [(OpKind::Buy, d("2026-09-05")), (OpKind::Buy, d("2026-10-05")), (OpKind::Releve, today())]);
        let data = regis(s);
        assert_eq!(data.positions.iter().find(|p| p.id == "cw8").unwrap().shares, 18.0, "10 + 2 × 4 parts");
        assert_eq!(cash(&data, "pea"), 218.0);
        assert_eq!(data.accounts[0].total_deposits, Some(1020.0), "deux échéances de 500 € et 20 € versés au relevé");
        let confirmed: Vec<(NaiveDate, Option<&str>)> =
            data.plan_occurrences.iter().map(|o| (o.date, o.operation_id.as_deref())).collect();
        assert_eq!(confirmed, [(d("2026-09-05"), Some(created[0].id.as_str())), (d("2026-10-05"), Some(created[1].id.as_str()))]);
        let left: Vec<NaiveDate> = due(s).into_iter().map(|(_, date)| date).collect();
        assert_eq!(left, [d("2026-11-05")], "seule novembre, non envoyée, reste (contenue dans le relevé : à passer)");
    }

    fn the_point_redo_and_undo_keep_the_due_dates_and_refusals_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let before = state(s);
        let first = point(s, &[(&plan.id, "2026-10-05")], vec![releve(99.0, 0.0)], vec![]).unwrap();
        let ids = |ops: &[Operation]| ops.iter().map(|o| o.id.clone()).collect::<Vec<_>>();

        // Étape refaite (Retour) : l'ancienne version défaite, l'échéance reconfirmée, une seule fois.
        let again = point(s, &[(&plan.id, "2026-10-05")], vec![releve(149.0, 50.0)], ids(&first)).unwrap();
        let data = regis(s);
        assert_eq!(data.operations.len(), 2);
        assert_eq!(data.plan_occurrences.len(), 1);
        assert_eq!(data.plan_occurrences[0].operation_id.as_deref(), Some(again[0].id.as_str()));
        assert_eq!(cash(&data, "pea"), 149.0);

        // « Annuler » (toast) : une requête défait le relevé et l'achat ; l'échéance revient.
        point(s, &[], vec![], ids(&again)).unwrap();
        assert_eq!(state(s), before, "l'état d'avant le point");
        assert!(due(s).iter().any(|(_, date)| *date == d("2026-10-05")));

        // Refus : rien d'écrit (relevé illisible, échéance déjà réglée, autre profil).
        let refused = |r: Result<Vec<Operation>, StorageError>| assert!(r.is_err(), "{r:?}");
        refused(point(s, &[(&plan.id, "2026-10-05")], vec![releve(f64::NAN, 0.0)], vec![]));
        skip_occurrence(s, "regis", &plan.id, d("2026-09-05"), today()).unwrap();
        let skipped = state(s);
        refused(point(s, &[(&plan.id, "2026-09-05")], vec![releve(99.0, 0.0)], vec![]));
        let other = BatchRequest {
            batch: Batch { ops: vec![releve(99.0, 0.0)], replaces: vec![], expected_cash: None },
            confirms: vec![ConfirmItem {
                profile_id: Some("eva".into()),
                plan_id: plan.id.clone(),
                date: d("2026-10-05"),
                overrides: Overrides::default(),
            }],
        };
        refused(apply_with_confirms(s, "regis", other, &prices(), today()));
        assert_eq!(state(s), skipped, "refus : rien d'écrit");
    }

    /// Revue lot 5 : un relevé contient les versements d'avant lui ; chaque
    /// échéance proposée se confirme, ou se dit déjà comptée.
    fn due_dates_inside_a_statement_are_flagged_and_only_skipped(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        ops::add_entry(s, "regis", "pea".into(), d("2026-10-01"), 0.0, 1000.0, false).unwrap();
        let listed = crate::plans::due_occurrences(&regis(s), &prices(), today());
        let flags: Vec<(NaiveDate, Option<NaiveDate>)> =
            listed.iter().map(|o| (o.date, o.covered_by.as_ref().and_then(|c| c.date))).collect();
        assert_eq!(
            flags,
            [(d("2026-09-05"), Some(d("2026-10-01"))), (d("2026-10-05"), None), (d("2026-11-05"), None)],
            "septembre est dans le relevé du 1er octobre"
        );
        assert_eq!(listed[0].covered_by.as_ref().map(|c| c.kind), Some(crate::plans::CoveredKind::Statement));
        // Ce qui n'est pas couvert se confirme, d'un geste (« Tout confirmer »).
        let items = listed
            .iter()
            .filter(|o| o.covered_by.is_none())
            .map(|o| ConfirmItem { profile_id: None, plan_id: o.plan_id.clone(), date: o.date, overrides: Overrides::default() })
            .collect();
        confirm_occurrences(s, "regis", ConfirmBatch { items, interest: vec![] }, &prices(), today()).unwrap();
        // L'échéance couverte : refusée sans écriture, passée d'un geste.
        let before = state(s);
        let err = confirm(s, &plan.id, "2026-09-05", Overrides::default()).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("déjà dans le relevé du 01/10/2026")), "{err}");
        assert_eq!(state(s), before);
        skip_occurrence(s, "regis", &plan.id, d("2026-09-05"), today()).unwrap();
        assert!(due(s).is_empty());

        // Un relevé fait le 10/11, avant de confirmer : tout le passé y est.
        let other = add_plan(s, "regis", fields("per", PlanKind::Deposit, None)).unwrap();
        ops::add_entry(s, "regis", "per".into(), d("2026-11-10"), 0.0, 900.0, false).unwrap();
        let listed = crate::plans::due_occurrences(&regis(s), &prices(), today());
        let mine: Vec<&crate::plans::DueOccurrence> = listed.iter().filter(|o| o.plan_id == other.id).collect();
        assert_eq!(mine.len(), 3);
        assert!(mine.iter().all(|o| o.covered_by.as_ref().and_then(|c| c.date) == Some(d("2026-11-10"))));
        for o in mine {
            let req = ConfirmRequest { date: o.date, overrides: Overrides::default() };
            assert!(matches!(confirm_occurrence(s, "regis", &other.id, req, &prices(), today()), Err(StorageError::Invalid(_))));
        }
    }

    fn a_statement_on_the_due_day_is_flagged_and_confirming_stays_possible(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = add_plan(s, "regis", fields("per", PlanKind::Deposit, None)).unwrap();
        ops::add_entry(s, "regis", "per".into(), d("2026-11-05"), 0.0, 900.0, false).unwrap();
        let due = crate::plans::due_occurrences(&regis(s), &prices(), today());
        let nov = due.iter().find(|o| o.date == d("2026-11-05")).unwrap();
        assert!(nov.statement_same_day && nov.covered_by.is_none());
        assert!(due.iter().filter(|o| o.date < d("2026-11-05")).all(|o| o.covered_by.is_some() && !o.statement_same_day));
        let json = serde_json::to_value(&due).unwrap();
        assert_eq!(json[2]["statement_same_day"], true);
        assert!(json[0].get("statement_same_day").is_none(), "absent quand faux");
        confirm(s, &plan.id, "2026-11-05", Overrides::default()).unwrap();
    }

    fn due_dates_before_the_shares_history_are_flagged(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut data = regis(s);
        for p in data.positions.iter_mut().filter(|p| p.account_id == "pea") {
            p.shares_history = vec![SharesAt { date: d("2026-10-01"), shares: p.shares }];
        }
        ops::replace_data(s, "regis", data).unwrap();
        let plan = dca(s);
        let deposit = add_plan(s, "regis", fields("pea", PlanKind::Deposit, None)).unwrap();
        let due = crate::plans::due_occurrences(&regis(s), &prices(), today());
        let of = |id: &str| -> Vec<Option<crate::plans::Covered>> {
            due.iter().filter(|o| o.plan_id == id).map(|o| o.covered_by.clone()).collect()
        };
        let shares = crate::plans::Covered { kind: crate::plans::CoveredKind::SharesHistory, date: Some(d("2026-10-01")) };
        assert_eq!(of(&plan.id), [Some(shares), None, None], "l'achat de septembre précède l'historique des parts");
        assert_eq!(of(&deposit.id), [None, None, None], "un versement n'a pas de parts");
        let err = confirm(s, &plan.id, "2026-09-05", Overrides::default()).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("déjà dans les parts du 01/10/2026")), "{err}");
        confirm(s, &deposit.id, "2026-09-05", Overrides::default()).unwrap();
    }

    fn a_stale_close_is_not_proposed_the_price_must_be_typed(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut f = fields("av", PlanKind::Buy, Some("fonds"));
        f.start_date = d("2026-11-01");
        let plan = add_plan(s, "regis", f).unwrap();
        // FONDS.PA : dernière clôture le 1er septembre, l'échéance est le 5 novembre.
        let due = crate::plans::due_occurrences(&regis(s), &prices(), today());
        assert_eq!((due[0].proposal.price, due[0].proposal.shares), (None, None), "cours à saisir");
        let err = confirm(s, &plan.id, "2026-11-05", Overrides::default()).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("Cours inconnu au 05/11/2026")), "{err}");
        let typed = Overrides { price: Some(12.5), ..Overrides::default() };
        assert_eq!(confirm(s, &plan.id, "2026-11-05", typed).unwrap().operation.request["price"].as_f64(), Some(12.5));
        // Une clôture de la semaine reste proposée, datée.
        assert_eq!(crate::plans::close_for(&prices(), "CW8.PA", d("2026-10-09")), Some((d("2026-10-05"), 101.0)), "4 jours ouvrés");
        assert_eq!(crate::plans::close_for(&prices(), "CW8.PA", d("2026-10-13")), None, "6 jours ouvrés");
    }

    /// Revue lot 5 : la ligne ouverte par un achat part avec lui ; son plan aussi.
    fn a_plan_does_not_outlive_its_line(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let buy = |shares: f64| Op::Buy {
            account_id: "pea".into(),
            date: today(),
            position_id: None,
            new_line: Some(crate::storage::operations::NewLine {
                ticker: "WLD.PA".into(),
                label: "World".into(),
                asset_class: None,
            }),
            shares,
            price: 100.0,
            deposit: 100.0 * shares,
            paid: true,
            fees: 0.0,
            deductible: false,
        };
        let opened = |s: &dyn Store| {
            let batch = Batch { ops: vec![buy(1.0)], replaces: vec![], expected_cash: None };
            let created = apply_batch(s, "regis", batch, today()).unwrap().remove(0);
            let line = regis(s).positions.iter().find(|p| p.ticker == "WLD.PA").unwrap().id.clone();
            let mut f = fields("pea", PlanKind::Buy, Some(&line));
            f.start_date = today();
            f.day_of_month = 12;
            (created, add_plan(s, "regis", f).unwrap())
        };
        // Modifier l'achat (la ligne est gardée sous son id) garde le plan.
        let (created, plan) = opened(s);
        update_operation(s, "regis", &created.id, Replay { op: buy(2.0), expected_cash: None }, today()).unwrap();
        assert_eq!(regis(s).plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), [plan.id.as_str()]);
        // Supprimer l'achat d'ouverture retire la ligne et le plan, dans la même écriture.
        skip_occurrence(s, "regis", &plan.id, today(), today()).unwrap();
        delete_operation(s, "regis", &created.id).unwrap();
        let data = regis(s);
        assert!(!data.positions.iter().any(|p| p.ticker == "WLD.PA"));
        assert!(data.plans.is_empty() && data.plan_occurrences.is_empty());
        assert!(crate::storage::audit::data_orphans("regis", &data).is_empty());
        // Refaire l'étape (l'achat remplacé) : pareil.
        let (created, _) = opened(s);
        apply_batch(s, "regis", Batch { ops: vec![], replaces: vec![created.id], expected_cash: None }, today()).unwrap();
        assert!(regis(s).plans.is_empty());
        // Un plan sans sa ligne (données d'avant ce correctif) est un orphelin.
        let (_, plan) = opened(s);
        let mut data = regis(s);
        data.positions.retain(|p| p.ticker != "WLD.PA");
        let found: Vec<(String, String)> =
            crate::storage::audit::data_orphans("regis", &data).into_iter().map(|o| (o.id, o.missing)).collect();
        assert_eq!(found, [(plan.id.clone(), format!("ligne {}", plan.position_id.clone().unwrap()))]);
    }

    /// Revue lot 5 : l'accueil montre la proposition sur le cache d'alors ; le
    /// front renvoie cours, parts et frais affichés, enregistrés tels quels
    /// même si le cache a changé depuis.
    fn confirm_records_what_was_shown(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut f = fields("pea", PlanKind::Buy, Some("cw8"));
        f.start_date = d("2026-11-01");
        f.day_of_month = 11;
        let plan = add_plan(s, "regis", f).unwrap();
        let mut shown_cache = PriceHistory::default();
        shown_cache.merge_prices("CW8.PA", [(d("2026-11-10"), 98.0)].into_iter().collect());
        let shown = crate::plans::due_occurrences(&regis(s), &shown_cache, today()).remove(0).proposal;
        let mut cache_now = shown_cache.clone();
        cache_now.merge_prices("CW8.PA", [(d("2026-11-11"), 126.0)].into_iter().collect());
        let overrides = Overrides { price: shown.price, shares: shown.shares, fees: Some(shown.fees) };
        let req = ConfirmRequest { date: d("2026-11-11"), overrides };
        let done = confirm_occurrence(s, "regis", &plan.id, req, &cache_now, today()).unwrap();
        let r = &done.operation.request;
        let fees = r["fees"].as_f64().unwrap_or(0.0);
        assert_eq!((r["price"].as_f64(), r["shares"].as_f64(), fees), (shown.price, shown.shares, shown.fees));
    }

    fn a_skipped_due_date_can_be_put_back(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let before = state(s);
        skip_occurrence(s, "regis", &plan.id, d("2026-10-05"), today()).unwrap();
        unskip_occurrence(s, "regis", &plan.id, d("2026-10-05")).unwrap();
        assert_eq!(state(s), before, "« Annuler » : l'état d'avant");
        assert!(due(s).iter().any(|(_, date)| *date == d("2026-10-05")), "de nouveau proposée");
        // Une échéance confirmée ne se remet pas ainsi : on supprime son opération.
        confirm(s, &plan.id, "2026-10-05", Overrides::default()).unwrap();
        let confirmed = state(s);
        assert!(matches!(unskip_occurrence(s, "regis", &plan.id, d("2026-10-05")), Err(StorageError::Conflict(_))));
        assert!(matches!(unskip_occurrence(s, "regis", &plan.id, d("2026-09-05")), Err(StorageError::NotFound(_))));
        assert!(matches!(unskip_occurrence(s, "regis", "zzz", d("2026-09-05")), Err(StorageError::NotFound(_))));
        assert_eq!(state(s), confirmed, "refus : rien d'écrit");
    }

    fn a_new_plan_proposes_its_past_months_and_records_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        assert_eq!((plan.amount, plan.day_of_month, plan.label.as_str()), (500.0, 5, "DCA"));
        let data = regis(s);
        assert_eq!(data.plans.len(), 1);
        assert!(data.plan_occurrences.is_empty() && data.operations.is_empty() && data.entries.is_empty());
        // Trois mois à rattraper, proposés tant qu'ils ne sont ni confirmés ni passés.
        let id = plan.id.clone();
        assert_eq!(due(s), [(id.clone(), d("2026-09-05")), (id.clone(), d("2026-10-05")), (id, d("2026-11-05"))]);
        let reopened = h.reopen();
        assert_eq!(
            serde_json::to_value(reopened.load_data("regis").unwrap().plans).unwrap(),
            serde_json::to_value(&data.plans).unwrap()
        );
    }

    fn confirm_is_one_write_and_deleting_the_operation_puts_the_due_date_back(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let before = state(s);

        // 500 € : frais Découverte 1,99 € (sous le plafond PEA de 2,50 €), clôture
        // du 4 septembre (le 5 sans cours), 5 parts à 98,50 € ; 5,51 € restent.
        let done = confirm(s, &plan.id, "2026-09-05", Overrides::default()).unwrap();
        let occurrence = done.occurrence.clone().unwrap();
        assert_eq!(occurrence.status, OccurrenceStatus::Confirmed);
        assert_eq!(occurrence.operation_id.as_deref(), Some(done.operation.id.as_str()));
        assert_eq!(done.operation.date, d("2026-09-05"));
        let r = &done.operation.request;
        assert_eq!(
            (r["kind"].as_str(), r["shares"].as_f64(), r["price"].as_f64(), r["fees"].as_f64(), r["deposit"].as_f64()),
            (Some("buy"), Some(5.0), Some(98.5), Some(1.99), Some(500.0))
        );
        let data = regis(s);
        let entries: Vec<(f64, f64)> = of_op(&data, &done.operation).iter().map(|e| (e.contribution, e.balance)).collect();
        assert_eq!(entries, [(500.0, 500.0), (0.0, 5.51)], "versement puis règlement, frais compris");
        assert!(of_op(&data, &done.operation).iter().all(|e| !e.deductible), "PEA : rien de déductible");
        assert_eq!(cash(&data, "pea"), 5.51);
        assert_eq!(data.accounts[0].total_deposits, Some(500.0));
        let cw8 = data.positions.iter().find(|p| p.id == "cw8").unwrap();
        assert_eq!(cw8.shares, 15.0);
        assert_eq!(cw8.avg_cost, ((900.0 + 492.5 + 1.99) / 15.0 * 1e6_f64).round() / 1e6, "PRU frais compris");
        assert_eq!(data.plan_occurrences, std::slice::from_ref(&occurrence));
        assert_eq!(due(s).len(), 2, "septembre n'est plus proposé");
        let reopened = h.reopen();
        let again = reopened.load_data("regis").unwrap().plan_occurrences;
        assert_eq!(again, std::slice::from_ref(&occurrence), "relu après redémarrage");

        // Supprimer l'opération retire l'échéance dans la même écriture.
        delete_operation(s, "regis", &done.operation.id).unwrap();
        assert_eq!(state(s), before, "état d'avant la confirmation");
        assert_eq!(due(s).first().map(|o| o.1), Some(d("2026-09-05")), "de nouveau proposée");
    }

    fn replacing_or_editing_the_confirmed_operation(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let done = confirm(s, &plan.id, "2026-10-05", Overrides::default()).unwrap();
        // Modifier l'opération garde l'échéance (même opération).
        let mut edited: Op = serde_json::from_value(done.operation.request.clone()).unwrap();
        if let Op::Buy { fees, .. } = &mut edited {
            *fees = 1.5;
        }
        update_operation(s, "regis", &done.operation.id, Replay { op: edited, expected_cash: None }, today()).unwrap();
        assert_eq!(regis(s).plan_occurrences, done.occurrence.as_slice());
        // La remplacer (étape refaite) la retire : l'échéance revient.
        let batch = Batch { ops: vec![], replaces: vec![done.operation.id.clone()], expected_cash: None };
        apply_batch(s, "regis", batch, today()).unwrap();
        let data = regis(s);
        assert!(data.plan_occurrences.is_empty() && data.operations.is_empty());
        assert!(due(s).iter().any(|(_, date)| *date == d("2026-10-05")));
    }

    fn skip_records_a_skipped_date_and_dates_are_checked(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let skipped = skip_occurrence(s, "regis", &plan.id, d("2026-10-05"), today()).unwrap();
        assert_eq!((skipped.status, skipped.operation_id.as_deref()), (OccurrenceStatus::Skipped, None));
        let data = regis(s);
        assert_eq!(data.plan_occurrences, [skipped]);
        assert!(data.operations.is_empty() && data.entries.is_empty(), "passer n'écrit aucune opération");
        assert!(!due(s).iter().any(|(_, date)| *date == d("2026-10-05")));

        let before = state(s);
        let refused = |r: Result<PlanOccurrence, StorageError>| match r {
            Err(StorageError::Invalid(_)) => "400",
            Err(StorageError::Conflict(_)) => "409",
            Err(StorageError::NotFound(_)) => "404",
            other => panic!("{other:?}"),
        };
        assert_eq!(refused(skip_occurrence(s, "regis", &plan.id, d("2026-10-05"), today())), "409", "déjà passée");
        assert!(matches!(confirm(s, &plan.id, "2026-10-05", Overrides::default()), Err(StorageError::Conflict(_))));
        assert_eq!(refused(skip_occurrence(s, "regis", &plan.id, d("2026-10-06"), today())), "409", "mois déjà réglé");
        assert_eq!(refused(skip_occurrence(s, "regis", &plan.id, d("2026-09-06"), today())), "400", "pas une date du plan");
        assert_eq!(refused(skip_occurrence(s, "regis", &plan.id, d("2026-12-05"), today())), "400", "pas encore due");
        assert_eq!(refused(skip_occurrence(s, "regis", &plan.id, d("2026-08-05"), today())), "400", "avant le début");
        assert_eq!(refused(skip_occurrence(s, "regis", "zzz", d("2026-10-05"), today())), "404");
        assert_eq!(state(s), before, "refus : rien d'écrit");
    }

    fn fractional_shares_on_life_insurance_and_a_deductible_deposit_on_a_per(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut av = fields("av", PlanKind::Buy, Some("fonds"));
        av.amount = 100.0;
        av.fees.preset = Some("linxea-spirit-2-etf".into());
        let av = add_plan(s, "regis", av).unwrap();
        let done = confirm(s, &av.id, "2026-09-05", Overrides::default()).unwrap();
        // 0,06 % de 100 € = 0,06 € ; (100 − 0,06) / 12,30 au millionième vers le bas.
        assert_eq!(done.operation.request["fees"].as_f64(), Some(0.06));
        assert_eq!(done.operation.request["shares"].as_f64(), Some(8.125203));
        assert_eq!(cash(&regis(s), "av"), 0.0, "reste : moins d'un centime");

        let mut per = fields("per", PlanKind::Deposit, None);
        per.fees.preset = Some("linxea-spirit-per".into());
        per.day_of_month = 0;
        let per = add_plan(s, "regis", per).unwrap();
        let done = confirm(s, &per.id, "2026-09-30", Overrides::default()).unwrap();
        assert_eq!(done.operation.kind, OpKind::Deposit);
        let data = regis(s);
        let entry = of_op(&data, &done.operation)[0];
        assert_eq!((entry.contribution, entry.balance, entry.deductible), (500.0, 500.0, true), "versement PER déduit");
    }

    fn no_affordable_share_is_a_plain_deposit_and_an_unknown_price_must_be_typed(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        // Clôture à 600 € : 500 € n'achètent pas une part, le versement seul est proposé.
        let done = confirm(s, &plan.id, "2026-11-05", Overrides::default()).unwrap();
        assert_eq!(done.operation.kind, OpKind::Deposit);
        assert_eq!(cash(&regis(s), "pea"), 500.0, "rien n'est dépensé");

        let mut f = fields("pea", PlanKind::Buy, Some("inconnu"));
        f.fees = FeeModel { preset: None, fixed: 1.0, pct: 0.0, min: 0.0 };
        let blind = add_plan(s, "regis", f).unwrap();
        let before = state(s);
        let err = confirm(s, &blind.id, "2026-09-05", Overrides::default()).unwrap_err();
        assert!(matches!(&err, StorageError::Invalid(m) if m.contains("Cours inconnu au 05/09/2026")), "{err}");
        assert_eq!(state(s), before);
        let typed = Overrides { price: Some(99.0), ..Overrides::default() };
        let done = confirm(s, &blind.id, "2026-09-05", typed).unwrap();
        let r = &done.operation.request;
        assert_eq!((r["shares"].as_f64(), r["fees"].as_f64()), (Some(5.0), Some(1.0)));
        // 0 part saisie : versement seul, même sans cours.
        let zero = Overrides { shares: Some(0.0), ..Overrides::default() };
        let done = confirm(s, &blind.id, "2026-10-05", zero).unwrap();
        assert_eq!(done.operation.kind, OpKind::Deposit);
    }

    fn overrides_and_a_refused_operation_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let before = state(s);
        for bad in [
            Overrides { shares: Some(2.5), ..Overrides::default() },
            Overrides { price: Some(-1.0), ..Overrides::default() },
            Overrides { fees: Some(f64::INFINITY), ..Overrides::default() },
        ] {
            assert!(matches!(confirm(s, &plan.id, "2026-09-05", bad), Err(StorageError::Invalid(_))));
        }
        assert_eq!(state(s), before);
        // Un relevé après l'échéance : le versement daté d'avant est refusé par
        // le moteur des opérations, et l'échéance n'est pas enregistrée.
        ops::add_entry(s, "regis", "pea".into(), d("2026-10-01"), 0.0, 42.0, false).unwrap();
        let anchored = state(s);
        assert!(matches!(confirm(s, &plan.id, "2026-09-05", Overrides::default()), Err(StorageError::Invalid(_))));
        assert_eq!(state(s), anchored, "rien d'écrit, ni opération ni échéance");

        let typed = Overrides { price: Some(100.0), shares: Some(3.0), fees: Some(0.5) };
        let done = confirm(s, &plan.id, "2026-10-05", typed).unwrap();
        let r = &done.operation.request;
        assert_eq!((r["price"].as_f64(), r["shares"].as_f64(), r["fees"].as_f64()), (Some(100.0), Some(3.0), Some(0.5)));
        assert_eq!(cash(&regis(s), "pea"), 42.0 + 500.0 - 300.5);
    }

    fn pausing_proposes_nothing_and_resuming_starts_today(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let mut f = fields("pea", PlanKind::Buy, Some("cw8"));
        f.paused = true;
        let paused = update_plan(s, "regis", &plan.id, f.clone(), today()).unwrap();
        assert!(paused.paused && due(s).is_empty());
        assert!(matches!(confirm(s, &plan.id, "2026-09-05", Overrides::default()), Err(StorageError::Invalid(_))));
        f.paused = false;
        let resumed = update_plan(s, "regis", &plan.id, f.clone(), today()).unwrap();
        assert_eq!(resumed.start_date, today(), "les mois de la pause ne sont pas proposés");
        assert!(due(s).is_empty(), "prochaine échéance : le 5 décembre");
        // Une modification sans reprise garde la date de début saisie.
        f.amount = 300.0;
        assert_eq!(update_plan(s, "regis", &plan.id, f, today()).unwrap().start_date, d("2026-09-01"));
        assert_eq!(regis(s).plans.len(), 1);
    }

    fn invalid_plans_are_refused_and_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let before = state(s);
        let base = || fields("pea", PlanKind::Buy, Some("cw8"));
        let mut cases: Vec<PlanFields> = vec![
            PlanFields { account_id: "zzz".into(), ..base() },
            PlanFields { amount: 0.0, ..base() },
            PlanFields { amount: f64::NAN, ..base() },
            PlanFields { day_of_month: 29, ..base() },
            PlanFields { every_months: 4, ..base() },
            PlanFields { every_months: 0, ..base() },
            PlanFields { end_date: Some(d("2026-08-31")), ..base() },
            PlanFields { position_id: None, ..base() },
            PlanFields { position_id: Some("fonds".into()), ..base() },
        ];
        for fees in [
            FeeModel { preset: Some("inconnu".into()), ..FeeModel::default() },
            FeeModel { preset: Some("linxea-spirit-2".into()), ..FeeModel::default() },
            FeeModel { pct: 1.0, ..FeeModel::default() },
            FeeModel { min: -1.0, ..FeeModel::default() },
        ] {
            cases.push(PlanFields { fees, ..base() });
        }
        let mut deposit = fields("per", PlanKind::Deposit, None);
        deposit.fees.fixed = 1.0;
        cases.push(deposit);
        for f in cases {
            let what = format!("{f:?}");
            assert!(matches!(add_plan(s, "regis", f.clone()), Err(StorageError::Invalid(_))), "{what}");
            assert!(matches!(update_plan(s, "regis", &plan.id, f, today()), Err(StorageError::Invalid(_))), "{what}");
        }
        assert!(matches!(update_plan(s, "regis", "zzz", base(), today()), Err(StorageError::NotFound(_))));
        assert!(matches!(delete_plan(s, "regis", "zzz"), Err(StorageError::NotFound(_))));
        assert_eq!(state(s), before, "refus : rien d'écrit");
        // Un versement ne garde pas de ligne.
        let dep = add_plan(s, "regis", fields("per", PlanKind::Deposit, Some("cw8"))).unwrap();
        assert_eq!(dep.position_id, None);
        // S1 : un versement trimestriel, relu tel quel.
        let quarterly = add_plan(s, "regis", PlanFields { every_months: 3, ..fields("per", PlanKind::Deposit, None) }).unwrap();
        assert_eq!(regis(s).plans.iter().find(|p| p.id == quarterly.id).map(|p| p.every_months), Some(3));
    }

    fn confirming_all_is_one_write_across_profiles_and_all_or_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", AppData { accounts: vec![account("livret", EnvelopeType::LivretA)], ..AppData::empty() })
            .unwrap();
        let plan = dca(s);
        let eva = add_plan(s, "eva", fields("livret", PlanKind::Deposit, None)).unwrap();
        let item = |profile: Option<&str>, id: &str, date: &str| ConfirmItem {
            profile_id: profile.map(String::from),
            plan_id: id.into(),
            date: d(date),
            overrides: Overrides::default(),
        };
        let all = |items: Vec<ConfirmItem>| confirm_occurrences(s, "regis", ConfirmBatch { items, interest: vec![] }, &prices(), today());
        let both = || (state(s), serde_json::to_string(&s.load_data("eva").unwrap()).unwrap());
        let before = both();

        // Un refus (le même mois deux fois, une date non due, un plan d'un autre profil, rien) : rien d'écrit.
        for items in [
            vec![item(None, &plan.id, "2026-09-05"), item(None, &plan.id, "2026-09-05")],
            vec![item(None, &plan.id, "2026-09-05"), item(Some("eva"), &eva.id, "2026-12-05")],
            vec![item(None, &plan.id, "2026-09-05"), item(None, &eva.id, "2026-09-05")],
            vec![],
        ] {
            assert!(all(items).is_err());
            assert_eq!(both(), before, "refus : rien d'écrit");
        }

        let done = all(vec![
            item(None, &plan.id, "2026-09-05"),
            item(None, &plan.id, "2026-10-05"),
            item(Some("eva"), &eva.id, "2026-09-05"),
        ])
        .unwrap();
        assert_eq!(done.len(), 3);
        let data = regis(s);
        assert_eq!((data.operations.len(), data.plan_occurrences.len()), (2, 2));
        assert_eq!(
            data.plan_occurrences.iter().map(|o| o.operation_id.clone()).collect::<Vec<_>>(),
            done[..2].iter().map(|c| Some(c.operation.id.clone())).collect::<Vec<_>>()
        );
        let eva_data = s.load_data("eva").unwrap();
        assert_eq!(eva_data.plan_occurrences, done[2].occurrence.as_slice());
        assert_eq!(cash(&eva_data, "livret"), 500.0);
        assert_eq!(due(s), [(plan.id.clone(), d("2026-11-05"))]);
    }

    /// S2 : « Tout confirmer » écrit aussi les intérêts de l'année passée des
    /// livrets, au 31/12, dans la même écriture que les échéances.
    fn confirming_all_writes_last_year_interest_on_the_31st_of_december(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        ops::replace_data(s, "eva", AppData { accounts: vec![account("lep", EnvelopeType::Lep)], ..AppData::empty() }).unwrap();
        let plan = dca(s);
        let interest = |profile: Option<&str>, account_id: &str, year: i32| InterestItem {
            profile_id: profile.map(String::from),
            account_id: account_id.into(),
            year,
            amount: 259.12,
        };
        let item = ConfirmItem { profile_id: None, plan_id: plan.id.clone(), date: d("2026-10-05"), overrides: Overrides::default() };
        let run = |items: Vec<ConfirmItem>, interest: Vec<InterestItem>| {
            confirm_occurrences(s, "regis", ConfirmBatch { items, interest }, &prices(), today())
        };
        let both = || (state(s), serde_json::to_string(&s.load_data("eva").unwrap()).unwrap());
        let before = both();

        // Refus, rien d'écrit : un PEA n'a pas d'intérêts de fin d'année, le 31/12/2026 n'est pas passé.
        assert!(run(vec![item.clone()], vec![interest(None, "pea", 2025)]).is_err());
        assert!(run(vec![item.clone()], vec![interest(Some("eva"), "lep", 2026)]).is_err());
        assert_eq!(both(), before);

        let done = run(vec![item], vec![interest(Some("eva"), "lep", 2025)]).unwrap();
        assert_eq!(done.len(), 2);
        assert!(done[0].occurrence.is_some() && done[1].occurrence.is_none(), "les intérêts n'ont pas d'échéance");
        assert_eq!((done[1].operation.kind, done[1].operation.date), (OpKind::Interest, d("2025-12-31")));
        let eva = s.load_data("eva").unwrap();
        assert_eq!(cash(&eva, "lep"), 259.12);
        assert_eq!(eva.accounts[0].total_deposits, Some(0.0), "des intérêts ne sont pas un versement");
        // Le JSON n'écrit pas d'échéance vide.
        assert!(serde_json::to_value(&done[1]).unwrap().get("occurrence").is_none());
    }

    fn deleting_a_plan_its_account_or_its_line_drops_its_occurrences_only(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let plan = dca(s);
        let done = confirm(s, &plan.id, "2026-09-05", Overrides::default()).unwrap();
        skip_occurrence(s, "regis", &plan.id, d("2026-10-05"), today()).unwrap();
        delete_plan(s, "regis", &plan.id).unwrap();
        let data = regis(s);
        assert!(data.plans.is_empty() && data.plan_occurrences.is_empty());
        assert_eq!(data.operations.len(), 1, "l'opération confirmée reste au journal");
        assert_eq!(data.operations[0].id, done.operation.id);

        let on_line = dca(s);
        skip_occurrence(s, "regis", &on_line.id, d("2026-10-05"), today()).unwrap();
        let on_per = add_plan(s, "regis", fields("per", PlanKind::Deposit, None)).unwrap();
        skip_occurrence(s, "regis", &on_per.id, d("2026-10-05"), today()).unwrap();
        ops::delete_position(s, "regis", "cw8").unwrap();
        let data = regis(s);
        assert_eq!(data.plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), [on_per.id.as_str()]);
        assert_eq!(data.plan_occurrences.len(), 1);
        ops::delete_account(s, "regis", "per").unwrap();
        let data = regis(s);
        assert!(data.plans.is_empty() && data.plan_occurrences.is_empty());
    }
}
