//! Versements programmés et investissement programmé (plan lot 5 §1) : le plan,
//! ses frais, ses échéances et la proposition de chacune. Pur : aucune écriture
//! (voir `storage::plan_ops`).
//!
//! Une échéance n'est jamais enregistrée d'office : le serveur la calcule tant
//! qu'elle n'est ni confirmée ni passée (`PlanOccurrence`), l'utilisateur la
//! confirme d'un geste.

use crate::price_history::PriceHistory;
use crate::storage::model::{AppData, EnvelopeType};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanKind {
    /// Versement d'espèces sur le compte.
    Deposit,
    /// Versement puis achat d'une ligne détenue (DCA).
    Buy,
}

/// Frais d'une échéance. `preset` : un préréglage de `src/rules/broker_fees.json`
/// (son barème fait foi) ; sinon saisie libre : max(min, fixed + pct × ordre).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct FeeModel {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default)]
    pub fixed: f64,
    /// Décimal (0.005 = 0,5 %).
    #[serde(default)]
    pub pct: f64,
    #[serde(default)]
    pub min: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecurringPlan {
    pub id: String,
    pub account_id: String,
    pub kind: PlanKind,
    /// Montant de chaque échéance, en devise du profil.
    pub amount: f64,
    /// 1–28, ou 0 = dernier jour du mois.
    pub day_of_month: u32,
    /// Une échéance tous les `every_months` mois : 1, 2, 3, 6 ou 12 (S1), à
    /// partir du mois de `start_date`. 1 pour un plan d'avant (chaque mois).
    #[serde(default = "every_month")]
    pub every_months: u32,
    pub start_date: NaiveDate,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_date: Option<NaiveDate>,
    #[serde(default)]
    pub paused: bool,
    /// Ligne achetée (achat seulement).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position_id: Option<String>,
    #[serde(default)]
    pub fees: FeeModel,
    #[serde(default)]
    pub label: String,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OccurrenceStatus {
    Confirmed,
    Skipped,
}

/// Une échéance enregistrée : confirmée (avec son opération) ou passée.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanOccurrence {
    pub plan_id: String,
    pub date: NaiveDate,
    pub status: OccurrenceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
}

fn epoch() -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp(0, 0).expect("epoch")
}

/// Cadence d'un plan sans cadence enregistrée : chaque mois.
pub fn every_month() -> u32 {
    1
}

/// Les cadences proposées : chaque mois, tous les 2 mois, chaque trimestre,
/// chaque semestre, chaque année.
pub const CADENCES: [u32; 5] = [1, 2, 3, 6, 12];

// ---------------------------------------------------------------------------
// Préréglages de frais (src/rules/broker_fees.json)
// ---------------------------------------------------------------------------

