//! Écritures métier, écrites une fois pour tous les backends : chacune lit et
//! modifie ses agrégats dans une `Uow` (`store.write`), appliquée tout ou rien.
//!
//! Règle de parité avec l'ancien `storage.rs` : un agrégat n'est marqué « à
//! écrire » (`data_mut`, `profiles_mut`…) que là où l'ancienne fonction
//! réécrivait son fichier ; les cas sans effet (id inconnu, rien à ajouter)
//! n'écrivent rien.

use super::model::{
    ShareKind,    clean_profile_name, entry_key, set_account_envelope_in_memory, set_yearly_targets_in_memory, take_same_day_statements,
    validate_profile_id, Account, AllocationTarget, AppData, AssetClass, BadgeUnlock, BatchReport, Effect, Entry, EnvelopeType, Household, NewEntry, PaceOverride, PaceRule,
    Position, Profile, Property, PropertyUpdate, ShareTarget, ShareToken, SharesAt, StorageError, UltimateTarget, ZoneWeight,
};
use super::store::{write_with, Store};
use chrono::{Datelike, NaiveDate, Utc};
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

// --- Fiscal households ---

/// Upsert a household, stamping `modified_at` so the write wins LWW during sync.
/// Validation stays at the command layer; this owns persistence + stamping.
pub fn set_household(store: &dyn Store, mut household: Household) -> Result<(), StorageError> {
    write_with(store, |uow| {
        household.modified_at = Utc::now();
        let hh = uow.households_mut()?;
        if let Some(existing) = hh.households.iter_mut().find(|h| h.id == household.id) {
            *existing = household;
        } else {
            hh.households.push(household);
        }
        Ok(())
    })
}

/// Remove a household.
pub fn delete_household(store: &dyn Store, household_id: &str) -> Result<(), StorageError> {
    write_with(store, |uow| {
        uow.households_mut()?.households.retain(|h| h.id != household_id);
        Ok(())
    })
}

// --- Read-only profile sharing ---

/// Génère un token capability limité à un profil ou à un foyer, et le
/// persiste. id + token = UUID v4 (hex). La cible doit exister.
pub fn add_share(
    store: &dyn Store,
    label: String,
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
    target: ShareTarget,
    kind: ShareKind,
) -> Result<ShareToken, StorageError> {
    write_with(store, |uow| {
        let (profile_id, household_id) = match target {
            ShareTarget::Profile(id) => {
                if !uow.profile_exists(&id)? {
                    return Err(StorageError::NotFound(format!("Profil introuvable : « {id} »")));
                }
                (Some(id), None)
            }
            ShareTarget::Household(id) => {
                if !uow.households()?.households.iter().any(|h| h.id == id) {
                    return Err(StorageError::NotFound(format!("Foyer introuvable : « {id} »")));
                }
                (None, Some(id))
            }
        };
        let token = ShareToken {
            id: Uuid::new_v4().simple().to_string(),
            token: Uuid::new_v4().simple().to_string(),
            label,
            created_at: chrono::Utc::now(),
            expires_at,
            profile_id,
            household_id,
            kind,
        };
        uow.shares_mut()?.tokens.push(token.clone());
        Ok(token)
    })
}

/// Supprime par id. `true` si un partage a été retiré.
pub fn remove_share(store: &dyn Store, id: &str) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.shares()?.tokens.iter().any(|s| s.id == id) {
            return Ok(false);
        }
        uow.shares_mut()?.tokens.retain(|s| s.id != id);
        Ok(true)
    })
}

// --- Profile data ---

/// Remplace toutes les données d'un profil (fixtures de test, outils).
pub fn replace_data(store: &dyn Store, profile: &str, data: AppData) -> Result<(), StorageError> {
    write_with(store, |uow| {
        validate_profile_id(profile)?;
        uow.put_data(profile, data);
        Ok(())
    })
}

pub fn add_entry(
    store: &dyn Store,
    profile: &str,
    account_id: String,
    date: NaiveDate,
    contribution: f64,
    balance: f64,
    deductible: bool,
) -> Result<Entry, StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        // Jamais d'entrée orpheline (id préfixé du foyer, compte supprimé ailleurs).
        if !data.accounts.iter().any(|a| a.id == account_id) {
            return Err(StorageError::Invalid(format!("Compte inconnu : « {account_id} »")));
        }
        // Auto-increment total_deposits when contribution > 0
        if contribution > 0.0 {
            if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
                if let Some(ref mut td) = account.total_deposits {
                    *td += contribution;
                }
            }
        }
        let entry = Entry {
            id: Uuid::new_v4().to_string(),
            account_id,
            date,
            contribution,
            balance,
            deductible,
            modified_at: Utc::now(),
            operation_id: None,
        };
        super::operations::push_legacy_entry(data, entry.clone())?;
        Ok(entry)
    })
}

