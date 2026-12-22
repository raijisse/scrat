//! Opérations atomiques côté serveur (plan 2026-11-12 §4) : un geste
//! (versement, achat, relevé…) arrive en une requête et s'applique en une
//! écriture tout ou rien ; les soldes sont calculés ici, au moment de
//! l'écriture, et chaque changement est noté (`Effect`) pour pouvoir annuler.
//!
//! Espèces : une saisie « ancre » porte un solde constaté (relevé, correction,
//! ou saisie sans opération : ancienne route, données d'avant) ; une saisie
//! « calculée » porte le solde de la veille plus son montant (versement,
//! retrait, intérêts, dividende, règlement d'achat, produit de vente).
//! Insérer ou retirer une saisie décale les saisies calculées qui la suivent,
//! jusqu'à la prochaine ancre ; un mouvement daté avant la dernière ancre est
//! refusé (l'ancre le contient déjà, ou non : on ne peut pas savoir).
//!
//! Parts : une opération datée D ajoute son écart à l'événement du jour D
//! (créé au besoin) et à tous les suivants ; un total négatif est refusé, et
//! D ne peut précéder le début de l'historique des parts du compte.
//!
//! Biens : un relevé par bien et par jour dans chaque copie ; un nouveau
//! relevé remplace ceux du même jour, gardés dans son effet pour l'annulation.
//!
//! Annuler défait les effets en ordre inverse ; le PRU de chaque ligne
//! touchée est rejoué dans l'ordre du journal à partir de l'opération retirée
//! (un achat mélange, une vente garde le PRU, un relevé le fixe), sur les
//! parts que chaque opération avait vues ; ligne créée retirée si rien
//! d'autre ne la vise ; événement de parts créé retiré quand plus aucune
//! opération du jour ne le vise ; nombres historiques non arrondis restitués
//! au bit près (annulation en ordre inverse).

use super::model::{
    latest_balance, restore_statements, take_same_day_statements, validate_profile_id, Account, AppData, AssetClass,
    Effect, Entry, Exact, OpKind, Operation, Position, PropertyUpdate, ReplacedStatement, SharesAt, StorageError,
};
use super::store::{write_with, Store, Uow};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashMap;
use uuid::Uuid;

/// Écart d'espèces toléré (demi-centime).
const CASH_EPS: f64 = 0.005;
/// En deçà, une quantité de parts vaut zéro.
const SHARES_EPS: f64 = 1e-9;

// ---------------------------------------------------------------------------
// Demandes
// ---------------------------------------------------------------------------

/// Une opération demandée. Montants en devise du profil, dates jamais dans
/// le futur.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Op {
    Deposit {
        account_id: String,
        date: NaiveDate,
        amount: f64,
        #[serde(default)]
        deductible: bool,
    },
    Withdrawal { account_id: String, date: NaiveDate, amount: f64 },
    Interest { account_id: String, date: NaiveDate, amount: f64 },
    /// En espèces, ou réinvesti en parts (`reinvest`).
    Dividend {
        account_id: String,
        date: NaiveDate,
        amount: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reinvest: Option<Reinvest>,
    },
    /// Nouveau solde d'espèces.
    Correction { account_id: String, date: NaiveDate, balance: f64 },
    /// Faire le point : solde constaté, versé, lignes recomptées.
    Releve {
        account_id: String,
        date: NaiveDate,
        balance: f64,
        #[serde(default)]
        contribution: f64,
        #[serde(default)]
        deductible: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        positions: Vec<ReleveLine>,
    },
    /// Ligne détenue (`position_id`) ou nouvelle (`new_line`). `deposit` :
    /// versement préalable (`deductible` : versement PER déduit). `paid =
    /// false` : ligne déjà détenue (reprise d'un portefeuille), espèces
    /// inchangées. `fees` : frais de l'ordre, payés avec lui et comptés dans
    /// le PRU.
    Buy {
        account_id: String,
        date: NaiveDate,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        position_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        new_line: Option<NewLine>,
        shares: f64,
        price: f64,
        #[serde(default)]
        deposit: f64,
        #[serde(default = "paid_by_default")]
        paid: bool,
        #[serde(default, skip_serializing_if = "is_zero")]
        fees: f64,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        deductible: bool,
    },
    /// Tout vendre garde la ligne, à 0 part.
    Sell {
        account_id: String,
        date: NaiveDate,
        position_id: String,
        shares: f64,
        price: f64,
        #[serde(default, skip_serializing_if = "is_zero")]
        fees: f64,
    },
    /// Frais de compte (tenue, courtage hors ordre) : débit d'espèces, pas un retrait.
    Fee { account_id: String, date: NaiveDate, amount: f64 },
    /// Parts et PRU d'une ligne, ce jour (et sa classe d'actif).
    PositionFix {
        position_id: String,
        shares: f64,
        avg_cost: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        asset_class: Option<AssetClass>,
    },
    /// Relevé d'un bien dans chaque profil cité (bien commun : une copie par
    /// profil). `crd` absent : le dernier connu ; ignoré si le bien a un prêt.
    PropertyValuation {
        date: NaiveDate,
        estimated_value: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        crd: Option<f64>,
        targets: Vec<ValuationTarget>,
    },
}

fn paid_by_default() -> bool {
    true
}

fn is_zero(x: &f64) -> bool {
    *x == 0.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reinvest {
    pub position_id: String,
    pub price: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReleveLine {
    pub position_id: String,
    pub shares: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avg_cost: Option<f64>,
    /// Cours saisi à la main (ligne sans cotation, une UC absente de Yahoo) :
    /// gardé au jour du relevé dans `manual_quotes`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NewLine {
    pub ticker: String,
    #[serde(default)]
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_class: Option<AssetClass>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ValuationTarget {
    pub profile_id: String,
    pub property_id: String,
}

/// `POST /api/operation/{profile}`.
#[derive(Debug, Clone, Deserialize)]
pub struct Batch {
    pub ops: Vec<Op>,
    /// Opérations annulées et retirées avant d'appliquer `ops` (étape refaite).
    #[serde(default)]
    pub replaces: Vec<String>,
    /// Espèces du compte visé telles que le client les voit : périmées → 409.
    #[serde(default)]
    pub expected_cash: Option<f64>,
}

/// `PUT /api/operation/{profile}/{id}` : la nouvelle version.
#[derive(Debug, Clone, Deserialize)]
pub struct Replay {
    pub op: Op,
    #[serde(default)]
    pub expected_cash: Option<f64>,
}

impl Op {
    fn kind(&self) -> OpKind {
        match self {
            Op::Deposit { .. } => OpKind::Deposit,
            Op::Withdrawal { .. } => OpKind::Withdrawal,
            Op::Interest { .. } => OpKind::Interest,
            Op::Dividend { .. } => OpKind::Dividend,
            Op::Correction { .. } => OpKind::Correction,
            Op::Releve { .. } => OpKind::Releve,
            Op::Buy { .. } => OpKind::Buy,
            Op::Sell { .. } => OpKind::Sell,
            Op::Fee { .. } => OpKind::Fee,
            Op::PositionFix { .. } => OpKind::PositionFix,
            Op::PropertyValuation { .. } => OpKind::PropertyValuation,
        }
    }

    /// Le compte dont l'opération touche les espèces ou les lignes.
    fn account<'a>(&'a self, data: &'a AppData) -> Option<&'a str> {
        match self {
            Op::Deposit { account_id, .. }
            | Op::Withdrawal { account_id, .. }
            | Op::Interest { account_id, .. }
            | Op::Dividend { account_id, .. }
            | Op::Correction { account_id, .. }
            | Op::Releve { account_id, .. }
            | Op::Buy { account_id, .. }
            | Op::Sell { account_id, .. }
            | Op::Fee { account_id, .. } => Some(account_id),
            Op::PositionFix { position_id, .. } => {
                data.positions.iter().find(|p| &p.id == position_id).map(|p| p.account_id.as_str())
            }
            Op::PropertyValuation { .. } => None,
        }
    }
}

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------

fn invalid(msg: impl Into<String>) -> StorageError {
    StorageError::Invalid(msg.into())
}

fn conflict(msg: impl Into<String>) -> StorageError {
    StorageError::Conflict(msg.into())
}

fn not_found(id: &str) -> StorageError {
    StorageError::NotFound(format!("Opération introuvable : « {id} »"))
}

fn fr(d: NaiveDate) -> String {
    d.format("%d/%m/%Y").to_string()
}

/// Sans zéro négatif (`-0.0` s'écrirait tel quel).
fn clean(x: f64) -> f64 {
    if x == 0.0 {
        0.0
    } else {
        x
    }
}

fn round2(x: f64) -> f64 {
    clean((x * 100.0).round() / 100.0)
}

fn round6(x: f64) -> f64 {
    clean((x * 1e6).round() / 1e6)
}

/// Somme de parts au milliardième (bruit flottant) ; un reste négatif
/// minuscule vaut zéro.
fn add_shares(x: f64, delta: f64) -> f64 {
    let v = clean(((x + delta) * 1e9).round() / 1e9);
    if (-SHARES_EPS..0.0).contains(&v) {
        0.0
    } else {
        v
    }
}

/// `after` redonne-t-il `before` au bit près en retirant `delta` ?
fn shares_invert(before: f64, after: f64, delta: f64) -> bool {
    add_shares(after, -delta).to_bits() == before.to_bits()
}

fn finite(x: f64, what: &str) -> Result<f64, StorageError> {
    if x.is_finite() {
        Ok(x)
    } else {
        Err(invalid(format!("{what} invalide")))
    }
}

/// Montant d'un mouvement : au centime, strictement positif.
fn amount_of(x: f64) -> Result<f64, StorageError> {
    let v = round2(finite(x, "Montant")?);
    if v <= 0.0 {
        return Err(invalid("Le montant doit être positif"));
    }
    Ok(v)
}

fn positive(x: f64, what: &str) -> Result<f64, StorageError> {
    if !x.is_finite() || x <= 0.0 {
        return Err(invalid(format!("{what} : nombre positif attendu")));
    }
    Ok(x)
}

fn non_negative(x: f64, what: &str) -> Result<f64, StorageError> {
    if !x.is_finite() || x < 0.0 {
        return Err(invalid(format!("{what} : nombre positif ou nul attendu")));
    }
    Ok(clean(x))
}

fn check_date(date: NaiveDate, today: NaiveDate) -> Result<(), StorageError> {
    if date > today {
        return Err(invalid(format!("Date dans le futur : {}", fr(date))));
    }
    Ok(())
}

fn account<'a>(data: &'a AppData, id: &str) -> Result<&'a Account, StorageError> {
    data.accounts.iter().find(|a| a.id == id).ok_or_else(|| invalid(format!("Compte inconnu : « {id} »")))
}

fn position<'a>(data: &'a AppData, id: &str) -> Result<&'a Position, StorageError> {
    data.positions.iter().find(|p| p.id == id).ok_or_else(|| invalid(format!("Ligne inconnue : « {id} »")))
}

fn position_mut<'a>(data: &'a mut AppData, id: &str) -> Result<&'a mut Position, StorageError> {
    data.positions.iter_mut().find(|p| p.id == id).ok_or_else(|| invalid(format!("Ligne inconnue : « {id} »")))
}

/// La ligne `id`, qui doit être dans le compte `account_id`.
fn line_of(data: &AppData, id: &str, account_id: &str) -> Result<(f64, f64), StorageError> {
    let p = position(data, id)?;
    if p.account_id != account_id {
        return Err(invalid(format!("La ligne « {} » n'est pas dans ce compte", p.label)));
    }
    Ok((p.shares, p.avg_cost))
}

/// Genre de chaque opération enregistrée (et de celle en cours).
type Kinds = HashMap<String, OpKind>;

fn kinds_of(data: &AppData) -> Kinds {
    data.operations.iter().map(|o| (o.id.clone(), o.kind)).collect()
}

/// Une saisie dont le solde est constaté (et non calculé).
fn is_anchor(e: &Entry, kinds: &Kinds) -> bool {
    match &e.operation_id {
        None => true,
        Some(id) => kinds.get(id).is_none_or(|k| k.sets_balance()),
    }
}

/// Date du dernier solde constaté du compte.
fn last_anchor(data: &AppData, kinds: &Kinds, account_id: &str) -> Option<NaiveDate> {
    data.entries.iter().filter(|e| e.account_id == account_id && is_anchor(e, kinds)).map(|e| e.date).max()
}

/// Jours des soldes constatés du compte, croissants : les échéances d'un
/// versement programmé s'y comparent avec la règle même du moteur.
pub(crate) fn statement_days(data: &AppData, account_id: &str) -> Vec<NaiveDate> {
    let kinds = kinds_of(data);
    let mut days: Vec<NaiveDate> =
        data.entries.iter().filter(|e| e.account_id == account_id && is_anchor(e, &kinds)).map(|e| e.date).collect();
    days.sort_unstable();
    days.dedup();
    days
}

/// Espèces au soir du jour `date` : la dernière saisie du jour l'emporte
/// (ordre d'insertion), comme `latest_balance`.
pub(crate) fn cash_at(data: &AppData, account: &Account, date: NaiveDate) -> f64 {
    data.entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.account_id == account.id && e.date <= date)
        .max_by_key(|(i, e)| (e.date, *i))
        .map_or(account.initial_balance, |(_, e)| e.balance)
}

/// Saisies du compte après la position (date, rang), dans l'ordre.
fn entries_after(data: &AppData, account_id: &str, date: NaiveDate, rank: usize) -> Vec<usize> {
    let mut later: Vec<usize> = data
        .entries
        .iter()
        .enumerate()
        .filter(|(i, e)| e.account_id == account_id && (e.date, *i) > (date, rank))
        .map(|(i, _)| i)
        .collect();
    later.sort_by_key(|i| (data.entries[*i].date, *i));
    later
}

/// Décale de `shift` les saisies calculées de `later`, jusqu'à la première
/// ancre. Rend la date de la première devenue négative (une baisse seulement).
fn shift_computed(data: &mut AppData, kinds: &Kinds, later: &[usize], shift: f64) -> Option<NaiveDate> {
    let mut negative = None;
    if shift == 0.0 {
        return None;
    }
    for &i in later {
        if is_anchor(&data.entries[i], kinds) {
            break;
        }
        let e = &mut data.entries[i];
        e.balance = round2(e.balance + shift);
        if shift < 0.0 && e.balance < -CASH_EPS && negative.is_none() {
            negative = Some(e.date);
        }
    }
    negative
}

enum Cash {
    /// Mouvement : espèces du jour + montant.
    Delta(f64),
    /// Solde constaté.
    Balance(f64),
}

/// How an operation applies. A future date is refused in every mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    /// Typed by hand.
    Normal,
    /// Lines of a bank statement (the bank's truth), and undoing an import.
    /// A cash movement may be dated before the account's last balance point:
    /// it shifts the computed entries up to the next point, so a point's
    /// balance never changes. A new movement dated on a point's own day goes
    /// before that day's first point (the point stays the day's closing
    /// balance); an edited one keeps its place among its day's entries. Cash
    /// going negative is not refused (several lines apply in one write, in
    /// any order; the import reconciles at the end).
    Import,
    /// A hand edit or deletion of an operation an import added or corrected:
    /// the import's dating and placement, but cash going negative is refused
    /// as in `Normal`.
    ImportedEdit,
}

impl Mode {
    /// `Import` or `ImportedEdit`: dating and placement of an import.
    fn imports(self) -> bool {
        self != Mode::Normal
    }
}

/// Where an entry sits on its day, by the day's points (balances stated,
/// each named by `point_key`): before `next_points`, the day's points after
/// it, with the movements between; else after `prev_point`, the point just
/// before it, at `rank` among the entries after it (0 = right after it);
/// else after as many points as `points`. Other writes on the day may move
/// it among movements, never across a point. Defaults: earlier builds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntryPlace {
    pub account_id: String,
    pub date: NaiveDate,
    #[serde(default)]
    pub points: usize,
    #[serde(default)]
    pub rank: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prev_point: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub next_points: Vec<NextPoint>,
}

/// A point after an entry on its day, and how many movements lay between.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NextPoint {
    pub point: String,
    #[serde(default)]
    pub movements: usize,
}

/// What names a point for good: its operation (kept through edits), else
/// the entry itself (a balance typed before operations).
fn point_key(e: &Entry) -> &str {
    e.operation_id.as_deref().unwrap_or(&e.id)
}

/// How a replayed version lays its cash entries.
#[derive(Default)]
struct Layout {
    /// Used once each: an entry of the same account and day goes there.
    places: Vec<EntryPlace>,
    /// A buy or sale moves no cash (the restored version had none).
    unsettled: bool,
}

struct Ctx<'a> {
    op_id: &'a str,
    today: NaiveDate,
    now: DateTime<Utc>,
    kinds: Kinds,
    mode: Mode,
    places: RefCell<Vec<EntryPlace>>,
    unsettled: bool,
}

/// The places of the operation's cash entries, in the order of its effects.
pub(crate) fn entry_places(data: &AppData, op_id: &str) -> Vec<EntryPlace> {
    let Some(op) = data.operations.iter().find(|o| o.id == op_id) else { return Vec::new() };
    let kinds = kinds_of(data);
    op.effects
        .iter()
        .filter_map(|e| match e {
            Effect::Entry { entry_id } => data.entries.iter().position(|x| &x.id == entry_id),
            _ => None,
        })
        .map(|i| {
            let e = &data.entries[i];
            let same_day = |x: &&Entry| x.account_id == e.account_id && x.date == e.date;
            let earlier: Vec<&Entry> = data.entries[..i].iter().filter(same_day).collect();
            let points = earlier.iter().filter(|x| is_anchor(x, &kinds)).count();
            let rank = earlier.iter().rev().take_while(|x| !is_anchor(x, &kinds)).count();
            let prev_point = earlier.iter().rev().find(|x| is_anchor(x, &kinds)).map(|x| point_key(x).to_string());
            let mut movements = 0;
            let mut next_points = Vec::new();
            for x in data.entries[i + 1..].iter().filter(same_day) {
                if is_anchor(x, &kinds) {
                    next_points.push(NextPoint { point: point_key(x).to_string(), movements });
                } else {
                    movements += 1;
                }
            }
            EntryPlace { account_id: e.account_id.clone(), date: e.date, points, rank, prev_point, next_points }
        })
        .collect()
}