const BROKER_FEES_JSON: &str = include_str!("../../src/rules/broker_fees.json");

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Bracket {
    /// Montant jusqu'auquel la tranche s'applique ; absent : au-delà.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub up_to: Option<f64>,
    #[serde(default)]
    pub fixed: f64,
    #[serde(default)]
    pub pct: f64,
    #[serde(default)]
    pub min: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeeSource {
    pub what: String,
    pub url: String,
    pub date: NaiveDate,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeePreset {
    pub id: String,
    pub label: String,
    pub envelopes: Vec<EnvelopeType>,
    pub kinds: Vec<PlanKind>,
    pub brackets: Vec<Bracket>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cap_pct: Option<f64>,
    pub source: FeeSource,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeePresets {
    pub checked_on: NaiveDate,
    pub note: String,
    pub presets: Vec<FeePreset>,
}

pub fn presets() -> &'static FeePresets {
    static PRESETS: OnceLock<FeePresets> = OnceLock::new();
    PRESETS.get_or_init(|| serde_json::from_str(BROKER_FEES_JSON).expect("src/rules/broker_fees.json illisible"))
}

pub fn preset(id: &str) -> Option<&'static FeePreset> {
    presets().presets.iter().find(|p| p.id == id)
}

impl FeePreset {
    /// Frais d'un ordre de `amount`, avant arrondi.
    fn fee(&self, amount: f64) -> f64 {
        let bracket = self
            .brackets
            .iter()
            .find(|b| b.up_to.is_none_or(|up| amount <= up))
            .or(self.brackets.last());
        let fee = bracket.map_or(0.0, |b| (b.fixed + b.pct * amount).max(b.min));
        match self.cap_pct {
            Some(cap) => fee.min(cap * amount),
            None => fee,
        }
    }
}

fn round2(x: f64) -> f64 {
    let v = (x * 100.0).round() / 100.0;
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// Frais d'un ordre de `amount`, au centime.
pub fn fee_for(fees: &FeeModel, amount: f64) -> f64 {
    let raw = match fees.preset.as_deref().and_then(preset) {
        Some(p) => p.fee(amount),
        None => (fees.fixed + fees.pct * amount).max(fees.min),
    };
    round2(raw.max(0.0))
}

// ---------------------------------------------------------------------------
// Échéances
// ---------------------------------------------------------------------------

fn last_day(year: i32, month: u32) -> u32 {
    let (y, m) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    NaiveDate::from_ymd_opt(y, m, 1).and_then(|d| d.pred_opt()).map_or(28, |d| d.day())
}

/// La date du plan dans le mois (jour 0 : le dernier ; au-delà du mois : son dernier jour).
pub fn plan_date(day_of_month: u32, year: i32, month: u32) -> NaiveDate {
    let last = last_day(year, month);
    let day = if day_of_month == 0 { last } else { day_of_month.min(last) };
    NaiveDate::from_ymd_opt(year, month, day).expect("jour borné au mois")
}

/// Échéances dues au jour `today`, dans l'ordre : une tous les `every_months`
/// mois à partir du mois de `start_date`, jusqu'à aujourd'hui (et `end_date`),
/// sauf dans un mois qui a déjà une échéance
/// enregistrée (confirmée ou passée) — supprimer l'opération confirmée remet
/// donc la sienne en proposition, et changer le jour du plan ne redemande pas
/// un mois réglé. Un plan en pause ne propose rien.
pub fn due_dates(plan: &RecurringPlan, occurrences: &[PlanOccurrence], today: NaiveDate) -> Vec<NaiveDate> {
    if plan.paused {
        return Vec::new();
    }
    let end = plan.end_date.map_or(today, |e| e.min(today));
    let covered: HashSet<(i32, u32)> =
        occurrences.iter().filter(|o| o.plan_id == plan.id).map(|o| (o.date.year(), o.date.month())).collect();
    let mut out = Vec::new();
    let (mut year, mut month) = (plan.start_date.year(), plan.start_date.month());
    loop {
        let date = plan_date(plan.day_of_month, year, month);
        if date > end {
            break;
        }
        if date >= plan.start_date && !covered.contains(&(year, month)) {
            out.push(date);
        }
        let next = month + plan.every_months.max(1);
        (year, month) = (year + (next as i32 - 1) / 12, (next - 1) % 12 + 1);
    }
    out
}

/// Le mois de `date` a-t-il déjà une échéance enregistrée pour ce plan ?
pub fn month_recorded(plan_id: &str, occurrences: &[PlanOccurrence], date: NaiveDate) -> bool {
    occurrences
        .iter()
        .any(|o| o.plan_id == plan_id && o.date.year() == date.year() && o.date.month() == date.month())
}

// ---------------------------------------------------------------------------
// Proposition
// ---------------------------------------------------------------------------

/// Parts entières (PEA, PEA-PME, CTO) ou fractionnaires (assurance-vie, PER…).
pub fn whole_shares(envelope: EnvelopeType) -> bool {
    matches!(envelope, EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::Cto)
}

/// Parts achetables avec `budget` au cours `price`, arrondies vers le bas
/// (à l'unité, ou au millionième) : jamais plus que le budget.
pub fn affordable_shares(budget: f64, price: f64, whole: bool) -> f64 {
    if !(budget > 0.0 && price > 0.0) {
        return 0.0;
    }
    let raw = budget / price;
    // Une marge infime absorbe le bruit flottant (0.3 / 0.1 = 2.9999999999999996).
    if whole {
        (raw + 1e-9).floor()
    } else {
        ((raw * 1e6) + 1e-6).floor() / 1e6
    }
}

/// Ce que le client peut changer avant de confirmer.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Overrides {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shares: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fees: Option<f64>,
}

impl Overrides {
    pub fn is_empty(&self) -> bool {
        self.price.is_none() && self.shares.is_none() && self.fees.is_none()
    }
}

/// L'opération que confirmer enregistrerait.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Proposal {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position_id: Option<String>,
    /// Cours retenu ; None : inconnu (à saisir), ou versement.
    pub price: Option<f64>,
    /// Jour de la clôture retenue (celui de l'échéance, sinon la dernière
    /// avant) ; None : cours saisi, inconnu, ou versement.
    pub price_date: Option<NaiveDate>,
    /// Parts achetées ; None : cours inconnu ; 0 : versement seul.
    pub shares: Option<f64>,
    pub fees: f64,
    /// Parts × cours + frais.
    pub cost: f64,
    /// Reste en espèces sur le compte.
    pub remainder: f64,
}

fn check_override(x: Option<f64>, what: &str, positive: bool) -> Result<Option<f64>, String> {
    match x {
        Some(v) if !v.is_finite() || v < 0.0 || (positive && v == 0.0) => Err(format!("{what} invalide")),
        other => Ok(other),
    }
}

