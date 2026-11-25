//! Propriétaires d'un bien. Un bien commun n'existe que par ses copies : une
//! par profil propriétaire, chacune avec sa quote-part, ses relevés et ses
//! prêts (même id de prêt partout, cf. `loan_ops`), reliées seulement par le
//! même libellé normalisé (`property_key`, la règle de
//! src/utils/mergeProfiles.ts). Ces écritures gardent le lien : un renommage
//! renomme chaque copie ; un propriétaire ajouté reçoit une copie complète ;
//! un retiré perd la sienne. Chaque geste = une écriture, tous profils compris.

use super::model::{validate_profile_id, AppData, Effect, OpKind, Operation, Property, PropertyUpdate, PropertyUsage, StorageError};
use super::ops::drop_property;
use super::store::{write_with, Store, Uow};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

/// Un propriétaire et sa quote-part (fraction : 0,55 = 55 %).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PropertyOwner {
    pub profile_id: String,
    pub share: f64,
}

/// `POST /api/property/{profile}` (avec `owners`), et le cœur du PUT.
#[derive(Debug, Clone, Deserialize)]
pub struct PropertyFields {
    pub label: String,
    pub purchase_price: f64,
    pub owners: Vec<PropertyOwner>,
    /// Date d'achat et usage, communs à toutes les copies. Absent : inchangé
    /// (un client d'avant ne les efface pas) ; `null` : effacé.
    #[serde(default, deserialize_with = "present")]
    pub purchase_date: Option<Option<NaiveDate>>,
    #[serde(default, deserialize_with = "present")]
    pub usage: Option<Option<PropertyUsage>>,
}

/// Champ présent (même `null`) → `Some` ; absent → `None` (via `default`).
fn present<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

/// Date d'achat et usage envoyés : posés sur la copie.
fn set_facts(p: &mut Property, fields: &PropertyFields) {
    if let Some(date) = fields.purchase_date {
        p.purchase_date = date;
    }
    if let Some(usage) = fields.usage {
        p.usage = usage;
    }
}

/// Une copie : le bien `property_id` du profil `profile_id`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CopyRef {
    pub profile_id: String,
    pub property_id: String,
}

/// Ce que la fiche a lu (`GET`) : ses copies et leur `modified_at` le plus
/// récent. Un `PUT` dont les copies ont changé depuis est refusé (409) : il
/// retirerait un propriétaire jamais montré ou déferait un renommage.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Seen {
    pub copies: Vec<CopyRef>,
    pub modified_at: DateTime<Utc>,
}

/// `PUT /api/property/{profile}/{id}`. `detach` : « ce n'est pas le même
/// bien » — seule la copie du profil est renommée, aucune autre n'est retirée.
#[derive(Debug, Clone, Deserialize)]
pub struct PropertyEdit {
    #[serde(flatten)]
    pub fields: PropertyFields,
    pub seen: Seen,
    #[serde(default)]
    pub detach: bool,
}

/// La copie d'un propriétaire, et ce que la retirer emporterait.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OwnerCopy {
    pub profile_id: String,
    pub property_id: String,
    pub share: f64,
    pub statements: usize,
    pub loans: usize,
}

/// `GET /api/property/{profile}/{id}` : la copie du profil (libellé, prix),
/// les copies du bien (le profil d'abord), les profils qui peuvent en être
/// propriétaires, et le `modified_at` le plus récent des copies.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PropertyOwners {
    pub label: String,
    pub purchase_price: f64,
    pub purchase_date: Option<NaiveDate>,
    pub usage: Option<PropertyUsage>,
    pub owners: Vec<OwnerCopy>,
    pub members: Vec<String>,
    pub modified_at: DateTime<Utc>,
}

impl PropertyOwners {
    /// Ce qu'un `PUT` fait depuis cette lecture renvoie.
    pub fn seen(&self) -> Seen {
        let copies = self.owners.iter().map(|o| CopyRef { profile_id: o.profile_id.clone(), property_id: o.property_id.clone() }).collect();
        Seen { copies, modified_at: self.modified_at }
    }
}

const STALE: &str = "Le bien a changé, rouvre la fiche.";

/// Clé de rapprochement des copies : `normalizeLabel` du front, pas à pas —
/// espaces autour retirés (ceux de `String.prototype.trim`), NFD, marques
/// combinantes U+0300–U+036F retirées, puis minuscules.
pub fn property_key(label: &str) -> String {
    let trimmed = label.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'));
    trimmed.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect::<String>().to_lowercase()
}

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn property_not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Bien introuvable : « {id} »"))
}

/// « 55 % », « 33,3 % ».
fn pct(x: f64) -> String {
    let v = (x * 1000.0).round() / 10.0;
    if v.fract() == 0.0 {
        format!("{v:.0}\u{a0}%")
    } else {
        format!("{v:.1}\u{a0}%").replace('.', ",")
    }
}

/// Le profil et ses co-déclarants (foyers dont il fait partie), profils existants seulement.
fn household_members(uow: &mut Uow<'_>, profile: &str) -> Result<Vec<String>, StorageError> {
    let candidates: Vec<String> = uow
        .households()?
        .households
        .iter()
        .filter(|h| h.declarants.iter().any(|d| d.profile_id == profile))
        .flat_map(|h| h.declarants.iter().map(|d| d.profile_id.clone()))
        .collect();
    let mut out = vec![profile.to_string()];
    for id in candidates {
        if !out.contains(&id) && uow.profile_exists(&id)? {
            out.push(id);
        }
    }
    Ok(out)
}

fn name_of(uow: &mut Uow<'_>, profile: &str) -> Result<String, StorageError> {
    Ok(uow.profiles()?.iter().find(|p| p.id == profile).map_or_else(|| profile.to_string(), |p| p.name.clone()))
}

/// La copie du bien chez `m` : celle de libellé normalisé `key`. 409 s'il en
/// a deux : n'en traiter qu'une laisserait l'autre hors du groupe.
fn copy_of(uow: &mut Uow<'_>, m: &str, key: &str) -> Result<Option<Property>, StorageError> {
    let mut found: Vec<Property> = uow.data(m)?.properties.iter().filter(|p| property_key(&p.label) == key).cloned().collect();
    if found.len() > 1 {
        let name = name_of(uow, m)?;
        return Err(StorageError::Conflict(format!("{name} a deux biens « {} ».", found[0].label.trim())));
    }
    Ok(found.pop())
}

/// Les champs validés : libellé nettoyé, propriétaires du foyer, parts dans
/// (0, 1] et au plus 100 % à eux tous (le reste peut être hors foyer).
fn checked(uow: &mut Uow<'_>, fields: &PropertyFields, members: &[String]) -> Result<(String, Vec<PropertyOwner>), StorageError> {
    let label = fields.label.trim();
    if label.is_empty() {
        return Err(invalid("Donne un nom au bien."));
    }
    if !fields.purchase_price.is_finite() || fields.purchase_price <= 0.0 {
        return Err(invalid("Indique un prix d'achat positif."));
    }
    if fields.owners.is_empty() {
        return Err(invalid("Indique au moins un propriétaire."));
    }
    for (i, o) in fields.owners.iter().enumerate() {
        validate_profile_id(&o.profile_id)?;
        let name = name_of(uow, &o.profile_id)?;
        if fields.owners[..i].iter().any(|x| x.profile_id == o.profile_id) {
            return Err(invalid(format!("{name} est indiqué deux fois.")));
        }
        if !members.contains(&o.profile_id) {
            return Err(invalid(format!("{name} n'est pas dans ton foyer.")));
        }
        if !o.share.is_finite() || o.share <= 0.0 || o.share > 1.0 {
            return Err(invalid(format!("Part de {name} : entre 0 et 100\u{a0}%.")));
        }
    }
    let total: f64 = fields.owners.iter().map(|o| o.share).sum();
    if total > 1.0 + 1e-9 {
        return Err(invalid(format!("Total des parts : {}, au plus 100\u{a0}%.", pct(total))));
    }
    Ok((label.to_string(), fields.owners.clone()))
}

/// 409 si un profil de `profiles` a déjà un autre bien de libellé `key`
/// (`except` : sa copie de ce bien, qui ne compte pas).
fn check_free(uow: &mut Uow<'_>, profiles: &[String], key: &str, except: impl Fn(&str) -> Option<String>) -> Result<(), StorageError> {
    for m in profiles {
        let mine = except(m);
        let taken = uow
            .data(m)?
            .properties
            .iter()
            .find(|p| property_key(&p.label) == key && Some(&p.id) != mine.as_ref())
            .map(|p| p.label.clone());
        if let Some(label) = taken {
            let name = name_of(uow, m)?;
            return Err(StorageError::Conflict(format!("{name} a déjà un bien « {label} ».")));
        }
    }
    Ok(())
}