/// Index where an entry goes back to its place: before the earliest (as the
/// day stands) of its next points still there, as many movements before it
/// as there were; else after its previous point if it remains, else after as
/// many points as before, at its rank. Never across a point: clamped to the
/// stretch. `None`: the evening (no point after).
fn index_at_place(data: &AppData, kinds: &Kinds, place: &EntryPlace) -> Option<usize> {
    let day: Vec<usize> = data
        .entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.account_id == place.account_id && e.date == place.date)
        .map(|(i, _)| i)
        .collect();
    // Positions in `day` of the day's points.
    let points: Vec<usize> = (0..day.len()).filter(|k| is_anchor(&data.entries[day[*k]], kinds)).collect();
    let key_at = |k: usize| point_key(&data.entries[day[k]]);
    let following = points.iter().copied().find_map(|k| {
        place.next_points.iter().find(|n| n.point == key_at(k)).map(|n| (k, n.movements))
    });
    if let Some((next, movements)) = following {
        let start = points.iter().copied().take_while(|k| *k < next).last().map_or(0, |k| k + 1);
        return day.get(next - movements.min(next - start)).copied();
    }
    let find = |key: &Option<String>| {
        let key = key.as_deref()?;
        points.iter().copied().find(|k| key_at(*k) == key)
    };
    let next_after = |start: usize| points.iter().copied().find(|k| *k >= start).unwrap_or(day.len());
    let (start, end) = if let Some(prev) = find(&place.prev_point) {
        (prev + 1, next_after(prev + 1))
    } else {
        // After the `points`-th point of the day (the last one if fewer remain).
        let n = place.points.min(points.len());
        let start = if n == 0 { 0 } else { points[n - 1] + 1 };
        (start, next_after(start))
    };
    day.get(start + place.rank.min(end - start)).copied()
}

/// Espèces juste avant la position (date, rang) : la saisie précédente du
/// compte, sinon le solde initial. `rank = usize::MAX` : au soir du jour.
fn cash_before(data: &AppData, account: &Account, date: NaiveDate, rank: usize) -> f64 {
    data.entries
        .iter()
        .enumerate()
        .filter(|(j, e)| e.account_id == account.id && (e.date, *j) < (date, rank))
        .max_by_key(|(j, e)| (e.date, *j))
        .map_or(account.initial_balance, |(_, e)| e.balance)
}

/// Rang de la première ancre du compte au jour `date`.
fn first_anchor_on(data: &AppData, kinds: &Kinds, account_id: &str, date: NaiveDate) -> Option<usize> {
    data.entries.iter().position(|e| e.account_id == account_id && e.date == date && is_anchor(e, kinds))
}

/// Ajoute une saisie au soir du jour `date` (après celles du jour) et décale
/// les saisies calculées qui suivent. Place gardée (`ctx.places`) : entre
/// les mêmes ancres du jour. Import : un mouvement du jour d'une ancre passe juste avant
/// elle. Import seul : des espèces négatives ne sont pas refusées.
fn insert_entry(
    data: &mut AppData,
    ctx: &Ctx,
    account_id: &str,
    date: NaiveDate,
    contribution: f64,
    deductible: bool,
    cash: Cash,
) -> Result<Effect, StorageError> {
    let kept = {
        let mut places = ctx.places.borrow_mut();
        let k = places.iter().position(|p| p.account_id == account_id && p.date == date);
        k.map(|k| places.remove(k))
    };
    let at = match (kept, &cash) {
        (Some(place), _) => index_at_place(data, &ctx.kinds, &place),
        (None, Cash::Delta(_)) if ctx.mode.imports() => first_anchor_on(data, &ctx.kinds, account_id, date),
        _ => None,
    };
    let before = cash_before(data, account(data, account_id)?, date, at.unwrap_or(usize::MAX));
    let (balance, lowers) = match cash {
        Cash::Delta(d) => (round2(before + d), d < 0.0),
        Cash::Balance(b) => (round2(b), b < before),
    };
    // From the entry now at `at` (it comes next), else after the day.
    let later = match at {
        Some(k) => std::iter::once(k).chain(entries_after(data, account_id, date, k)).collect(),
        None => entries_after(data, account_id, date, usize::MAX),
    };
    let negative = shift_computed(data, &ctx.kinds, &later, balance - before);
    if ctx.mode != Mode::Import {
        if let Some(day) = negative {
            return Err(conflict(format!("Espèces négatives le {} : vérifie les montants", fr(day))));
        }
        if lowers && balance < -CASH_EPS {
            return Err(conflict(format!("Espèces insuffisantes le {} : ajoute un versement", fr(date))));
        }
    }
    let id = Uuid::new_v4().to_string();
    let entry = Entry {
        id: id.clone(),
        account_id: account_id.to_string(),
        date,
        contribution,
        balance,
        deductible,
        modified_at: ctx.now,
        operation_id: Some(ctx.op_id.to_string()),
    };
    match at {
        Some(k) => data.entries.insert(k, entry),
        None => data.entries.push(entry),
    }
    Ok(Effect::Entry { entry_id: id })
}

/// Retire une saisie et décale d'autant les saisies calculées qui la suivaient.
/// Import : des espèces devenues négatives ne sont pas refusées (annulation
/// d'un import, quel que soit l'ordre d'application de ses lignes).
fn remove_entry(data: &mut AppData, kinds: &Kinds, entry_id: &str, mode: Mode) -> Result<(), StorageError> {
    let Some(i) = data.entries.iter().position(|e| e.id == entry_id) else { return Ok(()) };
    let (account_id, date, balance) = {
        let e = &data.entries[i];
        (e.account_id.clone(), e.date, e.balance)
    };
    if let Some(initial) = data.accounts.iter().find(|a| a.id == account_id).map(|a| a.initial_balance) {
        let before = data
            .entries
            .iter()
            .enumerate()
            .filter(|(j, e)| e.account_id == account_id && (e.date, *j) < (date, i))
            .max_by_key(|(j, e)| (e.date, *j))
            .map_or(initial, |(_, e)| e.balance);
        let later = entries_after(data, &account_id, date, i);
        let negative = shift_computed(data, kinds, &later, before - balance);
        if let (false, Some(day)) = (mode == Mode::Import, negative) {
            return Err(conflict(format!("Annulation impossible : espèces négatives le {}", fr(day))));
        }
    }
    data.entries.remove(i);
    Ok(())
}

/// Anciennes routes (app Mac pas à jour, saisie d'avant le journal) : une
/// saisie sans opération est un solde constaté, ajouté au soir de son jour ;
/// les saisies calculées qui suivent en repartent, comme pour une opération.
pub(super) fn push_legacy_entry(data: &mut AppData, entry: Entry) -> Result<(), StorageError> {
    let before = cash_at(data, account(data, &entry.account_id)?, entry.date);
    let later = entries_after(data, &entry.account_id, entry.date, usize::MAX);
    if let Some(day) = shift_computed(data, &kinds_of(data), &later, entry.balance - before) {
        return Err(conflict(format!("Espèces négatives le {} : vérifie les montants", fr(day))));
    }
    data.entries.push(entry);
    Ok(())
}

/// Retire une saisie par l'ancienne route. Celle d'une opération du journal
/// part avec l'opération seulement (sinon l'opération resterait et son
/// annulation défairait une seconde fois le total versé).
pub(super) fn remove_legacy_entry(data: &mut AppData, entry_id: &str) -> Result<Option<Entry>, StorageError> {
    let Some(entry) = data.entries.iter().find(|e| e.id == entry_id).cloned() else { return Ok(None) };
    if entry.operation_id.as_ref().is_some_and(|id| data.operations.iter().any(|o| &o.id == id)) {
        return Err(conflict("Saisie d'une opération : supprime l'opération depuis le journal du compte."));
    }
    remove_entry(data, &kinds_of(data), entry_id, Mode::Normal)?;
    Ok(Some(entry))
}

/// Le début de l'historique des parts du compte borne les dates des achats
/// et ventes (avant, la quantité de chaque ligne n'est pas connue).
fn check_coverage(data: &AppData, account_id: &str, date: NaiveDate, today: NaiveDate) -> Result<(), StorageError> {
    let lines: Vec<Position> = data.positions.iter().filter(|p| p.account_id == account_id).cloned().collect();
    if lines.is_empty() {
        return Ok(());
    }
    match crate::history::coverage_start(&lines) {
        Some(start) if date < start => Err(invalid(format!(
            "Date antérieure au début de l'historique des parts du compte (le {})",
            fr(start)
        ))),
        None if date < today => Err(invalid("Historique des parts incomplet : opération datée du jour seulement")),
        _ => Ok(()),
    }
}

/// Parts de la ligne au jour `date` avant l'opération (une ligne sans
/// historique : son total).
pub(crate) fn shares_base(p: &Position, date: NaiveDate) -> f64 {
    if p.shares_history.is_empty() {
        p.shares
    } else {
        p.shares_at(date).unwrap_or(0.0)
    }
}

/// Ajoute `delta` parts au jour `date` et après.
fn change_shares(data: &mut AppData, position_id: &str, date: NaiveDate, delta: f64) -> Result<Effect, StorageError> {
    let p = position_mut(data, position_id)?;
    let base = shares_base(p, date);
    let mut exact = Vec::new();
    let mut negative = None;
    for row in p.shares_history.iter_mut().filter(|r| r.date >= date) {
        let before = row.shares;
        row.shares = add_shares(before, delta);
        if !shares_invert(before, row.shares, delta) {
            exact.push(Exact { date: Some(row.date), before, after: row.shares });
        }
        if row.shares < 0.0 {
            negative = negative.or(Some(row.date));
        }
    }
    let row_created = !p.shares_history.iter().any(|r| r.date == date);
    if row_created {
        let shares = add_shares(base, delta);
        if shares < 0.0 {
            negative = negative.or(Some(date));
        }
        let at = p.shares_history.iter().position(|r| r.date > date).unwrap_or(p.shares_history.len());
        p.shares_history.insert(at, SharesAt { date, shares });
    }
    let before = p.shares;
    p.shares = add_shares(before, delta);
    if !shares_invert(before, p.shares, delta) {
        exact.push(Exact { date: None, before, after: p.shares });
    }
    if p.shares < 0.0 {
        negative = negative.or(Some(date));
    }
    if let Some(day) = negative {
        return Err(conflict(format!("Parts négatives le {} : vérifie les quantités", fr(day))));
    }
    Ok(Effect::Shares { position_id: position_id.to_string(), date, delta, row_created, exact })
}

/// `created_line` : la même opération a créé la ligne (avant elle, 0 part).
/// Rend vrai si l'événement que l'opération avait créé reste (une autre
/// opération du même jour l'a aussi changé).
fn undo_shares(
    data: &mut AppData,
    position_id: &str,
    date: NaiveDate,
    delta: f64,
    row_created: bool,
    exact: &[Exact],
    created_line: bool,
) -> Result<bool, StorageError> {
    let Some(p) = data.positions.iter_mut().find(|p| p.id == position_id) else { return Ok(false) };
    let restore = |at: Option<NaiveDate>, v: f64| {
        exact
            .iter()
            .find(|x| x.date == at && x.after.to_bits() == v.to_bits())
            .map_or_else(|| add_shares(v, -delta), |x| x.before)
    };
    let mut negative = None;
    for row in p.shares_history.iter_mut().filter(|r| r.date >= date) {
        row.shares = restore(Some(row.date), row.shares);
        if row.shares < 0.0 {
            negative = negative.or(Some(row.date));
        }
    }
    p.shares = restore(None, p.shares);
    if p.shares < 0.0 {
        negative = negative.or(Some(date));
    }
    if let Some(day) = negative {
        return Err(conflict(format!("Annulation impossible : parts négatives le {}", fr(day))));
    }
    // L'événement créé disparaît s'il ne dit plus rien : égal à la quantité
    // d'avant (une autre opération du même jour l'a sinon changé).
    if row_created {
        if let Some(k) = p.shares_history.iter().position(|r| r.date == date) {
            let earlier = p
                .shares_history
                .iter()
                .enumerate()
                .filter(|(j, r)| *j != k && r.date < date)
                .max_by_key(|(j, r)| (r.date, *j))
                .map(|(_, r)| r.shares);
            let base = match earlier {
                Some(s) => s,
                // Ligne sans historique daté avant l'opération : son total.
                None if p.shares_history.len() == 1 && !created_line => p.shares,
                None => 0.0,
            };
            if (p.shares_history[k].shares - base).abs() <= SHARES_EPS {
                p.shares_history.remove(k);
                return Ok(false);
            }
            return Ok(true);
        }
    }
    Ok(false)
}

/// PRU après l'achat de `n` parts au cours `price`.
fn blended(s0: f64, a0: f64, n: f64, cost: f64, fallback: f64) -> f64 {
    let total = s0 + n;
    if total > SHARES_EPS {
        round6(((s0 * a0 + cost) / total).max(0.0))
    } else {
        fallback
    }
}

/// `shares` : parts de la ligne avant l'opération ; `basis` : coût que
/// l'opération mélange au PRU (0 : vente, PRU saisi).
fn set_avg(data: &mut AppData, position_id: &str, after: f64, basis: f64, shares: f64) -> Result<Effect, StorageError> {
    let p = position_mut(data, position_id)?;
    let before = p.avg_cost;
    p.avg_cost = after;
    Ok(Effect::AvgCost { position_id: position_id.to_string(), before, after, basis, shares })
}

/// PRU après l'opération, rejouée sur le PRU `p` et les `shares` parts d'avant :
/// un achat (ou un dividende réinvesti) mélange son coût, une vente garde le
/// PRU, un relevé ou une correction de ligne le fixe (`set`).
fn replayed_avg(kind: OpKind, p: f64, shares: f64, added: f64, basis: f64, set: f64) -> f64 {
    match kind {
        OpKind::Buy | OpKind::Dividend => blended(shares, p, added, basis, p),
        OpKind::Sell => p,
        _ => set,
    }
}

/// Parts ajoutées à la ligne par l'opération.
fn shares_added(op: &Operation, line: &str) -> f64 {
    op.effects
        .iter()
        .map(|e| match e {
            Effect::Shares { position_id, delta, .. } if position_id == line => *delta,
            _ => 0.0,
        })
        .sum()
}

/// (avant, après, coût, parts d'avant) de l'effet PRU de l'opération sur la ligne.
fn avg_of(op: &Operation, line: &str) -> Option<(f64, f64, f64, f64)> {
    op.effects.iter().find_map(|e| match e {
        Effect::AvgCost { position_id, before, after, basis, shares } if position_id == line => {
            Some((*before, *after, *basis, *shares))
        }
        _ => None,
    })
}

fn avg_mut<'a>(op: &'a mut Operation, line: &str) -> Option<(&'a mut f64, &'a mut f64, f64, &'a mut f64)> {
    op.effects.iter_mut().find_map(|e| match e {
        Effect::AvgCost { position_id, before, after, basis, shares } if position_id == line => {
            Some((before, after, *basis, shares))
        }
        _ => None,
    })
}

fn lines_of(op: &Operation, out: &mut Vec<String>) {
    for e in &op.effects {
        if let Effect::Shares { position_id, .. } | Effect::AvgCost { position_id, .. } = e {
            if !out.contains(position_id) {
                out.push(position_id.clone());
            }
        }
    }
}

/// PRU de chaque ligne de `old`, qui a quitté le rang `at` du journal (et de
/// l'opération qui l'y remplace, `inserted`) : rejoué dans l'ordre du journal
/// à partir de ce rang, sur les parts que chaque opération a vues, moins
/// celles de `old`, plus celles de la remplaçante. `prev` : PRU des lignes
/// avant le changement. Un PRU changé à la main entre deux opérations (ou
/// après la dernière) est gardé.
fn rechain(data: &mut AppData, at: usize, old: &Operation, inserted: bool, prev: &HashMap<String, f64>) {
    let mut lines = Vec::new();
    lines_of(old, &mut lines);
    if inserted {
        lines_of(&data.operations[at], &mut lines);
    }
    let later = at + usize::from(inserted);
    for line in lines {
        let Some(&now) = prev.get(&line) else { continue };
        if !data.positions.iter().any(|p| p.id == line) {
            continue;
        }
        let old_avg = avg_of(old, &line);
        let added = if inserted { shares_added(&data.operations[at], &line) } else { 0.0 };
        let net = added - shares_added(old, &line);
        if net != 0.0 {
            for op in &mut data.operations[later..] {
                if let Some((_, _, _, shares)) = avg_mut(op, &line) {
                    *shares = add_shares(*shares, net);
                }
            }
        }
        let next_before = data.operations[later..].iter().find_map(|o| avg_of(o, &line)).map(|a| a.0);
        let mut p = old_avg.map(|a| a.0).or(next_before).unwrap_or(now);
        // PRU d'avant que les opérations suivantes ont vu : s'il diffère du
        // leur, il a été changé à la main entre-temps.
        let mut link = old_avg.map_or(p, |a| a.1);
        if inserted {
            let after_ops: f64 = data.operations[later..].iter().map(|o| shares_added(o, &line)).sum();
            let new = &mut data.operations[at];
            let kind = new.kind;
            if let Some((before, after, basis, shares)) = avg_mut(new, &line) {
                *shares = old_avg.map_or_else(|| add_shares(*shares, -after_ops), |a| a.3);
                *before = p;
                *after = replayed_avg(kind, p, *shares, added, basis, *after);
                p = *after;
            }
        }
        for op in &mut data.operations[later..] {
            let (kind, n) = (op.kind, shares_added(op, &line));
            let Some((before, after, basis, shares)) = avg_mut(op, &line) else { continue };
            if before.to_bits() != link.to_bits() {
                p = *before;
            }
            link = *after;
            *before = p;
            *after = replayed_avg(kind, p, *shares, n, basis, *after);
            p = *after;
        }
        if let Some(pos) = data.positions.iter_mut().find(|x| x.id == line) {
            pos.avg_cost = if link.to_bits() == now.to_bits() { p } else { now };
        }
    }
}

