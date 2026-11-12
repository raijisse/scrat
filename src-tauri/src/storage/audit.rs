//! Données orphelines et identifiants en double d'un `AppData`, communs aux
//! deux backends : l'audit d'avant migration (`migrate`) et la validation
//! d'une restauration (`backup::import_bundle`) disent la même chose, quel
//! que soit le stockage.

use super::model::{AppData, ShareToken};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

/// Une donnée qui vise un compte, un bien ou un profil absent. Refusée par
/// les clés étrangères de SQLite (et invisible en JSON).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Orphan {
    pub profile: String,
    /// `saisie`, `ligne`, `relevé de bien`, `lien de partage`.
    pub kind: String,
    pub id: String,
    pub date: String,
    pub amount: String,
    /// La cible absente (`compte pea`, `bien maison`, `profil zoe`).
    pub missing: String,
    pub detail: String,
}

/// Un identifiant présent plusieurs fois là où il doit être unique.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Duplicate {
    /// Profil, ou `instance` pour les fichiers globaux.
    pub scope: String,
    pub kind: String,
    pub id: String,
    pub count: usize,
}

fn money(v: f64) -> String {
    format!("{v:.2}")
}

/// Ajoute à `out` les identifiants vus plusieurs fois parmi `ids`.
pub fn duplicates<'a>(scope: &str, kind: &str, ids: impl Iterator<Item = &'a str>, out: &mut Vec<Duplicate>) {
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for id in ids {
        *counts.entry(id).or_default() += 1;
    }
    for (id, count) in counts.into_iter().filter(|(_, n)| *n > 1) {
        out.push(Duplicate { scope: scope.into(), kind: kind.into(), id: id.into(), count });
    }
}

/// Identifiants en double des données d'un profil (clés primaires en SQLite).
pub fn data_duplicates(profile: &str, d: &AppData) -> Vec<Duplicate> {
    let mut out = Vec::new();
    duplicates(profile, "compte", d.accounts.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "saisie", d.entries.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "ligne", d.positions.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "bien", d.properties.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "relevé de bien", d.property_updates.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "opération", d.operations.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "prêt", d.loans.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "correction de prêt", d.loan_adjustments.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "assurance de prêt", d.loan_insurance_periods.iter().map(|x| x.id.as_str()), &mut out);
    duplicates(profile, "versement programmé", d.plans.iter().map(|x| x.id.as_str()), &mut out);
    let keys: Vec<String> = d.plan_occurrences.iter().map(|o| occurrence_key(&o.plan_id, o.date)).collect();
    duplicates(profile, "échéance", keys.iter().map(String::as_str), &mut out);
    out
}

/// Tableau lisible des doublons, une ligne par identifiant.
pub fn render_duplicates(found: &[Duplicate]) -> String {
    found.iter().map(|d| format!("  {} | {} | {} | {} fois\n", d.scope, d.kind, d.id, d.count)).collect()
}

/// Clé d'une échéance enregistrée (une par plan et par jour).
fn occurrence_key(plan_id: &str, date: chrono::NaiveDate) -> String {
    format!("{plan_id}@{date}")
}