/// Adds a batch of operations in ONE write: either the whole batch is valid
/// (known accounts, finite numbers) and every non-duplicate line is added,
/// or nothing is written. `total_deposits` follows contributions like
/// `add_entry`.
pub fn add_entries(store: &dyn Store, profile: &str, entries: Vec<NewEntry>) -> Result<BatchReport, StorageError> {
    write_with(store, |uow| {
        let data = uow.data(profile)?;
        for e in &entries {
            if !data.accounts.iter().any(|a| a.id == e.account_id) {
                return Err(StorageError::Invalid(format!("Compte inconnu dans l'import : « {} »", e.account_id)));
            }
            if !e.balance.is_finite() || !e.contribution.is_finite() {
                return Err(StorageError::Invalid(format!("Montant invalide le {} dans l'import", e.date)));
            }
        }
        let mut seen: std::collections::HashSet<_> =
            data.entries.iter().map(|e| entry_key(&e.account_id, e.date, e.balance)).collect();
        let mut report = BatchReport { added: 0, skipped: 0 };
        let mut fresh = Vec::new();
        for e in entries {
            if !seen.insert(entry_key(&e.account_id, e.date, e.balance)) {
                report.skipped += 1;
                continue;
            }
            fresh.push(e);
            report.added += 1;
        }
        if fresh.is_empty() {
            return Ok(report);
        }
        let now = Utc::now();
        let data = uow.data_mut(profile)?;
        for e in fresh {
            if e.contribution > 0.0 {
                if let Some(td) =
                    data.accounts.iter_mut().find(|a| a.id == e.account_id).and_then(|a| a.total_deposits.as_mut())
                {
                    *td += e.contribution;
                }
            }
            let entry = Entry {
                id: Uuid::new_v4().to_string(),
                account_id: e.account_id,
                date: e.date,
                contribution: e.contribution,
                balance: e.balance,
                deductible: e.deductible,
                modified_at: now,
                operation_id: None,
            };
            super::operations::push_legacy_entry(data, entry)?;
        }
        Ok(report)
    })
}

pub fn delete_entry(store: &dyn Store, profile: &str, entry_id: &str) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.entries.iter().any(|e| e.id == entry_id) {
            return Ok(false);
        }
        let data = uow.data_mut(profile)?;
        let Some(removed) = super::operations::remove_legacy_entry(data, entry_id)? else { return Ok(false) };
        // Miroir de add_entry : un versement positif avait été ajouté au Total versé
        // saisi ; le retirer, sinon corriger une saisie (supprimer + ressaisir) le
        // gonfle. Borné à 0 si l'utilisateur a entre-temps saisi un total plus bas.
        if removed.contribution > 0.0 {
            if let Some(account) = data.accounts.iter_mut().find(|a| a.id == removed.account_id) {
                if let Some(ref mut td) = account.total_deposits {
                    *td = (*td - removed.contribution).max(0.0);
                }
            }
        }
        Ok(true)
    })
}

pub fn set_yearly_targets(
    store: &dyn Store,
    profile: &str,
    archive_year: u16,
    new_targets: &[(String, f64)],
) -> Result<(), StorageError> {
    write_with(store, |uow| {
        set_yearly_targets_in_memory(uow.data_mut(profile)?, archive_year, new_targets);
        Ok(())
    })
}

pub fn set_account_target(store: &dyn Store, profile: &str, account_id: &str, target: f64) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        let account = uow.data_mut(profile)?.accounts.iter_mut().find(|a| a.id == account_id).expect("compte vérifié");
        account.target = target;
        account.modified_at = Utc::now();
        Ok(true)
    })
}

pub fn set_account_envelope(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        Ok(set_account_envelope_in_memory(uow.data_mut(profile)?, account_id, envelope_type, opening_date))
    })
}

pub fn set_position_asset_class(
    store: &dyn Store,
    profile: &str,
    position_id: &str,
    asset_class: Option<AssetClass>,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.positions.iter().any(|p| p.id == position_id) {
            return Ok(false);
        }
        let pos = uow.data_mut(profile)?.positions.iter_mut().find(|p| p.id == position_id).expect("ligne vérifiée");
        pos.asset_class = asset_class;
        pos.modified_at = Utc::now();
        Ok(true)
    })
}

pub fn set_account_asset_class(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    asset_class: Option<AssetClass>,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        let account = uow.data_mut(profile)?.accounts.iter_mut().find(|a| a.id == account_id).expect("compte vérifié");
        account.asset_class = asset_class;
        account.modified_at = Utc::now();
        Ok(true)
    })
}

/// L'argent du compte sert aux projets (Some(true)), non (Some(false)), ou
/// selon son type (None : un PER non, tout autre compte oui).
pub fn set_account_for_projects(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    for_projects: Option<bool>,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        let account = uow.data_mut(profile)?.accounts.iter_mut().find(|a| a.id == account_id).expect("compte vérifié");
        account.for_projects = for_projects;
        account.modified_at = Utc::now();
        Ok(true)
    })
}

/// Taux annuel du fonds euros d'une assurance-vie ou d'un PER (None : aucun).
/// Un taux se lit en décimal (0,025 = 2,5 %) et reste dans [0 ; 20 %] : au-delà,
/// c'est une saisie en pourcents prise pour un décimal.
pub fn set_account_euro_rate(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    rate: Option<f64>,
) -> Result<bool, StorageError> {
    if let Some(r) = rate {
        if !r.is_finite() || !(0.0..=0.2).contains(&r) {
            return Err(StorageError::Invalid(format!("Taux du fonds euros hors bornes (0 à 20 %) : {r}")));
        }
    }
    write_with(store, |uow| {
        let Some(account) = uow.data(profile)?.accounts.iter().find(|a| a.id == account_id) else {
            return Ok(false);
        };
        if !matches!(account.envelope_type, EnvelopeType::AssuranceVie | EnvelopeType::Per) {
            return Err(StorageError::Invalid("Un taux de fonds euros ne vaut que pour une assurance-vie ou un PER".into()));
        }
        let account = uow.data_mut(profile)?.accounts.iter_mut().find(|a| a.id == account_id).expect("compte vérifié");
        account.euro_fund_rate = rate;
        account.modified_at = Utc::now();
        Ok(true)
    })
}