fn add_deposits(data: &mut AppData, account_id: &str, amount: f64) -> Option<Effect> {
    let td = data.accounts.iter_mut().find(|a| a.id == account_id)?.total_deposits.as_mut()?;
    let before = *td;
    *td += amount;
    let after = *td;
    let exact = ((after - amount).to_bits() != before.to_bits()).then_some(Exact { date: None, before, after });
    Some(Effect::TotalDeposits { account_id: account_id.to_string(), delta: amount, exact })
}

fn undo_deposits(data: &mut AppData, account_id: &str, delta: f64, exact: &Option<Exact>) {
    let Some(td) = data.accounts.iter_mut().find(|a| a.id == account_id).and_then(|a| a.total_deposits.as_mut()) else {
        return;
    };
    *td = match exact {
        Some(x) if x.after.to_bits() == td.to_bits() => x.before,
        // Comme delete_entry : borné à 0 si le total a été baissé à la main entre-temps.
        _ => clean((*td - delta).max(0.0)),
    };
}

/// Cours saisi d'une ligne au jour `date` (un par ticker et par jour : le
/// précédent du même jour est gardé dans l'effet, rendu à l'annulation).
fn set_manual_quote(data: &mut AppData, position_id: &str, date: NaiveDate, price: f64) -> Result<Effect, StorageError> {
    let ticker = position(data, position_id)?.ticker.clone();
    let price = round6(price);
    let before = data.manual_quotes.entry(ticker.clone()).or_default().insert(date, price);
    Ok(Effect::ManualQuote { ticker, date, price, before })
}

/// Rend le cours d'avant, si le cours saisi est toujours là (un relevé du
/// même jour fait depuis l'a remplacé : c'est le sien qui fait foi).
fn undo_manual_quote(data: &mut AppData, ticker: &str, date: NaiveDate, price: f64, before: Option<f64>) {
    let Some(book) = data.manual_quotes.get_mut(ticker) else { return };
    if book.get(&date).map(|p| p.to_bits()) != Some(price.to_bits()) {
        return;
    }
    match before {
        Some(b) => {
            book.insert(date, b);
        }
        None => {
            book.remove(&date);
        }
    }
    if book.is_empty() {
        data.manual_quotes.remove(ticker);
    }
}

fn targets_position(e: &Effect, id: &str) -> bool {
    match e {
        Effect::PositionCreated { position_id }
        | Effect::Shares { position_id, .. }
        | Effect::AvgCost { position_id, .. }
        | Effect::AssetClass { position_id, .. } => position_id == id,
        _ => false,
    }
}

/// Une ligne créée part avec l'opération, sauf si une autre opération la
/// vise ou si elle garde des parts ou un historique venus d'ailleurs.
fn undo_created(data: &mut AppData, op_id: &str, position_id: &str) {
    let targeted =
        data.operations.iter().any(|o| o.id != op_id && o.effects.iter().any(|e| targets_position(e, position_id)));
    if targeted {
        return;
    }
    if let Some(i) = data.positions.iter().position(|p| p.id == position_id) {
        let p = &data.positions[i];
        if p.shares_history.is_empty() && p.shares.abs() <= SHARES_EPS {
            data.positions.remove(i);
        }
    }
}

// ---------------------------------------------------------------------------
// Application d'une opération (un profil)
// ---------------------------------------------------------------------------

struct Applied {
    date: NaiveDate,
    account_id: Option<String>,
    effects: Vec<Effect>,
}

/// Mouvement d'espèces au jour `date` : jamais avant le dernier solde constaté
/// (sauf import).
fn check_movement(data: &AppData, ctx: &Ctx, account_id: &str, date: NaiveDate) -> Result<(), StorageError> {
    check_date(date, ctx.today)?;
    account(data, account_id)?;
    match anchored_before(data, ctx, account_id, date) {
        Some(last) => Err(invalid(format!("Date antérieure au dernier relevé du compte (le {})", fr(last)))),
        None => Ok(()),
    }
}

/// The account's last balance point when `date` precedes it; never with an
/// import's dating (the movement then shifts the computed entries up to the
/// next point).
fn anchored_before(data: &AppData, ctx: &Ctx, account_id: &str, date: NaiveDate) -> Option<NaiveDate> {
    if ctx.mode.imports() {
        return None;
    }
    last_anchor(data, &ctx.kinds, account_id).filter(|last| date < *last)
}

/// Un mouvement simple : saisie calculée (et total versé pour un versement).
fn movement(
    data: &mut AppData,
    ctx: &Ctx,
    account_id: &str,
    date: NaiveDate,
    delta: f64,
    contribution: f64,
    deductible: bool,
) -> Result<Applied, StorageError> {
    check_movement(data, ctx, account_id, date)?;
    let mut effects = vec![insert_entry(data, ctx, account_id, date, contribution, deductible, Cash::Delta(delta))?];
    if contribution > 0.0 {
        effects.extend(add_deposits(data, account_id, contribution));
    }
    Ok(Applied { date, account_id: Some(account_id.to_string()), effects })
}

fn apply_in(data: &mut AppData, op: &Op, ctx: &Ctx, reuse_line: Option<&str>) -> Result<Applied, StorageError> {
    match op {
        Op::Deposit { account_id, date, amount, deductible } => {
            let x = amount_of(*amount)?;
            movement(data, ctx, account_id, *date, x, x, *deductible)
        }
        Op::Withdrawal { account_id, date, amount } => {
            let x = amount_of(*amount)?;
            movement(data, ctx, account_id, *date, -x, -x, false)
        }
        Op::Fee { account_id, date, amount } => {
            let x = amount_of(*amount)?;
            movement(data, ctx, account_id, *date, -x, 0.0, false)
        }
        Op::Interest { account_id, date, amount } | Op::Dividend { account_id, date, amount, reinvest: None } => {
            let x = amount_of(*amount)?;
            movement(data, ctx, account_id, *date, x, 0.0, false)
        }
        Op::Dividend { account_id, date, amount, reinvest: Some(r) } => {
            let x = amount_of(*amount)?;
            let price = positive(r.price, "Cours")?;
            check_date(*date, ctx.today)?;
            account(data, account_id)?;
            let (s0, a0) = line_of(data, &r.position_id, account_id)?;
            check_coverage(data, account_id, *date, ctx.today)?;
            let n = x / price;
            let mut effects = vec![change_shares(data, &r.position_id, *date, n)?];
            effects.push(set_avg(data, &r.position_id, blended(s0, a0, n, x, a0), x, s0)?);
            Ok(Applied { date: *date, account_id: Some(account_id.clone()), effects })
        }
        Op::Correction { account_id, date, balance } => {
            check_date(*date, ctx.today)?;
            let b = non_negative(*balance, "Solde")?;
            let effects = vec![insert_entry(data, ctx, account_id, *date, 0.0, false, Cash::Balance(b))?];
            Ok(Applied { date: *date, account_id: Some(account_id.clone()), effects })
        }
        Op::Releve { account_id, date, balance, contribution, deductible, positions } => {
            check_date(*date, ctx.today)?;
            account(data, account_id)?;
            let b = non_negative(*balance, "Solde")?;
            let c = round2(finite(*contribution, "Versement")?);
            let mut seen = std::collections::HashSet::new();
            for line in positions {
                line_of(data, &line.position_id, account_id)?;
                non_negative(line.shares, "Parts")?;
                if let Some(a) = line.avg_cost {
                    non_negative(a, "PRU")?;
                }
                if let Some(p) = line.price {
                    positive(p, "Cours")?;
                }
                if !seen.insert(line.position_id.as_str()) {
                    return Err(invalid(format!("Ligne en double dans le relevé : « {} »", line.position_id)));
                }
            }
            if !positions.is_empty() {
                check_coverage(data, account_id, *date, ctx.today)?;
            }
            let mut effects = vec![insert_entry(data, ctx, account_id, *date, c, *deductible, Cash::Balance(b))?];
            if c > 0.0 {
                effects.extend(add_deposits(data, account_id, c));
            }
            for line in positions {
                let (s0, a0) = line_of(data, &line.position_id, account_id)?;
                let delta = clean(line.shares) - shares_base(position(data, &line.position_id)?, *date);
                if delta.abs() > SHARES_EPS {
                    effects.push(change_shares(data, &line.position_id, *date, delta)?);
                }
                if let Some(a) = line.avg_cost.map(clean).filter(|a| a.to_bits() != a0.to_bits()) {
                    effects.push(set_avg(data, &line.position_id, a, 0.0, s0)?);
                }
                if let Some(p) = line.price {
                    effects.push(set_manual_quote(data, &line.position_id, *date, p)?);
                }
            }
            Ok(Applied { date: *date, account_id: Some(account_id.clone()), effects })
        }
        Op::Buy { account_id, date, position_id, new_line, shares, price, deposit, paid, fees, deductible } => {
            check_date(*date, ctx.today)?;
            account(data, account_id)?;
            let n = positive(*shares, "Parts")?;
            let p = positive(*price, "Cours")?;
            let dep = round2(non_negative(*deposit, "Versement")?);
            let fees = round2(non_negative(*fees, "Frais")?);
            if !*paid && dep > 0.0 {
                return Err(invalid("Versement sans règlement : une ligne déjà détenue ne se paie pas"));
            }
            let anchored = anchored_before(data, ctx, account_id, *date);
            if let (true, Some(last), true) = (*paid, anchored, dep > 0.0) {
                return Err(invalid(format!(
                    "Versement impossible avant le dernier relevé du compte (le {})",
                    fr(last)
                )));
            }
            check_coverage(data, account_id, *date, ctx.today)?;
            let mut effects = Vec::new();
            let target = match (position_id, new_line) {
                (Some(id), None) => {
                    line_of(data, id, account_id)?;
                    id.clone()
                }
                (None, Some(line)) => match reuse_line.filter(|id| data.positions.iter().any(|x| x.id == *id)) {
                    // Modification d'un achat dont la ligne est gardée (d'autres opérations la visent).
                    Some(id) => {
                        line_of(data, id, account_id)?;
                        id.to_string()
                    }
                    None => {
                        let ticker = line.ticker.trim();
                        if ticker.is_empty() {
                            return Err(invalid("Nouvelle ligne : symbole manquant"));
                        }
                        let label = if line.label.trim().is_empty() { ticker } else { line.label.trim() };
                        let id = reuse_line.map_or_else(|| Uuid::new_v4().to_string(), str::to_string);
                        data.positions.push(Position {
                            id: id.clone(),
                            account_id: account_id.clone(),
                            ticker: ticker.to_string(),
                            label: label.to_string(),
                            shares: 0.0,
                            avg_cost: p,
                            shares_history: Vec::new(),
                            asset_class: line.asset_class,
                            modified_at: ctx.now,
                        });
                        effects.push(Effect::PositionCreated { position_id: id.clone() });
                        id
                    }
                },
                _ => return Err(invalid("Achat : une ligne détenue (position_id) ou une nouvelle ligne (new_line)")),
            };
            let (s0, a0) = line_of(data, &target, account_id)?;
            effects.push(change_shares(data, &target, *date, n)?);
            let basis = n * p + fees;
            effects.push(set_avg(data, &target, blended(s0, a0, n, basis, p), basis, s0)?);
            if *paid && anchored.is_none() && !ctx.unsettled {
                if dep > 0.0 {
                    effects.push(insert_entry(data, ctx, account_id, *date, dep, *deductible, Cash::Delta(dep))?);
                    effects.extend(add_deposits(data, account_id, dep));
                }
                let cost = round2(n * p + fees);
                if cost > 0.0 {
                    effects.push(insert_entry(data, ctx, account_id, *date, 0.0, false, Cash::Delta(-cost))?);
                }
            }
            Ok(Applied { date: *date, account_id: Some(account_id.clone()), effects })
        }
        Op::Sell { account_id, date, position_id, shares, price, fees } => {
            check_date(*date, ctx.today)?;
            account(data, account_id)?;
            let n = positive(*shares, "Parts")?;
            let p = positive(*price, "Cours")?;
            let fees = round2(non_negative(*fees, "Frais")?);
            if fees > round2(n * p) {
                return Err(invalid("Frais supérieurs au produit de la vente"));
            }
            let (s0, a0) = line_of(data, position_id, account_id)?;
            check_coverage(data, account_id, *date, ctx.today)?;
            let mut effects = vec![change_shares(data, position_id, *date, -n)?];
            effects.push(set_avg(data, position_id, a0, 0.0, s0)?);
            let anchored = anchored_before(data, ctx, account_id, *date).is_some();
            let proceeds = round2(n * p - fees);
            if !anchored && !ctx.unsettled && proceeds > 0.0 {
                effects.push(insert_entry(data, ctx, account_id, *date, 0.0, false, Cash::Delta(proceeds))?);
            }
            Ok(Applied { date: *date, account_id: Some(account_id.clone()), effects })
        }
        Op::PositionFix { position_id, shares, avg_cost, asset_class } => {
            let target = non_negative(*shares, "Parts")?;
            let avg = non_negative(*avg_cost, "PRU")?;
            let (account_id, s0, a0, class0) = {
                let p = position(data, position_id)?;
                (p.account_id.clone(), p.shares, p.avg_cost, p.asset_class)
            };
            let date = ctx.today;
            let mut effects = Vec::new();
            let delta = target - shares_base(position(data, position_id)?, date);
            if delta.abs() > SHARES_EPS {
                effects.push(change_shares(data, position_id, date, delta)?);
            }
            if avg.to_bits() != a0.to_bits() {
                effects.push(set_avg(data, position_id, avg, 0.0, s0)?);
            }
            if let Some(class) = (*asset_class).filter(|c| Some(*c) != class0) {
                position_mut(data, position_id)?.asset_class = Some(class);
                effects.push(Effect::AssetClass { position_id: position_id.clone(), before: class0 });
            }
            Ok(Applied { date, account_id: Some(account_id), effects })
        }
        Op::PropertyValuation { .. } => unreachable!("relevé de bien : apply_valuation"),
    }
}

/// Événement de parts dont la création passe d'une opération annulée à une
/// autre du même jour : (opération, ligne, jour).
type Handover = (String, String, NaiveDate);

fn undo_effect(
    data: &mut AppData,
    kinds: &Kinds,
    record: &Operation,
    effect: &Effect,
    handovers: &mut Vec<Handover>,
    mode: Mode,
) -> Result<(), StorageError> {
    match effect {
        Effect::Entry { entry_id } => remove_entry(data, kinds, entry_id, mode)?,
        Effect::PositionCreated { position_id } => undo_created(data, &record.id, position_id),
        Effect::Shares { position_id, date, delta, row_created, exact } => {
            let created_line = record
                .effects
                .iter()
                .any(|e| matches!(e, Effect::PositionCreated { position_id: p } if p == position_id));
            let kept = undo_shares(data, position_id, *date, *delta, *row_created, exact, created_line)?;
            // L'événement reste pour une autre opération du même jour : c'est
            // elle qui le retirera, sinon il survivrait aussi à son annulation.
            if kept && !created_line {
                let heir = data.operations.iter_mut().filter(|o| o.id != record.id).find_map(|o| {
                    let id = o.id.clone();
                    o.effects.iter_mut().find_map(|e| match e {
                        Effect::Shares { position_id: p, date: day, row_created, .. }
                            if p == position_id && day == date =>
                        {
                            Some((id.clone(), row_created))
                        }
                        _ => None,
                    })
                });
                if let Some((id, flag)) = heir {
                    *flag = true;
                    handovers.push((id, position_id.clone(), *date));
                }
            }
        }
        // Rejoué dans l'ordre du journal une fois l'opération retirée (`rechain`).
        Effect::AvgCost { .. } => {}
        Effect::AssetClass { position_id, before } => {
            if let Some(p) = data.positions.iter_mut().find(|p| &p.id == position_id) {
                p.asset_class = *before;
            }
        }
        Effect::TotalDeposits { account_id, delta, exact } => undo_deposits(data, account_id, *delta, exact),
        Effect::PropertyUpdate { update_id, replaced, .. } => undo_statement(data, update_id, replaced),
        Effect::ManualQuote { ticker, date, price, before } => undo_manual_quote(data, ticker, *date, *price, *before),
    }
    Ok(())
}

/// Retire le relevé `update_id` et rend ceux qu'il avait remplacés. Absent
/// (remplacé depuis par un relevé du même jour) : rien n'est rendu, sinon le
/// jour aurait deux relevés (cf. `hand_over_statement`).
fn undo_statement(data: &mut AppData, update_id: &str, replaced: &[ReplacedStatement]) {
    let Some(at) = data.property_updates.iter().position(|u| u.id == update_id) else { return };
    data.property_updates.remove(at);
    restore_statements(data, replaced);
}

/// `heir` avait remplacé le relevé `gone`, qu'on annule : il rendra à sa
/// place, le jour où on l'annulera, ce que `gone` avait remplacé — et plus
/// `gone`, qui reviendrait sinon orphelin de son opération. Rangs : ceux de
/// `heir` comptent sans `gone`, puis les relevés de `gone` reprennent les
/// leurs (comme une annulation de `gone` puis de `heir`).
fn hand_over(heir: &[ReplacedStatement], gone: &str, gone_replaced: &[ReplacedStatement]) -> Vec<ReplacedStatement> {
    let Some(k) = heir.iter().position(|r| r.update.id == gone) else { return heir.to_vec() };
    let at = heir[k].index;
    let mut out: Vec<ReplacedStatement> = heir
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != k)
        .map(|(_, r)| {
            let mut index = if r.index > at { r.index - 1 } else { r.index };
            for g in gone_replaced {
                if g.index <= index {
                    index += 1;
                }
            }
            ReplacedStatement { index, update: r.update.clone() }
        })
        .collect();
    out.extend(gone_replaced.iter().cloned());
    out.sort_by_key(|r| r.index);
    out
}