/// Le plus de parts que `amount` paie, frais de l'ordre compris. Les frais se
/// calculent sur l'ordre exécuté (plafond PEA : 0,5 % de l'ordre) : ceux du
/// montant ne servent qu'à partir d'un nombre sûr.
fn shares_within(amount: f64, price: f64, whole: bool, fees: impl Fn(f64) -> f64) -> f64 {
    let fits = |n: f64| round2(n * price + fees(n * price)) <= amount;
    let mut n = affordable_shares(amount - fees(amount), price, whole);
    // Les frais d'un ordre plus petit laissent parfois de quoi acheter davantage.
    for _ in 0..4 {
        let more = affordable_shares(amount - fees(n * price), price, whole);
        if more > n && fits(more) {
            n = more;
        } else {
            break;
        }
    }
    // Barème non monotone : on redescend jusqu'à tenir dans le montant.
    while n > 0.0 && !fits(n) {
        n = if whole { n - 1.0 } else { affordable_shares(n * price - 0.01, price, false) };
    }
    n
}

/// La proposition de l'échéance : `close` = (jour, cours) de la clôture
/// retenue. Achat : le plus de parts que le montant paie avec les frais de
/// l'ordre (parts entières ou au millionième) ; le reste reste en espèces.
/// Aucune part : versement seul, sans frais.
pub fn propose(
    plan: &RecurringPlan,
    envelope: EnvelopeType,
    close: Option<(NaiveDate, f64)>,
    overrides: &Overrides,
) -> Result<Proposal, String> {
    let amount = plan.amount;
    if plan.kind == PlanKind::Deposit {
        if !overrides.is_empty() {
            return Err("Un versement programmé n'a ni cours, ni parts, ni frais".into());
        }
        return Ok(Proposal {
            position_id: None,
            price: None,
            price_date: None,
            shares: None,
            fees: 0.0,
            cost: 0.0,
            remainder: amount,
        });
    }
    let typed_price = check_override(overrides.price, "Cours", true)?;
    let typed_shares = check_override(overrides.shares, "Parts", false)?;
    let typed_fees = check_override(overrides.fees, "Frais", false)?.map(round2);
    let whole = whole_shares(envelope);
    if let Some(n) = typed_shares {
        if whole && n.fract() != 0.0 {
            return Err("Parts entières sur ce compte".into());
        }
    }
    let (price, price_date) = match (typed_price, close) {
        (Some(p), _) => (Some(p), None),
        (None, Some((day, p))) if p > 0.0 => (Some(p), Some(day)),
        _ => (None, None),
    };
    let shares = match (typed_shares, price, typed_fees) {
        (Some(n), _, _) => Some(if whole { n } else { (n * 1e6).round() / 1e6 }),
        (None, Some(p), Some(f)) => Some(affordable_shares(amount - f, p, whole)),
        (None, Some(p), None) => Some(shares_within(amount, p, whole, |order| fee_for(&plan.fees, order))),
        (None, None, _) => None,
    };
    let (fees, cost) = match (shares, price) {
        (Some(n), Some(p)) if n > 0.0 => {
            let f = typed_fees.unwrap_or_else(|| fee_for(&plan.fees, n * p));
            (f, round2(n * p + f))
        }
        // Aucune part : pas d'ordre, donc pas de frais.
        _ => (0.0, 0.0),
    };
    Ok(Proposal {
        position_id: plan.position_id.clone(),
        price,
        price_date,
        shares,
        fees,
        cost,
        remainder: round2(amount - cost),
    })
}

/// Ce qui contient déjà le versement d'une échéance passée : un solde
/// constaté (relevé) ou les parts (début de leur historique). Le moteur des
/// opérations refuse d'y ajouter quoi que ce soit ; seul « Pas cette fois »
/// la règle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CoveredKind {
    Statement,
    SharesHistory,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Covered {
    pub kind: CoveredKind,
    /// Jour du relevé, ou début de l'historique des parts ; None : une ligne
    /// sans historique (ses parts sont un total, datées du jour seulement).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<NaiveDate>,
}

/// Une échéance due et sa proposition.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DueOccurrence {
    pub plan_id: String,
    pub account_id: String,
    pub kind: PlanKind,
    pub date: NaiveDate,
    pub amount: f64,
    pub proposal: Proposal,
    /// Déjà comptée : à passer, pas à confirmer (ni dans « Tout confirmer »).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub covered_by: Option<Covered>,
    /// Un relevé du compte le même jour : ses soldes sont absolus, confirmer
    /// peut compter le versement deux fois.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub statement_same_day: bool,
}

/// Dernière clôture connue de `ticker` au jour `date` (ou avant).
pub fn close_at(prices: &PriceHistory, ticker: &str, date: NaiveDate) -> Option<(NaiveDate, f64)> {
    prices.prices.get(ticker)?.range(..=date).next_back().map(|(d, p)| (*d, *p))
}