pub fn add_property(
    store: &dyn Store,
    profile: &str,
    label: String,
    purchase_price: f64,
    share: f64,
) -> Result<Property, StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        let property = Property { id: Uuid::new_v4().to_string(), label, purchase_price, share, modified_at: Utc::now(), purchase_date: None, usage: None };
        data.properties.push(property.clone());
        Ok(property)
    })
}

pub fn delete_property(store: &dyn Store, profile: &str, property_id: &str) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.properties.iter().any(|p| p.id == property_id) {
            return Ok(false);
        }
        drop_property(uow.data_mut(profile)?, profile, property_id);
        Ok(true)
    })
}

/// Retire le bien du profil avec ses relevés, les relevés de bien du journal
/// qui ne visaient que lui ici, et ses prêts.
pub(crate) fn drop_property(data: &mut AppData, profile: &str, property_id: &str) {
    data.properties.retain(|p| p.id != property_id);
    // Cascade: drop the property's value updates so nothing orphans.
    let gone: Vec<String> =
        data.property_updates.iter().filter(|u| u.property_id == property_id).map(|u| u.id.clone()).collect();
    data.property_updates.retain(|u| u.property_id != property_id);
    // …and the valuations whose updates here were all of this property.
    data.operations.retain(|o| {
        let mine: Vec<&String> = o
            .effects
            .iter()
            .filter_map(|e| match e {
                Effect::PropertyUpdate { profile_id, update_id, .. } if profile_id == profile => Some(update_id),
                _ => None,
            })
            .collect();
        mine.is_empty() || !mine.iter().all(|id| gone.contains(id))
    });
    // …and its loans, with their corrections and insurance periods.
    drop_loans_where(data, |l| l.property_id.as_deref() == Some(property_id));
}

/// Retire les prêts choisis, leurs corrections et leurs périodes d'assurance.
pub(crate) fn drop_loans_where(data: &mut AppData, gone: impl Fn(&crate::loans::Loan) -> bool) {
    let ids: Vec<String> = data.loans.iter().filter(|l| gone(l)).map(|l| l.id.clone()).collect();
    if ids.is_empty() {
        return;
    }
    data.loans.retain(|l| !ids.contains(&l.id));
    data.loan_adjustments.retain(|a| !ids.contains(&a.loan_id));
    data.loan_insurance_periods.retain(|p| !ids.contains(&p.loan_id));
}

/// Retire les versements programmés choisis et leurs échéances enregistrées
/// (les opérations confirmées restent au journal).
pub(crate) fn drop_plans_where(data: &mut AppData, gone: impl Fn(&crate::plans::RecurringPlan) -> bool) {
    let ids: Vec<String> = data.plans.iter().filter(|p| gone(p)).map(|p| p.id.clone()).collect();
    if ids.is_empty() {
        return;
    }
    data.plans.retain(|p| !ids.contains(&p.id));
    data.plan_occurrences.retain(|o| !ids.contains(&o.plan_id));
}

pub fn add_property_update(
    store: &dyn Store,
    profile: &str,
    property_id: String,
    date: NaiveDate,
    estimated_value: f64,
    crd: Option<f64>,
) -> Result<PropertyUpdate, StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        if !data.properties.iter().any(|p| p.id == property_id) {
            return Err(StorageError::Invalid(format!("Bien inconnu : « {property_id} »")));
        }
        let crd = crate::property_equity::crd_to_store(data, &property_id, date, crd);
        // Même règle que le relevé du journal ; sans opération, rien à annuler.
        take_same_day_statements(data, &property_id, date);
        let update = PropertyUpdate {
            id: Uuid::new_v4().to_string(),
            property_id,
            date,
            estimated_value,
            crd,
            modified_at: Utc::now(),
            operation_id: None,
        };
        data.property_updates.push(update.clone());
        Ok(update)
    })
}

pub fn add_position(
    store: &dyn Store,
    profile: &str,
    account_id: String,
    ticker: String,
    label: String,
    shares: f64,
    avg_cost: f64,
) -> Result<Position, StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        // Comme add_entry : jamais de ligne orpheline (refusée au COMMIT en SQLite).
        if !data.accounts.iter().any(|a| a.id == account_id) {
            return Err(StorageError::Invalid(format!("Compte inconnu : « {account_id} »")));
        }
        let today = chrono::Local::now().date_naive();
        let position = Position {
            id: Uuid::new_v4().to_string(),
            account_id,
            ticker,
            label,
            shares,
            avg_cost,
            shares_history: vec![SharesAt { date: today, shares }],
            asset_class: None,
            modified_at: Utc::now(),
        };
        data.positions.push(position.clone());
        Ok(position)
    })
}

pub fn update_position(
    store: &dyn Store,
    profile: &str,
    position_id: &str,
    shares: f64,
    avg_cost: f64,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.positions.iter().any(|p| p.id == position_id) {
            return Ok(false);
        }
        let pos = uow.data_mut(profile)?.positions.iter_mut().find(|p| p.id == position_id).expect("ligne vérifiée");
        if (pos.shares - shares).abs() > 1e-9 {
            pos.record_shares_event(chrono::Local::now().date_naive(), shares);
        }
        pos.shares = shares;
        pos.avg_cost = avg_cost;
        pos.modified_at = Utc::now();
        Ok(true)
    })
}