/// Les copies du bien `id` du profil : la sienne d'abord, puis celles des
/// co-déclarants (même libellé normalisé).
fn copies(uow: &mut Uow<'_>, profile: &str, id: &str, members: &[String]) -> Result<Vec<(String, Property)>, StorageError> {
    let own = uow.data(profile)?.properties.iter().find(|p| p.id == id).cloned().ok_or_else(|| property_not_found(id))?;
    let key = property_key(&own.label);
    copy_of(uow, profile, &key)?;
    let mut out = vec![(profile.to_string(), own)];
    for m in members.iter().filter(|m| *m != profile) {
        if let Some(p) = copy_of(uow, m, &key)? {
            out.push((m.clone(), p));
        }
    }
    Ok(out)
}

fn latest(copies: &[(String, Property)]) -> DateTime<Utc> {
    copies.iter().map(|(_, c)| c.modified_at).max().expect("au moins la copie du profil")
}

/// 409 si les copies ne sont plus celles que la fiche a lues.
fn check_seen(copies: &[(String, Property)], seen: &Seen) -> Result<(), StorageError> {
    let mut now: Vec<(&str, &str)> = copies.iter().map(|(p, c)| (p.as_str(), c.id.as_str())).collect();
    let mut then: Vec<(&str, &str)> = seen.copies.iter().map(|c| (c.profile_id.as_str(), c.property_id.as_str())).collect();
    now.sort_unstable();
    then.sort_unstable();
    if now != then || latest(copies) != seen.modified_at {
        return Err(StorageError::Conflict(STALE.into()));
    }
    Ok(())
}

/// `GET /api/property/{profile}/{id}`.
pub fn property_owners(store: &dyn Store, profile: &str, id: &str) -> Result<PropertyOwners, StorageError> {
    validate_profile_id(profile)?;
    // Lecture seule : l'unité de travail n'est jamais appliquée.
    let mut uow = Uow::new(store);
    let members = household_members(&mut uow, profile)?;
    let copies = copies(&mut uow, profile, id, &members)?;
    let mut owners = Vec::new();
    for (p, copy) in &copies {
        let data = uow.data(p)?;
        owners.push(OwnerCopy {
            statements: data.property_updates.iter().filter(|u| u.property_id == copy.id).count(),
            loans: data.loans.iter().filter(|l| l.property_id.as_deref() == Some(copy.id.as_str())).count(),
            profile_id: p.clone(),
            property_id: copy.id.clone(),
            share: copy.share,
        });
    }
    let own = &copies[0].1;
    Ok(PropertyOwners {
        label: own.label.clone(),
        purchase_price: own.purchase_price,
        purchase_date: own.purchase_date,
        usage: own.usage,
        owners,
        members,
        modified_at: latest(&copies),
    })
}

/// Crée le bien chez chaque propriétaire (le profil en fait partie), une copie
/// chacun. Des membres du foyer l'ont déjà saisi (même libellé normalisé) et
/// sont tous listés : le bien est rejoint, pas recréé — leurs copies prennent
/// leur part, chaque autre propriétaire reçoit une copie complète (relevés et
/// prêts). Rend la copie du profil.
pub fn create_property(store: &dyn Store, profile: &str, fields: PropertyFields) -> Result<Property, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let members = household_members(uow, profile)?;
        let (label, owners) = checked(uow, &fields, &members)?;
        if !owners.iter().any(|o| o.profile_id == profile) {
            return Err(invalid("Tu dois faire partie des propriétaires."));
        }
        let key = property_key(&label);
        check_free(uow, &[profile.to_string()], &key, |_| None)?;
        let mut existing = Vec::new();
        for m in members.iter().filter(|m| *m != profile) {
            if let Some(p) = copy_of(uow, m, &key)? {
                existing.push((m.clone(), p));
            }
        }
        // Relier sans la part de ce membre compterait le bien au-delà de ce qu'il dit.
        if let Some((m, p)) = existing.iter().find(|(m, _)| !owners.iter().any(|o| &o.profile_id == m)) {
            let name = name_of(uow, m)?;
            return Err(StorageError::Conflict(format!("{name} a déjà « {} » : indique aussi sa part.", p.label.trim())));
        }
        let mut now = Utc::now();
        if !existing.is_empty() {
            now = now.max(latest(&existing) + chrono::Duration::microseconds(1));
        }
        let template = match existing.first() {
            Some((m, p)) => template_of(m, uow.data(m)?, &p.id),
            None => Template::default(),
        };
        let fresh = Change { label: Some(&label), price: Some(fields.purchase_price) };
        let keep = Change { label: None, price: None };
        let mut created = None;
        for o in &owners {
            match existing.iter().find(|(m, _)| *m == o.profile_id) {
                Some((_, copy)) => {
                    let slot = uow.data_mut(&o.profile_id)?.properties.iter_mut().find(|p| p.id == copy.id).expect("copie trouvée");
                    stamp(slot, &keep, o.share, now);
                    set_facts(slot, &fields);
                }
                None => {
                    let mut property = Property { id: Uuid::new_v4().to_string(), label: String::new(), purchase_price: 0.0, share: 0.0, modified_at: now, purchase_date: None, usage: None };
                    stamp(&mut property, &fresh, o.share, now);
                    set_facts(&mut property, &fields);
                    add_copy(uow, &o.profile_id, property.clone(), &template)?;
                    if o.profile_id == profile {
                        created = Some(property);
                    }
                }
            }
        }
        Ok(created.expect("le profil est propriétaire, sans copie"))
    })
}

/// Ancien corps de `POST /api/property/{profile}` (app Mac installée) : la
/// copie du profil seule, à sa quote-part, reliée par son libellé. 409 si le
/// profil a déjà ce libellé normalisé ou si le bien dépasserait 100 % dans le foyer.
pub fn add_own_copy(store: &dyn Store, profile: &str, label: String, purchase_price: f64, share: f64) -> Result<Property, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let members = household_members(uow, profile)?;
        let key = property_key(&label);
        check_free(uow, &[profile.to_string()], &key, |_| None)?;
        let mut total = share;
        for m in members.iter().filter(|m| *m != profile) {
            if let Some(p) = copy_of(uow, m, &key)? {
                total += p.share;
            }
        }
        if total > 1.0 + 1e-9 {
            return Err(StorageError::Conflict(format!("Total des parts : {}, au plus 100\u{a0}%.", pct(total))));
        }
        let property = Property { id: Uuid::new_v4().to_string(), label, purchase_price, share, modified_at: Utc::now(), purchase_date: None, usage: None };
        uow.data_mut(profile)?.properties.push(property.clone());
        Ok(property)
    })
}

/// Ce qu'une nouvelle copie reprend d'une copie modèle (celle du profil
/// `source`) : relevés (ids neufs ; ceux du journal entrent dans leur
/// opération) et prêts (mêmes ids, corrections et assurances comprises).
#[derive(Default)]
struct Template {
    source: String,
    statements: Vec<PropertyUpdate>,
    loans: Vec<crate::loans::Loan>,
    adjustments: Vec<crate::loans::LoanAdjustment>,
    periods: Vec<crate::loans::LoanInsurancePeriod>,
}

fn template_of(source: &str, data: &AppData, property_id: &str) -> Template {
    let loans: Vec<_> = data.loans.iter().filter(|l| l.property_id.as_deref() == Some(property_id)).cloned().collect();
    let has = |loan_id: &str| loans.iter().any(|l| l.id == loan_id);
    Template {
        source: source.to_string(),
        statements: data.property_updates.iter().filter(|u| u.property_id == property_id).cloned().collect(),
        adjustments: data.loan_adjustments.iter().filter(|a| has(&a.loan_id)).cloned().collect(),
        periods: data.loan_insurance_periods.iter().filter(|p| has(&p.loan_id)).cloned().collect(),
        loans,
    }
}