/// Au-delà, la dernière clôture n'est plus le cours de l'échéance (historique
/// qui a cessé de se remplir) : le cours est à saisir.
pub const STALE_AFTER_BUSINESS_DAYS: u32 = 5;

/// Jours ouvrés (lundi–vendredi) après `from`, jusqu'à `to` compris.
fn business_days_after(from: NaiveDate, to: NaiveDate) -> u32 {
    if (to - from).num_days() > 14 {
        return u32::MAX;
    }
    from.iter_days().skip(1).take_while(|d| *d <= to).filter(|d| d.weekday().number_from_monday() <= 5).count() as u32
}

/// La clôture retenue pour une échéance : la dernière au jour `date` (ou
/// avant), si elle n'a pas plus de `STALE_AFTER_BUSINESS_DAYS` jours ouvrés.
pub fn close_for(prices: &PriceHistory, ticker: &str, date: NaiveDate) -> Option<(NaiveDate, f64)> {
    close_at(prices, ticker, date).filter(|(day, _)| business_days_after(*day, date) <= STALE_AFTER_BUSINESS_DAYS)
}

/// Ce qui contient déjà l'échéance `date` du plan, avec les règles du moteur
/// des opérations : un relevé après elle, ou (achat) un historique des parts
/// qui commence après elle.
pub fn covered_by(data: &AppData, plan: &RecurringPlan, date: NaiveDate, buys: bool, today: NaiveDate) -> Option<Covered> {
    let days = crate::storage::operations::statement_days(data, &plan.account_id);
    if let Some(&day) = days.iter().find(|d| **d > date) {
        return Some(Covered { kind: CoveredKind::Statement, date: Some(day) });
    }
    if !buys {
        return None;
    }
    let lines: Vec<_> = data.positions.iter().filter(|p| p.account_id == plan.account_id).cloned().collect();
    if lines.is_empty() {
        return None;
    }
    match crate::history::coverage_start(&lines) {
        Some(start) if date < start => Some(Covered { kind: CoveredKind::SharesHistory, date: Some(start) }),
        None if date < today => Some(Covered { kind: CoveredKind::SharesHistory, date: None }),
        _ => None,
    }
}