pub fn delete_position(store: &dyn Store, profile: &str, position_id: &str) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.positions.iter().any(|p| p.id == position_id) {
            return Ok(false);
        }
        let data = uow.data_mut(profile)?;
        data.positions.retain(|p| p.id != position_id);
        drop_plans_where(data, |p| p.position_id.as_deref() == Some(position_id));
        Ok(true)
    })
}

pub fn delete_account(store: &dyn Store, profile: &str, account_id: &str) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        let data = uow.data_mut(profile)?;
        data.accounts.retain(|a| a.id != account_id);
        // Cascade: drop the account's entries, positions, and month-end
        // portfolio snapshots (keys "YYYY-MM_<id>") so nothing orphans.
        data.entries.retain(|e| e.account_id != account_id);
        data.positions.retain(|p| p.account_id != account_id);
        data.operations.retain(|o| o.account_id.as_deref() != Some(account_id));
        data.project_parts.retain(|p| p.account_id != account_id);
        drop_plans_where(data, |p| p.account_id == account_id);
        let suffix = format!("_{account_id}");
        data.portfolio_snapshots.retain(|k, _| {
            !(k.len() == 8 + account_id.len() && k.as_bytes().get(7) == Some(&b'_') && k.ends_with(&suffix))
        });
        Ok(true)
    })
}

#[allow(clippy::too_many_arguments)]
pub fn add_account(
    store: &dyn Store,
    profile: &str,
    label: String,
    envelope_type: EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<NaiveDate>,
    total_deposits: Option<f64>,
) -> Result<Account, StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        // color is display-inert post-palette-refactor; default to the section hue.
        let color = if envelope_type.is_investment() { "#b388ff" } else { "#7c6fd8" };
        let account = Account {
            id: Uuid::new_v4().to_string(),
            label,
            initial_balance,
            target,
            color: color.to_string(),
            target_history: HashMap::new(),
            total_deposits,
            envelope_type,
            opening_date,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: Utc::now(),
            abroad: false, for_projects: None,
        };
        data.accounts.push(account.clone());
        Ok(account)
    })
}

#[allow(clippy::too_many_arguments)]
pub fn update_account(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    label: String,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
    initial_balance: f64,
    total_deposits: Option<f64>,
    abroad: Option<bool>,
) -> Result<bool, StorageError> {
    write_with(store, |uow| {
        if !uow.data(profile)?.accounts.iter().any(|a| a.id == account_id) {
            return Ok(false);
        }
        let account = uow.data_mut(profile)?.accounts.iter_mut().find(|a| a.id == account_id).expect("compte vérifié");
        account.label = label;
        account.envelope_type = envelope_type;
        account.opening_date = opening_date;
        account.initial_balance = initial_balance;
        account.total_deposits = total_deposits;
        // Absent (client d'avant) : inchangé.
        if let Some(abroad) = abroad {
            account.abroad = abroad;
        }
        account.needs_typing = false;
        account.modified_at = Utc::now();
        Ok(true)
    })
}

