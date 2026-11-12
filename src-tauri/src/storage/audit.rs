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
    out
}

/// Tableau lisible des doublons, une ligne par identifiant.
pub fn render_duplicates(found: &[Duplicate]) -> String {
    found.iter().map(|d| format!("  {} | {} | {} | {} fois\n", d.scope, d.kind, d.id, d.count)).collect()
}

/// Saisies, lignes et relevés orphelins d'un profil.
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
            amount: format!("valeur {} (CRD {})", money(u.estimated_value), money(u.crd)),
            missing: format!("bien {}", u.property_id),
            detail: String::new(),
        });
    }
    out
}

/// Retire des données d'un profil ses saisies, lignes et relevés orphelins.
pub fn drop_data_orphans(d: &mut AppData) {
    let accounts: HashSet<String> = d.accounts.iter().map(|a| a.id.clone()).collect();
    let properties: HashSet<String> = d.properties.iter().map(|p| p.id.clone()).collect();
    d.entries.retain(|e| accounts.contains(&e.account_id));
    d.positions.retain(|p| accounts.contains(&p.account_id));
    d.property_updates.retain(|u| properties.contains(&u.property_id));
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