/// Toutes les échéances dues du profil au jour `today`, par date puis dans
/// l'ordre des plans. Un plan dont le compte (ou la ligne) a disparu ne
/// propose rien.
pub fn due_occurrences(data: &AppData, prices: &PriceHistory, today: NaiveDate) -> Vec<DueOccurrence> {
    let mut out = Vec::new();
    for plan in &data.plans {
        let Some(account) = data.accounts.iter().find(|a| a.id == plan.account_id) else { continue };
        let ticker = match (plan.kind, &plan.position_id) {
            (PlanKind::Buy, Some(id)) => match data.positions.iter().find(|p| &p.id == id && p.account_id == account.id) {
                Some(p) => Some(p.ticker.as_str()),
                None => continue,
            },
            (PlanKind::Buy, None) => continue,
            (PlanKind::Deposit, _) => None,
        };
        let statements = crate::storage::operations::statement_days(data, &plan.account_id);
        for date in due_dates(plan, &data.plan_occurrences, today) {
            let close = ticker.and_then(|t| close_for(prices, t, date));
            let Ok(proposal) = propose(plan, account.envelope_type, close, &Overrides::default()) else { continue };
            let buys = plan.kind == PlanKind::Buy && proposal.shares != Some(0.0);
            let covered = covered_by(data, plan, date, buys, today);
            out.push(DueOccurrence {
                plan_id: plan.id.clone(),
                account_id: plan.account_id.clone(),
                kind: plan.kind,
                date,
                amount: plan.amount,
                proposal,
                statement_same_day: covered.is_none() && statements.contains(&date),
                covered_by: covered,
            });
        }
    }
    out.sort_by_key(|d| d.date);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn plan(day: u32, start: &str) -> RecurringPlan {
        RecurringPlan {
            id: "p".into(),
            account_id: "pea".into(),
            kind: PlanKind::Buy,
            amount: 200.0,
            day_of_month: day,
            every_months: 1,
            start_date: d(start),
            end_date: None,
            paused: false,
            position_id: Some("cw8".into()),
            fees: FeeModel::default(),
            label: String::new(),
            modified_at: epoch(),
        }
    }

    fn occ(date: &str, status: OccurrenceStatus) -> PlanOccurrence {
        PlanOccurrence { plan_id: "p".into(), date: d(date), status, operation_id: None }
    }

    #[test]
    fn last_day_of_the_month_including_february_and_leap_years() {
        let p = plan(0, "2025-12-01");
        assert_eq!(
            due_dates(&p, &[], d("2026-04-30")),
            [d("2025-12-31"), d("2026-01-31"), d("2026-02-28"), d("2026-03-31"), d("2026-04-30")]
        );
        let leap = plan(0, "2028-02-01");
        assert_eq!(due_dates(&leap, &[], d("2028-03-01")), [d("2028-02-29")]);
        assert_eq!(plan_date(28, 2026, 2), d("2026-02-28"));
        assert_eq!(plan_date(31, 2026, 4), d("2026-04-30"), "jour au-delà du mois : son dernier jour");
    }

    #[test]
    fn from_the_start_date_up_to_today_catching_up_several_months() {
        let p = plan(5, "2026-07-10");
        // Juillet : le 5 précède le début ; août → novembre dus, le 5 novembre compris.
        assert_eq!(due_dates(&p, &[], d("2026-11-05")), [d("2026-08-05"), d("2026-09-05"), d("2026-10-05"), d("2026-11-05")]);
        assert_eq!(due_dates(&p, &[], d("2026-08-04")), Vec::<NaiveDate>::new(), "rien avant la 1re échéance");
        let same_day = plan(10, "2026-07-10");
        assert_eq!(due_dates(&same_day, &[], d("2026-07-10")), [d("2026-07-10")]);
    }

    #[test]
    fn recorded_months_paused_plans_and_end_date() {
        let p = plan(5, "2026-08-01");
        let recorded = [occ("2026-08-05", OccurrenceStatus::Confirmed), occ("2026-10-05", OccurrenceStatus::Skipped)];
        assert_eq!(due_dates(&p, &recorded, d("2026-11-12")), [d("2026-09-05"), d("2026-11-05")]);
        // Le jour a changé depuis : un mois réglé ne revient pas.
        let moved = RecurringPlan { day_of_month: 20, ..p.clone() };
        assert_eq!(due_dates(&moved, &recorded, d("2026-11-12")), [d("2026-09-20")]);
        // Une autre échéance d'un autre plan ne compte pas.
        let other = PlanOccurrence { plan_id: "autre".into(), ..occ("2026-09-05", OccurrenceStatus::Confirmed) };
        assert_eq!(due_dates(&p, &[other], d("2026-09-30")), [d("2026-08-05"), d("2026-09-05")]);

        let paused = RecurringPlan { paused: true, ..p.clone() };
        assert!(due_dates(&paused, &[], d("2026-11-12")).is_empty());
        let ended = RecurringPlan { end_date: Some(d("2026-09-30")), ..p.clone() };
        assert_eq!(due_dates(&ended, &[], d("2026-11-12")), [d("2026-08-05"), d("2026-09-05")]);
        let ends_on_due = RecurringPlan { end_date: Some(d("2026-09-05")), ..p };
        assert_eq!(due_dates(&ends_on_due, &[], d("2026-11-12")), [d("2026-08-05"), d("2026-09-05")]);
    }

    /// S1 : le PER trimestriel de Camille, une prime annuelle.
    #[test]
    fn a_cadence_of_two_three_six_or_twelve_months_from_the_start_month() {
        let quarterly = RecurringPlan { every_months: 3, ..plan(3, "2025-12-01") };
        assert_eq!(
            due_dates(&quarterly, &[], d("2026-11-25")),
            [d("2025-12-03"), d("2026-03-03"), d("2026-06-03"), d("2026-09-03")]
        );
        // Un trimestre réglé ne revient pas ; les autres restent dus.
        assert_eq!(due_dates(&quarterly, &[occ("2026-03-03", OccurrenceStatus::Confirmed)], d("2026-06-30")).len(), 2);
        let yearly = RecurringPlan { every_months: 12, ..plan(0, "2025-04-01") };
        assert_eq!(due_dates(&yearly, &[], d("2027-04-29")), [d("2025-04-30"), d("2026-04-30")]);
        let bimonthly = RecurringPlan { every_months: 2, ..plan(15, "2026-11-20") };
        assert_eq!(due_dates(&bimonthly, &[], d("2027-03-16")), [d("2027-01-15"), d("2027-03-15")], "le 15 novembre précède le début");
        let semester = RecurringPlan { every_months: 6, ..plan(1, "2026-08-01") };
        assert_eq!(due_dates(&semester, &[], d("2027-08-01")), [d("2026-08-01"), d("2027-02-01"), d("2027-08-01")]);
        // Un plan d'avant la cadence se relit mensuel.
        let old: RecurringPlan = serde_json::from_str(
            r#"{"id":"p","account_id":"pea","kind":"deposit","amount":100.0,"day_of_month":5,"start_date":"2026-01-01"}"#,
        )
        .unwrap();
        assert_eq!(old.every_months, 1);
    }

    #[test]
    fn free_fees_take_the_minimum_or_fixed_plus_percentage() {
        let fees = FeeModel { preset: None, fixed: 0.5, pct: 0.004, min: 1.99 };
        assert_eq!(fee_for(&fees, 100.0), 1.99, "minimum");
        assert_eq!(fee_for(&fees, 1000.0), 4.5, "0,50 + 0,4 % × 1 000");
        assert_eq!(fee_for(&FeeModel::default(), 500.0), 0.0);
    }

    #[test]
    fn boursobank_presets_follow_the_brochure_brackets_and_the_pea_cap() {
        let fee = |id: &str, amount: f64| fee_for(&FeeModel { preset: Some(id.into()), ..FeeModel::default() }, amount);
        // Découverte : 1,99 € jusqu'à 500 €, puis 0,60 % ; sur PEA, plafond de 0,5 % de l'ordre.
        assert_eq!(fee("boursobank-decouverte-cto", 100.0), 1.99);
        assert_eq!(fee("boursobank-decouverte-cto", 500.0), 1.99);
        assert_eq!(fee("boursobank-decouverte-cto", 1000.0), 6.0);
        assert_eq!(fee("boursobank-decouverte-pea", 100.0), 0.5);
        assert_eq!(fee("boursobank-decouverte-pea", 450.0), 1.99);
        assert_eq!(fee("boursobank-decouverte-pea", 1000.0), 5.0);
        // Classic (CTO) : 5,50 € jusqu'à 1 000 €, puis 0,48 % avec un minimum de 8,95 €.
        assert_eq!(fee("boursobank-classic-cto", 800.0), 5.5);
        assert_eq!(fee("boursobank-classic-cto", 1500.0), 8.95);
        assert_eq!(fee("boursobank-classic-cto", 3000.0), 14.4);
        assert_eq!(fee("boursobank-etf-boursomarkets", 300.0), 0.0);
        assert_eq!(fee("linxea-spirit-2-etf", 1000.0), 0.6);
        assert_eq!(fee("lucya-cardif", 1000.0), 0.0);
    }

    #[test]
    fn every_preset_is_sourced_dated_and_well_formed() {
        let all = presets();
        assert!(!all.presets.is_empty());
        let mut ids = HashSet::new();
        for p in &all.presets {
            assert!(ids.insert(p.id.as_str()), "id en double : {}", p.id);
            assert!(p.source.url.starts_with("https://"), "{}", p.id);
            assert!(!p.source.what.is_empty() && p.source.date <= all.checked_on, "{}", p.id);
            assert!(!p.envelopes.is_empty() && !p.kinds.is_empty() && !p.brackets.is_empty(), "{}", p.id);
            assert!(!p.envelopes.contains(&EnvelopeType::Other), "type de compte inconnu : {}", p.id);
            let last = p.brackets.last().unwrap();
            assert!(last.up_to.is_none(), "dernière tranche sans plafond : {}", p.id);
            for b in &p.brackets {
                assert!(b.fixed >= 0.0 && b.pct >= 0.0 && b.pct < 0.1 && b.min >= 0.0, "{}", p.id);
            }
            // Un préréglage de versement n'a pas de frais : un versement n'en porte aucun.
            if p.kinds.contains(&PlanKind::Deposit) {
                assert_eq!(p.fee(10_000.0), 0.0, "{}", p.id);
            }
        }
    }

    #[test]
    fn whole_shares_on_pea_and_cto_fractional_elsewhere_remainder_stays_cash() {
        let mut p = plan(5, "2026-01-01");
        p.amount = 250.0;
        p.fees = FeeModel { preset: None, fixed: 0.0, pct: 0.0, min: 1.99 };
        let close = Some((d("2026-11-04"), 48.0));
        let pea = propose(&p, EnvelopeType::Pea, close, &Overrides::default()).unwrap();
        assert_eq!(pea.shares, Some(5.0), "(250 − 1,99) / 48 = 5,16");
        assert_eq!((pea.fees, pea.cost, pea.remainder), (1.99, 241.99, 8.01));
        assert_eq!((pea.price, pea.price_date), (Some(48.0), Some(d("2026-11-04"))));

        let av = propose(&p, EnvelopeType::AssuranceVie, close, &Overrides::default()).unwrap();
        assert_eq!(av.shares, Some(5.166875));
        assert_eq!((av.cost, av.remainder), (250.0, 0.0));
        let per = propose(&p, EnvelopeType::Per, Some((d("2026-11-04"), 3.0)), &Overrides::default()).unwrap();
        assert_eq!(per.shares, Some(82.67), "(250 − 1,99) / 3, au millionième vers le bas");

        // Le montant ne couvre pas une part : versement seul, sans frais.
        let dear = propose(&p, EnvelopeType::Cto, Some((d("2026-11-04"), 600.0)), &Overrides::default()).unwrap();
        assert_eq!((dear.shares, dear.fees, dear.cost, dear.remainder), (Some(0.0), 0.0, 0.0, 250.0));
        // Cours inconnu : à saisir.
        let unknown = propose(&p, EnvelopeType::Pea, None, &Overrides::default()).unwrap();
        assert_eq!((unknown.price, unknown.shares), (None, None));
    }

    #[test]
    fn fees_minimum_applies_before_the_division_and_overrides_recompute() {
        let mut p = plan(5, "2026-01-01");
        p.amount = 100.0;
        p.fees = FeeModel { preset: Some("boursobank-decouverte-cto".into()), ..FeeModel::default() };
        let close = Some((d("2026-11-05"), 24.5));
        let cto = propose(&p, EnvelopeType::Cto, close, &Overrides::default()).unwrap();
        assert_eq!((cto.shares, cto.fees, cto.cost), (Some(4.0), 1.99, 99.99), "(100 − 1,99) / 24,5 = 4,0004");
        // Cours modifié : parts recalculées ; parts et frais modifiés : pris tels quels.
        let typed = Overrides { price: Some(25.0), ..Overrides::default() };
        let re = propose(&p, EnvelopeType::Cto, close, &typed).unwrap();
        assert_eq!((re.price, re.price_date, re.shares), (Some(25.0), None, Some(3.0)));
        let all = Overrides { price: Some(20.0), shares: Some(4.0), fees: Some(1.0) };
        let set = propose(&p, EnvelopeType::Cto, close, &all).unwrap();
        assert_eq!((set.shares, set.fees, set.cost, set.remainder), (Some(4.0), 1.0, 81.0, 19.0));
        assert!(propose(&p, EnvelopeType::Cto, close, &Overrides { shares: Some(1.5), ..Overrides::default() }).is_err());
        assert!(propose(&p, EnvelopeType::Cto, close, &Overrides { price: Some(0.0), ..Overrides::default() }).is_err());
        assert!(propose(&p, EnvelopeType::Cto, close, &Overrides { fees: Some(f64::NAN), ..Overrides::default() }).is_err());

        let deposit = RecurringPlan { kind: PlanKind::Deposit, position_id: None, ..p };
        let dep = propose(&deposit, EnvelopeType::AssuranceVie, None, &Overrides::default()).unwrap();
        assert_eq!((dep.shares, dep.fees, dep.remainder), (None, 0.0, 100.0));
        assert!(propose(&deposit, EnvelopeType::AssuranceVie, None, &all).is_err());
    }

    /// Revue lot 5 : le barème (et le plafond PEA de 0,5 % « de l'ordre »)
    /// s'applique à l'ordre exécuté, pas au montant de l'échéance.
    #[test]
    fn preset_fees_apply_to_the_executed_order() {
        let mut p = plan(5, "2026-11-01");
        p.fees = FeeModel { preset: Some("boursobank-decouverte-pea".into()), ..FeeModel::default() };
        let close = |price: f64| Some((d("2026-11-05"), price));
        // 600 € à 350 € : 1 part, ordre de 350 € → 1,99 € plafonné à 1,75 €.
        p.amount = 600.0;
        let one = propose(&p, EnvelopeType::Pea, close(350.0), &Overrides::default()).unwrap();
        assert_eq!((one.shares, one.fees, one.cost, one.remainder), (Some(1.0), 1.75, 351.75, 248.25));
        // 1 000 € à 550 € : ordre de 550 € → 0,60 % = 3,30 € plafonné à 2,75 € (et non 5 €).
        p.amount = 1000.0;
        let dear = propose(&p, EnvelopeType::Pea, close(550.0), &Overrides::default()).unwrap();
        assert_eq!((dear.shares, dear.fees), (Some(1.0), 2.75));
        // Parts saisies : les frais suivent l'ordre saisi.
        let typed = propose(&p, EnvelopeType::Pea, close(100.0), &Overrides { shares: Some(3.0), ..Overrides::default() }).unwrap();
        assert_eq!((typed.shares, typed.fees), (Some(3.0), 1.5));
        // Frais saisis : pris tels quels.
        let set = propose(&p, EnvelopeType::Pea, close(100.0), &Overrides { fees: Some(4.0), ..Overrides::default() }).unwrap();
        assert_eq!((set.shares, set.fees), (Some(9.0), 4.0));
    }

    /// Barème Découverte PEA tranche par tranche, plafond de 0,5 % de l'ordre.
    #[test]
    fn pea_brackets_and_cap_per_order() {
        let fees = FeeModel { preset: Some("boursobank-decouverte-pea".into()), ..FeeModel::default() };
        for (order, fee) in [(100.0, 0.5), (398.0, 1.99), (500.0, 1.99), (500.01, 2.5), (550.0, 2.75), (2000.0, 10.0)] {
            assert_eq!(fee_for(&fees, order), fee, "ordre de {order} €");
        }
        let mut p = plan(5, "2026-11-01");
        p.fees = fees;
        for (amount, price, shares, fee) in [(200.0, 40.0, 4.0, 0.8), (500.0, 99.0, 5.0, 1.99), (1200.0, 110.0, 10.0, 5.5)] {
            p.amount = amount;
            let got = propose(&p, EnvelopeType::Pea, Some((d("2026-11-05"), price)), &Overrides::default()).unwrap();
            assert_eq!((got.shares, got.fees), (Some(shares), fee), "{amount} € à {price} €");
            assert!(got.cost <= amount, "jamais plus que l'échéance");
        }
    }

    /// Les frais de l'ordre (plus bas que ceux du montant) laissent parfois de
    /// quoi acheter une part de plus.
    #[test]
    fn the_fees_of_the_order_can_leave_room_for_one_more_share() {
        let mut p = plan(5, "2026-11-01");
        p.amount = 503.0;
        p.fees = FeeModel { preset: Some("boursobank-decouverte-cto".into()), ..FeeModel::default() };
        let got = propose(&p, EnvelopeType::Cto, Some((d("2026-11-05"), 250.0)), &Overrides::default()).unwrap();
        assert_eq!((got.shares, got.fees, got.cost, got.remainder), (Some(2.0), 1.99, 501.99, 1.01));
        // Fractionnaire, pourcentage seul : tout le montant part, frais compris.
        let mut av = plan(5, "2026-11-01");
        av.amount = 1000.0;
        av.fees = FeeModel { preset: Some("linxea-spirit-2-etf".into()), ..FeeModel::default() };
        let got = propose(&av, EnvelopeType::AssuranceVie, Some((d("2026-11-05"), 10.0)), &Overrides::default()).unwrap();
        assert!(got.cost <= 1000.0 && got.remainder < 0.01, "{got:?}");
    }

    #[test]
    fn affordable_shares_never_exceed_the_budget() {
        assert_eq!(affordable_shares(0.3, 0.1, true), 3.0, "bruit flottant absorbé");
        assert_eq!(affordable_shares(0.3, 0.1, false), 3.0);
        assert_eq!(affordable_shares(100.0, 3.0, false), 33.333333);
        assert_eq!(affordable_shares(-1.0, 3.0, true), 0.0);
        for (budget, price) in [(98.01, 24.5), (1234.56, 7.89), (0.01, 0.003)] {
            for whole in [true, false] {
                assert!(affordable_shares(budget, price, whole) * price <= budget + 1e-9, "{budget} {price}");
            }
        }
    }

    #[test]
    fn due_occurrences_carry_their_proposal_by_date() {
        let mut data = AppData::empty();
        data.accounts.push(crate::storage::model::Account {
            id: "pea".into(),
            label: "PEA".into(),
            initial_balance: 0.0,
            target: 0.0,
            color: String::new(),
            target_history: Default::default(),
            total_deposits: None,
            envelope_type: EnvelopeType::Pea,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            abroad: false, for_projects: None,
            modified_at: epoch(),
        });
        data.positions.push(crate::storage::model::Position {
            id: "cw8".into(),
            account_id: "pea".into(),
            ticker: "CW8.PA".into(),
            label: "World".into(),
            shares: 1.0,
            avg_cost: 400.0,
            shares_history: vec![],
            asset_class: None,
            modified_at: epoch(),
        });
        let buy = RecurringPlan { amount: 1000.0, ..plan(5, "2026-09-01") };
        let deposit = RecurringPlan {
            id: "v".into(),
            kind: PlanKind::Deposit,
            position_id: None,
            day_of_month: 0,
            ..plan(0, "2026-09-01")
        };
        let gone = RecurringPlan { id: "g".into(), account_id: "disparu".into(), ..plan(5, "2026-09-01") };
        data.plans = vec![deposit, buy, gone];
        data.plan_occurrences = vec![occ("2026-10-05", OccurrenceStatus::Confirmed)];
        let mut prices = PriceHistory::default();
        prices.merge_prices("CW8.PA", [(d("2026-09-04"), 490.0), (d("2026-11-04"), 510.0)].into_iter().collect());

        let due = due_occurrences(&data, &prices, d("2026-11-05"));
        let got: Vec<(&str, NaiveDate)> = due.iter().map(|o| (o.plan_id.as_str(), o.date)).collect();
        assert_eq!(got, [("p", d("2026-09-05")), ("v", d("2026-09-30")), ("v", d("2026-10-31")), ("p", d("2026-11-05"))]);
        assert_eq!(due[0].proposal.price, Some(490.0), "dernière clôture avant le 5");
        assert_eq!(due[0].proposal.shares, Some(2.0));
        assert_eq!(due[3].proposal.price_date, Some(d("2026-11-04")));
        assert_eq!(due[1].proposal.remainder, 200.0);
    }
}