pub fn set_ultimate_target(
    store: &dyn Store,
    profile: &str,
    amount: f64,
    target_date: Option<NaiveDate>,
) -> Result<(), StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.ultimate_target = Some(UltimateTarget { amount, target_date });
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Force-inclure (ou ré-exclure) un mois du calcul de rythme d'un compte.
/// Remplace tout override existant pour la même paire (compte, mois).
pub fn set_pace_override(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    month: &str,
    included: bool,
) -> Result<(), StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.pace_overrides.retain(|o| !(o.account_id == account_id && o.month == month));
        data.pace_overrides.push(PaceOverride { account_id: account_id.to_string(), month: month.to_string(), included, rule: None });
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Règle choisie à la main pour un mois repéré du rythme (chaque mois, chaque
/// année, une fois) ; remplace l'override de la même paire (compte, mois).
/// Seul un choix fait à la main est stocké : la règle devinée se recalcule.
pub fn set_pace_rule(
    store: &dyn Store,
    profile: &str,
    account_id: &str,
    month: &str,
    rule: PaceRule,
) -> Result<(), StorageError> {
    if NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d").is_err() {
        return Err(StorageError::Invalid(format!("Mois invalide : {month}")));
    }
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.pace_overrides.retain(|o| !(o.account_id == account_id && o.month == month));
        data.pace_overrides.push(PaceOverride {
            account_id: account_id.to_string(),
            month: month.to_string(),
            included: rule == PaceRule::Monthly,
            rule: Some(rule),
        });
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Allocation cible d'un profil, remplacée en entier ; une liste vide l'efface.
/// Une part par classe, entre 0 et 100, hors immobilier (on ne vend pas un
/// bien pour rééquilibrer), et un total de 100 %.
pub fn set_allocation_targets(store: &dyn Store, profile: &str, targets: Vec<AllocationTarget>) -> Result<(), StorageError> {
    let mut seen = std::collections::HashSet::new();
    for t in &targets {
        if !t.pct.is_finite() || !(0.0..=100.0).contains(&t.pct) {
            return Err(StorageError::Invalid(format!("Part cible invalide : {}", t.pct)));
        }
        if t.asset_class == AssetClass::RealEstate {
            return Err(StorageError::Invalid("L'immobilier n'a pas de part cible".into()));
        }
        if !seen.insert(t.asset_class) {
            return Err(StorageError::Invalid("Une classe en double dans la cible".into()));
        }
    }
    let total: f64 = targets.iter().map(|t| t.pct).sum();
    if !targets.is_empty() && (total - 100.0).abs() > 0.05 {
        return Err(StorageError::Invalid(format!("La cible doit faire 100 % (ici {total:.1} %)")));
    }
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.allocation_targets = targets.into_iter().filter(|t| t.pct > 0.0).collect();
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Zones géographiques d'un ticker, saisies par l'utilisateur ; une liste vide
/// les efface (le front revient à sa table par défaut). Les parts sont
/// stockées telles quelles (le front les normalise avant d'écrire).
pub fn set_ticker_zones(store: &dyn Store, profile: &str, ticker: &str, zones: Vec<ZoneWeight>) -> Result<(), StorageError> {
    let ticker = ticker.trim();
    if ticker.is_empty() || ticker.len() > 64 {
        return Err(StorageError::Invalid("Ticker vide ou trop long".into()));
    }
    if zones.len() > 16 {
        return Err(StorageError::Invalid("Trop de zones pour un actif".into()));
    }
    for z in &zones {
        if z.zone.trim().is_empty() || z.zone.len() > 64 {
            return Err(StorageError::Invalid("Zone vide ou trop longue".into()));
        }
        if !z.weight.is_finite() || !(0.0..=1.0).contains(&z.weight) {
            return Err(StorageError::Invalid(format!("Part de zone invalide : {}", z.weight)));
        }
    }
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        if zones.is_empty() {
            data.ticker_zones.remove(ticker);
        } else {
            data.ticker_zones.insert(ticker.to_string(), zones.clone());
        }
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Alertes « À surveiller » vues (ou plus vues) par cette personne, en une
/// écriture : retire `remove`, puis ajoute `add` à la date `today` sauf si
/// déjà vue (la première date est gardée). Une clé à la fois ajoutée et
/// retirée reste vue. Rien n'est écrit si rien ne change. Rend les alertes
/// vues après l'écriture.
pub fn mark_insights(
    store: &dyn Store,
    profile: &str,
    add: Vec<String>,
    remove: Vec<String>,
    today: NaiveDate,
) -> Result<BTreeMap<String, String>, StorageError> {
    for keys in [&add, &remove] {
        if keys.len() > 200 {
            return Err(StorageError::Invalid("Trop d'alertes en un appel".into()));
        }
        if keys.iter().any(|k| k.is_empty() || k.len() > 200 || k.chars().any(char::is_control)) {
            return Err(StorageError::Invalid("Clé d'alerte vide, trop longue ou illisible".into()));
        }
    }
    write_with(store, |uow| {
        let mut seen = uow.data(profile)?.seen_insights.clone();
        for key in &remove {
            seen.remove(key);
        }
        for key in add {
            seen.entry(key).or_insert_with(|| today.to_string());
        }
        if seen != uow.data(profile)?.seen_insights {
            let data = uow.data_mut(profile)?;
            data.seen_insights = seen.clone();
            data.modified_at = Utc::now();
        }
        Ok(seen)
    })
}

/// Active/désactive la surcouche d'intérêts composés et fixe le taux annuel.
pub fn set_projection_interest(store: &dyn Store, profile: &str, enabled: bool, rate: f64) -> Result<(), StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.projection_interest_enabled = enabled;
        data.projection_interest_rate = rate;
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Remove the long-term objective entirely (back to "no target set").
pub fn clear_ultimate_target(store: &dyn Store, profile: &str) -> Result<(), StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.ultimate_target = None;
        data.modified_at = Utc::now();
        Ok(())
    })
}

pub fn insert_portfolio_snapshots(
    store: &dyn Store,
    profile: &str,
    snapshots: HashMap<String, f64>,
) -> Result<(), StorageError> {
    // not synced via LWW: snapshots are derived/recomputable from positions+quotes,
    // so they don't stamp modified_at and merge by union (older ∪ newer) instead.
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        for (key, value) in snapshots {
            data.portfolio_snapshots.insert(key, value);
        }
        Ok(())
    })
}

/// Seed an initial shares event for legacy positions (created before
/// shares_history existed). One-shot: no-op once every position has history.
pub fn seed_shares_history(store: &dyn Store, profile: &str) -> Result<bool, StorageError> {
    // not synced via LWW: one-shot migration that backfills missing history; it
    // deliberately does not bump modified_at so it never wins a sync clash.
    write_with(store, |uow| {
        if !uow.data(profile)?.positions.iter().any(|p| p.shares_history.is_empty()) {
            return Ok(false);
        }
        let today = chrono::Local::now().date_naive();
        for pos in &mut uow.data_mut(profile)?.positions {
            if pos.shares_history.is_empty() {
                pos.record_shares_event(today, pos.shares);
            }
        }
        Ok(true)
    })
}

pub fn set_currency(store: &dyn Store, profile: &str, currency: String) -> Result<(), StorageError> {
    write_with(store, |uow| {
        let data = uow.data_mut(profile)?;
        data.currency = currency;
        data.modified_at = Utc::now();
        Ok(())
    })
}

/// Unlocks a badge if not already present. Returns true if newly unlocked.
pub fn unlock_badge(store: &dyn Store, profile: &str, badge_id: String, date: NaiveDate) -> Result<bool, StorageError> {
    // not synced via LWW: badges are a union-merged map (older ∪ newer in
    // merge_app_data), so an unlock never needs to win a per-record clash and
    // doesn't stamp modified_at.
    write_with(store, |uow| {
        if uow.data(profile)?.badges.contains_key(&badge_id) {
            return Ok(false);
        }
        uow.data_mut(profile)?.badges.insert(badge_id, BadgeUnlock { unlocked_at: date });
        Ok(true)
    })
}