/// La copie `property` chez `owner`, complète. Un relevé copié qui vient du
/// journal entre dans son opération : annuler ou refaire celle-ci touche
/// alors toutes les copies.
fn add_copy(uow: &mut Uow<'_>, owner: &str, property: Property, t: &Template) -> Result<(), StorageError> {
    let data = uow.data_mut(owner)?;
    if let Some(l) = t.loans.iter().find(|l| data.loans.iter().any(|x| x.id == l.id)) {
        return Err(StorageError::Conflict(format!("Prêt déjà présent : « {} »", l.label)));
    }
    let mut journaled = Vec::new();
    for u in &t.statements {
        let id = Uuid::new_v4().to_string();
        if let Some(op) = &u.operation_id {
            journaled.push((op.clone(), id.clone()));
        }
        data.property_updates.push(PropertyUpdate { id, property_id: property.id.clone(), ..u.clone() });
    }
    data.loans.extend(t.loans.iter().map(|l| crate::loans::Loan { property_id: Some(property.id.clone()), ..l.clone() }));
    data.loan_adjustments.extend(t.adjustments.iter().cloned());
    data.loan_insurance_periods.extend(t.periods.iter().cloned());
    let target = CopyRef { profile_id: owner.to_string(), property_id: property.id.clone() };
    data.properties.push(property);
    for (op_id, update_id) in journaled {
        join_operation(uow, &t.source, &op_id, &target, &update_id)?;
    }
    Ok(())
}

/// Ajoute la copie `target` (son relevé `update_id`) à l'opération `op_id` :
/// une cible et un effet de plus dans chaque journal qui l'enregistre, et
/// l'opération dans le journal du nouveau propriétaire.
fn join_operation(uow: &mut Uow<'_>, source: &str, op_id: &str, target: &CopyRef, update_id: &str) -> Result<(), StorageError> {
    let owner = target.profile_id.as_str();
    let Some(record) = uow.data(source)?.operations.iter().find(|o| o.id == op_id).cloned() else {
        // Opération introuvable chez la copie modèle : le relevé reste hors journal.
        if let Some(u) = uow.data_mut(owner)?.property_updates.iter_mut().find(|u| u.id == update_id) {
            u.operation_id = None;
        }
        return Ok(());
    };
    let mut holders = vec![source.to_string()];
    for e in &record.effects {
        if let Effect::PropertyUpdate { profile_id, .. } = e {
            if !holders.contains(profile_id) && profile_id != owner && uow.profile_exists(profile_id)? {
                holders.push(profile_id.clone());
            }
        }
    }
    let mut joined = None;
    for h in holders.iter().filter(|h| *h != owner) {
        if let Some(op) = uow.data_mut(h)?.operations.iter_mut().find(|o| o.id == op_id) {
            add_target(op, target, update_id);
            joined.get_or_insert_with(|| op.clone());
        }
    }
    let joined = joined.expect("l'opération est au journal de la copie modèle");
    let journal = &mut uow.data_mut(owner)?.operations;
    match journal.iter_mut().find(|o| o.id == op_id) {
        Some(op) => add_target(op, target, update_id),
        None => {
            let at = journal.iter().position(|o| o.created_at > joined.created_at).unwrap_or(journal.len());
            journal.insert(at, joined);
        }
    }
    Ok(())
}

/// La copie retirée (`profile`, `property_id`, ses relevés `gone`) quitte les
/// opérations du journal `data` : sans quoi les rejouer viserait un bien disparu.
fn leave_operations(data: &mut AppData, profile: &str, property_id: &str, gone: &[String]) {
    for op in &mut data.operations {
        op.effects.retain(|e| !matches!(e, Effect::PropertyUpdate { profile_id, update_id, .. } if profile_id == profile && gone.contains(update_id)));
        if let Some(targets) = op.request.get_mut("targets").and_then(|t| t.as_array_mut()) {
            targets.retain(|t| !(t["profile_id"] == profile && t["property_id"] == property_id));
        }
    }
    data.operations.retain(|o| o.kind != OpKind::PropertyValuation || o.effects.iter().any(|e| matches!(e, Effect::PropertyUpdate { .. })));
}

fn add_target(op: &mut Operation, target: &CopyRef, update_id: &str) {
    op.effects.push(Effect::PropertyUpdate { profile_id: target.profile_id.clone(), update_id: update_id.to_string(), replaced: Vec::new() });
    if let Some(targets) = op.request.get_mut("targets").and_then(|t| t.as_array_mut()) {
        targets.push(serde_json::json!({ "profile_id": target.profile_id, "property_id": target.property_id }));
    }
}

/// Ce qu'une modification change dans une copie déjà là : le libellé et le
/// prix seulement s'ils diffèrent de ceux du profil (des copies saisies chacune
/// de son côté gardent leur casse, leurs espaces, leur prix), la quote-part.
struct Change<'a> {
    label: Option<&'a str>,
    price: Option<f64>,
}

fn stamp(p: &mut Property, change: &Change<'_>, share: f64, now: DateTime<Utc>) {
    if let Some(label) = change.label {
        p.label = label.to_string();
    }
    if let Some(price) = change.price {
        p.purchase_price = price;
    }
    p.share = share;
    p.modified_at = now;
}

/// Modifie le bien `id` du profil et ses copies : libellé et prix partout
/// s'ils changent, quote-part de chacun ; un nouveau propriétaire reçoit une copie complète
/// (relevés et prêts du bien du profil) ; un co-déclarant retiré perd la
/// sienne, avec ses relevés et ses prêts. Rend la copie du profil, `None`
/// s'il ne fait plus partie des propriétaires. 409 si les copies ne sont plus
/// celles que la fiche a lues (`edit.seen`).
pub fn update_property(store: &dyn Store, profile: &str, id: &str, edit: PropertyEdit) -> Result<Option<Property>, StorageError> {
    validate_profile_id(profile)?;
    let PropertyEdit { fields, seen, detach } = edit;
    write_with(store, |uow| {
        let members = household_members(uow, profile)?;
        let copies = copies(uow, profile, id, &members)?;
        check_seen(&copies, &seen)?;
        // Strictement après la dernière écriture, même horloge figée ou en retard :
        // sinon une fiche lue avant cet enregistrement passerait le contrôle.
        let now = Utc::now().max(latest(&copies) + chrono::Duration::microseconds(1));
        let (label, owners) = checked(uow, &fields, &members)?;
        if detach {
            let mut mine = separate(uow, profile, &members, &copies, &label, &owners, fields.purchase_price, now)?;
            let slot = uow.data_mut(profile)?.properties.iter_mut().find(|p| p.id == mine.id).expect("copie du profil");
            set_facts(slot, &fields);
            mine = slot.clone();
            return Ok(Some(mine));
        }
        let key = property_key(&label);
        if key != property_key(&copies[0].1.label) {
            let copy_of = |m: &str| copies.iter().find(|(p, _)| p == m).map(|(_, c)| c.id.clone());
            check_free(uow, &members, &key, copy_of)?;
        }
        let template = template_of(profile, uow.data(profile)?, id);
        let own = &copies[0].1;
        let change = Change {
            label: (label != own.label.trim()).then_some(label.as_str()),
            price: (fields.purchase_price != own.purchase_price).then_some(fields.purchase_price),
        };
        let fresh = Change { label: Some(&label), price: Some(fields.purchase_price) };
        let mut mine = None;
        for o in &owners {
            match copies.iter().find(|(p, _)| *p == o.profile_id) {
                Some((_, copy)) => {
                    let slot = uow.data_mut(&o.profile_id)?.properties.iter_mut().find(|p| p.id == copy.id).expect("copie trouvée");
                    stamp(slot, &change, o.share, now);
                    set_facts(slot, &fields);
                    if o.profile_id == profile {
                        mine = Some(slot.clone());
                    }
                }
                None => {
                    let mut property = Property { id: Uuid::new_v4().to_string(), ..own.clone() };
                    stamp(&mut property, &fresh, o.share, now);
                    set_facts(&mut property, &fields);
                    add_copy(uow, &o.profile_id, property, &template)?;
                }
            }
        }
        for (p, copy) in &copies {
            if !owners.iter().any(|o| &o.profile_id == p) {
                let gone: Vec<String> = uow.data(p)?.property_updates.iter().filter(|u| u.property_id == copy.id).map(|u| u.id.clone()).collect();
                for q in members.iter().filter(|q| *q != p) {
                    leave_operations(uow.data_mut(q)?, p, &copy.id, &gone);
                }
                drop_property(uow.data_mut(p)?, p, &copy.id);
            }
        }
        Ok(mine)
    })
}

