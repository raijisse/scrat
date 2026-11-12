//! CRD et valeur nette d'un bien à une date : seul point d'accès côté serveur
//! (net_worth, history, tableau de bord). Un bien qui a des prêts prend le CRD
//! de leurs échéanciers, partout et à toute date ; les CRD saisis sur les
//! relevés restent stockés tels quels (supprimer les prêts les rend). Sans
//! prêt, le CRD d'un relevé est celui saisi, ou à défaut le dernier saisi
//! avant lui. Montants du bien entier : la quote-part s'applique après.
//! Plan : docs/superpowers/plans/2026-11-12-sqlite-operations-pret.md §5, §10 (13).

use crate::loans::{self, Loan};
use crate::storage::{AppData, Property, PropertyUpdate};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

/// D'où vient un CRD : l'échéancier des prêts du bien, ou les relevés.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrdSource {
    Pret,
    #[default]
    Releve,
}

fn round_cents(x: f64) -> f64 {
    (x * 100.0).round() / 100.0 + 0.0
}

pub fn property_loans<'a>(data: &'a AppData, property_id: &'a str) -> impl Iterator<Item = &'a Loan> + 'a {
    data.loans.iter().filter(move |l| l.property_id.as_deref() == Some(property_id))
}

pub fn has_loans(data: &AppData, property_id: &str) -> bool {
    property_loans(data, property_id).next().is_some()
}

/// Somme des CRD effectifs (échéancier corrigé) des prêts du bien à `date`.
pub fn loans_crd_at(data: &AppData, property_id: &str, date: NaiveDate) -> f64 {
    round_cents(property_loans(data, property_id).map(|l| loans::crd_at(l, &data.loan_adjustments, date)).sum())
}

/// CRD saisi du relevé `index` (rang dans `data.property_updates`) : le sien,
/// sinon celui du dernier relevé du bien qui en a un, avant lui (date, puis
/// ordre de saisie), sinon 0.
fn statement_crd(data: &AppData, index: usize) -> f64 {
    let u = &data.property_updates[index];
    if let Some(crd) = u.crd {
        return crd;
    }
    data.property_updates
        .iter()
        .enumerate()
        .filter(|(i, v)| v.property_id == u.property_id && (v.date, *i) < (u.date, index))
        .filter_map(|(i, v)| v.crd.map(|crd| ((v.date, i), crd)))
        .max_by_key(|(key, _)| *key)
        .map_or(0.0, |(_, crd)| crd)
}

/// Dernier CRD saisi connu à `date` (relevés datés au plus tard ce jour), 0 sans relevé.
pub fn known_crd(data: &AppData, property_id: &str, date: NaiveDate) -> f64 {
    data.property_updates
        .iter()
        .enumerate()
        .filter(|(_, u)| u.property_id == property_id && u.date <= date)
        .max_by_key(|(i, u)| (u.date, *i))
        .map_or(0.0, |(i, _)| statement_crd(data, i))
}

/// Le CRD à enregistrer avec un nouveau relevé : aucun si le bien a un prêt
/// (l'échéancier fait foi), sinon celui saisi, ou à défaut le dernier connu.
pub fn crd_to_store(data: &AppData, property_id: &str, date: NaiveDate, typed: Option<f64>) -> Option<f64> {
    if has_loans(data, property_id) {
        return None;
    }
    Some(typed.unwrap_or_else(|| known_crd(data, property_id, date)))
}

/// CRD effectif du relevé `index`, à sa date.
pub fn crd_of_statement(data: &AppData, index: usize) -> (f64, CrdSource) {
    let u = &data.property_updates[index];
    if has_loans(data, &u.property_id) {
        (loans_crd_at(data, &u.property_id, u.date), CrdSource::Pret)
    } else {
        (statement_crd(data, index), CrdSource::Releve)
    }
}

/// Le relevé le plus récent du bien (même jour : le dernier saisi), par rang.
fn last_statement(data: &AppData, property_id: &str) -> Option<usize> {
    data.property_updates
        .iter()
        .enumerate()
        .filter(|(_, u)| u.property_id == property_id)
        .max_by_key(|(i, u)| (u.date, *i))
        .map(|(i, _)| i)
}