// --- Profiles ---

pub fn add_profile(store: &dyn Store, mut profile: Profile) -> Result<(), StorageError> {
    validate_profile_id(&profile.id)?;
    profile.name = clean_profile_name(&profile.name)?;
    write_with(store, |uow| {
        let profiles = uow.profiles_mut()?;
        // Single chokepoint for the HTTP handler: the client generates the id
        // from its own (possibly stale) profile list, so two devices racing to
        // add the same profile could otherwise both push it, producing a
        // duplicate id (React key collision downstream).
        if profiles.iter().any(|p| p.id == profile.id) {
            return Err("Un profil avec cet identifiant existe déjà".into());
        }
        profiles.push(profile);
        Ok(())
    })
}

fn profile_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Profil introuvable : « {id} »"))
}

/// Changes a profile's display name. The id (= folder name, referenced by
/// households and by every client) never changes.
pub fn rename_profile(store: &dyn Store, id: &str, name: &str) -> Result<Profile, StorageError> {
    validate_profile_id(id)?;
    let name = clean_profile_name(name)?;
    write_with(store, |uow| {
        let profile = uow.profiles_mut()?.iter_mut().find(|p| p.id == id).ok_or_else(|| profile_not_found(id))?;
        profile.name = name;
        Ok(profile.clone())
    })
}

/// Années de naissance admises : un adulte né après 1900.
fn valid_birth_year(year: i32) -> bool {
    (1900..=chrono::Local::now().year()).contains(&year)
}

/// Année de naissance d'un profil (None l'efface). Elle ne sert qu'aux règles
/// liées à l'âge : un versement PER après 70 ans n'est plus déductible.
pub fn set_profile_birth_year(store: &dyn Store, id: &str, birth_year: Option<i32>) -> Result<Profile, StorageError> {
    validate_profile_id(id)?;
    if birth_year.is_some_and(|y| !valid_birth_year(y)) {
        return Err(StorageError::Invalid("Année de naissance invalide".into()));
    }
    write_with(store, |uow| {
        let profile = uow.profiles_mut()?.iter_mut().find(|p| p.id == id).ok_or_else(|| profile_not_found(id))?;
        profile.birth_year = birth_year;
        Ok(profile.clone())
    })
}