/// Le relevé `update_id` (copie `copy`) n'est plus là : une opération du
/// même jour l'a remplacé. Elle hérite de ce qu'il remplaçait, dans chaque
/// journal qui l'enregistre (deux appareils : Régis annule son relevé après
/// qu'Eva l'a remplacé, puis Eva annule le sien).
fn hand_over_statement(uow: &mut Uow<'_>, copy: &str, update_id: &str, replaced: &[ReplacedStatement]) -> Result<(), StorageError> {
    let lists = |o: &Operation| {
        o.effects.iter().any(|e| {
            matches!(e, Effect::PropertyUpdate { profile_id, replaced, .. }
                if profile_id == copy && replaced.iter().any(|r| r.update.id == update_id))
        })
    };
    let Some(heir) = uow.data(copy)?.operations.iter().find(|o| lists(o)).cloned() else { return Ok(()) };
    for p in holders(&heir, copy) {
        if p != copy && !uow.profile_exists(&p)? {
            continue;
        }
        let Some(rec) = uow.data_mut(&p)?.operations.iter_mut().find(|o| o.id == heir.id) else { continue };
        for e in &mut rec.effects {
            if let Effect::PropertyUpdate { profile_id, replaced: theirs, .. } = e {
                if profile_id == copy {
                    *theirs = hand_over(theirs, update_id, replaced);
                }
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Dans une écriture (plusieurs profils possibles)
// ---------------------------------------------------------------------------

/// Les profils qui enregistrent l'opération : le sien et ceux de ses relevés de bien.
fn holders(record: &Operation, profile: &str) -> Vec<String> {
    let mut out = vec![profile.to_string()];
    for e in &record.effects {
        if let Effect::PropertyUpdate { profile_id, .. } = e {
            if !out.contains(profile_id) {
                out.push(profile_id.clone());
            }
        }
    }
    out
}

fn apply_valuation(
    uow: &mut Uow<'_>,
    profile: &str,
    id: String,
    op: &Op,
    today: NaiveDate,
    now: DateTime<Utc>,
) -> Result<Operation, StorageError> {
    let Op::PropertyValuation { date, estimated_value, crd, targets } = op else {
        unreachable!("apply_valuation : relevé de bien seulement")
    };
    check_date(*date, today)?;
    let value = non_negative(*estimated_value, "Valeur du bien")?;
    let crd = crd.map(|c| non_negative(c, "Capital restant dû")).transpose()?;
    if !targets.iter().any(|t| t.profile_id == profile) {
        return Err(invalid("Le relevé doit viser un bien du profil"));
    }
    for (i, t) in targets.iter().enumerate() {
        validate_profile_id(&t.profile_id)?;
        if targets[..i].iter().any(|u| u.profile_id == t.profile_id) {
            return Err(invalid(format!("Profil visé deux fois : « {} »", t.profile_id)));
        }
        if !uow.profile_exists(&t.profile_id)? {
            return Err(StorageError::NotFound(format!("Profil introuvable : « {} »", t.profile_id)));
        }
    }
    let mut effects = Vec::new();
    for t in targets {
        let data = uow.data_mut(&t.profile_id)?;
        if !data.properties.iter().any(|p| p.id == t.property_id) {
            return Err(invalid(format!("Bien inconnu : « {} »", t.property_id)));
        }
        // Bien à crédit : pas de CRD saisi, l'échéancier fait foi. Lu avant le
        // remplacement : sans CRD saisi, celui du relevé remplacé reste.
        let crd = crate::property_equity::crd_to_store(data, &t.property_id, *date, crd);
        let replaced = take_same_day_statements(data, &t.property_id, *date);
        let update_id = Uuid::new_v4().to_string();
        data.property_updates.push(PropertyUpdate {
            id: update_id.clone(),
            property_id: t.property_id.clone(),
            date: *date,
            estimated_value: value,
            crd,
            modified_at: now,
            operation_id: Some(id.clone()),
        });
        effects.push(Effect::PropertyUpdate { profile_id: t.profile_id.clone(), update_id, replaced });
    }
    let record = Operation {
        id,
        kind: OpKind::PropertyValuation,
        date: *date,
        account_id: None,
        request: serde_json::to_value(op)?,
        effects,
        created_at: now,
        modified_at: now,
    };
    for t in targets {
        uow.data_mut(&t.profile_id)?.operations.push(record.clone());
    }
    Ok(record)
}

/// Applique `op` sous l'id `id` et l'enregistre au journal du profil (de
/// chaque profil visé pour un relevé de bien).
pub(super) fn apply_op(
    uow: &mut Uow<'_>,
    profile: &str,
    id: String,
    op: &Op,
    today: NaiveDate,
    now: DateTime<Utc>,
    reuse_line: Option<&str>,
) -> Result<Operation, StorageError> {
    apply_op_mode(uow, profile, id, op, today, now, reuse_line, Mode::Normal, Layout::default())
}

/// `apply_op` in the given mode.
#[allow(clippy::too_many_arguments)]
fn apply_op_mode(
    uow: &mut Uow<'_>,
    profile: &str,
    id: String,
    op: &Op,
    today: NaiveDate,
    now: DateTime<Utc>,
    reuse_line: Option<&str>,
    mode: Mode,
    layout: Layout,
) -> Result<Operation, StorageError> {
    if matches!(op, Op::PropertyValuation { .. }) {
        return apply_valuation(uow, profile, id, op, today, now);
    }
    let data = uow.data_mut(profile)?;
    let mut kinds = kinds_of(data);
    kinds.insert(id.clone(), op.kind());
    let places = RefCell::new(layout.places);
    let ctx = Ctx { op_id: &id, today, now, kinds, mode, places, unsettled: layout.unsettled };
    let applied = apply_in(data, op, &ctx, reuse_line)?;
    let record = Operation {
        id: id.clone(),
        kind: op.kind(),
        date: applied.date,
        account_id: applied.account_id,
        request: serde_json::to_value(op)?,
        effects: applied.effects,
        created_at: now,
        modified_at: now,
    };
    data.operations.push(record.clone());
    Ok(record)
}

/// Applique `op` dans l'écriture en cours, sous un id neuf (confirmation
/// d'une échéance : l'opération et l'échéance dans la même écriture).
pub(crate) fn apply_in_write(uow: &mut Uow<'_>, profile: &str, op: &Op, today: NaiveDate) -> Result<Operation, StorageError> {
    apply_in_write_mode(uow, profile, op, today, Mode::Normal)
}

/// `apply_in_write` in the given mode (an import: `Mode::Import`).
pub(crate) fn apply_in_write_mode(
    uow: &mut Uow<'_>,
    profile: &str,
    op: &Op,
    today: NaiveDate,
    mode: Mode,
) -> Result<Operation, StorageError> {
    apply_op_mode(uow, profile, Uuid::new_v4().to_string(), op, today, Utc::now(), None, mode, Layout::default())
}

/// L'échéance confirmée par l'opération `id` redevient due : l'opération
/// n'existe plus (supprimée, ou remplacée par une étape refaite).
fn release_occurrence(uow: &mut Uow<'_>, profile: &str, id: &str) -> Result<(), StorageError> {
    if uow.data(profile)?.plan_occurrences.iter().any(|o| o.operation_id.as_deref() == Some(id)) {
        uow.data_mut(profile)?.plan_occurrences.retain(|o| o.operation_id.as_deref() != Some(id));
    }
    Ok(())
}

/// Un achat programmé suit sa ligne : partie avec l'achat qui l'avait ouverte,
/// son plan part aussi (comme avec la suppression de la ligne).
fn drop_plans_of_gone_lines(uow: &mut Uow<'_>, profile: &str) -> Result<(), StorageError> {
    let data = uow.data(profile)?;
    let gone = |p: &crate::plans::RecurringPlan| {
        p.position_id.as_deref().is_some_and(|id| !data.positions.iter().any(|l| l.id == id))
    };
    let ids: Vec<String> = data.plans.iter().filter(|p| gone(p)).map(|p| p.id.clone()).collect();
    if !ids.is_empty() {
        super::ops::drop_plans_where(uow.data_mut(profile)?, |p| ids.contains(&p.id));
    }
    Ok(())
}

/// PRU de chaque ligne du profil.
fn avg_costs(data: &AppData) -> HashMap<String, f64> {
    data.positions.iter().map(|p| (p.id.clone(), p.avg_cost)).collect()
}

/// Ce que `undo` a défait : l'opération, sa place dans chaque journal, et
/// les événements de parts confiés à une autre opération.
struct Undone {
    record: Operation,
    places: Vec<(String, usize)>,
    handovers: Vec<Handover>,
}

/// Défait l'opération `id` du profil et la retire de chaque journal qui
/// l'enregistre. `rechain_avg` : rejouer aussi les PRU (une modification les
/// rejoue une fois la nouvelle version remise à sa place). `mode` : celui de
/// `remove_entry`.
fn undo(uow: &mut Uow<'_>, profile: &str, id: &str, rechain_avg: bool, mode: Mode) -> Result<Undone, StorageError> {
    let record = uow.data(profile)?.operations.iter().find(|o| o.id == id).cloned().ok_or_else(|| not_found(id))?;
    let kinds = kinds_of(uow.data(profile)?);
    let prev = avg_costs(uow.data(profile)?);
    let mut handovers = Vec::new();
    for effect in record.effects.iter().rev() {
        match effect {
            Effect::PropertyUpdate { profile_id, update_id, replaced } => {
                // Profil supprimé depuis : rien à défaire (et rien à recréer).
                if profile_id != profile && !uow.profile_exists(profile_id)? {
                    continue;
                }
                if uow.data(profile_id)?.property_updates.iter().any(|u| &u.id == update_id) {
                    undo_statement(uow.data_mut(profile_id)?, update_id, replaced);
                } else {
                    hand_over_statement(uow, profile_id, update_id, replaced)?;
                }
            }
            other => undo_effect(uow.data_mut(profile)?, &kinds, &record, other, &mut handovers, mode)?,
        }
    }
    let mut places = Vec::new();
    for p in holders(&record, profile) {
        if p != profile && !uow.profile_exists(&p)? {
            continue;
        }
        if let Some(i) = uow.data(&p)?.operations.iter().position(|o| o.id == id) {
            uow.data_mut(&p)?.operations.remove(i);
            places.push((p, i));
        }
    }
    if rechain_avg {
        if let Some(&(_, at)) = places.iter().find(|(p, _)| p == profile) {
            rechain(uow.data_mut(profile)?, at, &record, false, &prev);
        }
    }
    Ok(Undone { record, places, handovers })
}

/// Espèces vues par le client pour le compte des opérations (un seul) :
/// plus d'un demi-centime d'écart → 409 (quelqu'un a écrit entre-temps).
fn check_expected_cash(data: &AppData, ops: &[Op], expected: Option<f64>) -> Result<(), StorageError> {
    let Some(expected) = expected else { return Ok(()) };
    finite(expected, "Espèces attendues")?;
    let mut accounts: Vec<&str> = ops.iter().filter_map(|op| op.account(data)).collect();
    accounts.sort_unstable();
    accounts.dedup();
    let &[account_id] = accounts.as_slice() else {
        return Err(invalid("expected_cash : les opérations doivent viser un seul compte"));
    };
    let cash = latest_balance(data, account(data, account_id)?);
    if (cash - expected).abs() > CASH_EPS {
        return Err(conflict("Les espèces de ce compte ont changé entre-temps : recharge puis recommence."));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

/// Applique un lot en une écriture : `replaces` défaits (les plus récents
/// d'abord), puis chaque opération de `ops`. Une seule erreur et rien n'est
/// écrit. Rend les opérations créées.
pub fn apply_batch(store: &dyn Store, profile: &str, batch: Batch, today: NaiveDate) -> Result<Vec<Operation>, StorageError> {
    if batch.ops.is_empty() && batch.replaces.is_empty() {
        validate_profile_id(profile)?;
        return Err(invalid("Aucune opération"));
    }
    apply_batch_with(store, profile, batch, today, |_| Ok(Vec::new()))
}

/// `apply_batch`, avec `first` appliqué dans la même écriture après les
/// `replaces` et avant `ops` (Faire le point : les échéances confirmées, puis
/// le relevé qui les contient). Rend les opérations de `first`, puis celles de `ops`.
pub(crate) fn apply_batch_with(
    store: &dyn Store,
    profile: &str,
    batch: Batch,
    today: NaiveDate,
    first: impl FnOnce(&mut Uow<'_>) -> Result<Vec<Operation>, StorageError>,
) -> Result<Vec<Operation>, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let now = Utc::now();
        check_expected_cash(uow.data(profile)?, &batch.ops, batch.expected_cash)?;
        let mut replaced: Vec<(usize, &str)> = Vec::new();
        for id in &batch.replaces {
            let at = uow.data(profile)?.operations.iter().position(|o| &o.id == id).ok_or_else(|| not_found(id))?;
            if !replaced.iter().any(|(_, r)| *r == id.as_str()) {
                replaced.push((at, id.as_str()));
            }
        }
        replaced.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, id) in replaced {
            let mode = super::imports::mode_of(uow.data(profile)?, id);
            undo(uow, profile, id, true, mode)?;
            release_occurrence(uow, profile, id)?;
        }
        let mut created = first(uow)?;
        for op in &batch.ops {
            created.push(apply_op(uow, profile, Uuid::new_v4().to_string(), op, today, now, None)?);
        }
        drop_plans_of_gone_lines(uow, profile)?;
        Ok(created)
    })
}

/// Marque (ou démarque) l'opération `op_id` comme créatrice de l'événement
/// de parts du jour `day` de la ligne. Faux si elle ne le vise pas.
fn set_row_created(data: &mut AppData, op_id: &str, line: &str, day: NaiveDate, value: bool) -> bool {
    let Some(op) = data.operations.iter_mut().find(|o| o.id == op_id) else { return false };
    let Some(flag) = op.effects.iter_mut().find_map(|e| match e {
        Effect::Shares { position_id, date, row_created, .. } if position_id == line && *date == day => Some(row_created),
        _ => None,
    }) else {
        return false;
    };
    *flag = value;
    true
}

/// Modifie l'opération `id` : annulée puis rejouée sous le même id, à la même
/// place du journal, date de création gardée — en une écriture.
pub fn update_operation(
    store: &dyn Store,
    profile: &str,
    id: &str,
    replay: Replay,
    today: NaiveDate,
) -> Result<Operation, StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        check_expected_cash(uow.data(profile)?, std::slice::from_ref(&replay.op), replay.expected_cash)?;
        // An imported operation keeps the import's mode (dated before a point).
        let mode = super::imports::mode_of(uow.data(profile)?, id);
        update_in_write(uow, profile, id, &replay.op, today, mode)
    })
}

/// `update_operation` inside the current write, in the given mode (both for
/// undoing the old version and applying the new one): same id, same place in
/// the journal, PRU replayed. With an import's placement, an entry that keeps
/// its day keeps its place among the day's entries (the same side of a point).
pub(crate) fn update_in_write(
    uow: &mut Uow<'_>,
    profile: &str,
    id: &str,
    op: &Op,
    today: NaiveDate,
    mode: Mode,
) -> Result<Operation, StorageError> {
    update_in_write_at(uow, profile, id, op, today, mode, None)
}

/// `update_in_write`; `places`: the version put back (undoing an import's
/// fix) had exactly these cash entries. They go back to their places,
/// whatever the fix did to the date; with none, a buy or sale moves no cash
/// (typed before a point, it had none).
pub(crate) fn update_in_write_at(
    uow: &mut Uow<'_>,
    profile: &str,
    id: &str,
    op: &Op,
    today: NaiveDate,
    mode: Mode,
    places: Option<Vec<EntryPlace>>,
) -> Result<Operation, StorageError> {
    let now = Utc::now();
    let prev = avg_costs(uow.data(profile)?);
    let layout = match places {
        Some(places) => Layout { unsettled: places.is_empty(), places },
        None if mode.imports() => Layout { places: entry_places(uow.data(profile)?, id), unsettled: false },
        None => Layout::default(),
    };
    let Undone { record: old, places, handovers } = undo(uow, profile, id, false, mode)?;
    let created = old.effects.iter().find_map(|e| match e {
        Effect::PositionCreated { position_id } => Some(position_id.as_str()),
        _ => None,
    });
    let reuse = created.filter(|_| matches!(op, Op::Buy { new_line: Some(_), .. }));
    let new = apply_op_mode(uow, profile, id.to_string(), op, today, now, reuse, mode, layout)?;
    for p in holders(&new, profile) {
        let journal = &mut uow.data_mut(&p)?.operations;
        let Some(i) = journal.iter().rposition(|o| o.id == id) else { continue };
        let mut rec = journal.remove(i);
        rec.created_at = old.created_at;
        let at = places.iter().find(|(q, _)| *q == p).map_or(journal.len(), |(_, k)| (*k).min(journal.len()));
        journal.insert(at, rec);
    }
    let data = uow.data_mut(profile)?;
    let Some(at) = data.operations.iter().position(|o| o.id == id) else { return Ok(new) };
    // L'événement de parts confié à une autre opération du jour revient à
    // la nouvelle version quand elle le vise encore.
    for (heir, line, day) in &handovers {
        if set_row_created(data, id, line, *day, true) {
            set_row_created(data, heir, line, *day, false);
        }
    }
    rechain(data, at, &old, true, &prev);
    let updated = data.operations[at].clone();
    drop_plans_of_gone_lines(uow, profile)?;
    Ok(updated)
}

/// Supprime l'opération `id` (et ce qu'elle a fait), dans chaque profil.
pub fn delete_operation(store: &dyn Store, profile: &str, id: &str) -> Result<(), StorageError> {
    validate_profile_id(profile)?;
    write_with(store, |uow| {
        let mode = super::imports::mode_of(uow.data(profile)?, id);
        delete_in_write(uow, profile, id, mode)
    })
}