/// « Séparer les biens » : seule la copie du profil change (nouveau libellé,
/// prix, part), les autres restent telles quelles, et un relevé commun ne
/// vise plus, dans chaque journal, que la copie de ce journal. Un prêt commun
/// (même id chez un autre) lierait encore les deux biens : 409.
#[allow(clippy::too_many_arguments)]
fn separate(
    uow: &mut Uow<'_>,
    profile: &str,
    members: &[String],
    copies: &[(String, Property)],
    label: &str,
    owners: &[PropertyOwner],
    price: f64,
    now: DateTime<Utc>,
) -> Result<Property, StorageError> {
    let [only] = owners else { return Err(invalid("Pour séparer, indique seulement ta part.")) };
    if only.profile_id != profile {
        return Err(invalid("Pour séparer, indique seulement ta part."));
    }
    let own = &copies[0].1;
    let key = property_key(label);
    if key == property_key(&own.label) {
        return Err(invalid("Change le nom pour séparer les biens."));
    }
    check_free(uow, members, &key, |m| (m == profile).then(|| own.id.clone()))?;
    let updates_of = |data: &AppData, property_id: &str| -> Vec<String> {
        data.property_updates.iter().filter(|u| u.property_id == property_id).map(|u| u.id.clone()).collect()
    };
    let loans: Vec<crate::loans::Loan> = uow.data(profile)?.loans.iter().filter(|l| l.property_id.as_deref() == Some(own.id.as_str())).cloned().collect();
    for (q, _) in &copies[1..] {
        let theirs: Vec<String> = uow.data(q)?.loans.iter().map(|l| l.id.clone()).collect();
        if let Some(l) = loans.iter().find(|l| theirs.contains(&l.id)) {
            return Err(StorageError::Conflict(format!("Prêt commun « {} » : supprime-le avant de séparer les biens.", l.label)));
        }
    }
    let mine = updates_of(uow.data(profile)?, &own.id);
    for (q, theirs) in &copies[1..] {
        let gone = updates_of(uow.data(q)?, &theirs.id);
        leave_operations(uow.data_mut(profile)?, q, &theirs.id, &gone);
        leave_operations(uow.data_mut(q)?, profile, &own.id, &mine);
    }
    let slot = uow.data_mut(profile)?.properties.iter_mut().find(|p| p.id == own.id).expect("copie du profil");
    stamp(slot, &Change { label: Some(label), price: (price != own.purchase_price).then_some(price) }, only.share, now);
    Ok(slot.clone())
}

#[cfg(test)]
mod tests {
    //! Propriétaires sur chaque backend : quote-parts seules, renommage qui
    //! garde prêts et foyer reliés, propriétaire ajouté (copie complète, bien
    //! compté une fois à 100 % dans le foyer) ou retiré, refus en français qui
    //! n'écrivent rien, création à plusieurs.
    use super::*;
    use crate::commands::{assemble_dashboard, frozen_inputs};
    use crate::loans::{DeferralKind, InsuranceMode, LoanKind};
    use crate::price_history::PriceHistory;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::loan_ops::{self, InsuranceFields, LoanFields, LoanTarget, NewAdjustment, NewLoan};
    use crate::storage::model::{epoch, CeilingMode, Declarant, Household, Profile};
    use crate::storage::operations::{apply_batch, delete_operation, update_operation, Batch, Op, Replay, ValuationTarget};
    use crate::storage::ops;
    use chrono::NaiveDate;
    use serde_json::Value;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn today() -> NaiveDate {
        d("2026-11-12")
    }

    fn owner(p: &str, share: f64) -> PropertyOwner {
        PropertyOwner { profile_id: p.into(), share }
    }

    fn fields(label: &str, owners: &[(&str, f64)]) -> PropertyFields {
        PropertyFields {
            label: label.into(),
            purchase_price: 300_000.0,
            owners: owners.iter().map(|(p, s)| owner(p, *s)).collect(),
            purchase_date: None,
            usage: None,
        }
    }

    fn statement(id: &str, property_id: &str, date: &str, value: f64, crd: Option<f64>) -> PropertyUpdate {
        PropertyUpdate { id: id.into(), property_id: property_id.into(), date: d(date), estimated_value: value, crd, modified_at: epoch(), operation_id: None }
    }

    fn property(id: &str, label: &str, share: f64) -> Property {
        Property { id: id.into(), label: label.into(), purchase_price: 300_000.0, share, modified_at: epoch(), purchase_date: None, usage: None }
    }

    fn declarant(p: &str) -> Declarant {
        Declarant { profile_id: p.into(), taxable_income: 40_000.0, ceiling_mode: CeilingMode::Disabled, ceiling_amount: None, ..Default::default() }
    }