/// Removes a profile from the instance. Nothing is erased: its folder moves to
/// `_trash/<date>-<id>/` (with a `profile.json` keeping its name and color), so
/// it can be restored by hand. The last profile cannot be deleted.
/// Returns the trash location, relative to the data dir.
///
/// Households that reference the profile are left as they are (a declarant
/// without data counts as zero); the UI warns about it.
pub fn delete_profile(store: &dyn Store, id: &str) -> Result<String, StorageError> {
    validate_profile_id(id)?;
    write_with(store, |uow| {
        let profiles = uow.profiles_mut()?;
        let index = profiles.iter().position(|p| p.id == id).ok_or_else(|| profile_not_found(id))?;
        if profiles.len() == 1 {
            return Err(StorageError::Conflict("Impossible de supprimer le dernier profil".into()));
        }
        let removed = profiles.remove(index);
        // Trash first (a failure leaves everything as it was), then the list.
        Ok(uow.trash_profile(id, Some(removed)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{JsonStore, Store};
    use crate::testutil::TempDir;
    use std::fs;

    /// Un magasin JSON sur un dossier temporaire propre au test (aucune
    /// variable d'environnement : les tests tournent en parallèle).
    fn store(tag: &str) -> (TempDir, JsonStore) {
        let dir = TempDir::new(tag);
        let store = JsonStore::new(dir.path());
        (dir, store)
    }

    #[test]
    fn add_and_update_account_persist_total_deposits() {
        let (_dir, s) = store("ops-total-deposits");
        let a = add_account(&s, "regis", "PER".into(), EnvelopeType::Per, 3750.0, 6000.0, None, Some(3405.0)).unwrap();
        assert_eq!(a.total_deposits, Some(3405.0));

        update_account(&s, "regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, Some(3905.0), None).unwrap();
        let data = s.load_data("regis").unwrap();
        assert_eq!(data.accounts.iter().find(|x| x.id == a.id).unwrap().total_deposits, Some(3905.0));

        update_account(&s, "regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, None, None).unwrap();
        let data = s.load_data("regis").unwrap();
        assert_eq!(data.accounts.iter().find(|x| x.id == a.id).unwrap().total_deposits, None);
    }

    #[test]
    fn delete_entry_reverts_its_total_deposits_increment() {
        // add_entry ajoute un versement positif au « Total versé » ; le supprimer
        // (saisie erronée, ou correction = suppression + nouvelle saisie) doit
        // le retirer, sinon le versé gonfle à chaque correction.
        let (_dir, s) = store("ops-delete-entry-deposits");
        let d = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        let td = |id: &str| s.load_data("regis").unwrap().accounts.iter().find(|x| x.id == id).unwrap().total_deposits;
        let a = add_account(&s, "regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None, Some(1000.0)).unwrap();

        let e = add_entry(&s, "regis", a.id.clone(), d, 500.0, 1500.0, false).unwrap();
        assert_eq!(td(&a.id), Some(1500.0));
        assert!(delete_entry(&s, "regis", &e.id).unwrap());
        assert_eq!(td(&a.id), Some(1000.0));

        // Correction : suppression puis nouvelle saisie → versé inchangé.
        let e = add_entry(&s, "regis", a.id.clone(), d, 300.0, 1300.0, false).unwrap();
        delete_entry(&s, "regis", &e.id).unwrap();
        add_entry(&s, "regis", a.id.clone(), d, 300.0, 1300.0, false).unwrap();
        assert_eq!(td(&a.id), Some(1300.0));

        // Un retrait n'a jamais touché le versé : sa suppression non plus.
        let w = add_entry(&s, "regis", a.id.clone(), d, -200.0, 1100.0, false).unwrap();
        delete_entry(&s, "regis", &w.id).unwrap();
        assert_eq!(td(&a.id), Some(1300.0));

        // Valeur saisie à la main plus basse que le versement : bornée à 0.
        let big = add_entry(&s, "regis", a.id.clone(), d, 5000.0, 6300.0, false).unwrap();
        update_account(&s, "regis", &a.id, "PEA".into(), EnvelopeType::Pea, None, 0.0, Some(100.0), None).unwrap();
        delete_entry(&s, "regis", &big.id).unwrap();
        assert_eq!(td(&a.id), Some(0.0));

        // Sans Total versé saisi, rien n'est inventé.
        let b = add_account(&s, "regis", "CTO".into(), EnvelopeType::Cto, 0.0, 0.0, None, None).unwrap();
        let e = add_entry(&s, "regis", b.id.clone(), d, 400.0, 400.0, false).unwrap();
        delete_entry(&s, "regis", &e.id).unwrap();
        assert_eq!(td(&b.id), None);
    }

    #[test]
    fn entries_and_property_updates_refuse_an_unknown_target() {
        // Une saisie qui vise un compte (ou un bien) absent — id préfixé du
        // foyer « regis:pea », client resté sur un compte supprimé ailleurs —
        // était écrite telle quelle : une entrée orpheline, invisible, jamais
        // nettoyée. Elle est refusée, et rien n'est écrit.
        let (dir, s) = store("ops-orphans");
        let d = NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let a = add_account(&s, "regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None, None).unwrap();
        let p = add_property(&s, "regis", "Maison".into(), 300_000.0, 0.5).unwrap();
        let file = dir.path().join("regis").join("data.json");
        let before = fs::read_to_string(&file).unwrap();

        assert!(matches!(add_entry(&s, "regis", format!("regis:{}", a.id), d, 100.0, 100.0, false), Err(StorageError::Invalid(_))));
        assert!(matches!(add_entry(&s, "regis", "inconnu".into(), d, 100.0, 100.0, false), Err(StorageError::Invalid(_))));
        assert!(matches!(add_property_update(&s, "regis", "inconnu".into(), d, 1.0, Some(0.0)), Err(StorageError::Invalid(_))));
        assert_eq!(fs::read_to_string(&file).unwrap(), before, "rien n'est écrit");

        // Les cibles connues passent toujours.
        add_entry(&s, "regis", a.id.clone(), d, 100.0, 100.0, false).unwrap();
        add_property_update(&s, "regis", p.id.clone(), d, 310_000.0, Some(0.0)).unwrap();
        let data = s.load_data("regis").unwrap();
        assert_eq!((data.entries.len(), data.property_updates.len()), (1, 1));
    }

    #[test]
    fn no_op_writes_rewrite_nothing() {
        // Parité avec l'ancien storage.rs : un id inconnu, un lot sans ligne
        // nouvelle ou un badge déjà obtenu ne réécrivent pas data.json — prouvé
        // en le rendant illisible : une réécriture l'aurait remplacé.
        let (dir, s) = store("ops-no-op");
        let d = NaiveDate::from_ymd_opt(2026, 1, 31).unwrap();
        let a = add_account(&s, "regis", "PEA".into(), EnvelopeType::Pea, 0.0, 0.0, None, None).unwrap();
        add_entry(&s, "regis", a.id.clone(), d, 0.0, 10.0, false).unwrap();
        assert!(unlock_badge(&s, "regis", "b".into(), d).unwrap());
        let file = dir.path().join("regis").join("data.json");
        // Même contenu, plus un saut de ligne final que seule une réécriture effacerait.
        let marked = format!("{}\n", fs::read_to_string(&file).unwrap());
        fs::write(&file, &marked).unwrap();

        assert!(!set_account_target(&s, "regis", "zzz", 1.0).unwrap());
        assert!(!delete_entry(&s, "regis", "zzz").unwrap());
        assert!(!delete_position(&s, "regis", "zzz").unwrap());
        assert!(!update_position(&s, "regis", "zzz", 1.0, 1.0).unwrap());
        assert!(!delete_account(&s, "regis", "zzz").unwrap());
        assert!(!delete_property(&s, "regis", "zzz").unwrap());
        assert!(!set_account_envelope(&s, "regis", "zzz", EnvelopeType::Pea, None).unwrap());
        assert!(!set_position_asset_class(&s, "regis", "zzz", None).unwrap());
        assert!(!set_account_asset_class(&s, "regis", "zzz", None).unwrap());
        assert!(!seed_shares_history(&s, "regis").unwrap());
        assert!(!unlock_badge(&s, "regis", "b".into(), d).unwrap());
        let dup = NewEntry { account_id: a.id.clone(), date: d, contribution: 0.0, balance: 10.0, deductible: false };
        let report = add_entries(&s, "regis", vec![dup]).unwrap();
        assert_eq!((report.added, report.skipped), (0, 1));
        assert!(!remove_share(&s, "zzz").unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), marked, "aucune réécriture");
        assert!(!dir.path().join("shares.json").exists(), "rien d'écrit pour un partage inconnu");
    }

    #[test]
    fn share_target_must_exist() {
        let (_dir, s) = store("ops-share-target");
        let err = add_share(&s, "x".into(), None, ShareTarget::Profile("zzz".into()), ShareKind::Read).unwrap_err();
        assert!(matches!(err, StorageError::NotFound(_)), "{err}");
        let err = add_share(&s, "x".into(), None, ShareTarget::Household("nope".into()), ShareKind::Read).unwrap_err();
        assert!(matches!(err, StorageError::NotFound(_)), "{err}");
        assert!(add_share(&s, "x".into(), None, ShareTarget::Profile("../x".into()), ShareKind::Read).is_err());
        assert!(s.shares().unwrap().tokens.is_empty(), "rien de créé");
    }

    #[test]
    fn shares_persist_add_and_remove() {
        let (_dir, s) = store("ops-shares");
        assert!(s.shares().unwrap().tokens.is_empty());
        add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();

        let created = add_share(&s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
        assert_eq!(created.label, "Marie");
        assert_eq!(created.profile_id.as_deref(), Some("eva"));
        assert!(!created.token.is_empty() && !created.id.is_empty());

        let loaded = s.shares().unwrap();
        assert_eq!(loaded.tokens.len(), 1);
        assert_eq!(
            loaded.find_valid(&created.token, chrono::Utc::now()).map(|s| s.id.clone()),
            Some(created.id.clone())
        );
        assert_eq!(s.find_share(&created.token, chrono::Utc::now()).unwrap().map(|s| s.id), Some(created.id.clone()));

        assert!(remove_share(&s, &created.id).unwrap(), "remove existant → true");
        assert!(s.shares().unwrap().tokens.is_empty());
        assert!(!remove_share(&s, &created.id).unwrap(), "remove inexistant → false");
    }

    #[test]
    fn test_set_projection_interest_persists() {
        let (_dir, s) = store("ops-interest");
        set_projection_interest(&s, "regis", true, 0.05).unwrap();
        let data = s.load_data("regis").unwrap();
        assert!(data.projection_interest_enabled);
        assert!((data.projection_interest_rate - 0.05).abs() < 1e-9);
    }

    #[test]
    fn add_profile_rejects_duplicate_id() {
        // Cross-device race: two clients (Mac + iPhone) each compute the new
        // profile's id from their own local list, so they can generate the
        // same id and both try to push it. The server must be the chokepoint
        // that refuses the second one rather than creating a duplicate entry.
        let (_dir, s) = store("ops-dup-profile");
        let before = s.profiles().unwrap().len();
        add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#f472b6".into(), birth_year: None }).unwrap();
        assert_eq!(s.profiles().unwrap().len(), before + 1);

        let err = add_profile(&s, Profile { id: "eva".into(), name: "Eva bis".into(), color: "#000".into(), birth_year: None })
            .expect_err("duplicate id must be rejected");
        assert_eq!(err.to_string(), "Un profil avec cet identifiant existe déjà");

        let profiles = s.profiles().unwrap();
        assert_eq!(profiles.len(), before + 1, "no second entry must have been created");
        assert_eq!(profiles.iter().filter(|p| p.id == "eva").count(), 1);
    }

    #[test]
    fn add_profile_rejects_unsafe_id() {
        let (_dir, s) = store("ops-unsafe-profile");
        let err = add_profile(&s, Profile { id: "../x".into(), name: "X".into(), color: "#000".into(), birth_year: None })
            .expect_err("id dangereux refusé");
        assert!(matches!(err, StorageError::InvalidProfile(_)));
        assert!(!s.profiles().unwrap().iter().any(|p| p.id == "../x"));
    }

    #[test]
    fn a_failed_write_changes_nothing() {
        // Tout ou rien : une écriture qui échoue après avoir modifié plusieurs
        // agrégats n'en applique aucun.
        let (dir, s) = store("ops-all-or-nothing");
        add_profile(&s, Profile { id: "eva".into(), name: "Eva".into(), color: "#000".into(), birth_year: None }).unwrap();
        let profiles_before = fs::read(dir.path().join("profiles.json")).unwrap();
        let err = write_with(&s, |uow| {
            uow.data_mut("eva")?.currency = "USD".into();
            uow.profiles_mut()?.clear();
            Err::<(), _>(StorageError::Invalid("abandon".into()))
        });
        assert!(err.is_err());
        assert!(!dir.path().join("eva").exists(), "aucune donnée écrite");
        assert_eq!(fs::read(dir.path().join("profiles.json")).unwrap(), profiles_before);
    }

    #[test]
    fn concurrent_writes_on_one_store_lose_nothing() {
        let (_dir, s) = store("ops-concurrent");
        let s = std::sync::Arc::new(s);
        let account = add_account(&*s, "regis", "Livret A".into(), EnvelopeType::LivretA, 0.0, 0.0, None, None).unwrap();
        let handles: Vec<_> = (0..50)
            .map(|i| {
                let (s, account_id) = (s.clone(), account.id.clone());
                std::thread::spawn(move || {
                    let d = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
                    add_entry(&*s, "regis", account_id, d, 0.0, 1000.0 + i as f64, false).unwrap();
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(s.load_data("regis").unwrap().entries.len(), 50);
    }
}