/// `delete_operation` inside the current write. `Mode::Import` (undoing an
/// import, in any order): cash going negative on the way is not refused.
pub(crate) fn delete_in_write(uow: &mut Uow<'_>, profile: &str, id: &str, mode: Mode) -> Result<(), StorageError> {
    undo(uow, profile, id, true, mode)?;
    release_occurrence(uow, profile, id)?;
    drop_plans_of_gone_lines(uow, profile)
}

#[cfg(test)]
mod tests {
    //! Les mêmes scénarios sur chaque backend (plan §6) : chaque genre,
    //! antidatage, vente totale, appliquer puis supprimer = état initial au
    //! bit près, lot invalide qui n'écrit rien, 409, bien commun.
    use super::*;
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::{epoch, EnvelopeType, NewEntry, Profile, Property};
    use crate::storage::ops;
    use crate::storage::store::preview_with;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    const TODAY: &str = "2026-11-12";

    fn today() -> NaiveDate {
        d(TODAY)
    }

    fn account(id: &str, envelope_type: EnvelopeType, initial_balance: f64, total_deposits: Option<f64>) -> Account {
        Account {
            id: id.into(),
            label: id.to_uppercase(),
            initial_balance,
            target: 0.0,
            color: "#7c6fd8".into(),
            target_history: HashMap::new(),
            total_deposits,
            envelope_type,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: epoch(),
            abroad: false, for_projects: None,
        }
    }

    fn line(id: &str, ticker: &str, shares: f64, avg_cost: f64, since: &str) -> Position {
        Position {
            id: id.into(),
            account_id: "pea".into(),
            ticker: ticker.into(),
            label: ticker.into(),
            shares,
            avg_cost,
            shares_history: vec![SharesAt { date: d(since), shares }],
            asset_class: None,
            modified_at: epoch(),
        }
    }

    fn property(id: &str) -> Property {
        Property { id: id.into(), label: "Maison".into(), purchase_price: 300_000.0, share: 0.5, modified_at: epoch(), purchase_date: None, usage: None }
    }

    fn update(id: &str, property_id: &str) -> PropertyUpdate {
        PropertyUpdate {
            id: id.into(),
            property_id: property_id.into(),
            date: d("2026-06-01"),
            estimated_value: 300_000.0,
            crd: Some(150_000.12),
            modified_at: epoch(),
            operation_id: None,
        }
    }