/// Saisies, lignes, relevés, prêts et versements programmés orphelins d'un
/// profil. Un prêt sans bien (`property_id` absent) n'est pas orphelin ; les
/// corrections et assurances d'un prêt orphelin le sont aussi, comme les
/// échéances d'un versement programmé orphelin.
pub fn data_orphans(profile: &str, d: &AppData) -> Vec<Orphan> {
    let accounts: HashSet<&str> = d.accounts.iter().map(|a| a.id.as_str()).collect();
    let properties: HashSet<&str> = d.properties.iter().map(|p| p.id.as_str()).collect();
    let mut out = Vec::new();
    for e in d.entries.iter().filter(|e| !accounts.contains(e.account_id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "saisie".into(),
            id: e.id.clone(),
            date: e.date.to_string(),
            amount: format!("solde {} (versement {})", money(e.balance), money(e.contribution)),
            missing: format!("compte {}", e.account_id),
            detail: if e.deductible { "déductible".into() } else { String::new() },
        });
    }
    for p in d.positions.iter().filter(|p| !accounts.contains(p.account_id.as_str())) {
        let first = p.shares_history.iter().map(|s| s.date).min();
        out.push(Orphan {
            profile: profile.into(),
            kind: "ligne".into(),
            id: p.id.clone(),
            date: first.map(|d| d.to_string()).unwrap_or_else(|| "—".into()),
            amount: format!("{} parts × PRU {} = {}", p.shares, money(p.avg_cost), money(p.shares * p.avg_cost)),
            missing: format!("compte {}", p.account_id),
            detail: format!("{} ({})", p.ticker, p.label),
        });
    }
    for u in d.property_updates.iter().filter(|u| !properties.contains(u.property_id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "relevé de bien".into(),
            id: u.id.clone(),
            date: u.date.to_string(),
            amount: match u.crd {
                Some(crd) => format!("valeur {} (CRD {})", money(u.estimated_value), money(crd)),
                None => format!("valeur {}", money(u.estimated_value)),
            },
            missing: format!("bien {}", u.property_id),
            detail: String::new(),
        });
    }
    let kept = kept_loans(d);
    for l in d.loans.iter().filter(|l| !kept.contains(l.id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "prêt".into(),
            id: l.id.clone(),
            date: l.start_date.to_string(),
            amount: format!("emprunté {}", money(l.principal)),
            missing: format!("bien {}", l.property_id.as_deref().unwrap_or_default()),
            detail: l.label.clone(),
        });
    }
    let loans: HashSet<&str> = d.loans.iter().map(|l| l.id.as_str()).collect();
    for a in d.loan_adjustments.iter().filter(|a| !kept.contains(a.loan_id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "correction de prêt".into(),
            id: a.id.clone(),
            date: a.date.to_string(),
            amount: format!("restant dû {}", money(a.outstanding)),
            missing: if loans.contains(a.loan_id.as_str()) { format!("bien du prêt {}", a.loan_id) } else { format!("prêt {}", a.loan_id) },
            detail: String::new(),
        });
    }
    for p in d.loan_insurance_periods.iter().filter(|p| !kept.contains(p.loan_id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "assurance de prêt".into(),
            id: p.id.clone(),
            date: p.start_date.to_string(),
            amount: match (p.monthly, p.annual_rate) {
                (Some(m), _) => format!("{} par mois", money(m)),
                (_, Some(r)) => format!("taux {r}"),
                _ => "—".into(),
            },
            missing: if loans.contains(p.loan_id.as_str()) { format!("bien du prêt {}", p.loan_id) } else { format!("prêt {}", p.loan_id) },
            detail: p.label.clone(),
        });
    }
    for p in &d.plans {
        let Some((what, id)) = plan_target_missing(d, p) else { continue };
        out.push(Orphan {
            profile: profile.into(),
            kind: "versement programmé".into(),
            id: p.id.clone(),
            date: p.start_date.to_string(),
            amount: money(p.amount),
            missing: format!("{what} {id}"),
            detail: p.label.clone(),
        });
    }
    let kept = kept_plans(d);
    for o in d.plan_occurrences.iter().filter(|o| !kept.contains(o.plan_id.as_str())) {
        out.push(Orphan {
            profile: profile.into(),
            kind: "échéance".into(),
            id: occurrence_key(&o.plan_id, o.date),
            date: o.date.to_string(),
            amount: "—".into(),
            missing: match d.plans.iter().find(|p| p.id == o.plan_id).and_then(|p| plan_target_missing(d, p)) {
                Some((what, _)) => format!("{what} du versement programmé {}", o.plan_id),
                None => format!("versement programmé {}", o.plan_id),
            },
            detail: o.operation_id.clone().unwrap_or_default(),
        });
    }
    out
}

/// Ce qui manque à un versement programmé : son compte, ou la ligne qu'il
/// achète (un plan sans elle ne propose plus rien et compte encore dans les
/// projections).
fn plan_target_missing<'a>(d: &AppData, p: &'a crate::plans::RecurringPlan) -> Option<(&'static str, &'a str)> {
    if !d.accounts.iter().any(|a| a.id == p.account_id) {
        return Some(("compte", &p.account_id));
    }
    let line = p.position_id.as_deref()?;
    let found = d.positions.iter().any(|l| l.id == line && l.account_id == p.account_id);
    (!found).then_some(("ligne", line))
}