/// Valeur estimée (dernier relevé, sinon prix d'achat) et CRD du bien entier
/// au jour `today`.
pub fn current(data: &AppData, property: &Property, today: NaiveDate) -> (f64, f64, CrdSource) {
    let last = last_statement(data, &property.id);
    let value = last.map_or(property.purchase_price, |i| data.property_updates[i].estimated_value);
    if has_loans(data, &property.id) {
        (value, loans_crd_at(data, &property.id, today), CrdSource::Pret)
    } else {
        (value, last.map_or(0.0, |i| statement_crd(data, i)), CrdSource::Releve)
    }
}

/// Relevé tel que le tableau de bord l'envoie : CRD effectif à sa date et sa source.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PropertyUpdateView {
    pub id: String,
    pub property_id: String,
    pub date: NaiveDate,
    pub estimated_value: f64,
    pub crd: f64,
    pub crd_source: CrdSource,
    pub modified_at: chrono::DateTime<chrono::Utc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
}

pub fn statement_views(data: &AppData) -> Vec<PropertyUpdateView> {
    data.property_updates
        .iter()
        .enumerate()
        .map(|(i, u): (usize, &PropertyUpdate)| {
            let (crd, crd_source) = crd_of_statement(data, i);
            PropertyUpdateView {
                id: u.id.clone(),
                property_id: u.property_id.clone(),
                date: u.date,
                estimated_value: u.estimated_value,
                crd,
                crd_source,
                modified_at: u.modified_at,
                operation_id: u.operation_id.clone(),
            }
        })
        .collect()
}

/// Points de la courbe de valeur nette d'un bien à crédit, quote-part
/// appliquée : relevés de valeur, déblocages, échéances, corrections, et
/// `today` (jusqu'à `today` seulement). Valeur interpolée entre relevés (à
/// plat hors de leur plage, prix d'achat sans relevé), CRD des échéanciers,
/// tenu d'un point au suivant (cf. `hold_crd`).
pub fn equity_points_with_loans(data: &AppData, property: &Property, today: NaiveDate) -> Vec<(NaiveDate, f64)> {
    let statements: Vec<(NaiveDate, f64)> = data
        .property_updates
        .iter()
        .filter(|u| u.property_id == property.id)
        .map(|u| (u.date, u.estimated_value))
        .collect();
    let value = crate::history::DatedSeries::from_points(statements.clone());
    let mut dates: Vec<NaiveDate> = statements.iter().map(|(d, _)| *d).collect();
    for loan in property_loans(data, &property.id) {
        dates.push(loan.start_date);
        dates.extend(loans::schedule(loan, &[]).iter().map(|row| row.date).take_while(|d| *d <= today));
        dates.extend(data.loan_adjustments.iter().filter(|a| a.loan_id == loan.id).map(|a| a.date));
    }
    dates.push(today);
    dates.retain(|d| *d <= today || statements.iter().any(|(s, _)| s == d));
    dates.sort();
    dates.dedup();
    let points: Vec<(NaiveDate, f64, f64)> = dates
        .into_iter()
        .map(|d| (d, value.value_at(d).unwrap_or(property.purchase_price), loans_crd_at(data, &property.id, d)))
        .collect();
    hold_crd(&points, property.share)
}

/// Valeur nette d'un bien, quote-part appliquée, sur des points (date,
/// valeur, CRD) triés et de dates distinctes. La série du patrimoine est
/// linéaire entre deux points ; la valeur l'est aussi, pas le CRD : il ne
/// baisse qu'aux échéances (incident du 12/11/2026 : réparti au prorata des
/// jours, il inventait un remboursement). D'où un point la veille de chaque
/// point, valeur interpolée et CRD du précédent : jour par jour, la série
/// donne la valeur interpolée moins le CRD tenu.
pub fn hold_crd(points: &[(NaiveDate, f64, f64)], share: f64) -> Vec<(NaiveDate, f64)> {
    let mut out = Vec::with_capacity(points.len() * 2);
    for (i, &(date, value, crd)) in points.iter().enumerate() {
        if let Some(&(prev, prev_value, prev_crd)) = i.checked_sub(1).map(|j| &points[j]) {
            let gap = (date - prev).num_days();
            if gap > 1 {
                let eve_value = prev_value + (value - prev_value) * (gap - 1) as f64 / gap as f64;
                out.push((date - chrono::Duration::days(1), (eve_value - prev_crd) * share));
            }
        }
        out.push((date, (value - crd) * share));
    }
    out
}