    /// Régis : un PEA (relevé du 31/01/2026 à 500, total versé non arrondi,
    /// deux lignes dont une quantité historique non arrondie), un livret,
    /// un bien commun avec Eva (une copie chacun).
    fn setup(s: &dyn Store) {
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None }).unwrap();
        ops::add_profile(s, Profile { id: "eva".into(), name: "Eva".into(), color: "#111".into(), birth_year: None }).unwrap();
        let regis = AppData {
            accounts: vec![
                account("pea", EnvelopeType::Pea, 0.0, Some(0.1 + 0.2)),
                account("livret", EnvelopeType::LivretA, 1000.0, None),
            ],
            entries: vec![Entry {
                id: "e0".into(),
                account_id: "pea".into(),
                date: d("2026-01-31"),
                contribution: 500.0,
                balance: 500.0,
                deductible: false,
                modified_at: epoch(),
                operation_id: None,
            }],
            positions: vec![
                line("cw8", "CW8.PA", 10.0, 400.0, "2026-01-15"),
                line("btc", "BTC-EUR", 7.972899999999999, 30.0, "2026-01-10"),
            ],
            properties: vec![property("maison")],
            property_updates: vec![update("u0", "maison")],
            ..AppData::empty()
        };
        let eva = AppData {
            properties: vec![property("maison-eva")],
            property_updates: vec![update("u0e", "maison-eva")],
            ..AppData::empty()
        };
        ops::replace_data(s, "regis", regis).unwrap();
        ops::replace_data(s, "eva", eva).unwrap();
    }

    /// L'état des deux profils, tel que sérialisé (comparé au bit près).
    fn snapshot(s: &dyn Store) -> String {
        serde_json::to_string_pretty(&(s.load_data("regis").unwrap(), s.load_data("eva").unwrap())).unwrap()
    }

    /// Comme `snapshot`, parts au milliardième : une quantité historique hors
    /// de cette grille (BTC 7.972899999999999) ne revient au bit près que si
    /// les opérations sont annulées en ordre inverse. Le reste (PRU compris)
    /// est comparé au bit près.
    fn snapshot_1e9(s: &dyn Store) -> String {
        let mut regis = s.load_data("regis").unwrap();
        for p in &mut regis.positions {
            p.shares = add_shares(p.shares, 0.0);
            for r in &mut p.shares_history {
                r.shares = add_shares(r.shares, 0.0);
            }
        }
        serde_json::to_string_pretty(&(regis, s.load_data("eva").unwrap())).unwrap()
    }

    fn run(s: &dyn Store, ops: Vec<Op>) -> Result<Vec<Operation>, StorageError> {
        apply_batch(s, "regis", Batch { ops, replaces: vec![], expected_cash: None }, today())
    }

    fn one(s: &dyn Store, op: Op) -> Operation {
        run(s, vec![op]).unwrap().remove(0)
    }

    fn regis(s: &dyn Store) -> AppData {
        s.load_data("regis").unwrap()
    }

    fn cash(data: &AppData) -> f64 {
        latest_balance(data, data.accounts.iter().find(|a| a.id == "pea").unwrap())
    }

    fn td(data: &AppData) -> f64 {
        data.accounts.iter().find(|a| a.id == "pea").unwrap().total_deposits.unwrap()
    }

    fn pos<'a>(data: &'a AppData, id: &str) -> &'a Position {
        data.positions.iter().find(|p| p.id == id).unwrap()
    }

    /// Soldes des saisies créées par l'opération, dans l'ordre.
    fn balances_of(data: &AppData, op: &Operation) -> Vec<(f64, f64)> {
        data.entries.iter().filter(|e| e.operation_id.as_deref() == Some(&op.id)).map(|e| (e.contribution, e.balance)).collect()
    }

    fn history(p: &Position) -> Vec<(String, f64)> {
        p.shares_history.iter().map(|r| (r.date.to_string(), r.shares)).collect()
    }

    fn deposit(date: &str, amount: f64) -> Op {
        Op::Deposit { account_id: "pea".into(), date: d(date), amount, deductible: false }
    }

    fn withdrawal(date: &str, amount: f64) -> Op {
        Op::Withdrawal { account_id: "pea".into(), date: d(date), amount }
    }

    fn buy(date: &str, position: &str, shares: f64, price: f64, deposit: f64) -> Op {
        Op::Buy {
            account_id: "pea".into(),
            date: d(date),
            position_id: Some(position.into()),
            new_line: None,
            shares,
            price,
            deposit,
            paid: true,
            fees: 0.0,
            deductible: false,
        }
    }

    fn buy_new(ticker: &str, shares: f64, price: f64, paid: bool) -> Op {
        Op::Buy {
            account_id: "pea".into(),
            date: today(),
            position_id: None,
            new_line: Some(NewLine { ticker: ticker.into(), label: String::new(), asset_class: None }),
            shares,
            price,
            deposit: 0.0,
            paid,
            fees: 0.0,
            deductible: false,
        }
    }

    fn sell(date: &str, position: &str, shares: f64, price: f64) -> Op {
        Op::Sell { account_id: "pea".into(), date: d(date), position_id: position.into(), shares, price, fees: 0.0 }
    }

    fn valuation(targets: &[(&str, &str)]) -> Op {
        valuation_on(TODAY, 320_000.0, None, targets)
    }

    fn valuation_on(date: &str, value: f64, crd: Option<f64>, targets: &[(&str, &str)]) -> Op {
        Op::PropertyValuation {
            date: d(date),
            estimated_value: value,
            crd,
            targets: targets
                .iter()
                .map(|(p, x)| ValuationTarget { profile_id: p.to_string(), property_id: x.to_string() })
                .collect(),
        }
    }

    /// Relevés du bien `property` datés `date` : (id, valeur, CRD, opération).
    fn statements_on(data: &AppData, property: &str, date: &str) -> Vec<(String, f64, Option<f64>, Option<String>)> {
        data.property_updates
            .iter()
            .filter(|u| u.property_id == property && u.date == d(date))
            .map(|u| (u.id.clone(), u.estimated_value, u.crd, u.operation_id.clone()))
            .collect()
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    fn fee(date: &str, amount: f64) -> Op {
        Op::Fee { account_id: "pea".into(), date: d(date), amount }
    }

    fn fee_lowers_cash_not_deposits(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = regis(s);
        let (cash0, td0) = (cash(&before), td(&before));
        one(s, fee(TODAY, 1.99));
        let after = regis(s);
        assert_eq!(cash(&after), round2(cash0 - 1.99));
        assert_eq!(td(&after).to_bits(), td0.to_bits(), "un frais n'est pas un retrait");
        assert!(run(s, vec![fee(TODAY, 0.0)]).is_err());
    }

    fn fee_then_delete_restores_state(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let op = one(s, fee(TODAY, 1.99));
        assert_ne!(snapshot(s), initial);
        delete_operation(s, "regis", &op.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    fn sell_fees_reduce_proceeds_keep_avg(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let cash0 = cash(&regis(s));
        let sale = Op::Sell {
            account_id: "pea".into(),
            date: today(),
            position_id: "cw8".into(),
            shares: 5.0,
            price: 41.20,
            fees: 1.99,
        };
        let initial = snapshot(s);
        let op = one(s, sale);
        let data = regis(s);
        assert_eq!(cash(&data), round2(cash0 + 204.01));
        assert_eq!(pos(&data, "cw8").avg_cost, 400.0, "PRU inchangé");
        assert_eq!(pos(&data, "cw8").shares, 5.0);
        delete_operation(s, "regis", &op.id).unwrap();
        assert_eq!(snapshot(s), initial);
        let too_much = Op::Sell {
            account_id: "pea".into(),
            date: today(),
            position_id: "cw8".into(),
            shares: 1.0,
            price: 10.0,
            fees: 10.01,
        };
        assert!(run(s, vec![too_much]).is_err());
        assert_eq!(snapshot(s), initial);
    }

    fn sell_without_fees_field_still_parses(_h: &dyn Harness) {
        let old = r#"{"kind":"sell","account_id":"pea","date":"2026-11-12","position_id":"cw8","shares":2.0,"price":10.0}"#;
        let op: Op = serde_json::from_str(old).unwrap();
        assert!(matches!(op, Op::Sell { fees, .. } if fees == 0.0));
        assert!(!serde_json::to_string(&op).unwrap().contains("fees"));
        let fee_json = r#"{"kind":"fee","account_id":"pea","date":"2026-11-12","amount":1.99}"#;
        assert_eq!(serde_json::from_str::<Op>(fee_json).unwrap(), fee(TODAY, 1.99));
    }

    /// Import tests run after the late-November balance points.
    const LATE: &str = "2026-11-30";

    fn late() -> NaiveDate {
        d(LATE)
    }

    fn correction(date: &str, balance: f64) -> Op {
        Op::Correction { account_id: "pea".into(), date: d(date), balance }
    }

    /// `setup`, then on the PEA: point at 1 000 on 01/11, deposit of 100 on
    /// 10/11 (1 100), point at 1 050 on 27/11, withdrawal of 50 on 29/11 (1 000).
    fn setup_points(s: &dyn Store) {
        setup(s);
        let ops = vec![
            correction("2026-11-01", 1000.0),
            deposit("2026-11-10", 100.0),
            correction("2026-11-27", 1050.0),
            withdrawal("2026-11-29", 50.0),
        ];
        apply_batch(s, "regis", Batch { ops, replaces: vec![], expected_cash: None }, late()).unwrap();
    }

    /// Applies `op` in its own write, in the given mode.
    fn apply_mode(s: &dyn Store, op: Op, mode: Mode) -> Result<Operation, StorageError> {
        write_with(s, |uow| apply_in_write_mode(uow, "regis", &op, late(), mode))
    }

    /// PEA entries from November on: (day, balance), in balance order.
    fn november(data: &AppData) -> Vec<(String, f64)> {
        let mut found: Vec<(usize, &Entry)> = data
            .entries
            .iter()
            .enumerate()
            .filter(|(_, e)| e.account_id == "pea" && e.date >= d("2026-11-01"))
            .collect();
        found.sort_by_key(|(i, e)| (e.date, *i));
        found.iter().map(|(_, e)| (e.date.format("%d/%m").to_string(), e.balance)).collect()
    }

    fn rows(expected: &[(&str, f64)]) -> Vec<(String, f64)> {
        expected.iter().map(|(day, b)| (day.to_string(), *b)).collect()
    }

    const BEFORE_POINT: &str = "Date antérieure au dernier relevé du compte (le 27/11/2026)";

    fn import_mode_fee_before_anchor_shifts_until_next_anchor(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        assert_eq!(november(&regis(s)), rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("27/11", 1050.0), ("29/11", 1000.0)]));
        let fee15 = apply_mode(s, fee("2026-11-15", 1.99), Mode::Import).unwrap();
        let data = regis(s);
        assert_eq!(balances_of(&data, &fee15), [(0.0, 1098.01)]);
        assert_eq!(
            november(&data),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("15/11", 1098.01), ("27/11", 1050.0), ("29/11", 1000.0)]),
            "points unchanged"
        );
        // Earlier: the computed entries after it shift, up to the 27/11 point.
        apply_mode(s, fee("2026-11-05", 1.99), Mode::Import).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[
                ("01/11", 1000.0),
                ("05/11", 998.01),
                ("10/11", 1098.01),
                ("15/11", 1096.02),
                ("27/11", 1050.0),
                ("29/11", 1000.0),
            ])
        );
        // A future date is still refused.
        let before = snapshot(s);
        let future = apply_mode(s, fee("2026-12-01", 1.99), Mode::Import);
        assert!(matches!(future, Err(StorageError::Invalid(m)) if m.starts_with("Date dans le futur")));
        assert_eq!(snapshot(s), before);
    }

    fn normal_mode_still_refuses_before_anchor(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let before = snapshot(s);
        match apply_mode(s, fee("2026-11-15", 1.99), Mode::Normal) {
            Err(StorageError::Invalid(m)) => assert_eq!(m, BEFORE_POINT),
            other => panic!("refusal expected: {other:?}"),
        }
        assert_eq!(snapshot(s), before, "refused: nothing written");
    }

    fn import_mode_buy_before_anchor_moves_cash(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        let order = |date: &str, shares: f64, price: f64, deposit: f64, fees: f64| Op::Buy {
            account_id: "pea".into(),
            date: d(date),
            position_id: Some("cw8".into()),
            new_line: None,
            shares,
            price,
            deposit,
            paid: true,
            fees,
            deductible: false,
        };
        // Normal: shares and PRU only (current behavior).
        let normal = apply_mode(s, order("2026-11-15", 2.0, 40.0, 0.0, 1.5), Mode::Normal).unwrap();
        assert!(balances_of(&regis(s), &normal).is_empty(), "before the point: no cash");
        assert_eq!(pos(&regis(s), "cw8").shares, 12.0);
        delete_operation(s, "regis", &normal.id).unwrap();
        assert_eq!(snapshot(s), initial);
        // Import: the settlement, n·p + fees, leaves the cash.
        let imported = apply_mode(s, order("2026-11-15", 2.0, 40.0, 0.0, 1.5), Mode::Import).unwrap();
        let data = regis(s);
        assert_eq!(balances_of(&data, &imported), [(0.0, 1018.5)]);
        assert_eq!(
            november(&data),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("15/11", 1018.5), ("27/11", 1050.0), ("29/11", 1000.0)])
        );
        assert_eq!(pos(&data, "cw8").shares, 12.0);
        // With a deposit: refused in Normal, deposited then settled in Import.
        let funded = order("2026-11-20", 1.0, 500.0, 500.0, 0.0);
        assert!(matches!(apply_mode(s, funded.clone(), Mode::Normal), Err(StorageError::Invalid(_))));
        let td0 = td(&data);
        let f = apply_mode(s, funded, Mode::Import).unwrap();
        let data = regis(s);
        assert_eq!(balances_of(&data, &f), [(500.0, 1518.5), (0.0, 1018.5)]);
        assert!(close(td(&data), td0 + 500.0), "deposit counted");
        assert_eq!(
            november(&data),
            rows(&[
                ("01/11", 1000.0),
                ("10/11", 1100.0),
                ("15/11", 1018.5),
                ("20/11", 1518.5),
                ("20/11", 1018.5),
                ("27/11", 1050.0),
                ("29/11", 1000.0),
            ])
        );
    }

    fn import_mode_sell_before_anchor_moves_proceeds(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        let sale = Op::Sell {
            account_id: "pea".into(),
            date: d("2026-11-15"),
            position_id: "cw8".into(),
            shares: 2.0,
            price: 41.20,
            fees: 1.99,
        };
        let normal = apply_mode(s, sale.clone(), Mode::Normal).unwrap();
        assert!(balances_of(&regis(s), &normal).is_empty(), "before the point: no cash");
        delete_operation(s, "regis", &normal.id).unwrap();
        assert_eq!(snapshot(s), initial);
        // Import: n·p − fees comes in.
        let imported = apply_mode(s, sale, Mode::Import).unwrap();
        let data = regis(s);
        assert_eq!(balances_of(&data, &imported), [(0.0, 1180.41)]);
        assert_eq!(
            november(&data),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("15/11", 1180.41), ("27/11", 1050.0), ("29/11", 1000.0)])
        );
        assert_eq!(pos(&data, "cw8").shares, 8.0);
    }

    fn import_mode_accepts_negative_cash_between_points(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        // Before the 27/11 point: the entry itself and the computed one after it go negative.
        let early = withdrawal("2026-11-05", 1200.0);
        assert!(matches!(apply_mode(s, early.clone(), Mode::Normal), Err(StorageError::Invalid(m)) if m == BEFORE_POINT));
        let w = apply_mode(s, early, Mode::Import).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[("01/11", 1000.0), ("05/11", -200.0), ("10/11", -100.0), ("27/11", 1050.0), ("29/11", 1000.0)]),
            "point unchanged"
        );
        delete_operation(s, "regis", &w.id).unwrap();
        assert_eq!(snapshot(s), initial);
        // After the last point: refused in Normal as today, accepted in Import.
        let late_debit = withdrawal("2026-11-28", 1500.0);
        assert!(matches!(apply_mode(s, late_debit.clone(), Mode::Normal), Err(StorageError::Conflict(_))));
        assert_eq!(snapshot(s), initial, "refused: nothing written");
        let w = apply_mode(s, late_debit, Mode::Import).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("27/11", 1050.0), ("28/11", -450.0), ("29/11", -500.0)])
        );
        delete_operation(s, "regis", &w.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    fn import_mode_same_day_as_point_goes_before_it(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        let point = |data: &AppData| {
            let pea = data.accounts.iter().find(|a| a.id == "pea").unwrap();
            cash_at(data, pea, d("2026-11-27"))
        };
        // Normal keeps today's order: after the point, later entries shift.
        let normal = apply_mode(s, fee("2026-11-27", 1.99), Mode::Normal).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("27/11", 1050.0), ("27/11", 1048.01), ("29/11", 998.01)])
        );
        delete_operation(s, "regis", &normal.id).unwrap();
        assert_eq!(snapshot(s), initial);
        // Import: before the point, which stays the day's closing balance; nothing after it shifts.
        let imported = apply_mode(s, fee("2026-11-27", 1.99), Mode::Import).unwrap();
        let data = regis(s);
        assert_eq!(balances_of(&data, &imported), [(0.0, 1098.01)]);
        assert_eq!(
            november(&data),
            rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("27/11", 1098.01), ("27/11", 1050.0), ("29/11", 1000.0)])
        );
        assert_eq!(point(&data), 1050.0, "the point closes the day");
        delete_operation(s, "regis", &imported.id).unwrap();
        assert_eq!(snapshot(s), initial, "apply then delete: initial state, bit for bit");
        // A funded buy that day: deposit then settlement, both before the point.
        let order = Op::Buy {
            account_id: "pea".into(),
            date: d("2026-11-27"),
            position_id: Some("cw8".into()),
            new_line: None,
            shares: 1.0,
            price: 500.0,
            deposit: 500.0,
            paid: true,
            fees: 0.0,
            deductible: false,
        };
        let buy = apply_mode(s, order, Mode::Import).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[
                ("01/11", 1000.0),
                ("10/11", 1100.0),
                ("27/11", 1600.0),
                ("27/11", 1100.0),
                ("27/11", 1050.0),
                ("29/11", 1000.0),
            ])
        );
        delete_operation(s, "regis", &buy.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    fn import_mode_reverse_undo_after_transient_negative_restores_state(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        // The withdrawal applied first leaves cash negative until the deposit dated before it.
        let lines = [withdrawal("2026-11-05", 1200.0), deposit("2026-11-03", 500.0)];
        let created = write_with(s, |uow| {
            lines.iter().map(|op| apply_in_write_mode(uow, "regis", op, late(), Mode::Import)).collect::<Result<Vec<_>, _>>()
        })
        .unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[
                ("01/11", 1000.0),
                ("03/11", 1500.0),
                ("05/11", 300.0),
                ("10/11", 400.0),
                ("27/11", 1050.0),
                ("29/11", 1000.0),
            ])
        );
        let undo = |mode: Mode| {
            write_with(s, |uow| created.iter().rev().try_for_each(|op| delete_in_write(uow, "regis", &op.id, mode)))
        };
        // Normal: the deposit's removal goes negative on 05/11, refused, nothing written.
        let imported = snapshot(s);
        let refused = undo(Mode::Normal);
        assert!(matches!(refused, Err(StorageError::Conflict(m)) if m == "Annulation impossible : espèces négatives le 05/11/2026"));
        assert_eq!(snapshot(s), imported);
        // Import: reverse order goes through and restores the state exactly.
        undo(Mode::Import).unwrap();
        assert_eq!(snapshot(s), initial, "import undone: initial state, bit for bit");
    }

    fn import_mode_several_points_same_day_goes_before_the_first(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        // A second point on 27/11, after the first (today's order).
        apply_mode(s, correction("2026-11-27", 1060.0), Mode::Normal).unwrap();
        let initial = snapshot(s);
        let points = rows(&[("01/11", 1000.0), ("10/11", 1100.0), ("27/11", 1050.0), ("27/11", 1060.0), ("29/11", 1010.0)]);
        assert_eq!(november(&regis(s)), points);
        let f = apply_mode(s, fee("2026-11-27", 1.99), Mode::Import).unwrap();
        assert_eq!(
            november(&regis(s)),
            rows(&[
                ("01/11", 1000.0),
                ("10/11", 1100.0),
                ("27/11", 1098.01),
                ("27/11", 1050.0),
                ("27/11", 1060.0),
                ("29/11", 1010.0),
            ]),
            "before the first point, no point changes"
        );
        write_with(s, |uow| delete_in_write(uow, "regis", &f.id, Mode::Import)).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    fn import_mode_apply_then_delete_restores_state(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let initial = snapshot(s);
        let lines = [
            deposit("2026-11-03", 250.0),
            fee("2026-11-05", 1.99),
            Op::Interest { account_id: "pea".into(), date: d("2026-11-08"), amount: 3.21 },
            withdrawal("2026-11-12", 30.0),
            Op::Buy {
                account_id: "pea".into(),
                date: d("2026-11-15"),
                position_id: Some("cw8".into()),
                new_line: None,
                shares: 2.0,
                price: 40.0,
                deposit: 100.0,
                paid: true,
                fees: 1.5,
                deductible: false,
            },
            Op::Sell {
                account_id: "pea".into(),
                date: d("2026-11-20"),
                position_id: "cw8".into(),
                shares: 1.0,
                price: 41.2,
                fees: 0.99,
            },
        ];
        // Like an import: every line in one write.
        let created = write_with(s, |uow| {
            lines.iter().map(|op| apply_in_write_mode(uow, "regis", op, late(), Mode::Import)).collect::<Result<Vec<_>, _>>()
        })
        .unwrap();
        let data = regis(s);
        assert_ne!(snapshot(s), initial);
        assert_eq!(november(&data).last().unwrap(), &("29/11".to_string(), 1000.0), "points unchanged");
        assert!(november(&data).contains(&("27/11".to_string(), 1050.0)));

        // An edited line keeps its id and its place in the journal.
        let fee_id = created[1].id.clone();
        let place = |data: &AppData| data.operations.iter().position(|o| o.id == fee_id);
        let at = place(&data);
        let edited = write_with(s, |uow| {
            update_in_write(uow, "regis", &fee_id, &fee("2026-11-13", 2.5), late(), Mode::Import)
        })
        .unwrap();
        assert_eq!(edited.id, fee_id);
        assert_eq!(place(&regis(s)), at);
        assert!(november(&regis(s)).contains(&("27/11".to_string(), 1050.0)));
        // The same edit in Normal is refused (before the point), nothing written.
        let before = snapshot(s);
        let normal = write_with(s, |uow| {
            update_in_write(uow, "regis", &fee_id, &fee("2026-11-14", 2.5), late(), Mode::Normal)
        });
        assert!(matches!(normal, Err(StorageError::Invalid(m)) if m == BEFORE_POINT));
        assert_eq!(snapshot(s), before);

        // Undo the import (last line first), in one write.
        write_with(s, |uow| created.iter().rev().try_for_each(|op| delete_in_write(uow, "regis", &op.id, Mode::Import))).unwrap();
        assert_eq!(snapshot(s), initial, "import undone: initial state, bit for bit");
    }

    fn preview_with_never_commits(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let before = h.fingerprint();
        let count = regis(s).operations.len();
        let out = preview_with(s, |uow| {
            let op = apply_in_write_mode(uow, "regis", &fee("2026-11-15", 1.99), late(), Mode::Import)?;
            assert!(uow.data("regis")?.operations.iter().any(|o| o.id == op.id), "visible inside the preview");
            Ok(42)
        });
        assert_eq!(out.unwrap(), 42);
        assert_eq!(h.fingerprint(), before, "nothing written");
        assert_eq!(regis(s).operations.len(), count);
        // A real write afterwards goes through.
        apply_mode(s, fee("2026-11-15", 1.99), Mode::Import).unwrap();
        assert_eq!(regis(s).operations.len(), count + 1);
    }

    fn preview_with_returns_inner_error(h: &dyn Harness) {
        let s = h.store();
        setup_points(s);
        let before = h.fingerprint();
        // The engine's refusal, as is.
        let refused =
            preview_with(s, |uow| apply_in_write_mode(uow, "regis", &fee("2026-11-15", 1.99), late(), Mode::Normal));
        assert!(matches!(refused, Err(StorageError::Invalid(m)) if m == BEFORE_POINT));
        // An error after changes: its own, never the one that discards the preview.
        let failed: Result<(), StorageError> = preview_with(s, |uow| {
            apply_in_write_mode(uow, "regis", &fee("2026-11-15", 1.99), late(), Mode::Import)?;
            Err(StorageError::NotFound("line 3".into()))
        });
        assert!(matches!(failed, Err(StorageError::NotFound(m)) if m == "line 3"));
        assert_eq!(h.fingerprint(), before, "nothing written");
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
        each_kind_applies_then_deletes_back_to_the_same_bytes,
        fee_lowers_cash_not_deposits,
        fee_then_delete_restores_state,
        sell_fees_reduce_proceeds_keep_avg,
        sell_without_fees_field_still_parses,
        import_mode_fee_before_anchor_shifts_until_next_anchor,
        normal_mode_still_refuses_before_anchor,
        import_mode_buy_before_anchor_moves_cash,
        import_mode_sell_before_anchor_moves_proceeds,
        import_mode_accepts_negative_cash_between_points,
        import_mode_same_day_as_point_goes_before_it,
        import_mode_reverse_undo_after_transient_negative_restores_state,
        import_mode_several_points_same_day_goes_before_the_first,
        import_mode_apply_then_delete_restores_state,
        preview_with_never_commits,
        preview_with_returns_inner_error,
        backdating_shifts_later_computed_balances_up_to_the_next_statement,
        backdated_trades_respect_the_statement_and_the_shares_history,
        a_full_sale_keeps_the_line_and_undo_out_of_order_stays_coherent,
        an_invalid_batch_writes_nothing,
        stale_expected_cash_and_unknown_operations_are_refused,
        a_line_created_then_bought_again_survives_its_creation_undo,
        a_shared_property_valuation_is_one_operation_in_each_profile,
        editing_replays_in_place_and_replaces_undoes_the_previous_step,
        deleting_an_old_statement_shifts_the_computed_entries_after_it,
        old_routes_leave_operation_entries_alone_and_shift_later_balances,
        two_operations_on_a_line_deleted_in_either_order_restore_the_initial_state,
        three_trades_deleted_in_every_order_restore_the_initial_state,
        an_identical_edit_leaves_the_lines_unchanged_and_an_edit_blends_at_its_place,
        a_second_valuation_the_same_day_replaces_the_first_and_undo_restores_it,
        same_day_statements_are_replaced_at_their_rank_and_restored_exactly,
        the_old_property_update_route_replaces_the_same_day_statement,
        undoing_a_replaced_statement_hands_its_replaced_ones_to_the_replacer,
        undoing_the_replacer_first_then_the_replaced_restores_the_initial_state,
    );

    /// Achat d'une ligne déjà détenue : parts et PRU seulement.
    fn held(date: &str, position: &str, shares: f64, price: f64) -> Op {
        Op::Buy {
            account_id: "pea".into(),
            date: d(date),
            position_id: Some(position.into()),
            new_line: None,
            shares,
            price,
            deposit: 0.0,
            paid: false,
            fees: 0.0,
            deductible: false,
        }
    }

    /// Des opérations sur les lignes du PEA : achats et ventes du jour et
    /// antidatés, dividende réinvesti, relevé et correction de ligne.
    fn line_ops() -> Vec<Op> {
        vec![
            held(TODAY, "cw8", 2.0, 450.0),
            held(TODAY, "cw8", 3.0, 470.0),
            sell(TODAY, "cw8", 1.0, 500.0),
            sell("2026-03-01", "cw8", 1.0, 420.0),
            held("2026-02-01", "cw8", 1.0, 380.0),
            Op::Dividend {
                account_id: "pea".into(),
                date: today(),
                amount: 40.0,
                reinvest: Some(Reinvest { position_id: "cw8".into(), price: 404.0 }),
            },
            Op::Releve {
                account_id: "pea".into(),
                date: today(),
                balance: 900.0,
                contribution: 0.0,
                deductible: false,
                positions: vec![ReleveLine { position_id: "cw8".into(), shares: 12.0, avg_cost: Some(410.0), price: None }],
            },
            Op::PositionFix { position_id: "cw8".into(), shares: 11.0, avg_cost: 395.0, asset_class: None },
            held(TODAY, "btc", 0.1, 35.0),
            sell("2026-03-01", "btc", 0.2, 33.0),
        ]
    }

    /// Relecture C–D (U1, U3, U4) : PRU rejoué dans l'ordre du journal (pas de
    /// formule inverse), événement de parts créé retiré quel que soit l'ordre.
    fn two_operations_on_a_line_deleted_in_either_order_restore_the_initial_state(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let initial_1e9 = snapshot_1e9(s);
        let ops = line_ops();
        let mut failures = Vec::new();
        for (i, x) in ops.iter().enumerate() {
            for (j, y) in ops.iter().enumerate() {
                if i == j {
                    continue;
                }
                for first_created_first in [true, false] {
                    let a = one(s, x.clone());
                    let b = one(s, y.clone());
                    let (p, q) = if first_created_first { (&a, &b) } else { (&b, &a) };
                    delete_operation(s, "regis", &p.id).unwrap();
                    delete_operation(s, "regis", &q.id).unwrap();
                    if snapshot_1e9(s) != initial_1e9 {
                        failures.push(format!("{i} puis {j}, {} supprimée d'abord", if first_created_first { i } else { j }));
                        ops::replace_data(s, "regis", serde_json::from_str::<(AppData, AppData)>(&initial).unwrap().0)
                            .unwrap();
                    }
                }
            }
        }
        assert!(failures.is_empty(), "état initial non restitué : {failures:?}");
    }

    fn three_trades_deleted_in_every_order_restore_the_initial_state(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let trio = [held(TODAY, "cw8", 2.0, 130.0), sell("2026-06-01", "cw8", 1.0, 120.0), held("2026-02-01", "cw8", 4.0, 90.0)];
        for order in [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
            let created: Vec<Operation> = trio.iter().map(|op| one(s, op.clone())).collect();
            for k in order {
                delete_operation(s, "regis", &created[k].id).unwrap();
            }
            assert_eq!(snapshot(s), initial, "ordre de suppression {order:?}");
        }
    }

    /// Lignes et effets de parts et de PRU de chaque opération (les saisies
    /// rejouées changent d'id, `exact` dépend de l'ordre d'application :
    /// hors comparaison).
    fn lines_and_trades(s: &dyn Store) -> String {
        let data = regis(s);
        let effects: Vec<(String, Vec<Effect>)> = data
            .operations
            .iter()
            .map(|o| {
                let kept = o.effects.iter().filter(|e| !matches!(e, Effect::Entry { .. })).cloned().map(|mut e| {
                    if let Effect::Shares { exact, .. } = &mut e {
                        exact.clear();
                    }
                    e
                });
                (o.id.clone(), kept.collect())
            })
            .collect();
        serde_json::to_string_pretty(&(&data.positions, effects)).unwrap()
    }

    /// Relecture C–D (U5) : modifier une opération la rejoue à sa place du
    /// journal, sur les parts d'alors (pas celles d'après une vente plus récente).
    fn an_identical_edit_leaves_the_lines_unchanged_and_an_edit_blends_at_its_place(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let initial_1e9 = snapshot_1e9(s);
        let ops = line_ops();
        let mut failures = Vec::new();
        // Achats, ventes, dividende : la demande fixe l'écart de parts.
        for (i, x) in ops.iter().enumerate().filter(|(_, op)| !matches!(op, Op::Releve { .. } | Op::PositionFix { .. })) {
            for (j, y) in ops.iter().enumerate().filter(|(j, _)| *j != i) {
                let a = one(s, x.clone());
                let b = one(s, y.clone());
                let before = lines_and_trades(s);
                update_operation(s, "regis", &a.id, Replay { op: x.clone(), expected_cash: None }, today()).unwrap();
                if lines_and_trades(s) != before {
                    failures.push(format!("{i} modifiée à l'identique après {j}"));
                }
                delete_operation(s, "regis", &b.id).unwrap();
                delete_operation(s, "regis", &a.id).unwrap();
                assert_eq!(snapshot_1e9(s), initial_1e9, "{i} puis {j}");
                ops::replace_data(s, "regis", serde_json::from_str::<(AppData, AppData)>(&initial).unwrap().0).unwrap();
            }
        }
        assert!(failures.is_empty(), "{failures:?}");

        // U5 : 10 parts à 400, achat de 2 à 130 puis vente de 1 : PRU 355 ;
        // l'achat refait à l'identique le garde, refait à 160 donne 360.
        let a = one(s, held(TODAY, "cw8", 2.0, 130.0));
        one(s, sell(TODAY, "cw8", 1.0, 120.0));
        assert_eq!(pos(&regis(s), "cw8").avg_cost, 355.0);
        update_operation(s, "regis", &a.id, Replay { op: held(TODAY, "cw8", 2.0, 130.0), expected_cash: None }, today())
            .unwrap();
        assert_eq!(pos(&regis(s), "cw8").avg_cost, 355.0);
        update_operation(s, "regis", &a.id, Replay { op: held(TODAY, "cw8", 2.0, 160.0), expected_cash: None }, today())
            .unwrap();
        assert_eq!(pos(&regis(s), "cw8").avg_cost, 360.0, "(10 × 400 + 2 × 160) / 12");
    }

    fn legacy(s: &dyn Store, date: &str, contribution: f64, balance: f64) -> Entry {
        ops::add_entry(s, "regis", "pea".into(), d(date), contribution, balance, false).unwrap()
    }

    /// Relecture C–D (H1) : le journal supprime une saisie d'avant les
    /// opérations par l'ancienne route ; les soldes calculés qui la suivent
    /// repartent du relevé précédent.
    fn deleting_an_old_statement_shifts_the_computed_entries_after_it(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        legacy(s, "2026-10-01", 0.0, 1000.0);
        let old = legacy(s, "2026-10-15", 0.0, 800.0);
        let dep = one(s, deposit("2026-11-01", 100.0));
        assert_eq!(cash(&regis(s)), 900.0);
        assert!(ops::delete_entry(s, "regis", &old.id).unwrap());
        assert_eq!(balances_of(&regis(s), &dep), [(100.0, 1100.0)], "1000 + 100");
        assert_eq!(cash(&regis(s)), 1100.0);

        // Le retirer rendrait un solde calculé négatif : 409, rien d'écrit.
        legacy(s, "2026-11-02", 0.0, 0.0);
        let high = legacy(s, "2026-11-03", 0.0, 800.0);
        one(s, withdrawal("2026-11-04", 700.0));
        let before = h.fingerprint();
        assert!(matches!(ops::delete_entry(s, "regis", &high.id), Err(StorageError::Conflict(_))));
        assert_eq!(h.fingerprint(), before);
    }

    /// Relecture C–D (H2, H3) : un ancien client (app Mac, onglet resté
    /// ouvert) sur les anciennes routes, croisé avec les opérations.
    fn old_routes_leave_operation_entries_alone_and_shift_later_balances(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        // H2 : la saisie d'une opération ne se supprime qu'avec l'opération.
        let op = one(s, deposit("2026-11-01", 100.0));
        assert!(close(td(&regis(s)), 100.3));
        let entry_id = op
            .effects
            .iter()
            .find_map(|e| match e {
                Effect::Entry { entry_id } => Some(entry_id.clone()),
                _ => None,
            })
            .unwrap();
        let before = h.fingerprint();
        assert!(matches!(ops::delete_entry(s, "regis", &entry_id), Err(StorageError::Conflict(_))));
        assert_eq!(h.fingerprint(), before, "refus : rien d'écrit");
        delete_operation(s, "regis", &op.id).unwrap();
        assert!(close(td(&regis(s)), 0.3), "total versé décrémenté une seule fois");

        // H3 : un relevé ancien client daté avant un versement décale son solde.
        legacy(s, "2026-10-01", 0.0, 800.0);
        let dep = one(s, deposit("2026-11-01", 100.0));
        legacy(s, "2026-10-20", 0.0, 1000.0);
        assert_eq!(balances_of(&regis(s), &dep), [(100.0, 1100.0)]);
        assert_eq!(cash(&regis(s)), 1100.0);
        // Un relevé plus bas qui rendrait un retrait ultérieur négatif : 409.
        one(s, withdrawal("2026-11-05", 1000.0));
        let before = h.fingerprint();
        assert!(matches!(
            ops::add_entry(s, "regis", "pea".into(), d("2026-10-25"), 0.0, 500.0, false),
            Err(StorageError::Conflict(_))
        ));
        assert_eq!(h.fingerprint(), before);
        // Import d'anciennes saisies (ancienne route) : même règle.
        let rows = vec![NewEntry { account_id: "pea".into(), date: d("2026-10-26"), contribution: 0.0, balance: 1500.0, deductible: false }];
        ops::add_entries(s, "regis", rows).unwrap();
        assert_eq!(cash(&regis(s)), 600.0, "1500 + 100 − 1000");
    }

    type Check = fn(&AppData, &Operation);

    fn case(op: Op, check: Check) -> (Op, Check) {
        (op, check)
    }

    fn each_kind_applies_then_deletes_back_to_the_same_bytes(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let cases: Vec<(Op, Check)> = vec![
            case(Op::Deposit { account_id: "pea".into(), date: today(), amount: 150.0, deductible: true }, |data, op| {
                assert_eq!(balances_of(data, op), [(150.0, 650.0)]);
                assert!(data.entries.iter().any(|e| e.operation_id.as_deref() == Some(&op.id) && e.deductible));
                assert!(close(td(data), 150.3), "versé + 150");
            }),
            case(withdrawal(TODAY, 100.0), |data, op| {
                assert_eq!(balances_of(data, op), [(-100.0, 400.0)]);
                assert!(close(td(data), 0.3), "un retrait ne touche pas au versé");
            }),
            case(fee(TODAY, 1.99), |data, op| {
                assert_eq!(balances_of(data, op), [(0.0, 498.01)]);
                assert!(close(td(data), 0.3), "un frais ne touche pas au versé");
            }),
            case(Op::Interest { account_id: "pea".into(), date: today(), amount: 12.34 }, |data, op| {
                assert_eq!(balances_of(data, op), [(0.0, 512.34)]);
            }),
            case(Op::Dividend { account_id: "pea".into(), date: today(), amount: 20.0, reinvest: None }, |data, op| {
                assert_eq!(balances_of(data, op), [(0.0, 520.0)]);
            }),
            case(
                Op::Dividend {
                    account_id: "pea".into(),
                    date: today(),
                    amount: 40.0,
                    reinvest: Some(Reinvest { position_id: "cw8".into(), price: 404.0 }),
                },
                |data, op| {
                    assert!(balances_of(data, op).is_empty(), "réinvesti : pas d'espèces");
                    let cw8 = pos(data, "cw8");
                    assert!(close(cw8.shares, 10.0 + 40.0 / 404.0));
                    assert!(close(cw8.avg_cost, round6(4040.0 / (10.0 + 40.0 / 404.0))));
                    assert_eq!(history(cw8)[1].0, TODAY);
                },
            ),
            case(Op::Correction { account_id: "pea".into(), date: today(), balance: 777.77 }, |data, op| {
                assert_eq!(balances_of(data, op), [(0.0, 777.77)]);
            }),
            case(
                Op::Releve {
                    account_id: "pea".into(),
                    date: today(),
                    balance: 900.0,
                    contribution: 100.0,
                    deductible: false,
                    positions: vec![
                        ReleveLine { position_id: "cw8".into(), shares: 12.0, avg_cost: Some(410.0), price: None },
                        ReleveLine { position_id: "btc".into(), shares: 8.5, avg_cost: None, price: None },
                    ],
                },
                |data, op| {
                    assert_eq!(balances_of(data, op), [(100.0, 900.0)]);
                    assert!(close(td(data), 100.3));
                    let cw8 = pos(data, "cw8");
                    assert_eq!((cw8.shares, cw8.avg_cost), (12.0, 410.0));
                    assert_eq!(history(cw8), [("2026-01-15".into(), 10.0), (TODAY.into(), 12.0)]);
                    assert_eq!(pos(data, "btc").shares, 8.5);
                },
            ),
            case(buy(TODAY, "cw8", 5.0, 420.0, 2000.0), |data, op| {
                assert_eq!(balances_of(data, op), [(2000.0, 2500.0), (0.0, 400.0)], "versement puis règlement");
                assert!(close(td(data), 2000.3));
                let cw8 = pos(data, "cw8");
                assert_eq!((cw8.shares, cw8.avg_cost), (15.0, 406.666667));
            }),
            case(
                Op::Buy {
                    account_id: "pea".into(),
                    date: today(),
                    position_id: Some("cw8".into()),
                    new_line: None,
                    shares: 2.0,
                    price: 410.0,
                    deposit: 1000.0,
                    paid: true,
                    fees: 4.1,
                    deductible: true,
                },
                |data, op| {
                    assert_eq!(balances_of(data, op), [(1000.0, 1500.0), (0.0, 675.9)], "frais réglés avec l'ordre");
                    let deposit = data.entries.iter().find(|e| e.operation_id.as_deref() == Some(&op.id)).unwrap();
                    assert!(deposit.deductible, "versement déduit");
                    let cw8 = pos(data, "cw8");
                    assert_eq!((cw8.shares, cw8.avg_cost), (12.0, 402.008333), "PRU frais compris : 4 824,10 / 12");
                },
            ),
            case(buy_new("AI.PA", 3.0, 150.0, true), |data, op| {
                let id = op.effects.iter().find_map(|e| match e {
                    Effect::PositionCreated { position_id } => Some(position_id.clone()),
                    _ => None,
                });
                let ai = pos(data, &id.unwrap());
                assert_eq!((ai.ticker.as_str(), ai.label.as_str(), ai.shares, ai.avg_cost), ("AI.PA", "AI.PA", 3.0, 150.0));
                assert_eq!(history(ai), [(TODAY.into(), 3.0)]);
                assert_eq!(balances_of(data, op), [(0.0, 50.0)]);
            }),
            case(buy_new("SAN.PA", 2.0, 80.0, false), |data, op| {
                assert!(balances_of(data, op).is_empty(), "ligne déjà détenue : espèces intactes");
                assert_eq!(data.positions.len(), 3);
            }),
            case(sell(TODAY, "cw8", 10.0, 450.0), |data, op| {
                let cw8 = pos(data, "cw8");
                assert_eq!((cw8.shares, cw8.avg_cost), (0.0, 400.0), "vente totale : ligne gardée à 0");
                assert_eq!(history(cw8), [("2026-01-15".into(), 10.0), (TODAY.into(), 0.0)]);
                assert_eq!(balances_of(data, op), [(0.0, 5000.0)]);
            }),
            case(
                Op::PositionFix { position_id: "btc".into(), shares: 9.0, avg_cost: 31.0, asset_class: Some(AssetClass::Crypto) },
                |data, op| {
                    let btc = pos(data, "btc");
                    assert_eq!((btc.shares, btc.avg_cost, btc.asset_class), (9.0, 31.0, Some(AssetClass::Crypto)));
                    assert_eq!(history(btc).last().unwrap(), &(TODAY.to_string(), 9.0));
                    assert_eq!(op.account_id.as_deref(), Some("pea"));
                },
            ),
            case(buy("2026-01-20", "cw8", 2.0, 400.0, 0.0), |data, op| {
                assert!(balances_of(data, op).is_empty(), "avant le dernier relevé : parts seules");
                assert_eq!(history(pos(data, "cw8")), [("2026-01-15".into(), 10.0), ("2026-01-20".into(), 12.0)]);
            }),
            case(valuation(&[("regis", "maison"), ("eva", "maison-eva")]), |data, op| {
                let u = data.property_updates.iter().find(|u| u.operation_id.as_deref() == Some(&op.id)).unwrap();
                assert_eq!((u.estimated_value, u.crd), (320_000.0, Some(150_000.12)), "CRD absent : le dernier connu");
            }),
        ];
        for (op, check) in cases {
            let created = one(s, op.clone());
            let data = regis(s);
            check(&data, &created);
            assert_eq!(data.operations.last().map(|o| &o.id), Some(&created.id));
            assert_eq!(created.request, serde_json::to_value(&op).unwrap(), "demande gardée telle quelle");
            delete_operation(s, "regis", &created.id).unwrap();
            assert_eq!(snapshot(s), initial, "{op:?} : supprimée, état initial au bit près");
        }
    }

    fn backdating_shifts_later_computed_balances_up_to_the_next_statement(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let a = one(s, deposit("2026-03-01", 100.0));
        assert_eq!(balances_of(&regis(s), &a), [(100.0, 600.0)]);
        let b = one(s, deposit("2026-02-15", 50.0));
        let data = regis(s);
        assert_eq!(balances_of(&data, &b), [(50.0, 550.0)]);
        assert_eq!(balances_of(&data, &a), [(100.0, 650.0)], "saisie calculée suivante décalée");
        assert_eq!(cash(&data), 650.0);

        let before = snapshot(s);
        assert!(matches!(run(s, vec![deposit("2026-01-15", 10.0)]), Err(StorageError::Invalid(_))), "avant le relevé");
        assert!(matches!(run(s, vec![deposit("2026-11-13", 10.0)]), Err(StorageError::Invalid(_))), "futur");
        assert!(matches!(run(s, vec![withdrawal("2026-02-20", 600.0)]), Err(StorageError::Conflict(_))), "négatif");
        assert!(matches!(run(s, vec![deposit(TODAY, 0.001)]), Err(StorageError::Invalid(_))), "montant nul");
        assert_eq!(snapshot(s), before, "refus : rien d'écrit");

        // Une correction (solde constaté) arrête le décalage et borne les dates.
        let c = one(s, Op::Correction { account_id: "pea".into(), date: d("2026-02-20"), balance: 1000.0 });
        assert_eq!(balances_of(&regis(s), &a), [(100.0, 1100.0)]);
        assert!(matches!(run(s, vec![deposit("2026-02-16", 1.0)]), Err(StorageError::Invalid(_))));
        delete_operation(s, "regis", &b.id).unwrap();
        assert_eq!(balances_of(&regis(s), &a), [(100.0, 1100.0)], "après la correction : inchangée");
        delete_operation(s, "regis", &c.id).unwrap();
        assert_eq!(balances_of(&regis(s), &a), [(100.0, 600.0)]);
        delete_operation(s, "regis", &a.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    fn backdated_trades_respect_the_statement_and_the_shares_history(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = snapshot(s);
        let refused = |r: Result<Vec<Operation>, StorageError>| match r {
            Err(StorageError::Invalid(_)) => "400",
            Err(StorageError::Conflict(_)) => "409",
            other => panic!("refus attendu : {other:?}"),
        };
        assert_eq!(refused(run(s, vec![buy("2026-01-20", "cw8", 1.0, 400.0, 100.0)])), "400", "versement avant le relevé");
        assert_eq!(refused(run(s, vec![buy("2026-01-05", "cw8", 1.0, 400.0, 0.0)])), "400", "avant l'historique des parts");
        assert_eq!(refused(run(s, vec![sell("2026-01-20", "cw8", 11.0, 400.0)])), "409", "plus que détenu");
        assert_eq!(refused(run(s, vec![sell("2026-01-12", "cw8", 1.0, 400.0)])), "409", "ligne pas encore détenue");
        assert_eq!(refused(run(s, vec![buy("2026-11-13", "cw8", 1.0, 400.0, 0.0)])), "400", "futur");
        assert_eq!(snapshot(s), before);

        // Vente antidatée après le relevé : parts à la date, produit en espèces.
        let v = one(s, sell("2026-03-01", "cw8", 4.0, 500.0));
        let data = regis(s);
        assert_eq!(history(pos(&data, "cw8")), [("2026-01-15".into(), 10.0), ("2026-03-01".into(), 6.0)]);
        assert_eq!(balances_of(&data, &v), [(0.0, 2500.0)]);
        // Un achat plus ancien décale les parts d'après.
        let a = one(s, buy("2026-02-01", "cw8", 1.0, 400.0, 0.0));
        let data = regis(s);
        assert_eq!(
            history(pos(&data, "cw8")),
            [("2026-01-15".into(), 10.0), ("2026-02-01".into(), 11.0), ("2026-03-01".into(), 7.0)]
        );
        assert_eq!(balances_of(&data, &a), [(0.0, 100.0)]);
        assert_eq!(balances_of(&data, &v), [(0.0, 2100.0)], "produit de vente décalé du règlement");
        delete_operation(s, "regis", &a.id).unwrap();
        delete_operation(s, "regis", &v.id).unwrap();
        assert_eq!(snapshot(s), before);
    }

    fn a_full_sale_keeps_the_line_and_undo_out_of_order_stays_coherent(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let sale = one(s, sell(TODAY, "cw8", 10.0, 450.0));
        assert_eq!(cash(&regis(s)), 5000.0);
        // Le produit de la vente a été retiré : l'annuler rendrait les espèces négatives.
        let w = one(s, withdrawal(TODAY, 4800.0));
        let before = h.fingerprint();
        assert!(matches!(delete_operation(s, "regis", &sale.id), Err(StorageError::Conflict(_))));
        assert_eq!(h.fingerprint(), before);
        delete_operation(s, "regis", &w.id).unwrap();

        let rebuy = one(s, buy(TODAY, "cw8", 4.0, 500.0, 2000.0));
        let data = regis(s);
        assert_eq!((pos(&data, "cw8").shares, pos(&data, "cw8").avg_cost), (4.0, 500.0), "PRU repart du cours");
        assert_eq!(cash(&data), 5000.0);
        // La vente annulée, l'achat plus récent reste : rejoué sur 10 + 4 parts.
        delete_operation(s, "regis", &sale.id).unwrap();
        let data = regis(s);
        let cw8 = pos(&data, "cw8");
        assert_eq!(cw8.shares, 14.0);
        assert_eq!(cw8.avg_cost, round6(6000.0 / 14.0), "10 parts à 400 + 4 à 500");
        assert_eq!(history(cw8), [("2026-01-15".into(), 10.0), (TODAY.into(), 14.0)]);
        assert_eq!(balances_of(&data, &rebuy), [(2000.0, 2500.0), (0.0, 500.0)], "règlement décalé du produit retiré");
    }

    fn an_invalid_batch_writes_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = h.fingerprint();
        let unknown = Op::Deposit { account_id: "absent".into(), date: today(), amount: 1.0, deductible: false };
        assert!(matches!(run(s, vec![deposit(TODAY, 10.0), unknown]), Err(StorageError::Invalid(_))));
        assert!(matches!(run(s, vec![deposit(TODAY, 10.0), withdrawal(TODAY, 1000.0)]), Err(StorageError::Conflict(_))));
        assert!(matches!(
            run(s, vec![deposit(TODAY, 10.0), valuation(&[("regis", "maison"), ("zoe", "x")])]),
            Err(StorageError::NotFound(_))
        ));
        assert!(matches!(run(s, vec![]), Err(StorageError::Invalid(_))));
        assert_eq!(h.fingerprint(), before, "rien n'est écrit");
    }

    fn stale_expected_cash_and_unknown_operations_are_refused(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = h.fingerprint();
        let batch = |expected: f64, ops: Vec<Op>| Batch { ops, replaces: vec![], expected_cash: Some(expected) };
        let r = apply_batch(s, "regis", batch(499.0, vec![deposit(TODAY, 10.0)]), today());
        assert!(matches!(r, Err(StorageError::Conflict(_))), "{r:?}");
        let two = vec![deposit(TODAY, 10.0), Op::Interest { account_id: "livret".into(), date: today(), amount: 1.0 }];
        assert!(matches!(apply_batch(s, "regis", batch(500.0, two), today()), Err(StorageError::Invalid(_))));
        let replaces = Batch { ops: vec![deposit(TODAY, 1.0)], replaces: vec!["zzz".into()], expected_cash: None };
        assert!(matches!(apply_batch(s, "regis", replaces, today()), Err(StorageError::NotFound(_))));
        assert!(matches!(delete_operation(s, "regis", "zzz"), Err(StorageError::NotFound(_))));
        let replay = Replay { op: deposit(TODAY, 1.0), expected_cash: None };
        assert!(matches!(update_operation(s, "regis", "zzz", replay, today()), Err(StorageError::NotFound(_))));
        assert_eq!(h.fingerprint(), before, "rien n'est écrit");
        // À un demi-centime près, c'est bon.
        apply_batch(s, "regis", batch(500.004, vec![deposit(TODAY, 10.0)]), today()).unwrap();
        assert_eq!(cash(&regis(s)), 510.0);
    }

    fn a_line_created_then_bought_again_survives_its_creation_undo(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let first = one(s, buy_new("AI.PA", 3.0, 10.0, true));
        let id = match &first.effects[0] {
            Effect::PositionCreated { position_id } => position_id.clone(),
            other => panic!("{other:?}"),
        };
        let second = one(s, buy(TODAY, &id, 2.0, 20.0, 0.0));
        assert_eq!(pos(&regis(s), &id).avg_cost, 14.0);
        delete_operation(s, "regis", &first.id).unwrap();
        let data = regis(s);
        let ai = pos(&data, &id);
        assert_eq!((ai.shares, ai.avg_cost), (2.0, 20.0), "reste l'achat le plus récent, à son cours");
        assert_eq!(history(ai), [(TODAY.into(), 2.0)], "historique daté gardé");
        delete_operation(s, "regis", &second.id).unwrap();
        assert_eq!(pos(&regis(s), &id).shares, 0.0);
    }

    fn a_shared_property_valuation_is_one_operation_in_each_profile(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let op = one(s, valuation(&[("regis", "maison"), ("eva", "maison-eva")]));
        for (profile, property) in [("regis", "maison"), ("eva", "maison-eva")] {
            let data = s.load_data(profile).unwrap();
            let rec = data.operations.iter().find(|o| o.id == op.id).expect("enregistrée dans chaque profil");
            assert_eq!(rec.effects, op.effects);
            assert!(data.property_updates.iter().any(|u| u.property_id == property && u.operation_id.as_ref() == Some(&op.id)));
        }
        // Supprimée depuis l'autre profil : partout.
        delete_operation(s, "eva", &op.id).unwrap();
        assert_eq!(snapshot(s), initial);

        let before = h.fingerprint();
        assert!(matches!(run(s, vec![valuation(&[("eva", "maison-eva")])]), Err(StorageError::Invalid(_))), "hors profil");
        assert!(matches!(run(s, vec![valuation(&[("regis", "absent")])]), Err(StorageError::Invalid(_))));
        assert!(matches!(
            run(s, vec![valuation(&[("regis", "maison"), ("regis", "maison")])]),
            Err(StorageError::Invalid(_))
        ));
        assert!(matches!(
            run(s, vec![valuation(&[("regis", "maison"), ("../x", "maison")])]),
            Err(StorageError::InvalidProfile(_))
        ));
        assert_eq!(h.fingerprint(), before);
    }

    /// Incident du 12/11/2026 : un relevé enregistré sans le voir (15 h 54), puis
    /// le bon CRD saisi à la main (19 h 45) — deux relevés le même jour. Le
    /// second remplace le premier dans chaque copie du bien commun ; l'annuler
    /// rend le premier tel quel.
    fn a_second_valuation_the_same_day_replaces_the_first_and_undo_restores_it(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let initial = snapshot(s);
        let both = [("regis", "maison"), ("eva", "maison-eva")];
        let first = one(s, valuation_on(TODAY, 350_000.0, Some(261_526.0), &both));
        let after_first = snapshot(s);
        let second = one(s, valuation_on(TODAY, 350_000.0, Some(262_034.0), &both));
        for (profile, property) in both {
            let data = s.load_data(profile).unwrap();
            let today_ = statements_on(&data, property, TODAY);
            assert_eq!(today_.len(), 1, "un seul relevé du jour chez {profile}");
            assert_eq!((today_[0].1, today_[0].2, today_[0].3.as_deref()), (350_000.0, Some(262_034.0), Some(second.id.as_str())));
            assert_eq!(data.property_updates.len(), 2, "le relevé de juin reste chez {profile}");
            let rec = data.operations.iter().find(|o| o.id == second.id).unwrap();
            assert_eq!(rec.effects, second.effects, "même opération dans chaque profil");
        }
        // Annuler le second rend le premier, au bit près, dans chaque copie.
        delete_operation(s, "regis", &second.id).unwrap();
        assert_eq!(snapshot(s), after_first);

        // Valeur seule sur une copie : le CRD du relevé remplacé est gardé.
        let value_only = one(s, valuation_on(TODAY, 355_000.0, None, &[("regis", "maison")]));
        let today_ = statements_on(&regis(s), "maison", TODAY);
        assert_eq!((today_.len(), today_[0].1, today_[0].2), (1, 355_000.0, Some(261_526.0)));
        let eva = s.load_data("eva").unwrap();
        assert_eq!(statements_on(&eva, "maison-eva", TODAY)[0].3.as_deref(), Some(first.id.as_str()), "l'autre copie n'est pas visée");
        delete_operation(s, "regis", &value_only.id).unwrap();
        assert_eq!(snapshot(s), after_first);

        delete_operation(s, "eva", &first.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    /// Données d'avant le correctif : deux relevés du bien le même jour, au
    /// milieu d'autres. Le nouveau les remplace tous les deux ; l'annuler les
    /// rend à leur rang (même jour : l'ordre de saisie départage).
    fn same_day_statements_are_replaced_at_their_rank_and_restored_exactly(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let at = |id: &str, property: &str, date: &str, crd: f64| PropertyUpdate {
            id: id.into(),
            property_id: property.into(),
            date: d(date),
            estimated_value: 350_000.0,
            crd: Some(crd),
            modified_at: epoch(),
            operation_id: None,
        };
        let mut data = regis(s);
        data.properties.push(Property { id: "studio".into(), label: "Studio".into(), purchase_price: 90_000.0, share: 1.0, modified_at: epoch(), purchase_date: None, usage: None });
        data.property_updates = vec![
            at("oct", "maison", "2026-10-28", 262_034.49),
            at("faux", "maison", TODAY, 261_526.0),
            at("studio", "studio", TODAY, 50_000.0),
            at("bon", "maison", TODAY, 262_034.0),
            at("juin", "maison", "2026-06-01", 265_000.0),
        ];
        ops::replace_data(s, "regis", data).unwrap();
        let initial = snapshot(s);

        let op = one(s, valuation_on(TODAY, 351_000.0, Some(262_034.0), &[("regis", "maison")]));
        let data = regis(s);
        let ids: Vec<&str> = data.property_updates.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids[..3], ["oct", "studio", "juin"], "seuls les relevés du jour de ce bien partent");
        assert_eq!(statements_on(&data, "maison", TODAY).len(), 1);
        assert_eq!(statements_on(&data, "studio", TODAY).len(), 1, "l'autre bien garde le sien");

        delete_operation(s, "regis", &op.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    /// L'ancienne route (app Mac d'avant les opérations) suit la même règle.
    fn the_old_property_update_route_replaces_the_same_day_statement(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let first = one(s, valuation_on(TODAY, 350_000.0, Some(261_526.0), &[("regis", "maison")]));
        let u = ops::add_property_update(s, "regis", "maison".into(), today(), 350_000.0, Some(262_034.0)).unwrap();
        let same_day = |s: &dyn Store| statements_on(&regis(s), "maison", TODAY);
        assert_eq!(same_day(s), [(u.id.clone(), 350_000.0, Some(262_034.0), None)]);
        // L'opération dont le relevé a été remplacé s'annule sans toucher au nouveau.
        delete_operation(s, "regis", &first.id).unwrap();
        assert_eq!(same_day(s), [(u.id.clone(), 350_000.0, Some(262_034.0), None)]);
        assert!(!regis(s).operations.iter().any(|o| o.id == first.id));
        // Deux fois par l'ancienne route : la dernière saisie, seule.
        let v = ops::add_property_update(s, "regis", "maison".into(), today(), 352_000.0, None).unwrap();
        assert_eq!(same_day(s), [(v.id.clone(), 352_000.0, Some(262_034.0), None)], "sans CRD : celui du relevé remplacé");
        assert_eq!(regis(s).property_updates.len(), 2, "le relevé de juin reste");
        // Un autre jour s'ajoute.
        ops::add_property_update(s, "regis", "maison".into(), d("2026-11-01"), 349_000.0, Some(262_034.49)).unwrap();
        assert_eq!(regis(s).property_updates.len(), 3);
    }

    /// Deux appareils : A (Régis, point du foyer) puis B (Eva, même bien, même
    /// jour) qui remplace A. Régis annule A (son toast), puis Eva annule B :
    /// les deux écritures sont défaites, le jour revient tel qu'avant A. A ne
    /// revient pas, orphelin, avec le CRD faux de l'incident.
    fn undoing_a_replaced_statement_hands_its_replaced_ones_to_the_replacer(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let both = [("regis", "maison"), ("eva", "maison-eva")];
        // Un relevé du jour d'avant les opérations (ancienne route), que A remplace.
        ops::add_property_update(s, "regis", "maison".into(), today(), 349_000.0, Some(262_100.0)).unwrap();
        let initial = snapshot(s);
        let a = one(s, valuation_on(TODAY, 350_000.0, Some(261_526.0), &both));
        let b = apply_batch(s, "eva", Batch { ops: vec![valuation_on(TODAY, 350_000.0, Some(262_034.0), &both)], replaces: vec![], expected_cash: None }, today())
            .unwrap()
            .remove(0);
        delete_operation(s, "regis", &a.id).unwrap();
        // B rendra ce que A avait remplacé, dans chaque journal qui l'enregistre.
        for (profile, property) in both {
            let data = s.load_data(profile).unwrap();
            assert!(!data.operations.iter().any(|o| o.id == a.id), "A sort du journal de {profile}");
            let today_ = statements_on(&data, property, TODAY);
            assert_eq!((today_.len(), today_[0].2), (1, Some(262_034.0)), "B reste chez {profile}");
        }
        let effects = |p: &str| s.load_data(p).unwrap().operations.into_iter().find(|o| o.id == b.id).unwrap().effects;
        assert_eq!(effects("regis"), effects("eva"), "même opération dans chaque profil");
        delete_operation(s, "eva", &b.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    /// Même chose, B annulé d'abord (ordre inverse) : A revient, puis s'annule.
    fn undoing_the_replacer_first_then_the_replaced_restores_the_initial_state(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let both = [("regis", "maison"), ("eva", "maison-eva")];
        let initial = snapshot(s);
        let a = one(s, valuation_on(TODAY, 350_000.0, Some(261_526.0), &both));
        let after_a = snapshot(s);
        let b = apply_batch(s, "eva", Batch { ops: vec![valuation_on(TODAY, 350_000.0, Some(262_034.0), &both)], replaces: vec![], expected_cash: None }, today())
            .unwrap()
            .remove(0);
        delete_operation(s, "eva", &b.id).unwrap();
        assert_eq!(snapshot(s), after_a);
        delete_operation(s, "regis", &a.id).unwrap();
        assert_eq!(snapshot(s), initial);
    }

    /// Rangs d'un héritage : annuler `gone` (sans effet, remplacé) puis son
    /// héritier redonne la liste d'avant `gone`, chaque relevé à son rang.
    #[test]
    fn a_hand_over_keeps_every_statement_at_its_rank() {
        let s = |id: &str| PropertyUpdate { id: id.into(), ..update(id, "maison") };
        let ids = |data: &AppData| data.property_updates.iter().map(|u| u.id.clone()).collect::<Vec<_>>().join(" ");
        let at = |index: usize, id: &str| ReplacedStatement { index, update: s(id) };
        let mut data = AppData { property_updates: ["a", "x", "p", "b", "q", "c", "y"].map(s).to_vec(), ..AppData::empty() };
        let initial = ids(&data);
        // `gone` remplace p et q, puis l'héritier x, y et `gone`.
        let gone_replaced = vec![at(2, "p"), at(4, "q")];
        data.property_updates.retain(|u| u.id != "p" && u.id != "q");
        let heir = vec![at(1, "x"), at(4, "y"), at(5, "gone")];
        data.property_updates.retain(|u| u.id != "x" && u.id != "y");
        data.property_updates.push(s("heir"));
        let handed = hand_over(&heir, "gone", &gone_replaced);
        undo_statement(&mut data, "heir", &handed);
        assert_eq!(ids(&data), initial);
    }

    fn editing_replays_in_place_and_replaces_undoes_the_previous_step(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let a = one(s, deposit(TODAY, 100.0));
        let b = one(s, deposit(TODAY, 50.0));
        let replay = Replay { op: deposit(TODAY, 150.0), expected_cash: Some(650.0) };
        let edited = update_operation(s, "regis", &a.id, replay, today()).unwrap();
        assert_eq!((edited.id.as_str(), edited.created_at), (a.id.as_str(), a.created_at));
        let data = regis(s);
        assert_eq!(data.operations.iter().map(|o| o.id.as_str()).collect::<Vec<_>>(), [a.id.as_str(), b.id.as_str()]);
        assert_eq!(cash(&data), 700.0);
        assert!(close(td(&data), 200.3));

        // Une ligne créée garde son id quand on modifie l'achat.
        let n = one(s, buy_new("AI.PA", 3.0, 10.0, true));
        let id = match &n.effects[0] {
            Effect::PositionCreated { position_id } => position_id.clone(),
            other => panic!("{other:?}"),
        };
        let replay = Replay { op: buy_new("AI.PA", 4.0, 10.0, true), expected_cash: None };
        update_operation(s, "regis", &n.id, replay, today()).unwrap();
        assert_eq!(pos(&regis(s), &id).shares, 4.0);

        // Étape refaite : l'ancienne opération part dans la même écriture.
        let r1 = one(s, Op::Releve {
            account_id: "pea".into(),
            date: today(),
            balance: 900.0,
            contribution: 0.0,
            deductible: false,
            positions: vec![],
        });
        let again = Batch {
            ops: vec![Op::Releve {
                account_id: "pea".into(),
                date: today(),
                balance: 950.0,
                contribution: 0.0,
                deductible: false,
                positions: vec![],
            }],
            replaces: vec![r1.id.clone()],
            expected_cash: Some(900.0),
        };
        let r2 = apply_batch(s, "regis", again, today()).unwrap().remove(0);
        let data = regis(s);
        assert!(!data.operations.iter().any(|o| o.id == r1.id));
        assert!(data.operations.iter().any(|o| o.id == r2.id));
        assert_eq!(cash(&data), 950.0);
    }

    #[test]
    fn json_files_return_to_the_same_bytes() {
        let h = JsonHarness::new("ops-json-bytes");
        let s = h.store();
        setup(s);
        let file = h.dir().join("regis").join("data.json");
        let before = std::fs::read(&file).unwrap();
        for op in [deposit(TODAY, 10.0), buy(TODAY, "btc", 0.5, 30.0, 0.0), buy_new("AI.PA", 1.0, 5.0, true)] {
            let created = one(s, op);
            delete_operation(s, "regis", &created.id).unwrap();
            assert_eq!(std::fs::read(&file).unwrap(), before);
        }
    }

    #[test]
    fn operation_requests_and_effects_have_a_stable_wire_format() {
        let op: Op = serde_json::from_str(
            r#"{"kind":"buy","account_id":"pea","date":"2026-11-12","new_line":{"ticker":"CW8.PA"},"shares":1,"price":2}"#,
        )
        .unwrap();
        assert!(matches!(op, Op::Buy { paid: true, deposit, .. } if deposit == 0.0), "défauts : payé, sans versement");
        assert!(matches!(op, Op::Buy { fees, deductible: false, .. } if fees == 0.0), "défauts : sans frais");
        let written = serde_json::to_string(&op).unwrap();
        assert!(!written.contains("fees") && !written.contains("deductible"), "demande d'avant réécrite telle quelle : {written}");
        let effect = Effect::Shares { position_id: "p".into(), date: today(), delta: 1.5, row_created: true, exact: vec![] };
        assert_eq!(
            serde_json::to_string(&effect).unwrap(),
            r#"{"type":"shares","position_id":"p","date":"2026-11-12","delta":1.5,"row_created":true}"#
        );
        assert!(serde_json::from_str::<Batch>(r#"{"ops":[{"kind":"teleport"}]}"#).is_err());
        // Relevé de bien qui ne remplace rien : écrit comme avant le remplacement.
        let effect = Effect::PropertyUpdate { profile_id: "regis".into(), update_id: "u".into(), replaced: vec![] };
        let wire = r#"{"type":"property_update","profile_id":"regis","update_id":"u"}"#;
        assert_eq!(serde_json::to_string(&effect).unwrap(), wire);
        assert_eq!(serde_json::from_str::<Effect>(wire).unwrap(), effect);
    }
}