/// Versements programmés dont le compte (et la ligne achetée) existe.
fn kept_plans(d: &AppData) -> HashSet<&str> {
    d.plans.iter().filter(|p| plan_target_missing(d, p).is_none()).map(|p| p.id.as_str()).collect()
}

/// Prêts dont le bien existe (ou sans bien).
fn kept_loans(d: &AppData) -> HashSet<&str> {
    let properties: HashSet<&str> = d.properties.iter().map(|p| p.id.as_str()).collect();
    d.loans
        .iter()
        .filter(|l| l.property_id.as_deref().is_none_or(|p| properties.contains(p)))
        .map(|l| l.id.as_str())
        .collect()
}

/// Retire des données d'un profil ses saisies, lignes, relevés, prêts et
/// versements programmés orphelins.
pub fn drop_data_orphans(d: &mut AppData) {
    let accounts: HashSet<String> = d.accounts.iter().map(|a| a.id.clone()).collect();
    let properties: HashSet<String> = d.properties.iter().map(|p| p.id.clone()).collect();
    d.entries.retain(|e| accounts.contains(&e.account_id));
    d.positions.retain(|p| accounts.contains(&p.account_id));
    d.property_updates.retain(|u| properties.contains(&u.property_id));
    let kept: HashSet<String> = kept_loans(d).into_iter().map(String::from).collect();
    d.loans.retain(|l| kept.contains(&l.id));
    d.loan_adjustments.retain(|a| kept.contains(&a.loan_id));
    d.loan_insurance_periods.retain(|p| kept.contains(&p.loan_id));
    let kept: HashSet<String> = kept_plans(d).into_iter().map(String::from).collect();
    d.plans.retain(|p| kept.contains(&p.id));
    d.plan_occurrences.retain(|o| kept.contains(&o.plan_id));
}

/// Un lien de partage qui vise un profil absent.
pub fn share_orphan(s: &ShareToken) -> Orphan {
    let profile = s.profile_id.clone().unwrap_or_default();
    Orphan {
        missing: format!("profil {profile}"),
        profile,
        kind: "lien de partage".into(),
        id: s.id.clone(),
        date: s.created_at.date_naive().to_string(),
        amount: "—".into(),
        detail: s.label.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::rich_data;

    #[test]
    fn plans_of_a_missing_account_and_their_occurrences_are_orphans_and_dropped() {
        let mut d = rich_data();
        assert!(data_orphans("eva", &d).is_empty() && data_duplicates("eva", &d).is_empty());
        // Le compte du plan en pause disparaît ; une échéance vise un plan inconnu.
        d.accounts.retain(|a| a.id != "0-per");
        d.entries.retain(|e| e.account_id != "0-per");
        let mut lost = d.plan_occurrences[0].clone();
        lost.plan_id = "inconnu".into();
        d.plan_occurrences.push(lost);
        let found: Vec<(String, String, String)> =
            data_orphans("eva", &d).into_iter().map(|o| (o.kind, o.id, o.missing)).collect();
        assert_eq!(
            found,
            [
                ("versement programmé".into(), "a-versement".into(), "compte 0-per".into()),
                ("échéance".into(), "a-versement@2025-02-28".into(), "compte du versement programmé a-versement".into()),
                ("échéance".into(), "inconnu@2026-03-31".into(), "versement programmé inconnu".into()),
            ]
        );
        drop_data_orphans(&mut d);
        assert!(data_orphans("eva", &d).is_empty());
        assert_eq!(d.plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["dca"]);
        assert_eq!(d.plan_occurrences.len(), 2, "celles du plan gardé restent");
    }

    #[test]
    fn a_plan_id_or_a_due_date_recorded_twice_is_a_duplicate() {
        let mut d = rich_data();
        d.plans.push(d.plans[0].clone());
        d.plan_occurrences.push(d.plan_occurrences[1].clone());
        let found: Vec<(String, String, usize)> =
            data_duplicates("eva", &d).into_iter().map(|x| (x.kind, x.id, x.count)).collect();
        assert_eq!(
            found,
            [("versement programmé".into(), "dca".into(), 2), ("échéance".into(), "dca@2026-02-28".into(), 2)]
        );
    }
}