    /// Régis et Eva (un foyer) ; Zoé hors foyer. Régis a la maison à 100 %
    /// (deux relevés) et un garage ; Eva un studio.
    fn setup(s: &dyn Store) {
        for (id, name) in [("regis", "Régis"), ("eva", "Eva"), ("zoe", "Zoé")] {
            ops::add_profile(s, Profile { id: id.into(), name: name.into(), color: "#000".into(), birth_year: None }).unwrap();
        }
        ops::set_household(
            s,
            Household {
                id: "foyer".into(),
                label: "Foyer".into(),
                parts: 2.0,
                declarants: vec![declarant("regis"), declarant("eva")],
                mutualize_ceilings: false,
                modified_at: epoch(),
                ..Default::default()
            },
        )
        .unwrap();
        let regis = AppData {
            properties: vec![property("maison", "Maison", 1.0), property("garage", "Garage", 1.0)],
            property_updates: vec![
                statement("u1", "maison", "2025-01-01", 300_000.0, Some(190_000.0)),
                statement("u2", "maison", "2026-06-01", 310_000.0, Some(181_000.0)),
            ],
            ..AppData::empty()
        };
        let eva = AppData { properties: vec![property("studio", "Studio", 1.0)], ..AppData::empty() };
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

    fn insurance() -> InsuranceFields {
        InsuranceFields { start_date: d("2024-01-10"), label: "Banque".into(), mode: InsuranceMode::Fixed, monthly: Some(30.0), annual_rate: None }
    }

    /// Le prêt de la maison chez Régis, avec une correction.
    fn with_loan(s: &dyn Store, targets: &[(&str, &str)]) -> crate::loans::Loan {
        let targets = targets.iter().map(|(p, x)| LoanTarget { profile_id: p.to_string(), property_id: x.to_string() }).collect();
        let loan = loan_ops::add_loan(s, "regis", NewLoan { loan: main_loan(), targets, insurance: vec![insurance()] }).unwrap();
        loan_ops::add_loan_adjustment(s, "regis", NewAdjustment { loan_id: loan.id.clone(), date: d("2026-09-30"), outstanding: 170_000.0 }, today())
            .unwrap();
        loan
    }

    fn dashboard(s: &dyn Store, profile: &str) -> Value {
        let inputs = frozen_inputs(s, profile, &HashMap::new(), &PriceHistory::default(), today()).unwrap();
        serde_json::to_value(assemble_dashboard(inputs, today())).unwrap()
    }

    fn summary<'a>(dash: &'a Value, label: &str) -> Option<&'a Value> {
        dash["net_worth"]["properties"].as_array().unwrap().iter().find(|p| p["label"] == label)
    }

    fn equity(dash: &Value, label: &str) -> f64 {
        summary(dash, label).map_or(0.0, |p| p["equity"].as_f64().unwrap())
    }

    fn cents(x: f64) -> i64 {
        (x * 100.0).round() as i64
    }

    /// Le JSON sans les horodatages de modification.
    fn unstamped(mut v: Value) -> Value {
        fn walk(v: &mut Value) {
            match v {
                Value::Object(m) => {
                    m.remove("modified_at");
                    m.values_mut().for_each(walk);
                }
                Value::Array(a) => a.iter_mut().for_each(walk),
                _ => {}
            }
        }
        walk(&mut v);
        v
    }

    fn stored(s: &dyn Store, p: &str) -> Value {
        unstamped(serde_json::to_value(s.load_data(p).unwrap()).unwrap())
    }

    /// Régis 55 %, Eva 45 % : Eva reçoit sa copie (et le prêt s'il y en a un).
    /// Ce qu'une fiche ouverte maintenant a lu.
    fn seen_by(s: &dyn Store, profile: &str, id: &str) -> Seen {
        property_owners(s, profile, id).map_or_else(|_| Seen { copies: vec![], modified_at: epoch() }, |o| o.seen())
    }

    /// « Modifier le bien » depuis une fiche à jour.
    fn put(s: &dyn Store, profile: &str, id: &str, fields: PropertyFields) -> Result<Option<Property>, StorageError> {
        update_property(s, profile, id, PropertyEdit { fields, seen: seen_by(s, profile, id), detach: false })
    }

    /// « Séparer les biens » depuis une fiche à jour.
    fn detach(s: &dyn Store, profile: &str, id: &str, fields: PropertyFields) -> Result<Option<Property>, StorageError> {
        update_property(s, profile, id, PropertyEdit { fields, seen: seen_by(s, profile, id), detach: true })
    }

    fn share_with_eva(s: &dyn Store) -> Property {
        put(s, "regis", "maison", fields("Maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap().unwrap()
    }

    fn eva_copy(s: &dyn Store) -> Property {
        s.load_data("eva").unwrap().properties.into_iter().find(|p| p.label == "Maison").expect("copie d'Eva")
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
        changing_the_shares_only_touches_the_shares_and_back_restores_everything,
        a_rename_renames_every_copy_and_keeps_loans_and_the_foyer_linked,
        a_new_co_owner_gets_the_statements_and_loans_and_the_foyer_counts_the_property_once,
        a_removed_co_owner_loses_the_copy_its_statements_and_its_loans,
        invalid_owners_are_refused_in_french_and_write_nothing,
        a_rename_onto_another_property_of_an_owner_is_a_conflict,
        a_share_edit_leaves_each_copy_its_own_label_and_price,
        a_property_can_be_created_with_its_owners_in_one_write,
        the_owners_read_lists_each_copy_and_the_household,
        a_stale_sheet_is_refused_and_writes_nothing,
        creating_what_a_member_already_has_joins_it_when_that_member_is_listed,
        statements_copied_to_a_new_owner_follow_their_valuation,
        a_removed_owner_leaves_no_target_in_the_other_journals,
        the_old_body_neither_duplicates_a_copy_nor_goes_over_100,
        homonyms_over_100_can_be_separated,
        purchase_date_and_usage_go_to_every_copy_and_survive_an_old_client,
    );

    fn purchase_date_and_usage_go_to_every_copy_and_survive_an_old_client(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let dated = PropertyFields {
            purchase_date: Some(Some(d("2012-06-01"))),
            usage: Some(Some(PropertyUsage::Secondaire)),
            ..fields("Maison", &[("regis", 0.55), ("eva", 0.45)])
        };
        let mine = put(s, "regis", "maison", dated).unwrap().unwrap();
        assert_eq!((mine.purchase_date, mine.usage), (Some(d("2012-06-01")), Some(PropertyUsage::Secondaire)));
        let eva = eva_copy(s);
        assert_eq!((eva.purchase_date, eva.usage), (Some(d("2012-06-01")), Some(PropertyUsage::Secondaire)), "même bien, mêmes faits");
        let read = property_owners(s, "eva", &eva.id).unwrap();
        assert_eq!((read.purchase_date, read.usage), (Some(d("2012-06-01")), Some(PropertyUsage::Secondaire)));

        // Un client d'avant n'envoie ni date ni usage : rien n'est effacé.
        let edit: PropertyEdit = serde_json::from_value(serde_json::json!({
            "label": "Maison", "purchase_price": 310000.0,
            "owners": [{ "profile_id": "regis", "share": 0.55 }, { "profile_id": "eva", "share": 0.45 }],
            "seen": seen_by(s, "regis", "maison"),
        }))
        .unwrap();
        let kept = update_property(s, "regis", "maison", edit).unwrap().unwrap();
        assert_eq!((kept.purchase_price, kept.purchase_date, kept.usage), (310_000.0, Some(d("2012-06-01")), Some(PropertyUsage::Secondaire)));

        // `null` efface.
        let cleared = PropertyFields { purchase_date: Some(None), ..fields("Maison", &[("regis", 0.55), ("eva", 0.45)]) };
        let mine = put(s, "regis", "maison", cleared).unwrap().unwrap();
        assert_eq!((mine.purchase_date, mine.usage), (None, Some(PropertyUsage::Secondaire)));
        assert_eq!(eva_copy(s).purchase_date, None);
    }

    fn changing_the_shares_only_touches_the_shares_and_back_restores_everything(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        with_loan(s, &[("regis", "maison")]);
        share_with_eva(s);
        let (r0, e0) = (stored(s, "regis"), stored(s, "eva"));
        let (dr0, de0) = (dashboard(s, "regis"), dashboard(s, "eva"));

        let mine = put(s, "regis", "maison", fields("Maison", &[("regis", 0.6), ("eva", 0.4)])).unwrap().unwrap();
        assert_eq!((mine.id.as_str(), mine.share), ("maison", 0.6));
        let eva = eva_copy(s);
        assert_eq!(eva.share, 0.4);
        let r = s.load_data("regis").unwrap();
        assert_eq!(r.property_updates.len(), 2, "relevés inchangés");
        assert_eq!(r.loans.len(), 1);
        assert_eq!(cents(equity(&dashboard(s, "regis"), "Maison")), cents(equity(&dr0, "Maison") / 0.55 * 0.6));

        put(s, "eva", &eva.id, fields("Maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        assert_eq!((stored(s, "regis"), stored(s, "eva")), (r0, e0), "aller-retour : données identiques hors horodatages");
        assert_eq!(
            (unstamped(dashboard(s, "regis")), unstamped(dashboard(s, "eva"))),
            (unstamped(dr0), unstamped(de0))
        );
    }

    fn a_rename_renames_every_copy_and_keeps_loans_and_the_foyer_linked(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        share_with_eva(s);
        let loan = with_loan(s, &[("regis", "maison"), ("eva", &eva_copy(s).id)]);
        let (dr0, de0) = (dashboard(s, "regis"), dashboard(s, "eva"));

        put(s, "regis", "maison", fields("  Maison de Nantes ", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        let eva = e.properties.iter().find(|p| p.label == "Maison de Nantes").expect("copie d'Eva renommée");
        assert_eq!(r.properties[0].label, "Maison de Nantes", "libellé nettoyé, même id");
        assert_eq!(r.properties[0].id, "maison");
        assert_eq!(r.loans[0].property_id.as_deref(), Some("maison"));
        assert_eq!((e.loans[0].id.as_str(), e.loans[0].property_id.as_deref()), (loan.id.as_str(), Some(eva.id.as_str())));
        assert_eq!(property_key(&r.properties[0].label), property_key(&eva.label), "le foyer les relie encore");
        let (dr, de) = (dashboard(s, "regis"), dashboard(s, "eva"));
        assert_eq!(equity(&dr, "Maison de Nantes"), equity(&dr0, "Maison"));
        assert_eq!(equity(&de, "Maison de Nantes"), equity(&de0, "Maison"));
        assert_eq!(dr["loans"], dr0["loans"]);

        // Retour à l'ancien libellé (même normalisé) : comme avant.
        put(s, "eva", &eva.id, fields("Maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        assert_eq!(
            (unstamped(dashboard(s, "regis")), unstamped(dashboard(s, "eva"))),
            (unstamped(dr0), unstamped(de0))
        );
    }

    fn a_new_co_owner_gets_the_statements_and_loans_and_the_foyer_counts_the_property_once(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = with_loan(s, &[("regis", "maison")]);
        let alone = dashboard(s, "regis");
        let full = equity(&alone, "Maison");

        share_with_eva(s);
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        let copy = eva_copy(s);
        assert_ne!(copy.id, "maison");
        assert_eq!((copy.purchase_price, copy.share), (300_000.0, 0.45));
        let dated = |data: &AppData, id: &str| -> Vec<(NaiveDate, f64, Option<f64>, Option<String>)> {
            data.property_updates.iter().filter(|u| u.property_id == id).map(|u| (u.date, u.estimated_value, u.crd, u.operation_id.clone())).collect()
        };
        assert_eq!(dated(&e, &copy.id), dated(&r, "maison"), "mêmes relevés");
        assert!(e.property_updates.iter().all(|u| !r.property_updates.iter().any(|x| x.id == u.id)), "ids neufs");
        assert_eq!((e.loans.len(), e.loans[0].id.as_str(), e.loans[0].property_id.as_deref()), (1, loan.id.as_str(), Some(copy.id.as_str())));
        assert_eq!(e.loan_adjustments.iter().map(|a| &a.id).collect::<Vec<_>>(), r.loan_adjustments.iter().map(|a| &a.id).collect::<Vec<_>>());
        assert_eq!(e.loan_insurance_periods.iter().map(|p| &p.id).collect::<Vec<_>>(), r.loan_insurance_periods.iter().map(|p| &p.id).collect::<Vec<_>>());
        assert_eq!(e.properties.len(), 2, "le studio d'Eva reste");

        // Le foyer compte le bien une fois, à 100 % : 55 % + 45 % de la même part nette.
        let (dr, de) = (dashboard(s, "regis"), dashboard(s, "eva"));
        assert_eq!(cents(equity(&dr, "Maison") + equity(&de, "Maison")), cents(full));
        assert_eq!(summary(&dr, "Maison").unwrap()["crd"], summary(&de, "Maison").unwrap()["crd"], "même prêt, même restant dû");
        // Un geste sur le prêt suit désormais les deux copies.
        loan_ops::delete_loan(s, "eva", &loan.id).unwrap();
        assert!(s.load_data("regis").unwrap().loans.is_empty());
    }

    fn a_removed_co_owner_loses_the_copy_its_statements_and_its_loans(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let loan = with_loan(s, &[("regis", "maison")]);
        let before = stored(s, "eva");
        share_with_eva(s);
        let copy = eva_copy(s);

        // Retirée depuis sa propre copie : Régis reprend 100 %.
        let none = put(s, "eva", &copy.id, fields("Maison", &[("regis", 1.0)])).unwrap();
        assert!(none.is_none(), "Eva n'est plus propriétaire");
        assert_eq!(stored(s, "eva"), before, "Eva comme avant : ni bien, ni relevés, ni prêt");
        let r = s.load_data("regis").unwrap();
        assert_eq!((r.properties[0].share, r.loans[0].id.as_str(), r.property_updates.len()), (1.0, loan.id.as_str(), 2));
        assert_eq!(r.loan_adjustments.len(), 1, "les corrections de Régis restent");
    }

    fn invalid_owners_are_refused_in_french_and_write_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        share_with_eva(s);
        let before = h.fingerprint();
        let cases: Vec<(PropertyFields, &str)> = vec![
            (fields("Maison", &[("regis", 0.6), ("eva", 0.45)]), "105"),
            (fields("Maison", &[("regis", 0.0)]), "Part de Régis"),
            (fields("Maison", &[("regis", 1.2)]), "Part de Régis"),
            (fields("Maison", &[("regis", f64::NAN)]), "Part de Régis"),
            (fields("Maison", &[]), "au moins un propriétaire"),
            (fields("  ", &[("regis", 1.0)]), "nom"),
            (PropertyFields { purchase_price: 0.0, ..fields("Maison", &[("regis", 1.0)]) }, "prix"),
            (fields("Maison", &[("regis", 0.5), ("zoe", 0.5)]), "Zoé n'est pas dans ton foyer"),
            (fields("Maison", &[("regis", 0.5), ("regis", 0.5)]), "deux fois"),
        ];
        for (f, word) in cases {
            let err = put(s, "regis", "maison", f.clone()).unwrap_err();
            assert!(matches!(&err, StorageError::Invalid(m) if m.contains(word)), "{word} : {err}");
            let label = if f.label.trim().is_empty() { f.label.clone() } else { format!("{} bis", f.label) };
            let err = create_property(s, "regis", PropertyFields { label, ..f }).unwrap_err();
            assert!(matches!(&err, StorageError::Invalid(_)), "{word} (création) : {err}");
        }
        let err = put(s, "regis", "zzz", fields("Maison", &[("regis", 1.0)])).unwrap_err();
        assert!(matches!(err, StorageError::NotFound(_)), "{err}");
        // Zoé, hors foyer, ne peut rien partager avec Régis.
        let err = put(s, "zoe", "maison", fields("Maison", &[("zoe", 1.0)])).unwrap_err();
        assert!(matches!(err, StorageError::NotFound(_)), "{err}");
        assert_eq!(h.fingerprint(), before, "refus : rien d'écrit");
        // Le reste de la quote-part peut être hors foyer.
        put(s, "regis", "maison", fields("Maison", &[("regis", 0.3), ("eva", 0.2)])).unwrap();
    }

    /// Des copies saisies chacune de son côté : casse, espaces, prix différents.
    fn a_share_edit_leaves_each_copy_its_own_label_and_price(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mut eva = s.load_data("eva").unwrap();
        eva.properties.push(Property { purchase_price: 290_000.0, ..property("maison-eva", " maison ", 0.45) });
        ops::replace_data(s, "eva", eva).unwrap();
        put(s, "regis", "maison", fields("Maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        let copy = eva_copy_by_id(s, "maison-eva");
        assert_eq!((copy.label.as_str(), copy.purchase_price), (" maison ", 290_000.0), "ni renommée ni repricée");
        // Un prix changé vaut pour toutes les copies, un libellé changé aussi.
        put(s, "regis", "maison", PropertyFields { purchase_price: 305_000.0, ..fields("Maison", &[("regis", 0.55), ("eva", 0.45)]) })
            .unwrap();
        let copy = eva_copy_by_id(s, "maison-eva");
        assert_eq!((copy.label.as_str(), copy.purchase_price), (" maison ", 305_000.0));
        put(s, "eva", "maison-eva", fields("maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        assert_eq!(eva_copy_by_id(s, "maison-eva").label, " maison ", "libellé nettoyé identique : inchangé");
        put(s, "eva", "maison-eva", fields("Maison", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        assert_eq!(s.load_data("regis").unwrap().properties[0].label, "Maison");
        assert_eq!(eva_copy_by_id(s, "maison-eva").label, "Maison");
    }

    fn eva_copy_by_id(s: &dyn Store, id: &str) -> Property {
        s.load_data("eva").unwrap().properties.into_iter().find(|p| p.id == id).unwrap()
    }

    fn a_rename_onto_another_property_of_an_owner_is_a_conflict(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        share_with_eva(s);
        let before = h.fingerprint();
        for (label, who) in [("garage ", "Régis"), ("Stúdio", "Eva")] {
            let err = put(s, "regis", "maison", fields(label, &[("regis", 0.55), ("eva", 0.45)])).unwrap_err();
            assert!(matches!(&err, StorageError::Conflict(m) if m.starts_with(who)), "{label} : {err}");
        }
        // Un co-déclarant non propriétaire qui a ce libellé : relié sans le dire, donc refusé aussi.
        let err = put(s, "regis", "garage", fields("Studio", &[("regis", 1.0)])).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m.contains("Eva")), "{err}");
        assert_eq!(h.fingerprint(), before);
        // Même libellé à la casse et aux accents près : pas un autre bien.
        put(s, "regis", "maison", fields("MAISON", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        assert_eq!(eva_copy_label(s), "MAISON");
    }

    fn eva_copy_label(s: &dyn Store) -> String {
        s.load_data("eva").unwrap().properties.into_iter().find(|p| p.id != "studio").unwrap().label
    }

    fn a_property_can_be_created_with_its_owners_in_one_write(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let chalet = create_property(s, "regis", fields(" Chalet ", &[("regis", 0.5), ("eva", 0.5)])).unwrap();
        assert_eq!((chalet.label.as_str(), chalet.share), ("Chalet", 0.5));
        let eva = s.load_data("eva").unwrap().properties.into_iter().find(|p| p.label == "Chalet").unwrap();
        assert_ne!(eva.id, chalet.id);
        assert_eq!(eva.share, 0.5);
        let before = h.fingerprint();
        for (f, conflict) in [
            (fields("chalet", &[("regis", 1.0)]), true),
            (fields("Studio", &[("regis", 1.0)]), true),
            (fields("Cave", &[("eva", 1.0)]), false),
        ] {
            let err = create_property(s, "regis", f).unwrap_err();
            assert_eq!(matches!(err, StorageError::Conflict(_)), conflict, "{err}");
        }
        assert_eq!(h.fingerprint(), before);
        // Sans foyer : seul.
        let alone = create_property(s, "zoe", fields("Cave", &[("zoe", 1.0)])).unwrap();
        assert_eq!(alone.share, 1.0);
        // L'ancienne écriture (une quote-part) reste.
        let old = ops::add_property(s, "zoe", "Box".into(), 15_000.0, 0.5).unwrap();
        assert_eq!((old.label.as_str(), old.share), ("Box", 0.5));
    }

    fn the_owners_read_lists_each_copy_and_the_household(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        with_loan(s, &[("regis", "maison")]);
        let alone = property_owners(s, "regis", "maison").unwrap();
        assert_eq!(alone.members, ["regis", "eva"]);
        assert_eq!(alone.owners, [OwnerCopy { profile_id: "regis".into(), property_id: "maison".into(), share: 1.0, statements: 2, loans: 1 }]);
        share_with_eva(s);
        let copy = eva_copy(s);
        let both = property_owners(s, "eva", &copy.id).unwrap();
        assert_eq!(both.members, ["eva", "regis"]);
        let got: Vec<(&str, f64, usize, usize)> = both.owners.iter().map(|o| (o.profile_id.as_str(), o.share, o.statements, o.loans)).collect();
        assert_eq!(got, [("eva", 0.45, 2, 1), ("regis", 0.55, 2, 1)]);
        assert_eq!(property_owners(s, "zoe", "x").unwrap_err().to_string(), "Bien introuvable : « x »");
    }

    /// Une fiche ouverte avant un changement fait ailleurs (propriétaire
    /// ajouté, renommage) : son enregistrement est refusé, rien n'est écrit.
    fn a_stale_sheet_is_refused_and_writes_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let device1 = seen_by(s, "regis", "maison");
        share_with_eva(s);
        let eva = eva_copy(s);
        let valuation = Op::PropertyValuation {
            date: d("2026-11-01"),
            estimated_value: 335_000.0,
            crd: Some(176_000.0),
            targets: vec![ValuationTarget { profile_id: "eva".into(), property_id: eva.id.clone() }],
        };
        apply_batch(s, "eva", Batch { ops: vec![valuation], replaces: vec![], expected_cash: None }, today()).unwrap();
        let before = h.fingerprint();
        let stale = PropertyFields { purchase_price: 305_000.0, ..fields("Maison", &[("regis", 1.0)]) };
        let err = update_property(s, "regis", "maison", PropertyEdit { fields: stale, seen: device1, detach: false }).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m == "Le bien a changé, rouvre la fiche."), "{err}");
        assert_eq!(h.fingerprint(), before, "la copie d'Eva, son relevé et son opération restent");

        // Renommé ailleurs après l'ouverture : la fiche ne défait pas le renommage.
        let opened = seen_by(s, "regis", "maison");
        put(s, "eva", &eva.id, fields("Maison de Nantes", &[("regis", 0.55), ("eva", 0.45)])).unwrap();
        let before = h.fingerprint();
        let err = update_property(s, "regis", "maison", PropertyEdit { fields: fields("Maison", &[("regis", 0.6), ("eva", 0.4)]), seen: opened, detach: false })
            .unwrap_err();
        assert!(matches!(err, StorageError::Conflict(_)), "{err}");
        assert_eq!(h.fingerprint(), before);
        // Relue, elle passe.
        put(s, "regis", "maison", fields("Maison de Nantes", &[("regis", 0.6), ("eva", 0.4)])).unwrap();
        assert_eq!(eva_copy_by_id(s, &eva.id).share, 0.4);
    }

    /// Eva a déjà saisi le studio. Régis le crée à son tour : sans part pour
    /// Eva, un refus qui dit quoi faire ; avec sa part, il rejoint le bien
    /// (sa copie reprend les relevés d'Eva, Eva garde sa copie à sa nouvelle part).
    fn creating_what_a_member_already_has_joins_it_when_that_member_is_listed(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        ops::add_property_update(s, "eva", "studio".into(), d("2026-03-01"), 150_000.0, Some(0.0)).unwrap();
        let before = h.fingerprint();
        let err = create_property(s, "regis", fields("studio", &[("regis", 0.4)])).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m == "Eva a déjà « Studio » : indique aussi sa part."), "{err}");
        assert_eq!(h.fingerprint(), before);

        let mine = create_property(s, "regis", fields(" STUDIO ", &[("regis", 0.4), ("eva", 0.6)])).unwrap();
        assert_eq!((mine.label.as_str(), mine.share), ("STUDIO", 0.4));
        let eva = eva_copy_by_id(s, "studio");
        assert_eq!((eva.label.as_str(), eva.share), ("Studio", 0.6), "la copie d'Eva garde son libellé, prend sa part");
        let r = s.load_data("regis").unwrap();
        let mine_updates: Vec<_> = r.property_updates.iter().filter(|u| u.property_id == mine.id).map(|u| (u.date, u.estimated_value)).collect();
        assert_eq!(mine_updates, [(d("2026-03-01"), 150_000.0)], "les relevés d'Eva");
        let owners = property_owners(s, "regis", &mine.id).unwrap();
        assert_eq!(owners.owners.iter().map(|o| (o.profile_id.as_str(), o.share)).collect::<Vec<_>>(), [("regis", 0.4), ("eva", 0.6)]);
        // Le foyer le compte une fois : 40 % + 60 % de la même part nette.
        let (dr, de) = (dashboard(s, "regis"), dashboard(s, "eva"));
        assert_eq!(cents(equity(&dr, "STUDIO") + equity(&de, "Studio")), cents(150_000.0));
    }

    fn valuations(data: &AppData, id: &str) -> Vec<(NaiveDate, f64)> {
        let mut v: Vec<_> = data.property_updates.iter().filter(|u| u.property_id == id).map(|u| (u.date, u.estimated_value)).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    /// Un relevé au journal chez Régis, puis Eva propriétaire : sa copie entre
    /// dans l'opération. La refaire (depuis Eva) ou la supprimer (depuis
    /// Régis) touche les deux copies.
    fn statements_copied_to_a_new_owner_follow_their_valuation(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let valuation = |value: f64, targets: Vec<ValuationTarget>| Op::PropertyValuation { date: d("2026-10-01"), estimated_value: value, crd: Some(175_000.0), targets };
        let regis = ValuationTarget { profile_id: "regis".into(), property_id: "maison".into() };
        let op = apply_batch(s, "regis", Batch { ops: vec![valuation(400_000.0, vec![regis])], replaces: vec![], expected_cash: None }, today()).unwrap().remove(0);
        share_with_eva(s);
        let eva = eva_copy(s);
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        assert_eq!(valuations(&e, &eva.id), valuations(&r, "maison"));
        let in_eva = e.operations.iter().find(|o| o.id == op.id).expect("l'opération entre dans le journal d'Eva");
        let in_regis = r.operations.iter().find(|o| o.id == op.id).unwrap();
        assert_eq!(serde_json::to_value(in_eva).unwrap(), serde_json::to_value(in_regis).unwrap(), "même opération dans chaque journal");
        let replay: Op = serde_json::from_value(in_eva.request.clone()).unwrap();
        let Op::PropertyValuation { targets, .. } = &replay else { unreachable!() };
        assert_eq!(targets.iter().map(|t| (t.profile_id.as_str(), t.property_id.as_str())).collect::<Vec<_>>(), [("regis", "maison"), ("eva", eva.id.as_str())]);

        let Op::PropertyValuation { targets, .. } = replay else { unreachable!() };
        update_operation(s, "eva", &op.id, Replay { op: valuation(410_000.0, targets), expected_cash: None }, today()).unwrap();
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        assert_eq!(valuations(&r, "maison").last(), Some(&(d("2026-10-01"), 410_000.0)));
        assert_eq!(valuations(&e, &eva.id), valuations(&r, "maison"));

        delete_operation(s, "regis", &op.id).unwrap();
        let (r, e) = (s.load_data("regis").unwrap(), s.load_data("eva").unwrap());
        assert_eq!(valuations(&r, "maison").len(), 2);
        assert_eq!(valuations(&e, &eva.id), valuations(&r, "maison"), "plus de relevé à 410 000 € chez Eva");
        assert!(r.operations.is_empty() && e.operations.is_empty());
    }

    /// Un relevé commun (une opération dans les deux journaux), puis Eva
    /// retirée : l'opération de Régis ne vise plus que sa copie et se rejoue.
    fn a_removed_owner_leaves_no_target_in_the_other_journals(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        share_with_eva(s);
        let eva = eva_copy(s);
        let both = vec![
            ValuationTarget { profile_id: "regis".into(), property_id: "maison".into() },
            ValuationTarget { profile_id: "eva".into(), property_id: eva.id.clone() },
        ];
        let valuation = |value: f64, targets| Op::PropertyValuation { date: d("2026-10-01"), estimated_value: value, crd: Some(175_000.0), targets };
        let op = apply_batch(s, "regis", Batch { ops: vec![valuation(400_000.0, both)], replaces: vec![], expected_cash: None }, today()).unwrap().remove(0);
        put(s, "regis", "maison", fields("Maison", &[("regis", 1.0)])).unwrap();

        let kept = s.load_data("regis").unwrap().operations.into_iter().find(|o| o.id == op.id).expect("l'opération reste chez Régis");
        assert!(!serde_json::to_string(&kept).unwrap().contains(&eva.id), "ni cible ni effet sur la copie retirée : {kept:?}");
        let Op::PropertyValuation { targets, .. } = serde_json::from_value(kept.request).unwrap() else { unreachable!() };
        assert_eq!(targets.len(), 1);
        update_operation(s, "regis", &op.id, Replay { op: valuation(410_000.0, targets), expected_cash: None }, today()).unwrap();
        assert_eq!(valuations(&s.load_data("regis").unwrap(), "maison").last(), Some(&(d("2026-10-01"), 410_000.0)));
        let e = s.load_data("eva").unwrap();
        assert!(e.operations.is_empty() && e.property_updates.is_empty(), "rien de recréé chez Eva");
    }

    /// L'ancien corps (app Mac installée : une copie, une quote-part).
    fn the_old_body_neither_duplicates_a_copy_nor_goes_over_100(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let chalet = create_property(s, "regis", fields("Chalet", &[("regis", 0.5), ("eva", 0.5)])).unwrap();
        let before = h.fingerprint();
        let err = add_own_copy(s, "eva", " chalet".into(), 300_000.0, 0.45).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m == "Eva a déjà un bien « Chalet »."), "{err}");
        add_own_copy(s, "regis", "Cave".into(), 10_000.0, 0.6).unwrap();
        let before_cave = h.fingerprint();
        let err = add_own_copy(s, "eva", "cave".into(), 10_000.0, 0.5).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m == "Total des parts : 110\u{a0}%, au plus 100\u{a0}%."), "{err}");
        assert_eq!(h.fingerprint(), before_cave);
        assert_ne!(before, before_cave);
        // Le chemin d'avant : Régis 55 %, puis Eva 45 %.
        add_own_copy(s, "regis", "Mas".into(), 200_000.0, 0.55).unwrap();
        let mas = add_own_copy(s, "eva", "mas".into(), 200_000.0, 0.45).unwrap();
        assert_eq!((mas.label.as_str(), mas.share), ("mas", 0.45));
        assert_eq!(property_owners(s, "eva", &mas.id).unwrap().owners.len(), 2);

        // Deux copies chez un même membre (écrites avant ce contrôle) : refusé, pas à moitié traité.
        let mut eva = s.load_data("eva").unwrap();
        eva.properties.push(property("dup", "chalet", 0.45));
        ops::replace_data(s, "eva", eva).unwrap();
        let before = h.fingerprint();
        let err = property_owners(s, "regis", &chalet.id).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m == "Eva a deux biens « Chalet »."), "{err}");
        let err = put(s, "regis", &chalet.id, fields("Chalet des Alpes", &[("regis", 0.5), ("eva", 0.5)])).unwrap_err();
        assert!(matches!(err, StorageError::Conflict(_)), "{err}");
        let err = create_property(s, "regis", fields("chalet", &[("regis", 0.5), ("eva", 0.5)])).unwrap_err();
        assert!(matches!(err, StorageError::Conflict(_)), "{err}");
        assert_eq!(h.fingerprint(), before);
    }

    /// Deux « Parking » saisis chacun à 100 % (ancien formulaire) : le foyer
    /// les relie à 200 %. « Séparer » renomme la seule copie du profil, sans
    /// rien retirer chez Eva ; chaque relevé commun ne vise plus que la sienne.
    fn homonyms_over_100_can_be_separated(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let mine = ops::add_property(s, "regis", "Parking".into(), 20_000.0, 1.0).unwrap();
        let theirs = ops::add_property(s, "eva", "Parking".into(), 25_000.0, 1.0).unwrap();
        let both = vec![
            ValuationTarget { profile_id: "regis".into(), property_id: mine.id.clone() },
            ValuationTarget { profile_id: "eva".into(), property_id: theirs.id.clone() },
        ];
        let valuation = Op::PropertyValuation { date: d("2026-10-01"), estimated_value: 22_000.0, crd: None, targets: both };
        let op = apply_batch(s, "regis", Batch { ops: vec![valuation], replaces: vec![], expected_cash: None }, today()).unwrap().remove(0);
        let parking = |name: &str, owners: &[(&str, f64)]| PropertyFields { purchase_price: 20_000.0, ..fields(name, owners) };

        let err = put(s, "regis", &mine.id, parking("Parking Nantes", &[("regis", 1.0), ("eva", 1.0)])).unwrap_err();
        assert!(err.to_string().contains("200"), "{err}");
        let before = h.fingerprint();
        for (f, word) in [
            (parking("parking", &[("regis", 1.0)]), "Change le nom"),
            (parking("Parking Nantes", &[("regis", 0.5), ("eva", 0.5)]), "seulement ta part"),
            (parking("Studio", &[("regis", 1.0)]), "Eva a déjà un bien « Studio »"),
        ] {
            let err = detach(s, "regis", &mine.id, f).unwrap_err();
            assert!(err.to_string().contains(word), "{word} : {err}");
        }
        assert_eq!(h.fingerprint(), before);
        let loan = with_loan(s, &[("regis", &mine.id), ("eva", &theirs.id)]);
        let err = detach(s, "regis", &mine.id, parking("Parking Nantes", &[("regis", 1.0)])).unwrap_err();
        assert!(matches!(&err, StorageError::Conflict(m) if m.starts_with("Prêt commun « Prêt principal »")), "{err}");
        loan_ops::delete_loan(s, "regis", &loan.id).unwrap();

        let kept = detach(s, "regis", &mine.id, parking("Parking Nantes", &[("regis", 1.0)])).unwrap().unwrap();
        assert_eq!((kept.id.as_str(), kept.label.as_str(), kept.share), (mine.id.as_str(), "Parking Nantes", 1.0));
        let eva = eva_copy_by_id(s, &theirs.id);
        assert_eq!((eva.label.as_str(), eva.share, eva.purchase_price), ("Parking", 1.0, 25_000.0), "rien ne change chez Eva");
        assert_eq!(property_owners(s, "regis", &mine.id).unwrap().owners.len(), 1);
        assert_eq!(property_owners(s, "eva", &theirs.id).unwrap().owners.len(), 1);
        for (p, own, other) in [("regis", &mine.id, &theirs.id), ("eva", &theirs.id, &mine.id)] {
            let rec = s.load_data(p).unwrap().operations.into_iter().find(|o| o.id == op.id).expect("le relevé reste au journal");
            let json = serde_json::to_string(&rec).unwrap();
            assert!(json.contains(own.as_str()) && !json.contains(other.as_str()), "{p} : {json}");
        }
        // Le relevé supprimé chez Régis reste chez Eva : deux biens, désormais.
        delete_operation(s, "regis", &op.id).unwrap();
        assert_eq!(valuations(&s.load_data("eva").unwrap(), &theirs.id), [(d("2026-10-01"), 22_000.0)]);
    }

    #[test]
    fn the_key_is_the_front_normalize_label() {
        // Attendus de normalizeLabel (src/utils/mergeProfiles.ts).
        for (label, key) in [
            ("  Résidence Principale ", "residence principale"),
            ("ÉTÉ à Ölüdeniz", "ete a oludeniz"),
            ("Cha\u{302}teau", "chateau"),
            ("Maison", "maison"),
            ("Ça Œuvre", "ca œuvre"),
            // Hors français (calculés avec normalizeLabel) : même clé des deux côtés.
            ("Appart Brașov", "appart brasov"),
            ("Appart Brasov", "appart brasov"),
            ("Maison Hội An", "maison hoi an"),
            ("Dacha Ёлка", "dacha елка"),
            ("Σπίτι Ἀθῆναι", "σπιτι αθηναι"),
            ("İstanbul", "istanbul"),
            ("ÅNGSTRÖM", "angstrom"),
            ("Ǹgoma", "ngoma"),
            ("Château d'Œx", "chateau d'œx"),
            ("FIlature", "filature"),
            ("Ｍａｉｓｏｎ", "ｍａｉｓｏｎ"),
            ("한옥", "\u{1112}\u{1161}\u{11ab}\u{110b}\u{1169}\u{11a8}"),
            // String.prototype.trim : retire U+FEFF, garde U+0085.
            ("\u{feff}Maison\u{85}", "maison\u{85}"),
        ] {
            assert_eq!(property_key(label), key, "{label}");
        }
    }
}
