//! Bank statement imports (format 14): what an import wrote, kept so it can
//! be listed and undone exactly, and the pure planner that compares a
//! statement with what is already entered.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::model::{validate_profile_id, AppData, Position, StorageError};
use super::operations::{
    apply_in_write_mode, delete_in_write, entry_places, update_in_write, update_in_write_at, EntryPlace, Mode, NewLine, Op,
};
use super::store::{preview_with, write_with, Store, Uow};
use crate::plans::{OccurrenceStatus, PlanKind, PlanOccurrence};
use crate::price_history::PriceHistory;

/// What one import wrote into a profile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportRecord {
    pub id: String,
    pub account_id: String,
    pub source: String,
    pub period_from: NaiveDate,
    pub period_to: NaiveDate,
    pub key: String,
    pub created_at: DateTime<Utc>,
    /// Ids of the operations the import added.
    pub added: Vec<String>,
    /// Operations the import modified, as they were before.
    pub corrected: Vec<Corrected>,
    /// Scheduled occurrences the import confirmed.
    pub confirmed: Vec<ConfirmedOccurrence>,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Corrected {
    pub operation_id: String,
    pub before: Op,
    /// Its cash entries before the fix, by place on their day (none: a buy
    /// or sale that moved no cash). Undoing puts back exactly these; absent
    /// (older records), the placement rule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub places: Option<Vec<EntryPlace>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConfirmedOccurrence {
    pub plan_id: String,
    pub date: NaiveDate,
}

// ---------------------------------------------------------------------------
// Request (also the agent-facing JSON: flat, optional fields absent)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    /// Account id.
    pub account: String,
    pub source: String,
    pub period_from: NaiveDate,
    pub period_to: NaiveDate,
    pub operations: Vec<ImportOp>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening_cash: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closing_cash: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub closing_lines: Vec<ClosingLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportKind {
    Deposit,
    Withdrawal,
    Buy,
    Sell,
    Dividend,
    Fee,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportOp {
    pub date: NaiveDate,
    pub kind: ImportKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shares: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fees: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClosingLine {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position_id: Option<String>,
    pub shares: f64,
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Correct,
    Fix,
    Add,
    /// Dated before the account was tracked by operations: not imported.
    Before,
    /// Already counted by a balance point (`reason` says which): not imported.
    Counted,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Verdict {
    /// Index of the statement line in `ImportRequest.operations`.
    pub index: usize,
    pub status: Status,
    /// The entered operation matched (Correct / Fix); Counted: the point
    /// that holds the line.
    pub operation_id: Option<String>,
    pub changes: Vec<String>,
    /// Fix: the corrected operation. Add: the new one. Else None.
    pub op: Option<Op>,
    /// Counted: why the line is not imported.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Issue {
    pub index: Option<usize>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Planned {
    pub verdicts: Vec<Verdict>,
    pub errors: Vec<Issue>,
    pub warnings: Vec<Issue>,
    /// Ids of entered operations (in the period) no statement line matches.
    pub unmatched: Vec<String>,
    pub key: String,
}

/// Cash tolerance (one cent) and shares tolerance.
const EPS_AMOUNT: f64 = 0.01;
const EPS_SHARES: f64 = 0.00001;
/// Price differences below this are the same price.
const EPS_PRICE: f64 = 0.0001;
/// A line matches an entered operation at most this many days away.
/// Real entry lag observed in the user's data is 14 days (coupon of 07/10
/// entered on 21/10), hence 15.
const WINDOW_DAYS: i64 = 15;

/// `15/03` style date used in change texts.
fn fmt_day(d: NaiveDate) -> String {
    d.format("%d/%m").to_string()
}

/// French amount: `0,99 €`, `1 203,45 €`, `−396,00 €` (plain spaces).
pub(crate) fn fmt_eur(x: f64) -> String {
    let cents = (x.abs() * 100.0).round() as u64;
    let (int, frac) = (cents / 100, cents % 100);
    let digits = int.to_string();
    let mut grouped = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            grouped.push(' ');
        }
        grouped.push(c);
    }
    let sign = if x < 0.0 && cents > 0 { "\u{2212}" } else { "" };
    format!("{sign}{grouped},{frac:02} \u{20ac}")
}

/// Price: at least 2, at most 4 decimals (`6,35 €`, `6,398 €`).
fn fmt_price(x: f64) -> String {
    let mut s = format!("{:.4}", x).replace('.', ",");
    while s.ends_with('0') && s.split(',').nth(1).map_or(false, |f| f.len() > 2) {
        s.pop();
    }
    format!("{s} \u{20ac}")
}

/// A blank string is absent.
fn nz(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|t| !t.is_empty())
}

fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

fn kind_label(k: ImportKind) -> &'static str {
    match k {
        ImportKind::Deposit => "versement",
        ImportKind::Withdrawal => "retrait",
        ImportKind::Buy => "achat",
        ImportKind::Sell => "vente",
        ImportKind::Dividend => "dividende",
        ImportKind::Fee => "frais de compte",
    }
}

fn is_securities(k: ImportKind) -> bool {
    matches!(k, ImportKind::Buy | ImportKind::Sell)
}

/// FNV-1a 64 bits, hex.
fn fnv1a_hex(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn kind_name(k: ImportKind) -> &'static str {
    match k {
        ImportKind::Deposit => "deposit",
        ImportKind::Withdrawal => "withdrawal",
        ImportKind::Buy => "buy",
        ImportKind::Sell => "sell",
        ImportKind::Dividend => "dividend",
        ImportKind::Fee => "fee",
    }
}

/// Idempotency key of a statement: stable under line reordering.
fn import_key(req: &ImportRequest) -> String {
    let mut ops: Vec<&ImportOp> = req.operations.iter().collect();
    ops.sort_by(|a, b| {
        (a.date, kind_name(a.kind), &a.isin)
            .cmp(&(b.date, kind_name(b.kind), &b.isin))
            .then(a.shares.partial_cmp(&b.shares).unwrap_or(std::cmp::Ordering::Equal))
            .then(a.amount.partial_cmp(&b.amount).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| serde_json::to_string(a).unwrap_or_default().cmp(&serde_json::to_string(b).unwrap_or_default()))
    });
    let canon = serde_json::json!({
        "account": req.account,
        "period_from": req.period_from,
        "period_to": req.period_to,
        "operations": ops,
    });
    fnv1a_hex(&canon.to_string())
}

/// An operation already entered on the target account.
struct Existing {
    id: String,
    op: Op,
    date: NaiveDate,
    /// None: a statement (`Releve`), which only carries a deposit slot.
    kind: Option<ImportKind>,
    /// Line the operation touches (securities).
    position: Option<String>,
    /// Ticker of that line, or of the line the operation creates.
    ticker: Option<String>,
}

fn existing_ops(data: &AppData, account: &str) -> Vec<Existing> {
    use super::model::Effect;
    let mut out = Vec::new();
    for o in &data.operations {
        let Ok(op) = serde_json::from_value::<Op>(o.request.clone()) else { continue };
        let (acc, date, kind) = match &op {
            Op::Deposit { account_id, date, .. } => (account_id, *date, Some(ImportKind::Deposit)),
            Op::Withdrawal { account_id, date, .. } => (account_id, *date, Some(ImportKind::Withdrawal)),
            Op::Dividend { account_id, date, .. } => (account_id, *date, Some(ImportKind::Dividend)),
            Op::Fee { account_id, date, .. } => (account_id, *date, Some(ImportKind::Fee)),
            Op::Buy { account_id, date, .. } => (account_id, *date, Some(ImportKind::Buy)),
            Op::Sell { account_id, date, .. } => (account_id, *date, Some(ImportKind::Sell)),
            Op::Releve { account_id, date, contribution, .. } if *contribution > 0.0 => (account_id, *date, None),
            _ => continue,
        };
        if acc != account {
            continue;
        }
        let mut position = match &op {
            Op::Buy { position_id, .. } => position_id.clone(),
            Op::Sell { position_id, .. } => Some(position_id.clone()),
            _ => None,
        };
        if position.is_none() {
            position = o.effects.iter().find_map(|e| match e {
                Effect::PositionCreated { position_id } => Some(position_id.clone()),
                _ => None,
            });
        }
        let ticker = match &op {
            Op::Buy { new_line: Some(n), .. } => Some(n.ticker.clone()),
            _ => position
                .as_ref()
                .and_then(|pid| data.positions.iter().find(|p| &p.id == pid))
                .map(|p| p.ticker.clone()),
        };
        out.push(Existing { id: o.id.clone(), op, date, kind, position, ticker });
    }
    out
}

/// One thing a statement line can match, taken from an entered operation.
/// Each slot serves one line. `embedded`: a part of an operation (the deposit
/// inside a buy, the reinvested buy of a dividend, the contribution of a
/// `Releve`): it can be confirmed but never re-dated on its own.
struct Slot {
    owner: usize,
    embedded: bool,
    kind: ImportKind,
    date: NaiveDate,
    position: Option<String>,
    ticker: Option<String>,
    /// Shares (securities slots).
    shares: Option<f64>,
    /// Cash amount (cash slots; for a reinvested buy, the dividend amount).
    amount: f64,
    /// A point's contribution: the days it covers, after the point before
    /// (if any) up to its own. A line outside never matches it.
    covers: Option<(Option<NaiveDate>, NaiveDate)>,
}

/// Primary slots first (they win ties), then embedded ones. `points`: the
/// account's balance point days, ascending.
fn slots_of(data: &AppData, existing: &[Existing], points: &[NaiveDate]) -> Vec<Slot> {
    let mut primary = Vec::new();
    let mut embedded = Vec::new();
    for (k, e) in existing.iter().enumerate() {
        let cash = |kind, amount: f64, emb: bool| Slot {
            owner: k, embedded: emb, kind, date: e.date, position: None, ticker: None, shares: None, amount, covers: None,
        };
        match &e.op {
            Op::Deposit { amount, .. } => primary.push(cash(ImportKind::Deposit, amount.abs(), false)),
            Op::Withdrawal { amount, .. } => primary.push(cash(ImportKind::Withdrawal, amount.abs(), false)),
            Op::Fee { amount, .. } => primary.push(cash(ImportKind::Fee, amount.abs(), false)),
            Op::Releve { contribution, .. } => {
                let prev = points.iter().copied().filter(|p| *p < e.date).max();
                embedded.push(Slot { covers: Some((prev, e.date)), ..cash(ImportKind::Deposit, contribution.abs(), true) });
            }
            Op::Dividend { amount, reinvest, .. } => {
                primary.push(cash(ImportKind::Dividend, amount.abs(), false));
                if let Some(r) = reinvest {
                    let ticker = data.positions.iter().find(|p| p.id == r.position_id).map(|p| p.ticker.clone());
                    embedded.push(Slot {
                        owner: k, embedded: true, kind: ImportKind::Buy, date: e.date,
                        position: Some(r.position_id.clone()), ticker,
                        shares: (r.price > 0.0).then(|| amount.abs() / r.price), amount: amount.abs(), covers: None,
                    });
                }
            }
            _ => {}
        }
        match &e.op {
            Op::Buy { shares, deposit, .. } => {
                primary.push(Slot {
                    owner: k, embedded: false, kind: ImportKind::Buy, date: e.date,
                    position: e.position.clone(), ticker: e.ticker.clone(), shares: Some(*shares), amount: 0.0, covers: None,
                });
                if *deposit > 0.0 {
                    embedded.push(cash(ImportKind::Deposit, *deposit, true));
                }
            }
            Op::Sell { shares, .. } => primary.push(Slot {
                owner: k, embedded: false, kind: ImportKind::Sell, date: e.date,
                position: e.position.clone(), ticker: e.ticker.clone(), shares: Some(*shares), amount: 0.0, covers: None,
            }),
            _ => {}
        }
    }
    primary.extend(embedded);
    primary
}

/// Where a securities line points.
#[derive(Debug, Clone, PartialEq)]
enum Target {
    Account,
    Position(String),
    New { ticker: String, label: String },
}

/// One validated statement line.
struct Line<'a> {
    i: usize,
    src: &'a ImportOp,
    target: Target,
    /// Statement says nothing about the line (dated before tracking).
    before: bool,
    shares: f64,
    price: Option<f64>,
    fees: f64,
    fees_given: bool,
    /// |amount|, or n·p ± fees when only the price is given.
    total: f64,
}

/// What a statement line adds to cash: + for deposit, sale, dividend.
fn cash_effect(l: &ImportOp, total: f64) -> f64 {
    match l.kind {
        ImportKind::Deposit | ImportKind::Sell | ImportKind::Dividend => total,
        ImportKind::Withdrawal | ImportKind::Buy | ImportKind::Fee => -total,
    }
}

/// Last balance typed by hand (before operations existed) on the account:
/// statement lines up to that day are not imported.
fn tracking_cutoff(data: &AppData, account: &str) -> Option<NaiveDate> {
    data.entries.iter().filter(|e| e.account_id == account && e.operation_id.is_none()).map(|e| e.date).max()
}

/// Compare a statement with what is entered: line by line, what is right,
/// what to correct, what to add; plus the blocking checks. Pure.
/// `isins`: position id → ISIN, resolved by the caller (network).
pub(crate) fn plan_import(
    data: &AppData,
    req: &ImportRequest,
    isins: &HashMap<String, String>,
    today: NaiveDate,
) -> Planned {
    let mut errors: Vec<Issue> = Vec::new();
    let mut warnings: Vec<Issue> = Vec::new();
        macro_rules! err {
        ($i:expr, $m:expr $(,)?) => {
            errors.push(Issue { index: $i, message: $m })
        };
    }
    let key = import_key(req);

    if !data.accounts.iter().any(|a| a.id == req.account) {
        err!(None, format!("Compte introuvable : {}.", req.account));
    }
    if req.period_from > req.period_to {
        err!(None, "Période inversée : début après fin.".into());
    }

    let cutoff = tracking_cutoff(data, &req.account);

    // 1. Per-line validation and resolution.
    let mut lines: Vec<Line> = Vec::new();
    let mut movements = 0.0;
    let mut movements_ok = true;
    for (i, op) in req.operations.iter().enumerate() {
        let before_n = errors.len();
        let secu = is_securities(op.kind);
        let name = kind_label(op.kind);
        let mut bad_isin = false;
        let isin = nz(&op.isin);
        let position_id = nz(&op.position_id);
        if let Some(isin) = isin {
            if is_securities(op.kind) && !crate::isin::valid_isin(isin) {
                bad_isin = true;
                err!(Some(i), format!("ISIN invalide : {isin}. Relire la clé de contrôle."));
            }
        }
        if op.date > today {
            err!(Some(i), format!("Date future : {} ({name}).", fmt_day(op.date)));
        } else if op.date < req.period_from || op.date > req.period_to {
            err!(Some(i), format!("Date hors période : {} ({name}).", op.date.format("%d/%m/%Y")));
        }
        let amount = op.amount.map(f64::abs);
        let fees = op.fees.map(f64::abs).unwrap_or(0.0);
        let mut shares = 0.0;
        let mut price = None;
        let mut total = 0.0;
        if secu {
            match op.shares {
                Some(n) if n > 0.0 => shares = n,
                Some(_) => err!(Some(i), format!("Parts à zéro ou négatives ({name} {}).", fmt_day(op.date))),
                None => err!(Some(i), format!("Parts manquantes ({name} {}).", fmt_day(op.date))),
            }
            price = op.price.map(f64::abs);
            if op.price.map_or(false, |p| p <= 0.0) {
                err!(Some(i), format!("Cours nul ou négatif ({name} {}).", fmt_day(op.date)));
            }
            if op.price.is_none() && amount.is_none() {
                err!(Some(i), format!("Cours ou montant manquant ({name} {}).", fmt_day(op.date)));
            }
            let signed_fees = if op.kind == ImportKind::Buy { fees } else { -fees };
            match (price, amount) {
                (Some(p), Some(a)) => {
                    total = a;
                    let calc = shares * p + signed_fees;
                    if (calc - a).abs() > EPS_AMOUNT {
                        err!(
                            Some(i),
                            format!(
                                "Montant incohérent ({name} {}) : parts × cours ± frais = {}, relevé {}. Relire.",
                                fmt_day(op.date), fmt_eur(calc), fmt_eur(a)
                            ),
                        );
                    }
                }
                (Some(p), None) => total = shares * p + signed_fees,
                (None, Some(a)) => {
                    total = a;
                    if shares > 0.0 && a - fees <= 0.0 {
                        err!(Some(i), format!("Frais supérieurs au montant ({name} {}) : cours déduit nul.", fmt_day(op.date)));
                    }
                }
                (None, None) => {}
            }
        } else {
            match amount {
                Some(a) => total = a,
                None => err!(Some(i), format!("Montant manquant ({name} {}).", fmt_day(op.date))),
            }
        }
        let before = cutoff.map_or(false, |d| op.date <= d);

        // Target line (securities); skipped for lines before tracking.
        let mut target = Target::Account;
        if secu && !before && !bad_isin {
            let owned = |pid: &str| data.positions.iter().find(|p| p.id == pid && p.account_id == req.account);
            if let Some(pid) = position_id {
                if owned(pid).is_some() {
                    target = Target::Position(pid.to_string());
                } else {
                    err!(Some(i), format!("Ligne {pid} introuvable dans le compte."));
                }
            } else {
                let by_isin = isin.and_then(|isin| {
                    data.positions
                        .iter()
                        .find(|p| p.account_id == req.account && isins.get(&p.id).map(String::as_str) == Some(isin))
                });
                if let Some(p) = by_isin {
                    target = Target::Position(p.id.clone());
                } else if op.kind == ImportKind::Buy {
                    match nz(&op.ticker) {
                        Some(t) if data.positions.iter().any(|p| p.account_id == req.account && p.ticker.eq_ignore_ascii_case(t)) => {
                            let p = data.positions.iter().find(|p| p.account_id == req.account && p.ticker.eq_ignore_ascii_case(t)).unwrap();
                            target = Target::Position(p.id.clone());
                        }
                        Some(t) => {
                            target = Target::New {
                                ticker: t.to_string(),
                                label: op.label.clone().unwrap_or_default(),
                            }
                        }
                        None => err!(
                            Some(i),
                            format!("Ligne inconnue dans le compte : {NEEDS_TICKER} pour la créer, ou position_id."),
                        ),
                    }
                } else {
                    err!(Some(i), "Vente sur une ligne introuvable dans le compte : donner position_id ou isin.".into());
                }
            }
        }

        if movements_ok && errors.len() == before_n {
            movements += cash_effect(op, total);
        } else if errors.len() != before_n {
            movements_ok = false;
        }
        if errors.len() == before_n {
            lines.push(Line {
                i,
                src: op,
                target,
                before,
                shares,
                price,
                fees,
                fees_given: op.fees.is_some(),
                total,
            });
        }
    }

    // 2. Statement must add up.
    if let (Some(open), Some(close), true) = (req.opening_cash, req.closing_cash, movements_ok) {
        let end = open + movements;
        if (end - close).abs() > EPS_AMOUNT {
            err!(
                None,
                format!(
                    "Le relev\u{e9} ne s'additionne pas : d\u{e9}part {} + mouvements {} = {}, fin lue {}. Relire les montants.",
                    fmt_eur(open), fmt_eur(movements), fmt_eur(end), fmt_eur(close)
                ),
            );
        }
    }

    // 3. Matching, on slots taken from the entered operations.
    let existing = existing_ops(data, &req.account);
    let points = super::operations::statement_days(data, &req.account);
    let slots = slots_of(data, &existing, &points);
    let lo = req.period_from - chrono::Duration::days(WINDOW_DAYS);
    let hi = req.period_to + chrono::Duration::days(WINDOW_DAYS);
    let mut used = vec![false; slots.len()];
    let mut verdicts: Vec<Verdict> = Vec::new();
    // Entered operation matched per statement line (for the oversell check).
    let mut matched_of: HashMap<usize, usize> = HashMap::new();

    for l in &lines {
        if l.before {
            verdicts.push(Verdict { index: l.i, status: Status::Before, operation_id: None, changes: vec![], op: None, reason: None });
            continue;
        }
        let kind = l.src.kind;
        let mut best: Option<((bool, i64), usize)> = None;
        for (k, sl) in slots.iter().enumerate() {
            if used[k] || sl.kind != kind || sl.date < lo || sl.date > hi {
                continue;
            }
            let gap = (sl.date - l.src.date).num_days().abs();
            if gap > WINDOW_DAYS {
                continue;
            }
            // A point can't hold a movement made after it, nor one an earlier point holds.
            if let Some((prev, day)) = sl.covers {
                if l.src.date > day || prev.is_some_and(|p| l.src.date <= p) {
                    continue;
                }
            }
            let same = if is_securities(kind) {
                let same_line = match &l.target {
                    Target::Position(pid) => sl.position.as_deref() == Some(pid.as_str()),
                    Target::New { ticker, .. } => {
                        sl.ticker.as_deref().map_or(false, |t| t.eq_ignore_ascii_case(ticker))
                    }
                    Target::Account => false,
                };
                let by_shares = sl.shares.map_or(false, |n| (n - l.shares).abs() <= EPS_SHARES);
                let by_amount = sl.embedded && (sl.amount - l.total).abs() <= EPS_AMOUNT;
                same_line && (by_shares || by_amount)
            } else {
                (sl.amount - l.total).abs() <= EPS_AMOUNT
            };
            let rank = (sl.embedded, gap);
            if same && best.map_or(true, |(r, _)| rank < r) {
                best = Some((rank, k));
            }
        }
        match best {
            Some((_, k)) => {
                used[k] = true;
                let sl = &slots[k];
                matched_of.insert(l.i, sl.owner);
                let owner = &existing[sl.owner];
                if sl.embedded {
                    verdicts.push(Verdict {
                        index: l.i, status: Status::Correct, operation_id: Some(owner.id.clone()),
                        changes: vec![], op: None, reason: None,
                    });
                } else {
                    verdicts.push(compare(l, owner));
                }
            }
            None => verdicts.push(Verdict {
                index: l.i,
                status: Status::Add,
                operation_id: None,
                changes: vec![],
                op: Some(new_op(l, &req.account)),
                reason: None,
            }),
        }
    }

    let line_of = |i: usize| lines.iter().find(|l| l.i == i);

    // 3b. A point's contribution: the statement's deposits less withdrawals
    // since the point before it are in it, never imported. With the line
    // matched to its contribution, if any. A window the statement shows
    // whole is added up: equal, already right; different, said. Shown in
    // part, it can't be. A lone match stays a match.
    for (id, day, contribution) in paid_in_points(data, &req.account) {
        let prev = points.iter().copied().filter(|p| *p < day).max();
        let others: Vec<usize> = (0..verdicts.len())
            .filter(|&k| {
                let v = &verdicts[k];
                let src = &req.operations[v.index];
                v.status == Status::Add
                    && matches!(src.kind, ImportKind::Deposit | ImportKind::Withdrawal)
                    && prev.map_or(true, |p| src.date > p)
                    && src.date <= day
            })
            .collect();
        if others.is_empty() {
            continue;
        }
        // The point has no other slot: a line pointing at it matched its contribution.
        let slot_line =
            (0..verdicts.len()).find(|&k| verdicts[k].status == Status::Correct && verdicts[k].operation_id.as_deref() == Some(id.as_str()));
        let group: Vec<usize> = slot_line.into_iter().chain(others).collect();
        let point = day.format("%d/%m/%Y");
        let whole = prev.and_then(|p| p.succ_opt()).is_some_and(|first| first >= req.period_from) && day <= req.period_to;
        let sum: f64 = group
            .iter()
            .filter_map(|&k| line_of(verdicts[k].index))
            .map(|l| cash_effect(l.src, l.total))
            .sum();
        let reason = if !whole {
            Some(format!("compris dans le point du {point}"))
        } else if (sum - contribution).abs() <= EPS_AMOUNT {
            None
        } else {
            let said = format!("vers\u{e9} {} \u{2260} relev\u{e9} {}", fmt_eur(contribution), fmt_eur(sum));
            warnings.push(Issue { index: None, message: format!("point du {point} : {said}") });
            Some(format!("dans le point du {point} ({said})"))
        };
        for k in group {
            let v = &mut verdicts[k];
            v.op = None;
            v.operation_id = Some(id.clone());
            match &reason {
                None => v.status = Status::Correct,
                Some(r) => {
                    v.status = Status::Counted;
                    v.reason = Some(r.clone());
                }
            }
        }
    }

    // 3c. A buy or sale on a line a point recounted on or after its day is
    // in that count: applying it would count its shares twice. A line
    // correction sets the shares without the cash: it can't hold the
    // movement; removing it is the only safe way.
    for v in verdicts.iter_mut().filter(|v| v.status == Status::Add) {
        let Some(l) = line_of(v.index) else { continue };
        let Target::Position(pid) = &l.target else { continue };
        if !is_securities(l.src.kind) {
            continue;
        }
        let Some(recount) = first_recount(data, &req.account, pid, l.src.date) else { continue };
        if recount.fix {
            let label = data.positions.iter().find(|p| &p.id == pid).map(|p| p.label.as_str()).unwrap_or(pid);
            // Entered by hand, the movement would count twice: the engine does not replay the fix.
            let (what, it) = match l.src.kind {
                ImportKind::Buy => ("Achat", "cet achat"),
                _ => ("Vente", "cette vente"),
            };
            err!(
                Some(l.i),
                format!(
                    "{what} {} \u{d7} {label} du {} : parts corrig\u{e9}es le {} apr\u{e8}s {it}. \
                     Supprime la correction, puis relance.",
                    fmt_shares(l.shares), l.src.date.format("%d/%m/%Y"), recount.date.format("%d/%m/%Y")
                ),
            );
            continue;
        }
        v.status = Status::Counted;
        v.op = None;
        v.operation_id = Some(recount.id);
        v.reason = Some(format!("d\u{e9}j\u{e0} compt\u{e9} par le point du {}", recount.date.format("%d/%m/%Y")));
    }

    // 4. Oversell check (after matching: what the statement itself adds or
    // sells on the line, and the sale being corrected, count). A sale a point
    // already counted is not applied: nothing to check.
    let skip: Vec<usize> = verdicts
        .iter()
        .filter(|v| v.status == Status::Counted)
        .map(|v| v.index)
        .chain(errors.iter().filter_map(|e| e.index))
        .collect();
    for l in lines.iter().filter(|l| l.src.kind == ImportKind::Sell && !l.before && !skip.contains(&l.i)) {
        let Target::Position(pid) = &l.target else { continue };
        let Some(pos) = data.positions.iter().find(|p| &p.id == pid) else { continue };
        let mut held = super::operations::shares_base(pos, l.src.date);
        if let Some(&k) = matched_of.get(&l.i) {
            if let Op::Sell { shares, date, .. } = &existing[k].op {
                if *date <= l.src.date {
                    held += shares;
                }
            }
        }
        for other in lines.iter().filter(|o| o.i != l.i && !o.before && o.target == l.target) {
            let is_add = verdicts.iter().any(|v| v.index == other.i && v.status == Status::Add);
            if !is_add {
                continue;
            }
            let earlier = (other.src.date, other.i) < (l.src.date, l.i);
            match other.src.kind {
                ImportKind::Buy if other.src.date <= l.src.date => held += other.shares,
                ImportKind::Sell if earlier => held -= other.shares,
                _ => {}
            }
        }
        if l.shares > held + EPS_SHARES {
            err!(
                Some(l.i),
                format!(
                    "Vente de {} parts de {} le {} : {} d\u{e9}tenues seulement.",
                    l.shares, pos.label, fmt_day(l.src.date), held.max(0.0)
                ),
            );
        }
    }

    // 5. Entered operations in the period no line matches.
    // Only an operation's primary slot counts; embedded parts raise nothing.
    let mut unmatched = Vec::new();
    for (k, sl) in slots.iter().enumerate() {
        let e = &existing[sl.owner];
        if sl.embedded || used[k] || e.date < req.period_from || e.date > req.period_to || cutoff.map_or(false, |d| e.date <= d) {
            continue;
        }
        unmatched.push(e.id.clone());
        warnings.push(Issue {
            index: None,
            message: format!("saisie sans \u{e9}quivalent dans le relev\u{e9} : {} {}", kind_label(sl.kind), fmt_day(e.date)),
        });
    }

    // A line carrying an error gets no verdict.
    verdicts.retain(|v| !errors.iter().any(|e| e.index == Some(v.index)));

    Planned { verdicts, errors, warnings, unmatched, key }
}

/// The new operation for a statement line.
fn new_op(l: &Line, account: &str) -> Op {
    let (account_id, date) = (account.to_string(), l.src.date);
    match l.src.kind {
        ImportKind::Deposit => Op::Deposit { account_id, date, amount: l.total, deductible: false },
        ImportKind::Withdrawal => Op::Withdrawal { account_id, date, amount: l.total },
        ImportKind::Dividend => Op::Dividend { account_id, date, amount: l.total, reinvest: None },
        ImportKind::Fee => Op::Fee { account_id, date, amount: l.total },
        ImportKind::Buy => {
            let price = l.price.unwrap_or((l.total - l.fees) / l.shares);
            let (position_id, new_line) = match &l.target {
                Target::Position(p) => (Some(p.clone()), None),
                Target::New { ticker, label } => {
                    (None, Some(NewLine { ticker: ticker.clone(), label: label.clone(), asset_class: None }))
                }
                Target::Account => (None, None),
            };
            Op::Buy {
                account_id, date, position_id, new_line, shares: l.shares, price,
                deposit: 0.0, paid: true, fees: l.fees, deductible: false,
            }
        }
        ImportKind::Sell => {
            let price = l.price.unwrap_or((l.total + l.fees) / l.shares);
            let position_id = match &l.target {
                Target::Position(p) => p.clone(),
                _ => String::new(),
            };
            Op::Sell { account_id, date, position_id, shares: l.shares, price, fees: l.fees }
        }
    }
}

/// Correct or Fix: the statement line against the entered operation it matched.
fn compare(l: &Line, e: &Existing) -> Verdict {
    let mut changes = Vec::new();
    let mut fixed = e.op.clone();
    let date_changed = e.date != l.src.date;
    if date_changed {
        changes.push(format!("date {} \u{2192} {}", fmt_day(e.date), fmt_day(l.src.date)));
    }
    match (&mut fixed, e.kind) {
        (Op::Buy { date, price, fees, shares, .. }, Some(ImportKind::Buy))
        | (Op::Sell { date, price, fees, shares, .. }, Some(ImportKind::Sell)) => {
            let buy = e.kind == Some(ImportKind::Buy);
            *date = l.src.date;
            let n = *shares;
            let (new_price, new_fees) = match l.price {
                // Price on the statement: compare price and fees separately.
                Some(p) => (p, l.fees),
                None => {
                    let signed = if buy { n * *price + *fees } else { n * *price - *fees };
                    if (signed - l.total).abs() <= EPS_AMOUNT {
                        (*price, *fees)
                    } else if l.fees_given {
                        let p = if buy { (l.total - l.fees) / n } else { (l.total + l.fees) / n };
                        (p, l.fees)
                    } else {
                        // Keep the entered price, the gap is the fees.
                        let gap = if buy { l.total - n * *price } else { n * *price - l.total };
                        if gap >= 0.0 {
                            (*price, round2(gap))
                        } else {
                            (l.total / n, 0.0)
                        }
                    }
                }
            };
            if (new_price - *price).abs() > EPS_PRICE {
                changes.push(format!("cours {} \u{2192} {}", fmt_price(*price), fmt_price(new_price)));
            }
            if (new_fees - *fees).abs() > EPS_AMOUNT {
                changes.push(format!("frais {} \u{2192} {}", fmt_eur(*fees), fmt_eur(new_fees)));
            }
            *price = new_price;
            *fees = new_fees;
        }
        (Op::Deposit { date, .. }, _)
        | (Op::Withdrawal { date, .. }, _)
        | (Op::Dividend { date, .. }, _)
        | (Op::Fee { date, .. }, _) => *date = l.src.date,
        _ => {}
    }
    if changes.is_empty() {
        Verdict { index: l.i, status: Status::Correct, operation_id: Some(e.id.clone()), changes, op: None, reason: None }
    } else {
        Verdict { index: l.i, status: Status::Fix, operation_id: Some(e.id.clone()), changes, op: Some(fixed), reason: None }
    }
}

// ---------------------------------------------------------------------------
// Check, save, undo
// ---------------------------------------------------------------------------

/// What checking (or saving) a statement gives back.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CheckReport {
    pub verdicts: Vec<Verdict>,
    pub errors: Vec<Issue>,
    pub warnings: Vec<Issue>,
    pub unmatched: Vec<String>,
    /// Scheduled occurrences the import confirms.
    pub dca: Vec<ConfirmedOccurrence>,
    pub summary: String,
    pub key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SaveReport {
    /// The import written, or the one already there (`already`); None when
    /// there was nothing to write.
    pub import_id: Option<String>,
    /// The same statement was already imported (and not undone): nothing written.
    pub already: bool,
    pub report: CheckReport,
}

impl ImportRecord {
    /// Nothing added, corrected or confirmed.
    fn is_empty(&self) -> bool {
        self.added.is_empty() && self.corrected.is_empty() && self.confirmed.is_empty()
    }
}

/// Nothing to say beyond the lines: no warning, no line left out.
fn all_right(verdicts: &[Verdict], warnings: &[Issue]) -> bool {
    warnings.is_empty() && !verdicts.iter().any(|v| matches!(v.status, Status::Before | Status::Counted))
}

impl CheckReport {
    /// No warning and no line left out (before tracking, or in a point).
    pub(crate) fn all_right(&self) -> bool {
        all_right(&self.verdicts, &self.warnings)
    }

    /// What a saved import says of itself (`save_import` replayed).
    fn of_record(r: &ImportRecord) -> Self {
        CheckReport {
            verdicts: vec![],
            errors: vec![],
            warnings: vec![],
            unmatched: vec![],
            dca: r.confirmed.clone(),
            summary: r.summary.clone(),
            key: r.key.clone(),
        }
    }
}

/// What would happen, without writing anything: verdicts, reconciliation
/// with the end of the period, summary and key.
pub fn check_import(
    store: &dyn Store,
    profile: &str,
    req: &ImportRequest,
    isins: &HashMap<String, String>,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<CheckReport, StorageError> {
    validate_profile_id(profile)?;
    preview_with(store, |uow| run(uow, profile, req, isins, prices, today).map(|(report, _)| report))
}

/// The same checks, then everything in one write; refused while an error
/// remains. Writes nothing when the same statement was saved (not undone),
/// or when everything is already right (no record either).
pub fn save_import(
    store: &dyn Store,
    profile: &str,
    req: &ImportRequest,
    isins: &HashMap<String, String>,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<SaveReport, StorageError> {
    validate_profile_id(profile)?;
    let key = import_key(req);
    write_with(store, |uow| {
        let done = uow.data(profile)?.imports.iter().find(|r| r.undone_at.is_none() && r.key == key);
        if let Some(r) = done {
            return Ok(SaveReport { import_id: Some(r.id.clone()), already: true, report: CheckReport::of_record(r) });
        }
        let (report, record) = run(uow, profile, req, isins, prices, today)?;
        if let Some(e) = report.errors.first() {
            return Err(StorageError::Invalid(e.message.clone()));
        }
        // Nothing applied: the write holds no change, nothing is written.
        if record.is_empty() {
            return Ok(SaveReport { import_id: None, already: false, report });
        }
        let import_id = record.id.clone();
        uow.data_mut(profile)?.imports.push(record);
        Ok(SaveReport { import_id: Some(import_id), already: false, report })
    })
}

/// Takes an import back in one write: its additions deleted (last first,
/// which releases the occurrences they confirmed), each corrected operation
/// put back as it was. What was deleted by hand since is skipped. Refused,
/// writing nothing, while a later import (not undone) touched the same
/// operations, or on an engine refusal (a later sale of the imported
/// shares). Undoing an undone import changes nothing.
pub fn undo_import(store: &dyn Store, profile: &str, import_id: &str) -> Result<ImportRecord, StorageError> {
    validate_profile_id(profile)?;
    let today = chrono::Local::now().date_naive();
    write_with(store, |uow| {
        let record = uow
            .data(profile)?
            .imports
            .iter()
            .find(|r| r.id == import_id)
            .cloned()
            .ok_or_else(|| StorageError::NotFound(format!("Import introuvable : \u{ab} {import_id} \u{bb}")))?;
        if record.undone_at.is_some() {
            return Ok(record);
        }
        if let Some(later) = later_import_on_the_same_ops(uow.data(profile)?, &record) {
            return Err(StorageError::Conflict(later));
        }
        for id in record.added.iter().rev() {
            if uow.data(profile)?.operations.iter().any(|o| &o.id == id) {
                delete_in_write(uow, profile, id, Mode::Import).map_err(undo_refused)?;
            }
        }
        for c in record.corrected.iter().rev() {
            if uow.data(profile)?.operations.iter().any(|o| o.id == c.operation_id) {
                let places = c.places.clone();
                update_in_write_at(uow, profile, &c.operation_id, &c.before, today, Mode::Import, places)
                    .map_err(undo_refused)?;
            }
        }
        let data = uow.data_mut(profile)?;
        let undone = data.imports.iter_mut().find(|r| r.id == import_id).expect("found above");
        undone.undone_at = Some(Utc::now());
        Ok(undone.clone())
    })
}

/// The operations an import added or corrected.
fn touched(r: &ImportRecord) -> impl Iterator<Item = &str> {
    r.added.iter().map(String::as_str).chain(r.corrected.iter().map(|c| c.operation_id.as_str()))
}

/// Undoing is last in, first out on the same operations: the most recent
/// later import (not undone) that added or corrected one of `record`'s
/// operations, said as the one to undo first.
fn later_import_on_the_same_ops(data: &AppData, record: &ImportRecord) -> Option<String> {
    let at = data.imports.iter().position(|r| r.id == record.id)?;
    let mine: Vec<&str> = touched(record).collect();
    let later = data.imports[at + 1..]
        .iter()
        .rev()
        .find(|r| r.undone_at.is_none() && touched(r).any(|id| mine.contains(&id)))?;
    let day = later.created_at.with_timezone(&chrono::Local).format("%d/%m/%Y");
    let source = later.source.trim();
    Some(if source.is_empty() {
        format!("Annuler d'abord l'import du {day}.")
    } else {
        format!("Annuler d'abord l'import du {day} ({source}).")
    })
}

/// The profile's imports, most recent first, undone ones included.
pub fn list_imports(store: &dyn Store, profile: &str) -> Result<Vec<ImportRecord>, StorageError> {
    validate_profile_id(profile)?;
    let mut imports = store.load_data(profile)?.imports;
    imports.reverse();
    Ok(imports)
}

/// `Mode::ImportedEdit` for an operation an import (not undone) added or
/// corrected: editing or deleting it by hand keeps the import's dating and
/// placement (before a point, the settlement of a buy or sale moves cash),
/// cash going negative is still refused.
pub(crate) fn mode_of(data: &AppData, operation_id: &str) -> Mode {
    let imported = data.imports.iter().filter(|r| r.undone_at.is_none()).any(|r| {
        r.added.iter().any(|id| id == operation_id) || r.corrected.iter().any(|c| c.operation_id == operation_id)
    });
    if imported {
        Mode::ImportedEdit
    } else {
        Mode::Normal
    }
}

/// The message of an engine refusal (a rule the data breaks); any other
/// error (I/O, database) is not a refusal and propagates.
fn refusal(e: StorageError) -> Result<String, StorageError> {
    match e {
        StorageError::Invalid(m) | StorageError::Conflict(m) | StorageError::NotFound(m) => Ok(m),
        other => Err(other),
    }
}

/// An engine refusal while undoing, said as such.
fn undo_refused(e: StorageError) -> StorageError {
    let said = |m: String| if m.starts_with("Annulation impossible") { m } else { format!("Annulation impossible : {m}") };
    match e {
        StorageError::Invalid(m) => StorageError::Invalid(said(m)),
        StorageError::Conflict(m) => StorageError::Conflict(said(m)),
        StorageError::NotFound(m) => StorageError::NotFound(said(m)),
        other => other,
    }
}

fn op_date(op: &Op) -> NaiveDate {
    match op {
        Op::Deposit { date, .. }
        | Op::Withdrawal { date, .. }
        | Op::Interest { date, .. }
        | Op::Dividend { date, .. }
        | Op::Correction { date, .. }
        | Op::Releve { date, .. }
        | Op::Buy { date, .. }
        | Op::Sell { date, .. }
        | Op::Fee { date, .. } => *date,
        Op::PositionFix { .. } | Op::PropertyValuation { .. } => NaiveDate::MIN,
    }
}

/// A buy occurrence still to confirm: (plan, date, line).
type DueBuy = (String, NaiveDate, String);

/// A statement run inside a write: plan, then fixes and additions (each by
/// date, the same day a buy before a sale, so shares never go below zero),
/// DCA occurrences confirmed by the added buys, and reconciliation of the
/// result with the end of the period. `check_import` discards the write,
/// `save_import` commits it.
fn run(
    uow: &mut Uow<'_>,
    profile: &str,
    req: &ImportRequest,
    isins: &HashMap<String, String>,
    prices: &PriceHistory,
    today: NaiveDate,
) -> Result<(CheckReport, ImportRecord), StorageError> {
    let data = uow.data(profile)?;
    let Planned { verdicts, mut errors, warnings: plan_warnings, unmatched, key } = plan_import(data, req, isins, today);
    // The corrected operations as they are now.
    let before_of: HashMap<String, Op> = verdicts
        .iter()
        .filter(|v| v.status == Status::Fix)
        .filter_map(|v| v.operation_id.as_ref())
        .filter_map(|id| {
            let o = data.operations.iter().find(|o| &o.id == id)?;
            Some((id.clone(), serde_json::from_value::<Op>(o.request.clone()).ok()?))
        })
        .collect();
    let due: Vec<DueBuy> = crate::plans::due_occurrences(data, prices, today)
        .into_iter()
        .filter(|o| o.account_id == req.account && o.kind == PlanKind::Buy && o.covered_by.is_none())
        .filter_map(|o| {
            let line = data.plans.iter().find(|p| p.id == o.plan_id)?.position_id.clone()?;
            Some((o.plan_id, o.date, line))
        })
        .collect();
    let mut taken = vec![false; due.len()];
    let mut record = ImportRecord {
        id: Uuid::new_v4().to_string(),
        account_id: req.account.clone(),
        source: req.source.clone(),
        period_from: req.period_from,
        period_to: req.period_to,
        key: key.clone(),
        created_at: Utc::now(),
        added: vec![],
        corrected: vec![],
        confirmed: vec![],
        summary: String::new(),
        undone_at: None,
    };
    // Position id → ISIN, with the lines the import creates.
    let mut isins_after = isins.clone();
    let mut recon = Reconciled::default();

    if errors.is_empty() {
        let mut order: Vec<&Verdict> =
            verdicts.iter().filter(|v| matches!(v.status, Status::Fix | Status::Add) && v.op.is_some()).collect();
        order.sort_by_key(|v| {
            let op = v.op.as_ref().expect("filtered");
            (v.status == Status::Add, op_date(op), matches!(op, Op::Sell { .. }))
        });
        for v in order {
            let op = v.op.as_ref().expect("filtered");
            let applied = match (&v.status, &v.operation_id) {
                (Status::Fix, Some(id)) => match before_of.get(id) {
                    Some(before) => {
                        let places = Some(entry_places(uow.data(profile)?, id));
                        update_in_write(uow, profile, id, op, today, Mode::Import).inspect(|_| {
                            record.corrected.push(Corrected { operation_id: id.clone(), before: before.clone(), places });
                        })
                    }
                    // Undo could not put it back: nothing is fixed blind.
                    None => Err(StorageError::Invalid(format!(
                        "Op\u{e9}ration \u{e0} corriger illisible : \u{ab} {id} \u{bb}"
                    ))),
                },
                _ => apply_in_write_mode(uow, profile, op, today, Mode::Import),
            };
            let operation = match applied {
                Ok(o) => o,
                Err(e) => {
                    errors.push(Issue { index: Some(v.index), message: refusal(e)? });
                    break;
                }
            };
            if v.status != Status::Add {
                continue;
            }
            record.added.push(operation.id.clone());
            let Op::Buy { position_id, new_line, date, .. } = op else { continue };
            if new_line.is_some() {
                let created = operation.effects.iter().find_map(|e| match e {
                    super::model::Effect::PositionCreated { position_id } => Some(position_id.clone()),
                    _ => None,
                });
                if let (Some(pid), Some(isin)) = (created, nz(&req.operations[v.index].isin)) {
                    isins_after.insert(pid, isin.to_string());
                }
            }
            // The nearest due occurrence of the same line, same month, 10 days at most.
            let Some(line) = position_id else { continue };
            let found = due
                .iter()
                .enumerate()
                .filter(|(k, (_, day, l))| {
                    !taken[*k]
                        && l == line
                        && (day.year(), day.month()) == (date.year(), date.month())
                        && (*day - *date).num_days().abs() <= 10
                })
                .min_by_key(|(_, (_, day, _))| ((*day - *date).num_days().abs(), *day));
            if let Some((k, (plan_id, day, _))) = found {
                taken[k] = true;
                uow.data_mut(profile)?.plan_occurrences.push(PlanOccurrence {
                    plan_id: plan_id.clone(),
                    date: *day,
                    status: OccurrenceStatus::Confirmed,
                    operation_id: Some(operation.id.clone()),
                });
                record.confirmed.push(ConfirmedOccurrence { plan_id: plan_id.clone(), date: *day });
            }
        }
        if errors.is_empty() {
            recon = reconcile(uow.data(profile)?, req, &isins_after, &verdicts);
            errors.append(&mut recon.errors);
        }
    }

    let mut tail = recon.lines;
    if !plan_warnings.is_empty() {
        tail.push("\u{c0} v\u{e9}rifier".into());
        tail.extend(plan_warnings.iter().map(|w| format!("  {}", w.message)));
    }
    let mut warnings = plan_warnings;
    warnings.extend(recon.warnings);
    if errors.is_empty() && record.is_empty() {
        tail.push(if all_right(&verdicts, &warnings) {
            "Rien \u{e0} enregistrer : tout est d\u{e9}j\u{e0} juste.".into()
        } else {
            "Rien \u{e0} enregistrer.".into()
        });
    }
    let summary = summary(uow.data(profile)?, req, &isins_after, &verdicts, &before_of, &record.confirmed, &tail);
    record.summary = summary.clone();
    let report = CheckReport { verdicts, errors, warnings, unmatched, dca: record.confirmed.clone(), summary, key };
    Ok((report, record))
}

/// Reconciliation: summary lines, and the gaps as issues.
#[derive(Default)]
struct Reconciled {
    lines: Vec<String>,
    errors: Vec<Issue>,
    warnings: Vec<Issue>,
}

impl Reconciled {
    fn warn(&mut self, message: String) {
        self.lines.push(message.clone());
        self.warnings.push(Issue { index: None, message });
    }

    /// A gap blocks without a point in the period; with one, it is a
    /// warning naming the point (Scrat keeps the point's balance).
    fn gap(&mut self, message: String, point: Option<NaiveDate>) {
        match point {
            None => {
                self.lines.push(message.clone());
                self.errors.push(Issue { index: None, message });
            }
            Some(day) => self.warn(format!("{message} ; point du {}", fmt_day(day))),
        }
    }
}

/// Said at the end of a share gap: what to do about it.
pub(crate) const SHARES_HINT: &str =
    "V\u{e9}rifie ces parts sur le relev\u{e9} ; s'il ne liste pas les titres d\u{e9}tenus, retire closing_lines.";

/// Marker of the error for a new line the statement names without a ticker.
pub(crate) const NEEDS_TICKER: &str = "donner le ticker";

/// What the lines a point after `period_to` holds (left out, or matched to
/// its contribution) move by `period_to`: Scrat's value there doesn't hold
/// them yet. The cash, unless a balance point lies between the line and
/// `period_to`; the shares by line, unless a recount does.
#[derive(Default)]
struct Pending {
    cash: f64,
    shares: HashMap<String, f64>,
}

fn pending(data: &AppData, req: &ImportRequest, isins: &HashMap<String, String>, verdicts: &[Verdict]) -> Pending {
    let to = req.period_to;
    let anchors = super::operations::statement_days(data, &req.account);
    let mut out = Pending::default();
    for v in verdicts {
        let Some(point) = v.operation_id.as_ref().and_then(|id| data.operations.iter().find(|o| &o.id == id)) else { continue };
        let held = match v.status {
            Status::Counted => true,
            Status::Correct => point.kind == super::model::OpKind::Releve,
            _ => false,
        };
        if !held || point.date <= to {
            continue;
        }
        let src = &req.operations[v.index];
        if !anchors.iter().any(|d| (src.date..=to).contains(d)) {
            out.cash += signed_total(src);
        }
        if !is_securities(src.kind) {
            continue;
        }
        let Some(line) = statement_line(data, &req.account, isins, src) else { continue };
        if recount_in(data, &req.account, &line.id, src.date, to).is_none() {
            let n = src.shares.unwrap_or(0.0);
            *out.shares.entry(line.id.clone()).or_default() += if src.kind == ImportKind::Buy { n } else { -n };
        }
    }
    out
}

/// The held line a statement line names, as the planner resolves it:
/// `position_id`, else the ISIN, else the ticker.
fn statement_line<'a>(data: &'a AppData, account: &str, isins: &HashMap<String, String>, src: &ImportOp) -> Option<&'a Position> {
    let mut held = data.positions.iter().filter(move |p| p.account_id == account);
    if let Some(id) = nz(&src.position_id) {
        return held.find(|p| p.id == id);
    }
    if let Some(isin) = nz(&src.isin) {
        if let Some(p) = held.clone().find(|p| isins.get(&p.id).map(String::as_str) == Some(isin)) {
            return Some(p);
        }
    }
    let ticker = nz(&src.ticker)?;
    held.find(|p| p.ticker.eq_ignore_ascii_case(ticker))
}

/// The state after the import against the statement's end of period: cash
/// on the evening of `period_to` (or, with `opening_cash`, the period's
/// change: an older gap does not block a right statement), and the shares
/// of each line of `closing_lines`; both with what a point after
/// `period_to` holds (`pending`).
fn reconcile(data: &AppData, req: &ImportRequest, isins: &HashMap<String, String>, verdicts: &[Verdict]) -> Reconciled {
    use super::operations::{cash_at, shares_base, statement_days};
    let mut r = Reconciled::default();
    let Some(account) = data.accounts.iter().find(|a| a.id == req.account) else { return r };
    let (from, to) = (req.period_from, req.period_to);
    let point = statement_days(data, &account.id).into_iter().filter(|d| (from..=to).contains(d)).max();
    let held = pending(data, req, isins, verdicts);
    let end = cash_at(data, account, to) + held.cash;
    let eve = from.pred_opt().unwrap_or(from);
    let start = cash_at(data, account, eve);
    let earlier_gap = req.opening_cash.filter(|open| (start - open).abs() > EPS_AMOUNT);
    if let Some(open) = earlier_gap {
        r.warn(format!(
            "Esp\u{e8}ces au {} : {} au relev\u{e9}, {} dans Scrat : \u{e9}cart ant\u{e9}rieur au relev\u{e9}",
            fmt_day(eve), fmt_eur(open), fmt_eur(start)
        ));
    }
    match (req.closing_cash, req.opening_cash) {
        (Some(close), Some(open)) => {
            let span = format!("Mouvements d'esp\u{e8}ces du {} au {}", fmt_day(from), fmt_day(to));
            let (theirs, ours) = (close - open, end - start);
            let closes = (end - close).abs() <= EPS_AMOUNT;
            if closes {
                r.lines.push(format!("Esp\u{e8}ces au {} : {} = relev\u{e9} \u{2713}", fmt_day(to), fmt_eur(close)));
            } else if (theirs - ours).abs() > EPS_AMOUNT {
                r.gap(format!("{span} : {} au relev\u{e9}, {} dans Scrat", fmt_signed(theirs), fmt_signed(ours)), point);
            } else {
                r.lines.push(format!("{span} : {} = relev\u{e9} \u{2713}", fmt_signed(theirs)));
            }
        }
        (Some(close), None) => {
            if (end - close).abs() > EPS_AMOUNT {
                let gap = format!("Esp\u{e8}ces au {} : {} au relev\u{e9}, {} dans Scrat", fmt_day(to), fmt_eur(close), fmt_eur(end));
                r.gap(gap, point);
            } else {
                r.lines.push(format!("Esp\u{e8}ces au {} : {} = relev\u{e9} \u{2713}", fmt_day(to), fmt_eur(close)));
            }
        }
        (None, _) => {}
    }
    let mut same = 0;
    for c in &req.closing_lines {
        let in_account = |p: &&super::model::Position| p.account_id == account.id;
        let line = nz(&c.position_id)
            .and_then(|id| data.positions.iter().filter(in_account).find(|p| p.id == id))
            .or_else(|| {
                let isin = nz(&c.isin)?;
                data.positions.iter().filter(in_account).find(|p| isins.get(&p.id).map(String::as_str) == Some(isin))
            });
        let ours = line.map_or(0.0, |p| shares_base(p, to) + held.shares.get(&p.id).copied().unwrap_or(0.0));
        if (ours - c.shares).abs() <= EPS_SHARES {
            same += 1;
            continue;
        }
        let name = line.map(|p| p.label.clone()).or_else(|| nz(&c.isin).or(nz(&c.position_id)).map(str::to_string));
        let recount = line.and_then(|p| recount_in(data, &account.id, &p.id, from, to));
        r.gap(
            format!(
                "{} au {} : {} parts au relev\u{e9}, {} dans Scrat. {SHARES_HINT}",
                name.unwrap_or_default(), fmt_day(to), fmt_shares(c.shares), fmt_shares(ours)
            ),
            recount,
        );
    }
    if same > 0 {
        let n = if same == 1 { "1 ligne".to_string() } else { format!("{same} lignes") };
        r.lines.push(format!("Parts au {} : {n} = relev\u{e9} \u{2713}", fmt_day(to)));
    }
    if req.closing_cash.is_none() && req.closing_lines.is_empty() {
        r.warn("Pas de situation de fin : rien \u{e0} rapprocher".into());
    }
    r
}

/// A recount of a line: a statement listing it, or a line correction
/// (`fix`: the shares without the cash).
struct Recount {
    id: String,
    date: NaiveDate,
    fix: bool,
}

/// The account's recounts of a line, in journal order: for shares, what a
/// balance point is for cash.
fn recounts<'a>(data: &'a AppData, account: &'a str, position_id: &'a str) -> impl Iterator<Item = Recount> + 'a {
    data.operations.iter().filter(move |o| o.account_id.as_deref() == Some(account)).filter_map(move |o| {
        let fix = match serde_json::from_value::<Op>(o.request.clone()) {
            Ok(Op::Releve { positions, .. }) if positions.iter().any(|l| l.position_id == position_id) => false,
            Ok(Op::PositionFix { position_id: p, .. }) if p == position_id => true,
            _ => return None,
        };
        Some(Recount { id: o.id.clone(), date: o.date, fix })
    })
}

/// The last recount of a line in [from, to].
fn recount_in(data: &AppData, account: &str, position_id: &str, from: NaiveDate, to: NaiveDate) -> Option<NaiveDate> {
    recounts(data, account, position_id).map(|r| r.date).filter(|d| (from..=to).contains(d)).max()
}

/// The first recount of a line on or after `from` (the first entered, on
/// one day): it counted what moved before it.
fn first_recount(data: &AppData, account: &str, position_id: &str, from: NaiveDate) -> Option<Recount> {
    recounts(data, account, position_id).filter(|r| r.date >= from).min_by_key(|r| r.date)
}

/// The account's points that say what was paid in since the one before:
/// (operation id, day, contribution), by day.
fn paid_in_points(data: &AppData, account: &str) -> Vec<(String, NaiveDate, f64)> {
    let mut found: Vec<(String, NaiveDate, f64)> = data
        .operations
        .iter()
        .filter_map(|o| match serde_json::from_value::<Op>(o.request.clone()) {
            Ok(Op::Releve { account_id, date, contribution, .. }) if account_id == account && round2(contribution) != 0.0 => {
                Some((o.id.clone(), date, round2(contribution)))
            }
            _ => None,
        })
        .collect();
    found.sort_by_key(|p| p.1);
    found
}

/// `+12,40 €`, `−1,99 €`.
fn fmt_signed(x: f64) -> String {
    if (x * 100.0).round() > 0.0 {
        format!("+{}", fmt_eur(x))
    } else {
        fmt_eur(x)
    }
}

/// `20`, `2,5`, `0,123456`.
fn fmt_shares(x: f64) -> String {
    let s = format!("{x:.6}");
    s.trim_end_matches('0').trim_end_matches('.').replace('.', ",")
}

const MONTHS: [&str; 12] = [
    "janvier", "f\u{e9}vrier", "mars", "avril", "mai", "juin", "juillet", "ao\u{fb}t", "septembre", "octobre",
    "novembre", "d\u{e9}cembre",
];

fn month_name(d: NaiveDate) -> &'static str {
    MONTHS[d.month0() as usize]
}

/// `novembre 2026` for a whole month, else `du 01/10/2026 au 30/11/2026`.
fn period_text(from: NaiveDate, to: NaiveDate) -> String {
    let month_end = from.with_day(1).and_then(|d| d.checked_add_months(chrono::Months::new(1))).and_then(|d| d.pred_opt());
    if from.day() == 1 && month_end == Some(to) {
        format!("{} {}", month_name(from), from.year())
    } else {
        format!("du {} au {}", from.format("%d/%m/%Y"), to.format("%d/%m/%Y"))
    }
}

/// Label of a line: the held one, or the one an operation creates.
fn line_label(data: &AppData, position_id: Option<&str>, new_line: Option<&NewLine>) -> String {
    if let Some(n) = new_line {
        return if n.label.trim().is_empty() { n.ticker.clone() } else { n.label.clone() };
    }
    position_id.and_then(|id| data.positions.iter().find(|p| p.id == id)).map(|p| p.label.clone()).unwrap_or_default()
}

/// A statement line as the summary shows it: what (`Achat 5 × Amundi…`,
/// `Frais`) and its signed cash amount. `op`: the operation it becomes.
fn describe_line(data: &AppData, account: &str, isins: &HashMap<String, String>, src: &ImportOp, op: Option<&Op>) -> (String, f64) {
    // The line the statement names, as Scrat knows it (the model's own label is a guess).
    let held = || {
        data.positions
            .iter()
            .filter(|p| p.account_id == account)
            .find(|p| {
                nz(&src.position_id).is_some_and(|id| id == p.id)
                    || nz(&src.ticker).is_some_and(|t| t.eq_ignore_ascii_case(&p.ticker))
                    || nz(&src.isin).is_some_and(|i| isins.get(&p.id).map(String::as_str) == Some(i))
            })
        .map(|p| p.label.clone())
        .filter(|l| !l.trim().is_empty())
    };
    let label = match op {
        Some(Op::Buy { position_id, new_line, .. }) => line_label(data, position_id.as_deref(), new_line.as_ref()),
        Some(Op::Sell { position_id, .. }) => line_label(data, Some(position_id), None),
        _ => held().unwrap_or_else(|| {
            [&src.label, &src.ticker, &src.isin, &src.position_id].into_iter().find_map(nz).unwrap_or("").to_string()
        }),
    };
    let what = match src.kind {
        ImportKind::Deposit => "Versement".to_string(),
        ImportKind::Withdrawal => "Retrait".to_string(),
        ImportKind::Fee => "Frais".to_string(),
        ImportKind::Dividend => format!("Dividende {label}").trim_end().to_string(),
        ImportKind::Buy => format!("Achat {} \u{d7} {label}", fmt_shares(src.shares.unwrap_or(0.0))),
        ImportKind::Sell => format!("Vente {} \u{d7} {label}", fmt_shares(src.shares.unwrap_or(0.0))),
    };
    (what, signed_total(src))
}

/// The cash a statement line moves, signed: its amount, else `n × p ± fees`.
fn signed_total(src: &ImportOp) -> f64 {
    let fees = src.fees.map(f64::abs).unwrap_or(0.0);
    let total = match (src.amount, src.shares, src.price) {
        (Some(a), _, _) => a.abs(),
        (None, Some(n), Some(p)) if src.kind == ImportKind::Buy => n * p + fees,
        (None, Some(n), Some(p)) => n * p - fees,
        _ => 0.0,
    };
    cash_effect(src, total)
}

/// An entered operation as the summary shows it (`Achat 10 × Amundi…`, `Versement 100,00 €`).
fn describe_op(data: &AppData, op: &Op) -> String {
    match op {
        Op::Buy { shares, position_id, new_line, .. } => {
            format!("Achat {} \u{d7} {}", fmt_shares(*shares), line_label(data, position_id.as_deref(), new_line.as_ref()))
        }
        Op::Sell { shares, position_id, .. } => {
            format!("Vente {} \u{d7} {}", fmt_shares(*shares), line_label(data, Some(position_id), None))
        }
        Op::Deposit { amount, .. } => format!("Versement {}", fmt_eur(*amount)),
        Op::Withdrawal { amount, .. } => format!("Retrait {}", fmt_eur(*amount)),
        Op::Fee { amount, .. } => format!("Frais {}", fmt_eur(*amount)),
        Op::Dividend { amount, .. } => format!("Dividende {}", fmt_eur(*amount)),
        _ => String::new(),
    }
}

/// `  15/11  Frais      −1,99 €`, descriptions and amounts in columns.
fn dated_rows(rows: &[(NaiveDate, String, f64)]) -> Vec<String> {
    let w = rows.iter().map(|r| r.1.chars().count()).max().unwrap_or(0);
    let amounts: Vec<String> = rows.iter().map(|r| fmt_signed(r.2)).collect();
    let a = amounts.iter().map(|x| x.chars().count()).max().unwrap_or(0);
    rows.iter()
        .zip(&amounts)
        .map(|((day, what, _), amount)| format!("  {}  {what:<w$}  {amount:>a$}", fmt_day(*day)))
        .collect()
}

/// The summary the agent shows before the go (spec § Le parcours): account
/// and period, additions, corrections, what is already right, lines before
/// tracking, confirmed occurrences, then `tail` (reconciliation, warnings).
fn summary(
    data: &AppData,
    req: &ImportRequest,
    isins: &HashMap<String, String>,
    verdicts: &[Verdict],
    before_of: &HashMap<String, Op>,
    confirmed: &[ConfirmedOccurrence],
    tail: &[String],
) -> String {
    let account = data.accounts.iter().find(|a| a.id == req.account).map_or(req.account.as_str(), |a| a.label.as_str());
    let mut out = vec![format!("{account} \u{b7} {}", period_text(req.period_from, req.period_to))];
    // The verdicts of a status, by date then statement order.
    let of = |status: Status| -> Vec<&Verdict> {
        let mut found: Vec<&Verdict> = verdicts.iter().filter(|v| v.status == status).collect();
        found.sort_by_key(|v| (req.operations[v.index].date, v.index));
        found
    };
    let rows = |found: &[&Verdict]| -> Vec<(NaiveDate, String, f64)> {
        found
            .iter()
            .map(|v| {
                let src = &req.operations[v.index];
                let (what, amount) = describe_line(data, &req.account, isins, src, v.op.as_ref());
                (src.date, what, amount)
            })
            .collect()
    };
    let rows_of = |status: Status| rows(&of(status));
    let adds = rows_of(Status::Add);
    if !adds.is_empty() {
        out.push("\u{c0} ajouter".into());
        out.extend(dated_rows(&adds));
    }
    let fixes: Vec<(String, String)> = verdicts
        .iter()
        .filter(|v| v.status == Status::Fix)
        .map(|v| {
            let entered = v.operation_id.as_ref().and_then(|id| before_of.get(id));
            (entered.map(|op| describe_op(data, op)).unwrap_or_default(), v.changes.join(", "))
        })
        .collect();
    if !fixes.is_empty() {
        out.push("\u{c0} corriger".into());
        let w = fixes.iter().map(|f| f.0.chars().count()).max().unwrap_or(0);
        out.extend(fixes.iter().map(|(what, changes)| format!("  {what:<w$}   {changes}")));
    }
    let right = verdicts.iter().filter(|v| v.status == Status::Correct).count();
    if right > 0 {
        let n = if right == 1 { "1 op\u{e9}ration".to_string() } else { format!("{right} op\u{e9}rations") };
        out.push(format!("D\u{e9}j\u{e0} juste : {n}"));
    }
    let before = rows_of(Status::Before);
    if !before.is_empty() {
        let until = tracking_cutoff(data, &req.account).map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default();
        let n = if before.len() == 1 {
            "1 op\u{e9}ration, non import\u{e9}e".to_string()
        } else {
            format!("{} op\u{e9}rations, non import\u{e9}es", before.len())
        };
        out.push(format!("Avant le suivi par op\u{e9}rations (jusqu'au {until}) : {n}"));
        out.extend(dated_rows(&before));
    }
    let counted = of(Status::Counted);
    if !counted.is_empty() {
        out.push(if counted.len() == 1 {
            "Non import\u{e9}e : 1 op\u{e9}ration".to_string()
        } else {
            format!("Non import\u{e9}es : {} op\u{e9}rations", counted.len())
        });
        let reasons = counted.iter().map(|v| v.reason.as_deref().unwrap_or_default());
        out.extend(dated_rows(&rows(&counted)).into_iter().zip(reasons).map(|(row, why)| format!("{row}  {why}")));
    }
    for c in confirmed {
        let plan = data.plans.iter().find(|p| p.id == c.plan_id);
        let label = plan
            .map(|p| line_label(data, p.position_id.as_deref(), None))
            .filter(|l| !l.is_empty())
            .or_else(|| plan.map(|p| p.label.clone()))
            .unwrap_or_else(|| c.plan_id.clone());
        out.push(format!("\u{c9}ch\u{e9}ance DCA confirm\u{e9}e : {label}, {}", month_name(c.date)));
    }
    out.extend(tail.iter().cloned());
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::model::{epoch, Effect, Entry, OpKind, Operation, Position, SharesAt};

    const ISIN: &str = "LU1681043599";

    fn d(m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, m, day).unwrap()
    }

    fn today() -> NaiveDate {
        d(12, 1)
    }

    fn position(id: &str, account: &str, shares: f64) -> Position {
        Position {
            id: id.into(), account_id: account.into(), ticker: "CW8.PA".into(), label: "Amundi MSCI World".into(),
            shares, avg_cost: 48.0,
            shares_history: vec![SharesAt { date: d(1, 2), shares }],
            asset_class: None, modified_at: epoch(),
        }
    }

    /// PEA with one line p-cw8; CTO holds the same ISIN on p-cto.
    fn data() -> AppData {
        let mut data = AppData::sample_data();
        data.entries.clear();
        data.operations.clear();
        let mut cto = data.accounts.iter().find(|a| a.id == "pea").unwrap().clone();
        cto.id = "cto".into();
        data.accounts.push(cto);
        data.positions = vec![position("p-cw8", "pea", 100.0), position("p-cto", "cto", 5.0)];
        data
    }

    fn isins() -> HashMap<String, String> {
        [("p-cw8", ISIN), ("p-cto", ISIN)].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    fn enter(data: &mut AppData, op: Op) -> String {
        let id = format!("op{}", data.operations.len() + 1);
        let (kind, date, account_id) = match &op {
            Op::Deposit { date, account_id, .. } => (OpKind::Deposit, *date, account_id.clone()),
            Op::Withdrawal { date, account_id, .. } => (OpKind::Withdrawal, *date, account_id.clone()),
            Op::Dividend { date, account_id, .. } => (OpKind::Dividend, *date, account_id.clone()),
            Op::Fee { date, account_id, .. } => (OpKind::Fee, *date, account_id.clone()),
            Op::Buy { date, account_id, .. } => (OpKind::Buy, *date, account_id.clone()),
            Op::Sell { date, account_id, .. } => (OpKind::Sell, *date, account_id.clone()),
            Op::Releve { date, account_id, .. } => (OpKind::Releve, *date, account_id.clone()),
            _ => unreachable!(),
        };
        data.operations.push(Operation {
            id: id.clone(), kind, date, account_id: Some(account_id),
            request: serde_json::to_value(&op).unwrap(), effects: Vec::<Effect>::new(),
            created_at: epoch(), modified_at: epoch(),
        });
        id
    }

    fn saved_buy(date: NaiveDate, shares: f64, price: f64, fees: f64) -> Op {
        Op::Buy {
            account_id: "pea".into(), date, position_id: Some("p-cw8".into()), new_line: None,
            shares, price, deposit: 0.0, paid: true, fees, deductible: false,
        }
    }

    fn line(kind: ImportKind, date: NaiveDate) -> ImportOp {
        ImportOp {
            date, kind, isin: None, position_id: None, ticker: None, label: None,
            shares: None, price: None, fees: None, amount: None,
        }
    }

    fn buy(date: NaiveDate, shares: f64, price: Option<f64>, fees: Option<f64>, amount: Option<f64>) -> ImportOp {
        ImportOp { isin: Some(ISIN.into()), shares: Some(shares), price, fees, amount, ..line(ImportKind::Buy, date) }
    }

    fn cash(kind: ImportKind, date: NaiveDate, amount: f64) -> ImportOp {
        ImportOp { amount: Some(amount), ..line(kind, date) }
    }

    fn request(operations: Vec<ImportOp>) -> ImportRequest {
        ImportRequest {
            profile: None, account: "pea".into(), source: "test".into(),
            period_from: d(11, 1), period_to: d(11, 30), operations,
            opening_cash: None, closing_cash: None, closing_lines: vec![],
        }
    }

    fn plan(data: &AppData, req: &ImportRequest) -> Planned {
        plan_import(data, req, &isins(), today())
    }

    #[test]
    fn identical_op_is_correct() {
        let mut data = data();
        let id = enter(&mut data, saved_buy(d(11, 6), 10.0, 48.26, 0.0));
        let p = plan(&data, &request(vec![buy(d(11, 6), 10.0, Some(48.26), None, Some(-482.60))]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts.len(), 1);
        assert_eq!(p.verdicts[0].status, Status::Correct);
        assert_eq!(p.verdicts[0].operation_id.as_deref(), Some(id.as_str()));
        assert!(p.verdicts[0].op.is_none());
        assert!(p.unmatched.is_empty());
    }

    #[test]
    fn date_and_fees_diff_is_fix() {
        let mut data = data();
        enter(&mut data, saved_buy(d(11, 8), 10.0, 48.26, 0.0));
        let p = plan(&data, &request(vec![buy(d(11, 6), 10.0, Some(48.26), Some(0.99), Some(483.59))]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        let v = &p.verdicts[0];
        assert_eq!(v.status, Status::Fix);
        assert_eq!(v.changes, vec!["date 08/11 \u{2192} 06/11".to_string(), "frais 0,00 \u{20ac} \u{2192} 0,99 \u{20ac}".to_string()]);
        match v.op.as_ref().unwrap() {
            Op::Buy { date, fees, position_id, paid, .. } => {
                assert_eq!(*date, d(11, 6));
                assert_eq!(*fees, 0.99);
                assert_eq!(position_id.as_deref(), Some("p-cw8"));
                assert!(*paid);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn missing_fee_is_add() {
        let data = data();
        let p = plan(&data, &request(vec![cash(ImportKind::Fee, d(11, 4), -2.5)]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Add);
        assert_eq!(
            p.verdicts[0].op,
            Some(Op::Fee { account_id: "pea".into(), date: d(11, 4), amount: 2.5 })
        );
    }

    #[test]
    fn amount_sign_is_ignored() {
        let data = data();
        for amount in [482.60, -482.60] {
            let p = plan(&data, &request(vec![buy(d(11, 6), 10.0, Some(48.26), None, Some(amount))]));
            assert!(p.errors.is_empty(), "{:?}", p.errors);
            assert_eq!(p.verdicts[0].status, Status::Add);
        }
    }

    #[test]
    fn isin_matches_only_target_account() {
        let mut data = data();
        data.positions.retain(|p| p.id != "p-cw8"); // only the CTO line carries the ISIN
        let mut no_ticker = request(vec![buy(d(11, 6), 10.0, Some(48.26), None, None)]);
        let p = plan(&data, &no_ticker);
        assert_eq!(p.errors.len(), 1);
        assert_eq!(p.errors[0].index, Some(0));

        no_ticker.operations[0].ticker = Some("CW8.PA".into());
        let p = plan(&data, &no_ticker);
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        match p.verdicts[0].op.as_ref().unwrap() {
            Op::Buy { position_id, new_line, .. } => {
                assert!(position_id.is_none());
                assert_eq!(new_line.as_ref().unwrap().ticker, "CW8.PA");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn matching_is_one_to_one() {
        let mut data = data();
        enter(&mut data, saved_buy(d(11, 6), 10.0, 48.26, 0.0));
        enter(&mut data, saved_buy(d(11, 6), 10.0, 48.26, 0.0));
        let one = buy(d(11, 6), 10.0, Some(48.26), None, Some(482.60));
        let p = plan(&data, &request(vec![one.clone(), one.clone()]));
        assert!(p.verdicts.iter().all(|v| v.status == Status::Correct));
        assert_ne!(p.verdicts[0].operation_id, p.verdicts[1].operation_id);
        let p = plan(&data, &request(vec![one.clone(), one.clone(), one]));
        let adds = p.verdicts.iter().filter(|v| v.status == Status::Add).count();
        assert_eq!(adds, 1);
        assert_eq!(p.verdicts.iter().filter(|v| v.status == Status::Correct).count(), 2);
    }

    #[test]
    fn invalid_isin_blocks() {
        let data = data();
        let mut l = buy(d(11, 6), 10.0, Some(48.26), None, None);
        l.isin = Some("IE000B18OT95".into());
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 3), 100.0), l]));
        assert_eq!(p.errors.len(), 1);
        assert_eq!(p.errors[0].index, Some(1));
        assert!(p.errors[0].message.contains("ISIN"));
    }

    #[test]
    fn outside_period_blocks() {
        let data = data();
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(12, 5), 100.0)]));
        assert_eq!(p.errors.len(), 1);
        assert_eq!(p.errors[0].index, Some(0));
        // future date too
        let mut req = request(vec![cash(ImportKind::Deposit, d(11, 20), 100.0)]);
        req.period_to = d(12, 31);
        let p = plan_import(&data, &req, &isins(), d(11, 10));
        assert_eq!(p.errors.len(), 1);
        assert!(p.errors[0].message.contains("future"));
    }

    #[test]
    fn oversell_blocks() {
        let data = data();
        let mut s = buy(d(11, 6), 150.0, Some(48.0), None, None);
        s.kind = ImportKind::Sell;
        let p = plan(&data, &request(vec![s.clone()]));
        assert_eq!(p.errors.len(), 1);
        assert_eq!(p.errors[0].index, Some(0));
        s.shares = Some(100.0);
        let p = plan(&data, &request(vec![s]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
    }

    #[test]
    fn unmatched_saisie_is_warning() {
        let mut data = data();
        let id = enter(&mut data, saved_buy(d(11, 12), 3.0, 50.0, 0.0));
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 3), 100.0)]));
        assert!(p.errors.is_empty());
        assert_eq!(p.unmatched, vec![id]);
        assert_eq!(p.warnings.len(), 1);
        assert!(p.warnings[0].message.contains("saisie sans \u{e9}quivalent dans le relev\u{e9}"));
    }

    #[test]
    fn key_is_stable_under_reordering() {
        let a = buy(d(11, 6), 10.0, Some(48.26), None, Some(482.6));
        let b = cash(ImportKind::Deposit, d(11, 3), 100.0);
        let k1 = import_key(&request(vec![a.clone(), b.clone()]));
        let k2 = import_key(&request(vec![b.clone(), a.clone()]));
        assert_eq!(k1, k2);
        assert_eq!(k1.len(), 16);
        let mut other = request(vec![a, b]);
        other.period_to = d(11, 29);
        assert_ne!(import_key(&other), k1);
    }

    #[test]
    fn price_absent_compares_total() {
        let mut data = data();
        enter(&mut data, saved_buy(d(11, 6), 100.0, 6.35, 0.0));
        let p = plan(&data, &request(vec![buy(d(11, 6), 100.0, None, None, Some(637.80))]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Fix);
        assert_eq!(p.verdicts[0].changes, vec!["frais 0,00 \u{20ac} \u{2192} 2,80 \u{20ac}".to_string()]);
        match p.verdicts[0].op.as_ref().unwrap() {
            Op::Buy { price, fees, .. } => {
                assert_eq!(*price, 6.35);
                assert_eq!(*fees, 2.8);
            }
            other => panic!("{other:?}"),
        }
        let p = plan(&data, &request(vec![buy(d(11, 6), 100.0, None, None, Some(635.00))]));
        assert_eq!(p.verdicts[0].status, Status::Correct);
    }

    #[test]
    fn price_absent_add_derives_price() {
        let data = data();
        let p = plan(&data, &request(vec![buy(d(11, 6), 50.0, None, None, Some(-319.90))]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        match p.verdicts[0].op.as_ref().unwrap() {
            Op::Buy { shares, price, fees, paid, deposit, .. } => {
                assert_eq!(*shares, 50.0);
                assert!((price - 6.398).abs() < 1e-9);
                assert_eq!(*fees, 0.0);
                assert!(*paid);
                assert_eq!(*deposit, 0.0);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn dividend_matches_by_amount_only() {
        let mut data = data();
        enter(&mut data, Op::Dividend { account_id: "pea".into(), date: d(10, 21), amount: 3.75, reinvest: None });
        let mut div = cash(ImportKind::Dividend, d(10, 7), 3.75);
        div.isin = Some(ISIN.into());
        let mut req = request(vec![div]);
        req.period_from = d(10, 1);
        req.period_to = d(10, 31);
        let p = plan(&data, &req);
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Fix);
        assert_eq!(p.verdicts[0].changes, vec!["date 21/10 \u{2192} 07/10".to_string()]);
    }

    #[test]
    fn before_manual_balances_is_not_imported() {
        let mut data = data();
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d(11, 3), contribution: 0.0,
            balance: 1000.0, deductible: false, modified_at: epoch(), operation_id: None,
        });
        let mut req = request(vec![
            cash(ImportKind::Deposit, d(10, 29), 100.0),
            cash(ImportKind::Deposit, d(11, 4), 100.0),
        ]);
        req.period_from = d(10, 1);
        let p = plan(&data, &req);
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Before);
        assert!(p.verdicts[0].op.is_none());
        assert_eq!(p.verdicts[1].status, Status::Add);
    }

    #[test]
    fn statement_must_add_up() {
        let data = data();
        let ops = vec![
            cash(ImportKind::Deposit, d(11, 3), 100.0),
            buy(d(11, 6), 10.0, None, None, Some(-496.00)),
        ];
        let mut req = request(ops);
        req.opening_cash = Some(719.92);
        req.closing_cash = Some(323.92);
        let p = plan(&data, &req);
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        req.closing_cash = Some(1323.92);
        let p = plan(&data, &req);
        assert_eq!(p.errors.len(), 1);
        assert_eq!(p.errors[0].index, None);
        assert_eq!(
            p.errors[0].message,
            "Le relev\u{e9} ne s'additionne pas : d\u{e9}part 719,92 \u{20ac} + mouvements \u{2212}396,00 \u{20ac} = 323,92 \u{20ac}, fin lue 1 323,92 \u{20ac}. Relire les montants."
        );
    }

    #[test]
    fn window_edge_is_fifteen_days() {
        let mut data = data();
        let id = enter(&mut data, Op::Deposit { account_id: "pea".into(), date: d(11, 20), amount: 100.0, deductible: false });
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 5), 100.0)]));
        assert_eq!(p.verdicts[0].status, Status::Fix);
        assert!(p.unmatched.is_empty());
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 4), 100.0)]));
        assert_eq!(p.verdicts[0].status, Status::Add);
        assert_eq!(p.unmatched, vec![id]);
    }

    #[test]
    fn price_absent_with_fees_derives_price() {
        let mut data = data();
        enter(&mut data, saved_buy(d(11, 6), 100.0, 6.35, 0.0));
        let p = plan(&data, &request(vec![buy(d(11, 6), 100.0, None, Some(1.0), Some(637.80))]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Fix);
        match p.verdicts[0].op.as_ref().unwrap() {
            Op::Buy { price, fees, .. } => {
                assert!((price - 6.368).abs() < 1e-9);
                assert_eq!(*fees, 1.0);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn deposit_inside_buy_is_correct() {
        let mut data = data();
        let mut op = saved_buy(d(11, 8), 10.0, 50.0, 0.0);
        if let Op::Buy { deposit, .. } = &mut op {
            *deposit = 500.0;
        }
        let id = enter(&mut data, op);
        let p = plan(&data, &request(vec![
            cash(ImportKind::Deposit, d(11, 6), 500.0),
            buy(d(11, 8), 10.0, Some(50.0), None, Some(-500.0)),
        ]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert!(p.verdicts.iter().all(|v| v.status == Status::Correct), "{:?}", p.verdicts);
        assert!(p.verdicts.iter().all(|v| v.operation_id.as_deref() == Some(id.as_str())));
        assert!(p.unmatched.is_empty());
        // The embedded deposit alone raises no unmatched warning.
        let p = plan(&data, &request(vec![buy(d(11, 8), 10.0, Some(50.0), None, Some(-500.0))]));
        assert!(p.unmatched.is_empty() && p.warnings.is_empty());
    }

    #[test]
    fn reinvested_dividend_buy_is_correct() {
        let mut data = data();
        let id = enter(&mut data, Op::Dividend {
            account_id: "pea".into(), date: d(11, 10), amount: 100.0,
            reinvest: Some(crate::storage::operations::Reinvest { position_id: "p-cw8".into(), price: 50.0 }),
        });
        // Shares = 100 / 50 = 2.
        let p = plan(&data, &request(vec![
            cash(ImportKind::Dividend, d(11, 10), 100.0),
            buy(d(11, 12), 2.0, None, None, Some(-100.0)),
        ]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert!(p.verdicts.iter().all(|v| v.status == Status::Correct), "{:?}", p.verdicts);
        assert!(p.verdicts.iter().all(|v| v.operation_id.as_deref() == Some(id.as_str())));
        // By amount when the share count differs.
        let p = plan(&data, &request(vec![
            cash(ImportKind::Dividend, d(11, 10), 100.0),
            buy(d(11, 12), 2.1, None, None, Some(-100.0)),
        ]));
        assert!(p.verdicts.iter().all(|v| v.status == Status::Correct), "{:?}", p.verdicts);
    }

    #[test]
    fn releve_contribution_counts_as_deposit() {
        let mut data = data();
        let id = enter(&mut data, Op::Releve {
            account_id: "pea".into(), date: d(11, 9), balance: 900.0, contribution: 250.0,
            deductible: false, positions: vec![],
        });
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 4), 250.0)]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        assert_eq!(p.verdicts[0].status, Status::Correct);
        assert_eq!(p.verdicts[0].operation_id.as_deref(), Some(id.as_str()));
        assert!(p.unmatched.is_empty());
    }

    #[test]
    fn deposits_less_withdrawals_making_up_a_releve_contribution_are_correct() {
        let mut data = data();
        // The point before: 31/10, so the point's window lies inside the period.
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d(10, 31), contribution: 0.0,
            balance: 1000.0, deductible: false, modified_at: epoch(), operation_id: None,
        });
        let id = enter(&mut data, Op::Releve {
            account_id: "pea".into(), date: d(11, 27), balance: 900.0, contribution: 1000.0,
            deductible: false, positions: vec![],
        });
        let p = plan(&data, &request(vec![
            cash(ImportKind::Deposit, d(11, 5), 600.0),
            cash(ImportKind::Deposit, d(11, 10), 500.0),
            cash(ImportKind::Withdrawal, d(11, 20), -100.0),
            cash(ImportKind::Deposit, d(11, 28), 70.0),
        ]));
        assert!(p.errors.is_empty() && p.warnings.is_empty(), "{:?}", p);
        let statuses: Vec<Status> = p.verdicts.iter().map(|v| v.status).collect();
        assert_eq!(statuses, [Status::Correct, Status::Correct, Status::Correct, Status::Add]);
        assert!(p.verdicts[..3].iter().all(|v| v.operation_id.as_deref() == Some(id.as_str()) && v.op.is_none()));
    }

    #[test]
    fn errored_line_has_no_verdict() {
        let data = data();
        let mut s = buy(d(11, 6), 150.0, Some(48.0), None, None);
        s.kind = ImportKind::Sell;
        let p = plan(&data, &request(vec![s]));
        assert_eq!(p.errors.len(), 1);
        assert!(p.verdicts.is_empty(), "{:?}", p.verdicts);
    }

    #[test]
    fn sale_before_first_history_row_is_oversell() {
        let mut data = data();
        data.positions[0].shares_history = vec![SharesAt { date: d(11, 20), shares: 100.0 }];
        let mut s = buy(d(11, 6), 10.0, Some(48.0), None, None);
        s.kind = ImportKind::Sell;
        let p = plan(&data, &request(vec![s]));
        assert_eq!(p.errors.len(), 1, "{:?}", p.errors);
        assert_eq!(p.errors[0].index, Some(0));
    }

    #[test]
    fn ticker_only_buy_resolves_to_existing_line() {
        let data = data();
        let mut l = buy(d(11, 6), 10.0, Some(48.26), None, None);
        l.isin = None;
        l.ticker = Some("cw8.pa".into());
        let p = plan(&data, &request(vec![l]));
        assert!(p.errors.is_empty(), "{:?}", p.errors);
        match p.verdicts[0].op.as_ref().unwrap() {
            Op::Buy { position_id, new_line, .. } => {
                assert_eq!(position_id.as_deref(), Some("p-cw8"));
                assert!(new_line.is_none());
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn non_positive_price_blocks() {
        let data = data();
        let p = plan(&data, &request(vec![buy(d(11, 6), 10.0, Some(0.0), None, None)]));
        assert_eq!(p.errors.len(), 1, "{:?}", p.errors);
        assert!(p.verdicts.is_empty());
        // Derived price <= 0: fees eat the whole amount.
        let p = plan(&data, &request(vec![buy(d(11, 6), 10.0, None, Some(500.0), Some(-500.0))]));
        assert_eq!(p.errors.len(), 1, "{:?}", p.errors);
        assert_eq!(p.errors[0].index, Some(0));
    }

    #[test]
    fn blank_identifiers_are_absent() {
        let data = data();
        let mut l = buy(d(11, 6), 10.0, Some(48.26), None, None);
        l.isin = Some("".into());
        l.position_id = Some("  ".into());
        l.ticker = Some(" ".into());
        let p = plan(&data, &request(vec![l]));
        // Absent identifiers: no line to point at, a clear error, not an ISIN one.
        assert_eq!(p.errors.len(), 1, "{:?}", p.errors);
        assert!(!p.errors[0].message.contains("ISIN"));
        let mut l = buy(d(11, 6), 10.0, Some(48.26), None, None);
        l.position_id = Some("".into());
        let p = plan(&data, &request(vec![l]));
        assert!(p.errors.is_empty(), "{:?}", p.errors); // falls back to the ISIN
    }

    #[test]
    fn primary_slot_beats_embedded_slot() {
        let mut data = data();
        let dep = enter(&mut data, Op::Deposit { account_id: "pea".into(), date: d(11, 16), amount: 500.0, deductible: false });
        let mut op = saved_buy(d(11, 7), 10.0, 50.0, 0.0);
        if let Op::Buy { deposit, .. } = &mut op {
            *deposit = 500.0;
        }
        let buy_id = enter(&mut data, op);
        // Statement deposit on 06/11: the Buy's deposit is 1 day away, the Deposit 10.
        let p = plan(&data, &request(vec![cash(ImportKind::Deposit, d(11, 6), 500.0)]));
        assert_eq!(p.verdicts[0].operation_id.as_deref(), Some(dep.as_str()));
        assert_eq!(p.verdicts[0].status, Status::Fix);
        assert!(!p.unmatched.contains(&dep));
        assert_eq!(p.unmatched, vec![buy_id]);
    }

    #[test]
    fn sale_fees_eating_the_amount_block() {
        let data = data();
        let mut s = buy(d(11, 6), 10.0, None, Some(40.0), Some(40.0));
        s.kind = ImportKind::Sell;
        let p = plan(&data, &request(vec![s]));
        assert_eq!(p.errors.len(), 1, "{:?}", p.errors);
        assert_eq!(p.errors[0].index, Some(0));
        assert!(p.verdicts.is_empty());
    }

    #[test]
    fn fmt_eur_groups_thousands() {
        assert_eq!(fmt_eur(0.99), "0,99 \u{20ac}");
        assert_eq!(fmt_eur(1203.45), "1 203,45 \u{20ac}");
        assert_eq!(fmt_eur(-0.001), "0,00 \u{20ac}");
    }
}

#[cfg(test)]
mod store_tests {
    //! Check, save and undo, on each backend.
    use super::*;
    use crate::plans::{due_occurrences, FeeModel, OccurrenceStatus, PlanKind, PlanOccurrence, RecurringPlan};
    use crate::storage::contract::{Harness, JsonHarness};
    use crate::storage::model::{epoch, Account, Effect, EnvelopeType, Entry, Operation, Position, Profile, SharesAt};
    use crate::storage::operations::{apply_batch, delete_operation, update_operation, Batch, ReleveLine, Replay};
    use crate::storage::ops;

    const ISIN: &str = "LU1681043599";
    const LINE: &str = "Amundi MSCI World";

    fn d(m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, m, day).unwrap()
    }

    fn today() -> NaiveDate {
        d(12, 1)
    }

    /// A balance typed by hand (no operation): a point.
    fn typed_balance(id: &str, date: NaiveDate, balance: f64) -> Entry {
        Entry {
            id: id.into(), account_id: "pea".into(), date, contribution: 0.0, balance, deductible: false,
            modified_at: epoch(), operation_id: None,
        }
    }

    /// Régis: a PEA at 500 € on 31/01 (typed before operations existed), one line of 10 CW8.
    fn setup(s: &dyn Store) {
        ops::add_profile(s, Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into(), birth_year: None })
            .unwrap();
        let pea = Account {
            id: "pea".into(), label: "PEA".into(), initial_balance: 0.0, target: 0.0, color: "#7c6fd8".into(),
            target_history: HashMap::new(), total_deposits: Some(500.0), envelope_type: EnvelopeType::Pea,
            opening_date: None, needs_typing: false, legacy_category: None, euro_fund_rate: None, asset_class: None,
            modified_at: epoch(), abroad: false, for_projects: None,
        };
        let cw8 = Position {
            id: "cw8".into(), account_id: "pea".into(), ticker: "CW8.PA".into(), label: LINE.into(),
            shares: 10.0, avg_cost: 400.0, shares_history: vec![SharesAt { date: d(1, 15), shares: 10.0 }],
            asset_class: None, modified_at: epoch(),
        };
        let data = AppData {
            accounts: vec![pea],
            entries: vec![typed_balance("e0", d(1, 31), 500.0)],
            positions: vec![cw8],
            ..AppData::empty()
        };
        ops::replace_data(s, "regis", data).unwrap();
    }

    fn regis(s: &dyn Store) -> AppData {
        s.load_data("regis").unwrap()
    }

    fn edit(s: &dyn Store, f: impl FnOnce(&mut AppData)) {
        let mut data = regis(s);
        f(&mut data);
        ops::replace_data(s, "regis", data).unwrap();
    }

    /// A monthly DCA of CW8 from November, on day `day`.
    fn dca(day: u32) -> RecurringPlan {
        RecurringPlan {
            id: "dca".into(), account_id: "pea".into(), kind: PlanKind::Buy, amount: 250.0, day_of_month: day,
            every_months: 1, start_date: d(11, 1), end_date: None, paused: false, position_id: Some("cw8".into()),
            fees: FeeModel::default(), label: String::new(), modified_at: epoch(),
        }
    }

    /// Operations typed by hand, in one write (normal mode).
    fn enter(s: &dyn Store, ops: Vec<Op>) -> Vec<Operation> {
        apply_batch(s, "regis", Batch { ops, replaces: vec![], expected_cash: None }, today()).unwrap()
    }

    fn deposit(date: NaiveDate, amount: f64) -> Op {
        Op::Deposit { account_id: "pea".into(), date, amount, deductible: false }
    }

    fn withdrawal(date: NaiveDate, amount: f64) -> Op {
        Op::Withdrawal { account_id: "pea".into(), date, amount }
    }

    fn fee(date: NaiveDate, amount: f64) -> Op {
        Op::Fee { account_id: "pea".into(), date, amount }
    }

    fn correction(date: NaiveDate, balance: f64) -> Op {
        Op::Correction { account_id: "pea".into(), date, balance }
    }

    fn buy(date: NaiveDate, shares: f64, price: f64, fees: f64) -> Op {
        Op::Buy {
            account_id: "pea".into(), date, position_id: Some("cw8".into()), new_line: None, shares, price,
            deposit: 0.0, paid: true, fees, deductible: false,
        }
    }

    fn sell(date: NaiveDate, shares: f64, price: f64, fees: f64) -> Op {
        Op::Sell { account_id: "pea".into(), date, position_id: "cw8".into(), shares, price, fees }
    }

    // Statement lines.

    fn line(kind: ImportKind, date: NaiveDate) -> ImportOp {
        ImportOp {
            date, kind, isin: None, position_id: None, ticker: None, label: None,
            shares: None, price: None, fees: None, amount: None,
        }
    }

    fn cash(kind: ImportKind, date: NaiveDate, amount: f64) -> ImportOp {
        ImportOp { amount: Some(amount), ..line(kind, date) }
    }

    fn dividend(date: NaiveDate, amount: f64) -> ImportOp {
        ImportOp { isin: Some(ISIN.into()), label: Some(LINE.into()), ..cash(ImportKind::Dividend, date, amount) }
    }

    fn trade(kind: ImportKind, date: NaiveDate, shares: f64, price: f64, fees: f64) -> ImportOp {
        ImportOp { isin: Some(ISIN.into()), shares: Some(shares), price: Some(price), fees: Some(fees), ..line(kind, date) }
    }

    fn request(operations: Vec<ImportOp>) -> ImportRequest {
        ImportRequest {
            profile: None, account: "pea".into(), source: "Relevé PEA novembre 2026".into(),
            period_from: d(11, 1), period_to: d(11, 30), operations,
            opening_cash: None, closing_cash: None, closing_lines: vec![],
        }
    }

    /// The statement's end of period: cash, and the CW8 line.
    fn closing(mut req: ImportRequest, cash: f64, shares: f64) -> ImportRequest {
        req.closing_cash = Some(cash);
        req.closing_lines = vec![ClosingLine { isin: Some(ISIN.into()), position_id: None, shares }];
        req
    }

    fn isins() -> HashMap<String, String> {
        [("cw8".to_string(), ISIN.to_string())].into()
    }

    fn check(s: &dyn Store, req: &ImportRequest) -> CheckReport {
        check_import(s, "regis", req, &isins(), &PriceHistory::default(), today()).unwrap()
    }

    fn save(s: &dyn Store, req: &ImportRequest) -> Result<SaveReport, StorageError> {
        save_import(s, "regis", req, &isins(), &PriceHistory::default(), today())
    }

    /// Id of the import a save wrote.
    fn id(saved: &SaveReport) -> &str {
        saved.import_id.as_deref().expect("an import written")
    }

    fn statuses(r: &CheckReport) -> Vec<Status> {
        r.verdicts.iter().map(|v| v.status).collect()
    }

    fn issue(message: &str) -> Issue {
        Issue { index: None, message: message.into() }
    }

    /// PEA balances from `from` on: (dd/mm, balance), in balance order.
    fn balances(data: &AppData, from: NaiveDate) -> Vec<(String, f64)> {
        let mut found: Vec<(usize, &Entry)> =
            data.entries.iter().enumerate().filter(|(_, e)| e.account_id == "pea" && e.date >= from).collect();
        found.sort_by_key(|(i, e)| (e.date, *i));
        found.iter().map(|(_, e)| (e.date.format("%d/%m").to_string(), e.balance)).collect()
    }

    fn rows(expected: &[(&str, f64)]) -> Vec<(String, f64)> {
        expected.iter().map(|(day, b)| (day.to_string(), *b)).collect()
    }

    /// Balances of the entries of operation `id`.
    fn entries_of(data: &AppData, id: &str) -> Vec<f64> {
        data.entries.iter().filter(|e| e.operation_id.as_deref() == Some(id)).map(|e| e.balance).collect()
    }

    /// The profile as undoing must give it back. Left out: the imports
    /// themselves, entry ids and `modified_at` (the only things allowed to
    /// change); entries compared in (account, day, rank) order.
    fn state(s: &dyn Store) -> String {
        serde_json::to_string_pretty(&normalized(s)).unwrap()
    }

    /// `state`, also without operation ids (their journal rank instead) nor
    /// creation times: two stores that went different ways compare.
    fn shape(s: &dyn Store) -> String {
        let mut data = normalized(s);
        let ids: HashMap<String, String> =
            data.operations.iter().enumerate().map(|(i, o)| (o.id.clone(), format!("op#{i}"))).collect();
        let rename = |id: &mut String| *id = ids.get(id.as_str()).cloned().unwrap_or_default();
        for o in &mut data.operations {
            rename(&mut o.id);
            o.created_at = epoch();
        }
        data.entries.iter_mut().filter_map(|e| e.operation_id.as_mut()).for_each(rename);
        data.plan_occurrences.iter_mut().filter_map(|o| o.operation_id.as_mut()).for_each(rename);
        serde_json::to_string_pretty(&data).unwrap()
    }

    fn normalized(s: &dyn Store) -> AppData {
        let mut data = regis(s);
        data.imports.clear();
        let mut ranked: Vec<(usize, Entry)> = data.entries.drain(..).enumerate().collect();
        ranked.sort_by(|(i, a), (j, b)| (&a.account_id, a.date, i).cmp(&(&b.account_id, b.date, j)));
        data.entries = ranked.into_iter().map(|(_, e)| Entry { id: String::new(), modified_at: epoch(), ..e }).collect();
        for o in &mut data.operations {
            o.modified_at = epoch();
            for e in &mut o.effects {
                if let Effect::Entry { entry_id } = e {
                    entry_id.clear();
                }
            }
        }
        for p in &mut data.positions {
            p.modified_at = epoch();
        }
        data
    }

    /// Typed by hand: deposit of 200 on 05/11, buy of 10 CW8 on 08/11 without fees.
    fn typed_november(s: &dyn Store) -> Vec<Operation> {
        enter(s, vec![deposit(d(11, 5), 200.0), buy(d(11, 8), 10.0, 48.26, 0.0)])
    }

    /// The deposit is right, the buy was on 06/11 with 0,99 € of fees, a fee
    /// and a dividend are missing.
    fn statement() -> ImportRequest {
        request(vec![
            cash(ImportKind::Deposit, d(11, 5), 200.0),
            trade(ImportKind::Buy, d(11, 6), 10.0, 48.26, 0.99),
            cash(ImportKind::Fee, d(11, 15), -1.99),
            dividend(d(11, 20), 12.40),
        ])
    }

    /// 500 + 200 − 483,59 − 1,99 + 12,40.
    const END_CASH: f64 = 226.82;

    /// Typed by hand: deposit of 1 000 on 03/11, buy of 10 CW8 on 08/11,
    /// point at 928,83 on 27/11; a DCA of CW8 on the 28th. The statement:
    /// the buy to correct, a fee, a dividend and a sale before the point, the
    /// DCA buy after it.
    fn rich(s: &dyn Store) -> ImportRequest {
        setup(s);
        edit(s, |data| data.plans.push(dca(28)));
        enter(s, vec![deposit(d(11, 3), 1000.0), buy(d(11, 8), 10.0, 48.26, 0.0), correction(d(11, 27), 928.83)]);
        let lines = vec![
            cash(ImportKind::Deposit, d(11, 3), 1000.0),
            trade(ImportKind::Buy, d(11, 6), 10.0, 48.26, 0.99),
            cash(ImportKind::Fee, d(11, 15), -1.99),
            dividend(d(11, 20), 12.40),
            trade(ImportKind::Sell, d(11, 22), 3.0, 51.0, 0.99),
            trade(ImportKind::Buy, d(11, 28), 5.0, 50.0, 0.0),
        ];
        // 928,83 on 27/11, then the DCA buy of 250,00.
        closing(request(lines), 678.83, 22.0)
    }

    fn check_writes_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        typed_november(s);
        let before = h.fingerprint();
        let r = check(s, &closing(statement(), END_CASH, 20.0));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(statuses(&r), [Status::Correct, Status::Fix, Status::Add, Status::Add]);
        assert_eq!(r.key.len(), 16);
        assert!(r.summary.starts_with("PEA · novembre 2026\n"), "{}", r.summary);
        assert_eq!(h.fingerprint(), before, "nothing written");
        assert!(regis(s).imports.is_empty());
    }

    fn save_applies_adds_and_fixes_keeping_points(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let typed = typed_november(s);
        enter(s, vec![correction(d(11, 27), END_CASH)]);
        let buy_id = typed[1].id.clone();
        let saved = save(s, &closing(statement(), END_CASH, 20.0)).unwrap();
        assert!(!saved.already);
        assert!(saved.report.errors.is_empty() && saved.report.warnings.is_empty(), "{:?}", saved.report);
        let data = regis(s);
        assert_eq!(
            balances(&data, d(11, 1)),
            rows(&[("05/11", 700.0), ("06/11", 216.41), ("15/11", 214.42), ("20/11", 226.82), ("27/11", 226.82)]),
            "the point of 27/11 keeps its balance"
        );
        // Corrected in place: same id, same rank.
        assert_eq!(data.operations[1].id, buy_id);
        assert_eq!(serde_json::from_value::<Op>(data.operations[1].request.clone()).unwrap(), buy(d(11, 6), 10.0, 48.26, 0.99));
        assert_eq!(data.positions[0].shares, 20.0);
        assert_eq!(data.imports.len(), 1);
        let record = &data.imports[0];
        assert_eq!(record.id, id(&saved));
        assert_eq!(record.added.len(), 2);
        assert!(record.added.iter().all(|id| data.operations.iter().any(|o| &o.id == id)));
        let places = Some(vec![EntryPlace { account_id: "pea".into(), date: d(11, 8), points: 0, rank: 0, prev_point: None, next_points: vec![] }]);
        assert_eq!(record.corrected, vec![Corrected { operation_id: buy_id, before: buy(d(11, 8), 10.0, 48.26, 0.0), places }]);
        assert_eq!(record.summary, saved.report.summary);
        assert_eq!((record.period_from, record.period_to, record.account_id.as_str()), (d(11, 1), d(11, 30), "pea"));
        assert_eq!(record.undone_at, None);
    }

    fn save_refuses_with_blocking_error(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = h.fingerprint();
        let req = request(vec![cash(ImportKind::Fee, d(11, 15), -1.99), cash(ImportKind::Deposit, d(10, 15), 100.0)]);
        let message = "Date hors p\u{e9}riode : 15/10/2026 (versement).";
        assert_eq!(check(s, &req).errors, vec![Issue { index: Some(1), message: message.into() }]);
        match save(s, &req) {
            Err(StorageError::Invalid(m)) => assert_eq!(m, message),
            other => panic!("refusal expected: {other:?}"),
        }
        assert_eq!(h.fingerprint(), before, "refused: nothing written");
    }

    fn reconciliation_without_point_blocks(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        typed_november(s);
        let before = h.fingerprint();
        let req = closing(statement(), 228.81, 21.0);
        let r = check(s, &req);
        let cash_gap = "Esp\u{e8}ces au 30/11 : 228,81 \u{20ac} au relev\u{e9}, 226,82 \u{20ac} dans Scrat";
        let shares_gap = format!("Amundi MSCI World au 30/11 : 21 parts au relev\u{e9}, 20 dans Scrat. {SHARES_HINT}");
        assert_eq!(r.errors, vec![issue(cash_gap), issue(&shares_gap)]);
        assert!(r.summary.contains(cash_gap) && r.summary.contains(&shares_gap), "{}", r.summary);
        match save(s, &req) {
            Err(StorageError::Invalid(m)) => assert_eq!(m, cash_gap),
            other => panic!("refusal expected: {other:?}"),
        }
        assert_eq!(h.fingerprint(), before, "refused: nothing written");
    }

    fn reconciliation_with_point_warns(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![correction(d(11, 27), 1201.46)]);
        let mut req = request(vec![cash(ImportKind::Deposit, d(11, 5), 705.44), cash(ImportKind::Fee, d(11, 15), -1.99)]);
        req.closing_cash = Some(1203.45);
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        let gap = "Esp\u{e8}ces au 30/11 : 1 203,45 \u{20ac} au relev\u{e9}, 1 201,46 \u{20ac} dans Scrat ; point du 27/11";
        assert_eq!(r.warnings, vec![issue(gap)]);
        assert!(r.summary.contains(gap), "{}", r.summary);
        save(s, &req).unwrap();
        assert_eq!(balances(&regis(s), d(11, 1)).last(), Some(&("27/11".to_string(), 1201.46)), "the point holds");
    }

    fn opening_gap_warns_and_period_change_decides(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(9, 15), 200.0)]); // 700,00 € on 30/09
        let req = ImportRequest {
            period_from: d(10, 1),
            period_to: d(10, 31),
            opening_cash: Some(719.92),
            closing_cash: Some(817.93),
            ..request(vec![cash(ImportKind::Deposit, d(10, 10), 100.0), cash(ImportKind::Fee, d(10, 20), -1.99)])
        };
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        let earlier = "Esp\u{e8}ces au 30/09 : 719,92 \u{20ac} au relev\u{e9}, 700,00 \u{20ac} dans Scrat : \u{e9}cart ant\u{e9}rieur au relev\u{e9}";
        assert_eq!(r.warnings, vec![issue(earlier)]);
        assert!(r.summary.contains("Mouvements d'esp\u{e8}ces du 01/10 au 31/10 : +98,01 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        // A withdrawal typed in October, absent from the statement: the period's change differs.
        enter(s, vec![withdrawal(d(10, 25), 50.0)]);
        let r = check(s, &req);
        let gap = "Mouvements d'esp\u{e8}ces du 01/10 au 31/10 : +98,01 \u{20ac} au relev\u{e9}, +48,01 \u{20ac} dans Scrat";
        assert_eq!(r.errors, vec![issue(gap)]);
        assert!(matches!(save(s, &req), Err(StorageError::Invalid(m)) if m == gap));
    }

    fn closing_cash_right_with_a_different_opening_is_a_tick(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(9, 15), 200.0)]); // 700,00 EUR on 30/09
        // Typed in October, not on the statement: Scrat ends where the statement does, from another start.
        enter(s, vec![deposit(d(10, 5), 19.92)]);
        let req = ImportRequest {
            period_from: d(10, 1),
            period_to: d(10, 31),
            opening_cash: Some(719.92),
            closing_cash: Some(817.93),
            ..request(vec![cash(ImportKind::Deposit, d(10, 10), 100.0), cash(ImportKind::Fee, d(10, 20), -1.99)])
        };
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        let earlier = "Esp\u{e8}ces au 30/09 : 719,92 \u{20ac} au relev\u{e9}, 700,00 \u{20ac} dans Scrat : \u{e9}cart ant\u{e9}rieur au relev\u{e9}";
        assert!(r.warnings.contains(&issue(earlier)), "{:?}", r.warnings);
        assert!(r.summary.contains("Esp\u{e8}ces au 31/10 : 817,93 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        assert!(!r.summary.contains("Mouvements d'esp"), "{}", r.summary);
    }

    fn before_line_is_named_by_the_resolved_line(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        edit(s, |data| data.entries.push(typed_balance("e1", d(11, 3), 650.0)));
        let guess = ImportOp { label: Some("ACHAT COMPTANT".into()), ..trade(ImportKind::Buy, d(11, 2), 5.0, 48.0, 0.0) };
        let r = check(s, &request(vec![guess]));
        assert_eq!(statuses(&r), [Status::Before]);
        assert!(r.summary.contains(&format!("Achat 5 \u{d7} {LINE}")), "{}", r.summary);
        assert!(!r.summary.contains("ACHAT COMPTANT"), "{}", r.summary);
    }

    fn new_line_without_ticker_carries_the_marker(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let other = ImportOp { isin: Some("FR0000120271".into()), ..trade(ImportKind::Buy, d(11, 6), 5.0, 48.0, 0.0) };
        let r = check(s, &request(vec![other]));
        assert!(r.errors.iter().any(|e| e.message.contains(NEEDS_TICKER)), "{:?}", r.errors);
    }

    fn before_lines_are_listed_not_applied(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        edit(s, |data| data.entries.push(typed_balance("e1", d(11, 3), 650.0)));
        let req = request(vec![
            cash(ImportKind::Deposit, d(11, 1), 100.0),
            cash(ImportKind::Deposit, d(11, 2), 50.0),
            cash(ImportKind::Fee, d(11, 15), -1.99),
        ]);
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Before, Status::Before, Status::Add]);
        let data = regis(s);
        assert_eq!(data.operations.len(), 1, "only the fee");
        assert_eq!(data.imports[0].added, vec![data.operations[0].id.clone()]);
        let summary = &saved.report.summary;
        assert!(
            summary.contains("\nAvant le suivi par op\u{e9}rations (jusqu'au 03/11/2026) : 2 op\u{e9}rations, non import\u{e9}es\n"),
            "{summary}"
        );
        assert!(saved.report.warnings.contains(&issue("Pas de situation de fin : rien \u{e0} rapprocher")));
        assert!(summary.contains("\nPas de situation de fin : rien \u{e0} rapprocher"), "{summary}");
    }

    fn import_confirms_matching_dca_occurrence(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        edit(s, |data| data.plans.push(dca(5)));
        let due = |s: &dyn Store| -> Vec<(String, NaiveDate)> {
            due_occurrences(&regis(s), &PriceHistory::default(), today()).into_iter().map(|o| (o.plan_id, o.date)).collect()
        };
        assert_eq!(due(s), [("dca".to_string(), d(11, 5))]);
        // 11 days away: not that occurrence.
        assert!(check(s, &request(vec![trade(ImportKind::Buy, d(11, 16), 5.0, 50.0, 0.0)])).dca.is_empty());
        let saved = save(s, &request(vec![trade(ImportKind::Buy, d(11, 6), 5.0, 50.0, 0.0)])).unwrap();
        let confirmed = ConfirmedOccurrence { plan_id: "dca".into(), date: d(11, 5) };
        assert_eq!(saved.report.dca, vec![confirmed.clone()]);
        let data = regis(s);
        assert_eq!(data.imports[0].confirmed, vec![confirmed]);
        let occurrence = PlanOccurrence {
            plan_id: "dca".into(),
            date: d(11, 5),
            status: OccurrenceStatus::Confirmed,
            operation_id: Some(data.imports[0].added[0].clone()),
        };
        assert_eq!(data.plan_occurrences, vec![occurrence]);
        assert!(due(s).is_empty());
        assert!(saved.report.summary.contains("\n\u{c9}ch\u{e9}ance DCA confirm\u{e9}e : Amundi MSCI World, novembre\n"));
        undo_import(s, "regis", id(&saved)).unwrap();
        assert!(regis(s).plan_occurrences.is_empty());
        assert_eq!(due(s), [("dca".to_string(), d(11, 5))], "due again");
    }

    fn save_twice_is_idempotent(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        typed_november(s);
        let req = closing(statement(), END_CASH, 20.0);
        let first = save(s, &req).unwrap();
        assert!(!first.already);
        let written = h.fingerprint();
        let count = regis(s).operations.len();
        let again = save(s, &req).unwrap();
        assert!(again.already);
        assert_eq!(again.import_id, first.import_id);
        assert_eq!(again.report.summary, first.report.summary);
        assert_eq!(h.fingerprint(), written, "nothing written");
        assert_eq!(regis(s).operations.len(), count);
        // The same lines in another order: the same statement.
        let mut shuffled = req.clone();
        shuffled.operations.reverse();
        assert!(save(s, &shuffled).unwrap().already);
        // Once undone, importing it again is a new import.
        undo_import(s, "regis", id(&first)).unwrap();
        let third = save(s, &req).unwrap();
        assert!(!third.already);
        assert_ne!(third.import_id, first.import_id);
    }

    fn undo_restores_state(h: &dyn Harness) {
        let s = h.store();
        let req = rich(s);
        let before = state(s);
        let saved = save(s, &req).unwrap();
        assert!(saved.report.errors.is_empty() && saved.report.warnings.is_empty(), "{:?}", saved.report);
        assert_eq!(saved.report.dca.len(), 1);
        assert_ne!(state(s), before);
        let undone = undo_import(s, "regis", id(&saved)).unwrap();
        assert!(undone.undone_at.is_some());
        assert_eq!(state(s), before, "balances, shares, PRU, journal and occurrences as before");
        let data = regis(s);
        assert_eq!(data.imports.len(), 1, "the import stays, undone");
        assert_eq!(data.imports[0], undone);
        // Undoing again writes nothing.
        let written = h.fingerprint();
        assert_eq!(undo_import(s, "regis", id(&saved)).unwrap(), undone);
        assert_eq!(h.fingerprint(), written);
    }

    fn undo_refused_when_later_op_depends(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let saved = save(s, &request(vec![trade(ImportKind::Buy, d(11, 10), 5.0, 50.0, 0.0)])).unwrap();
        enter(s, vec![sell(d(11, 25), 15.0, 52.0, 0.0)]);
        let before = h.fingerprint();
        match undo_import(s, "regis", id(&saved)) {
            Err(StorageError::Conflict(m)) => assert_eq!(m, "Annulation impossible : parts n\u{e9}gatives le 25/11/2026"),
            other => panic!("refusal expected: {other:?}"),
        }
        assert_eq!(h.fingerprint(), before, "refused: nothing written");
        assert!(regis(s).imports[0].undone_at.is_none());
    }

    fn summary_lists_sections(h: &dyn Harness) {
        let s = h.store();
        let req = rich(s);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        let lines: Vec<&str> = r.summary.lines().collect();
        let squeezed: Vec<String> = lines.iter().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect();
        assert_eq!(
            squeezed,
            [
                "PEA \u{b7} novembre 2026",
                "\u{c0} ajouter",
                "15/11 Frais \u{2212}1,99 \u{20ac}",
                "20/11 Dividende Amundi MSCI World +12,40 \u{20ac}",
                "22/11 Vente 3 \u{d7} Amundi MSCI World +152,01 \u{20ac}",
                "28/11 Achat 5 \u{d7} Amundi MSCI World \u{2212}250,00 \u{20ac}",
                "\u{c0} corriger",
                "Achat 10 \u{d7} Amundi MSCI World date 08/11 \u{2192} 06/11, frais 0,00 \u{20ac} \u{2192} 0,99 \u{20ac}",
                "D\u{e9}j\u{e0} juste : 1 op\u{e9}ration",
                "\u{c9}ch\u{e9}ance DCA confirm\u{e9}e : Amundi MSCI World, novembre",
                "Esp\u{e8}ces au 30/11 : 678,83 \u{20ac} = relev\u{e9} \u{2713}",
                "Parts au 30/11 : 1 ligne = relev\u{e9} \u{2713}",
            ]
        );
        // Items indented under their section, amounts in one column.
        let adds = &lines[2..6];
        assert!(adds.iter().all(|l| l.starts_with("  ")));
        assert!(adds.iter().all(|l| l.chars().count() == adds[0].chars().count()), "{adds:?}");
        assert!(lines[7].starts_with("  Achat"));
    }

    fn edit_imported_fee_before_point_is_accepted(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![correction(d(11, 27), 1000.0)]);
        save(s, &request(vec![cash(ImportKind::Fee, d(11, 15), -1.99)])).unwrap();
        let fee_id = regis(s).imports[0].added[0].clone();
        update_operation(s, "regis", &fee_id, Replay { op: fee(d(11, 14), 2.5), expected_cash: None }, today()).unwrap();
        assert_eq!(balances(&regis(s), d(11, 1)), rows(&[("14/11", 497.5), ("27/11", 1000.0)]), "the point keeps its balance");
    }

    fn edit_imported_buy_fees_keeps_cash(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![correction(d(11, 27), 1000.0)]);
        save(s, &request(vec![trade(ImportKind::Buy, d(11, 15), 2.0, 40.0, 1.5)])).unwrap();
        let buy_id = regis(s).imports[0].added[0].clone();
        assert_eq!(entries_of(&regis(s), &buy_id), [418.5]);
        update_operation(s, "regis", &buy_id, Replay { op: buy(d(11, 15), 2.0, 40.0, 2.5), expected_cash: None }, today())
            .unwrap();
        let data = regis(s);
        assert_eq!(entries_of(&data, &buy_id), [417.5], "the settlement follows the new fees");
        assert_eq!(balances(&data, d(11, 1)).last(), Some(&("27/11".to_string(), 1000.0)));
        assert_eq!(data.positions[0].shares, 12.0);
    }

    fn undo_skips_operation_deleted_by_hand(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(11, 8), 100.0)]);
        let before = state(s);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 5), 100.0), cash(ImportKind::Fee, d(11, 15), -1.99)]);
        // The added fee deleted by hand: skipped, the rest undone exactly.
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Fix, Status::Add]);
        delete_operation(s, "regis", &regis(s).imports[0].added[0]).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(state(s), before);
        // The corrected deposit deleted by hand: not brought back.
        let again = save(s, &req).unwrap();
        delete_operation(s, "regis", &regis(s).imports[1].corrected[0].operation_id).unwrap();
        let undone = undo_import(s, "regis", id(&again)).unwrap();
        assert!(undone.undone_at.is_some());
        let data = regis(s);
        assert!(data.operations.is_empty(), "{:?}", data.operations);
        assert_eq!(balances(&data, d(11, 1)), rows(&[]));
    }

    fn undo_after_account_deleted_marks_undone(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let saved = save(s, &request(vec![cash(ImportKind::Fee, d(11, 15), -1.99)])).unwrap();
        assert!(ops::delete_account(s, "regis", "pea").unwrap());
        let undone = undo_import(s, "regis", id(&saved)).unwrap();
        assert!(undone.undone_at.is_some());
        assert_eq!(regis(s).imports[0], undone);
    }

    fn list_imports_most_recent_first(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let first = save(s, &request(vec![cash(ImportKind::Fee, d(11, 15), -1.99)])).unwrap();
        let second = save(s, &request(vec![cash(ImportKind::Fee, d(11, 16), -2.5)])).unwrap();
        undo_import(s, "regis", id(&first)).unwrap();
        let listed = list_imports(s, "regis").unwrap();
        let ids: Vec<&str> = listed.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, [id(&second), id(&first)]);
        assert!(listed[1].undone_at.is_some(), "undone ones listed too");
    }

    fn engine_refusal_is_reported(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let before = h.fingerprint();
        // Fees above the sale's proceeds: the planner lets it through, the engine refuses.
        let req = request(vec![cash(ImportKind::Fee, d(11, 5), -1.99), trade(ImportKind::Sell, d(11, 10), 1.0, 10.0, 20.0)]);
        let message = "Frais sup\u{e9}rieurs au produit de la vente";
        assert_eq!(check(s, &req).errors, vec![Issue { index: Some(1), message: message.into() }]);
        assert!(matches!(save(s, &req), Err(StorageError::Invalid(m)) if m == message));
        assert_eq!(h.fingerprint(), before, "refused: nothing written");
    }

    fn same_day_buy_goes_before_sale(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        // 10 held; the sale of 12 needs the 5 bought the same day, listed after it.
        let req = request(vec![
            trade(ImportKind::Sell, d(11, 10), 12.0, 50.0, 0.0),
            trade(ImportKind::Buy, d(11, 10), 5.0, 48.0, 0.0),
        ]);
        let saved = save(s, &req).unwrap();
        assert!(saved.report.errors.is_empty(), "{:?}", saved.report.errors);
        assert_eq!(regis(s).positions[0].shares, 3.0);
    }

    fn save_with_nothing_to_change_writes_nothing(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(11, 5), 200.0), fee(d(11, 15), 1.99)]);
        let before = h.fingerprint();
        let snapshot = state(s);
        let req = closing(
            request(vec![cash(ImportKind::Deposit, d(11, 5), 200.0), cash(ImportKind::Fee, d(11, 15), -1.99)]),
            698.01,
            10.0,
        );
        let checked = check(s, &req);
        assert_eq!(statuses(&checked), [Status::Correct, Status::Correct]);
        let done = "Rien \u{e0} enregistrer : tout est d\u{e9}j\u{e0} juste.";
        assert!(checked.summary.ends_with(&format!("\n{done}")), "{}", checked.summary);
        assert!(checked.all_right());
        let saved = save(s, &req).unwrap();
        assert_eq!((saved.import_id.as_deref(), saved.already), (None, false));
        assert!(saved.report.errors.is_empty(), "{:?}", saved.report.errors);
        assert!(saved.report.summary.ends_with(&format!("\n{done}")), "{}", saved.report.summary);
        assert_eq!(h.fingerprint(), before, "nothing written");
        assert_eq!(state(s), snapshot);
        assert!(list_imports(s, "regis").unwrap().is_empty(), "no record");
    }

    /// Typed: deposit of 1000 on 03/11, a point of 1500 on 27/11, then a buy
    /// the same day (after the point), a deposit of 100 on 29/11.
    fn after_same_day_point(s: &dyn Store) -> Vec<Operation> {
        setup(s);
        [deposit(d(11, 3), 1000.0), correction(d(11, 27), 1500.0), buy(d(11, 27), 10.0, 48.26, 0.0), deposit(d(11, 29), 100.0)]
            .into_iter()
            .flat_map(|op| enter(s, vec![op]))
            .collect()
    }

    /// The statement of `after_same_day_point`, the buy on `day` with 0,99 € of fees.
    fn same_day_statement(day: NaiveDate) -> ImportRequest {
        request(vec![
            cash(ImportKind::Deposit, d(11, 3), 1000.0),
            trade(ImportKind::Buy, day, 10.0, 48.26, 0.99),
            cash(ImportKind::Deposit, d(11, 29), 100.0),
        ])
    }

    const TYPED_AROUND_POINT: [(&str, f64); 4] = [("03/11", 1500.0), ("27/11", 1500.0), ("27/11", 1017.4), ("29/11", 1117.4)];

    fn fix_after_same_day_point_keeps_its_side(h: &dyn Harness) {
        let s = h.store();
        let typed = after_same_day_point(s);
        let before = state(s);
        assert_eq!(balances(&regis(s), d(11, 1)), rows(&TYPED_AROUND_POINT));
        let saved = save(s, &same_day_statement(d(11, 27))).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Fix, Status::Correct]);
        let data = regis(s);
        assert_eq!(
            balances(&data, d(11, 1)),
            rows(&[("03/11", 1500.0), ("27/11", 1500.0), ("27/11", 1016.41), ("29/11", 1116.41)]),
            "the buy stays after the point, the fees reach 29/11"
        );
        let place = EntryPlace { account_id: "pea".into(), date: d(11, 27), points: 1, rank: 0, prev_point: Some(typed[1].id.clone()), next_points: vec![] };
        assert_eq!(data.imports[0].corrected[0].operation_id, typed[2].id);
        assert_eq!(data.imports[0].corrected[0].places, Some(vec![place]));
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(balances(&regis(s), d(11, 1)), rows(&TYPED_AROUND_POINT));
        assert_eq!(state(s), before);
    }

    fn date_fix_undoes_back_after_the_point(h: &dyn Harness) {
        let s = h.store();
        after_same_day_point(s);
        let before = state(s);
        let saved = save(s, &same_day_statement(d(11, 25))).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Fix, Status::Correct]);
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("25/11", 1016.41), ("27/11", 1500.0), ("29/11", 1600.0)]),
            "on 25/11, before the point that now holds it"
        );
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(balances(&regis(s), d(11, 1)), rows(&TYPED_AROUND_POINT), "back after the point of 27/11");
        assert_eq!(state(s), before);
    }

    fn fix_keeps_its_rank_among_the_day(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![correction(d(11, 27), 1500.0)]);
        enter(s, vec![buy(d(11, 27), 10.0, 48.26, 0.0)]);
        enter(s, vec![deposit(d(11, 27), 100.0)]);
        let before = state(s);
        let req = request(vec![trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99), cash(ImportKind::Deposit, d(11, 27), 100.0)]);
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Fix, Status::Correct]);
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1500.0), ("27/11", 1016.41), ("27/11", 1116.41)]),
            "the buy keeps its rank, before the deposit"
        );
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(state(s), before);
    }

    fn hand_edit_of_corrected_op_keeps_its_side(h: &dyn Harness) {
        let s = h.store();
        let typed = after_same_day_point(s);
        save(s, &same_day_statement(d(11, 27))).unwrap();
        update_operation(s, "regis", &typed[2].id, Replay { op: buy(d(11, 27), 10.0, 48.26, 1.5), expected_cash: None }, today())
            .unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("27/11", 1500.0), ("27/11", 1015.9), ("29/11", 1115.9)])
        );
    }

    fn hand_edit_of_imported_op_refuses_negative_cash(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let typed = enter(s, vec![fee(d(11, 15), 1.99)]);
        let too_much = Replay { op: fee(d(11, 15), 10000.0), expected_cash: None };
        let refused = "Esp\u{e8}ces insuffisantes le 15/11/2026 : ajoute un versement";
        let r = update_operation(s, "regis", &typed[0].id, too_much.clone(), today());
        assert!(matches!(r, Err(StorageError::Conflict(ref m)) if m == refused), "{r:?}");
        delete_operation(s, "regis", &typed[0].id).unwrap();
        // Imported (dated before a point), the same refusal.
        enter(s, vec![correction(d(11, 27), 1000.0)]);
        save(s, &request(vec![cash(ImportKind::Fee, d(11, 15), -1.99)])).unwrap();
        let fee_id = regis(s).imports[0].added[0].clone();
        let written = h.fingerprint();
        let r = update_operation(s, "regis", &fee_id, too_much, today());
        assert!(matches!(r, Err(StorageError::Conflict(ref m)) if m == refused), "{r:?}");
        assert_eq!(h.fingerprint(), written, "refused: nothing written");
    }

    fn hand_delete_of_imported_op_refuses_negative_cash(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let saved = save(s, &request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0)])).unwrap();
        enter(s, vec![fee(d(11, 20), 1400.0)]);
        let deposit_id = regis(s).imports[0].added[0].clone();
        let written = h.fingerprint();
        let r = delete_operation(s, "regis", &deposit_id);
        let refused = "Annulation impossible : esp\u{e8}ces n\u{e9}gatives le 20/11/2026";
        assert!(matches!(r, Err(StorageError::Conflict(ref m)) if m == refused), "{r:?}");
        assert_eq!(h.fingerprint(), written, "refused: nothing written");
        // Undoing the import itself is not a hand edit: the import's rule.
        undo_import(s, "regis", id(&saved)).unwrap();
    }

    fn undo_after_a_later_import_keeps_the_side(h: &dyn Harness) {
        let s = h.store();
        after_same_day_point(s);
        let a = save(s, &same_day_statement(d(11, 27))).unwrap();
        // A later import adds a fee before the point of the same day.
        let mut b = request(vec![cash(ImportKind::Fee, d(11, 27), -1.0)]);
        b.source = "autre".into();
        save(s, &b).unwrap();
        undo_import(s, "regis", id(&a)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("27/11", 1499.0), ("27/11", 1500.0), ("27/11", 1017.4), ("29/11", 1117.4)]),
            "the buy back after the point"
        );
        let only_b = JsonHarness::new("only_b");
        after_same_day_point(only_b.store());
        save(only_b.store(), &b).unwrap();
        assert_eq!(shape(s), shape(only_b.store()), "exactly B alone");
    }

    /// Typed on 27/11: a point of 1500, a fee of 10, a buy, a point of 1200;
    /// a deposit of 100 on 29/11.
    fn between_two_points(s: &dyn Store) -> Vec<Operation> {
        setup(s);
        [
            correction(d(11, 27), 1500.0),
            fee(d(11, 27), 10.0),
            buy(d(11, 27), 10.0, 48.26, 0.0),
            correction(d(11, 27), 1200.0),
            deposit(d(11, 29), 100.0),
        ]
        .into_iter()
        .flat_map(|op| enter(s, vec![op]))
        .collect()
    }

    fn undo_after_hand_delete_between_two_points(h: &dyn Harness) {
        let s = h.store();
        let typed = between_two_points(s);
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1500.0), ("27/11", 1490.0), ("27/11", 1007.4), ("27/11", 1200.0), ("29/11", 1300.0)])
        );
        let req = request(vec![
            cash(ImportKind::Fee, d(11, 27), -10.0),
            trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99),
            cash(ImportKind::Deposit, d(11, 29), 100.0),
        ]);
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Fix, Status::Correct]);
        // The fee before the buy deleted by hand, then the import undone.
        delete_operation(s, "regis", &typed[1].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1500.0), ("27/11", 1017.4), ("27/11", 1200.0), ("29/11", 1300.0)]),
            "the buy back between the two points"
        );
        let reference = JsonHarness::new("fee_deleted");
        let r = between_two_points(reference.store());
        delete_operation(reference.store(), "regis", &r[1].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()), "as if only the fee had been deleted");
    }

    fn undo_after_hand_redating_keeps_the_side(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        let typed: Vec<Operation> = [
            deposit(d(11, 3), 1000.0),
            buy(d(11, 20), 5.0, 48.26, 0.0),
            correction(d(11, 27), 1500.0),
            buy(d(11, 27), 10.0, 48.26, 0.0),
            deposit(d(11, 29), 100.0),
        ]
        .into_iter()
        .flat_map(|op| enter(s, vec![op]))
        .collect();
        let before = state(s);
        let req = request(vec![
            cash(ImportKind::Deposit, d(11, 3), 1000.0),
            trade(ImportKind::Buy, d(11, 20), 5.0, 48.26, 0.99),
            trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99),
            cash(ImportKind::Deposit, d(11, 29), 100.0),
        ]);
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Fix, Status::Fix, Status::Correct]);
        // The first buy moved by hand to 27/11: it goes before the point.
        let moved = Replay { op: buy(d(11, 27), 5.0, 48.26, 0.99), expected_cash: None };
        update_operation(s, "regis", &typed[1].id, moved, today()).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("27/11", 1257.71), ("27/11", 1500.0), ("27/11", 1016.41), ("29/11", 1116.41)])
        );
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(state(s), before, "the second buy back after the point, the first back on 20/11");
    }

    fn undo_after_hand_delete_of_an_earlier_point(h: &dyn Harness) {
        let s = h.store();
        let typed = between_two_points(s);
        let req = request(vec![
            cash(ImportKind::Fee, d(11, 27), -10.0),
            trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99),
            cash(ImportKind::Deposit, d(11, 29), 100.0),
        ]);
        let saved = save(s, &req).unwrap();
        // The first point of the day deleted by hand, then the import undone.
        delete_operation(s, "regis", &typed[0].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 490.0), ("27/11", 7.4), ("27/11", 1200.0), ("29/11", 1300.0)]),
            "the buy back before the point that followed it"
        );
        let reference = JsonHarness::new("first_point_deleted");
        let r = between_two_points(reference.store());
        delete_operation(reference.store(), "regis", &r[0].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()), "as if only the point had been deleted");
    }

    /// Typed on 27/11: points of 1500 and 1200, a buy, a point of 1000; a
    /// deposit of 100 on 29/11.
    fn between_three_points(s: &dyn Store) -> Vec<Operation> {
        setup(s);
        [
            correction(d(11, 27), 1500.0),
            correction(d(11, 27), 1200.0),
            buy(d(11, 27), 10.0, 48.26, 0.0),
            correction(d(11, 27), 1000.0),
            deposit(d(11, 29), 100.0),
        ]
        .into_iter()
        .flat_map(|op| enter(s, vec![op]))
        .collect()
    }

    fn undo_after_hand_delete_of_the_first_of_three_points(h: &dyn Harness) {
        let s = h.store();
        let typed = between_three_points(s);
        let req = request(vec![trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99), cash(ImportKind::Deposit, d(11, 29), 100.0)]);
        let saved = save(s, &req).unwrap();
        delete_operation(s, "regis", &typed[0].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1200.0), ("27/11", 717.4), ("27/11", 1000.0), ("29/11", 1100.0)]),
            "the buy back before the last point"
        );
        let reference = JsonHarness::new("first_of_three_deleted");
        let r = between_three_points(reference.store());
        delete_operation(reference.store(), "regis", &r[0].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()));
    }

    fn undo_after_a_new_point_the_same_day(h: &dyn Harness) {
        let s = h.store();
        after_same_day_point(s);
        let saved = save(s, &same_day_statement(d(11, 27))).unwrap();
        // A point typed later the same day: it already holds the buy.
        enter(s, vec![correction(d(11, 27), 1300.0)]);
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("27/11", 1500.0), ("27/11", 1017.4), ("27/11", 1300.0), ("29/11", 1400.0)]),
            "the buy back between the two points"
        );
        let reference = JsonHarness::new("new_point");
        after_same_day_point(reference.store());
        enter(reference.store(), vec![correction(d(11, 27), 1300.0)]);
        assert_eq!(shape(s), shape(reference.store()));
    }

    /// Typed on 27/11: points of 1500 and 1200, then a buy; a deposit of 100 on 29/11.
    fn after_two_points(s: &dyn Store) -> Vec<Operation> {
        setup(s);
        [correction(d(11, 27), 1500.0), correction(d(11, 27), 1200.0), buy(d(11, 27), 10.0, 48.26, 0.0), deposit(d(11, 29), 100.0)]
            .into_iter()
            .flat_map(|op| enter(s, vec![op]))
            .collect()
    }

    fn undo_after_a_new_point_and_an_earlier_one_deleted(h: &dyn Harness) {
        let s = h.store();
        let typed = after_two_points(s);
        let req = request(vec![trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99), cash(ImportKind::Deposit, d(11, 29), 100.0)]);
        let saved = save(s, &req).unwrap();
        // A point typed later the same day, then the first one deleted.
        enter(s, vec![correction(d(11, 27), 1000.0)]);
        delete_operation(s, "regis", &typed[0].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1200.0), ("27/11", 717.4), ("27/11", 1000.0), ("29/11", 1100.0)]),
            "the buy back right after the point that preceded it"
        );
        let reference = JsonHarness::new("new_point_first_deleted");
        let r = after_two_points(reference.store());
        enter(reference.store(), vec![correction(d(11, 27), 1000.0)]);
        delete_operation(reference.store(), "regis", &r[0].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()));
    }

    /// Typed on `day`, one by one after `setup`.
    fn typed_on(s: &dyn Store, ops: Vec<Op>) -> Vec<Operation> {
        setup(s);
        ops.into_iter().flat_map(|op| enter(s, vec![op])).collect()
    }

    /// The statement of a day: its movements as typed, the buy with 0,99 € of fees.
    fn fixing_the_buy(movements: Vec<ImportOp>) -> ImportRequest {
        let mut ops = movements;
        ops.push(trade(ImportKind::Buy, d(11, 27), 10.0, 48.26, 0.99));
        request(ops)
    }

    fn undo_after_the_points_after_it_were_edited_and_deleted(h: &dyn Harness) {
        let s = h.store();
        let day = || {
            vec![
                correction(d(11, 27), 1500.0),
                buy(d(11, 27), 10.0, 48.26, 0.0),
                correction(d(11, 27), 1200.0),
                correction(d(11, 27), 1100.0),
                deposit(d(11, 29), 100.0),
            ]
        };
        // By hand: the first point edited (it moves to the evening), the second deleted.
        let by_hand = |s: &dyn Store, typed: &[Operation]| {
            let edit = Replay { op: correction(d(11, 27), 1510.0), expected_cash: None };
            update_operation(s, "regis", &typed[0].id, edit, today()).unwrap();
            delete_operation(s, "regis", &typed[2].id).unwrap();
        };
        let typed = typed_on(s, day());
        let saved = save(s, &fixing_the_buy(vec![cash(ImportKind::Deposit, d(11, 29), 100.0)])).unwrap();
        by_hand(s, &typed);
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 17.4), ("27/11", 1100.0), ("27/11", 1510.0), ("29/11", 1610.0)]),
            "the buy back before the point that followed it"
        );
        let reference = JsonHarness::new("points_edited_and_deleted");
        let r = typed_on(reference.store(), day());
        by_hand(reference.store(), &r);
        assert_eq!(shape(s), shape(reference.store()));
    }

    fn undo_after_the_next_point_moved_to_the_evening(h: &dyn Harness) {
        let s = h.store();
        let day = || {
            vec![
                buy(d(11, 27), 10.0, 48.26, 0.0),
                correction(d(11, 27), 1200.0),
                deposit(d(11, 27), 50.0),
                correction(d(11, 27), 1100.0),
            ]
        };
        let by_hand = |s: &dyn Store, typed: &[Operation]| {
            let edit = Replay { op: correction(d(11, 27), 1250.0), expected_cash: None };
            update_operation(s, "regis", &typed[1].id, edit, today()).unwrap();
        };
        let typed = typed_on(s, day());
        let saved = save(s, &fixing_the_buy(vec![cash(ImportKind::Deposit, d(11, 27), 50.0)])).unwrap();
        by_hand(s, &typed);
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 17.4), ("27/11", 67.4), ("27/11", 1100.0), ("27/11", 1250.0)]),
            "the buy back before the deposit that followed it"
        );
        let reference = JsonHarness::new("next_point_moved");
        let r = typed_on(reference.store(), day());
        by_hand(reference.store(), &r);
        assert_eq!(shape(s), shape(reference.store()));
    }

    fn undo_after_the_previous_point_deleted_keeps_the_order(h: &dyn Harness) {
        let s = h.store();
        let day = || {
            vec![
                deposit(d(11, 27), 20.0),
                correction(d(11, 27), 1500.0),
                fee(d(11, 27), 10.0),
                buy(d(11, 27), 10.0, 48.26, 0.0),
                correction(d(11, 27), 1200.0),
            ]
        };
        let typed = typed_on(s, day());
        let req = fixing_the_buy(vec![cash(ImportKind::Deposit, d(11, 27), 20.0), cash(ImportKind::Fee, d(11, 27), -10.0)]);
        let saved = save(s, &req).unwrap();
        delete_operation(s, "regis", &typed[1].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 520.0), ("27/11", 510.0), ("27/11", 27.4), ("27/11", 1200.0)]),
            "the buy back after the fee"
        );
        let reference = JsonHarness::new("previous_point_deleted");
        let r = typed_on(reference.store(), day());
        delete_operation(reference.store(), "regis", &r[1].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()));
    }

    fn undo_after_a_movement_after_it_deleted_stays_after_its_point(h: &dyn Harness) {
        let s = h.store();
        let day = || {
            vec![
                correction(d(11, 27), 1500.0),
                buy(d(11, 27), 10.0, 48.26, 0.0),
                deposit(d(11, 27), 50.0),
                correction(d(11, 27), 1200.0),
            ]
        };
        let typed = typed_on(s, day());
        let saved = save(s, &fixing_the_buy(vec![cash(ImportKind::Deposit, d(11, 27), 50.0)])).unwrap();
        // The movement between the buy and the next point deleted by hand.
        delete_operation(s, "regis", &typed[2].id).unwrap();
        undo_import(s, "regis", id(&saved)).unwrap();
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("27/11", 1500.0), ("27/11", 1017.4), ("27/11", 1200.0)]),
            "the buy back between the two points"
        );
        let reference = JsonHarness::new("movement_after_deleted");
        let r = typed_on(reference.store(), day());
        delete_operation(reference.store(), "regis", &r[2].id).unwrap();
        assert_eq!(shape(s), shape(reference.store()));
    }

    /// Known limit: a point edited by hand (Normal mode) moves to the evening,
    /// after the entries it held; with no point after the buy left, the buy
    /// follows it there. Needs Normal-mode edits to keep a point's place.
    #[test]
    #[ignore = "Normal-mode point edits re-insert the point at the evening"]
    fn undo_after_the_previous_point_edited_and_the_next_deleted() {
        let h = JsonHarness::new("previous_edited_next_deleted");
        let s = h.store();
        let day = || vec![correction(d(11, 27), 1500.0), buy(d(11, 27), 10.0, 48.26, 0.0), correction(d(11, 27), 1200.0)];
        let by_hand = |s: &dyn Store, typed: &[Operation]| {
            let edit = Replay { op: correction(d(11, 27), 1510.0), expected_cash: None };
            update_operation(s, "regis", &typed[0].id, edit, today()).unwrap();
            delete_operation(s, "regis", &typed[2].id).unwrap();
        };
        let typed = typed_on(s, day());
        let saved = save(s, &fixing_the_buy(vec![])).unwrap();
        by_hand(s, &typed);
        undo_import(s, "regis", id(&saved)).unwrap();
        let reference = JsonHarness::new("previous_edited_next_deleted_ref");
        let r = typed_on(reference.store(), day());
        by_hand(reference.store(), &r);
        assert_eq!(shape(s), shape(reference.store()));
    }

    fn undo_refused_while_a_later_import_fixed_the_same_op(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(11, 3), 1000.0), buy(d(11, 8), 10.0, 48.26, 0.0)]);
        let before = state(s);
        let fees = |f: f64, source: &str| {
            let mut r = request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 8), 10.0, 48.26, f)]);
            r.source = source.into();
            r
        };
        let a = save(s, &fees(0.99, "Relev\u{e9} A")).unwrap();
        let b = save(s, &fees(1.5, "Relev\u{e9} B")).unwrap();
        assert_eq!(statuses(&b.report), [Status::Correct, Status::Fix]);
        let written = h.fingerprint();
        let later = regis(s).imports[1].clone();
        let day = later.created_at.with_timezone(&chrono::Local).format("%d/%m/%Y");
        match undo_import(s, "regis", id(&a)) {
            Err(StorageError::Conflict(m)) => assert_eq!(m, format!("Annuler d'abord l'import du {day} (Relev\u{e9} B).")),
            other => panic!("refusal expected: {other:?}"),
        }
        assert_eq!(h.fingerprint(), written, "refused: nothing written");
        undo_import(s, "regis", id(&b)).unwrap();
        undo_import(s, "regis", id(&a)).unwrap();
        assert_eq!(state(s), before, "newest first: exactly as typed");
    }

    fn undo_gives_back_a_buy_without_cash(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(11, 3), 1000.0)]);
        enter(s, vec![correction(d(11, 27), 1500.0)]);
        // Typed after the point: the point holds its cost, no cash entry.
        let typed = enter(s, vec![buy(d(11, 8), 10.0, 48.26, 0.0)]);
        assert!(entries_of(&regis(s), &typed[0].id).is_empty());
        let before = state(s);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 8), 10.0, 48.26, 0.99)]);
        let saved = save(s, &req).unwrap();
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Fix]);
        assert_eq!(
            balances(&regis(s), d(11, 1)),
            rows(&[("03/11", 1500.0), ("08/11", 1016.41), ("27/11", 1500.0)]),
            "the fix settles the buy, the point unchanged"
        );
        assert_eq!(regis(s).imports[0].corrected[0].places, Some(vec![]));
        undo_import(s, "regis", id(&saved)).unwrap();
        assert!(entries_of(&regis(s), &typed[0].id).is_empty(), "no cash entry again");
        assert_eq!(state(s), before);
    }

    fn releve(date: NaiveDate, balance: f64, contribution: f64, lines: &[(&str, f64)]) -> Op {
        Op::Releve {
            account_id: "pea".into(), date, balance, contribution, deductible: false,
            positions: lines
                .iter()
                .map(|(id, n)| ReleveLine { position_id: (*id).into(), shares: *n, avg_cost: None, price: None })
                .collect(),
        }
    }

    fn cw8(s: &dyn Store) -> Position {
        regis(s).positions.into_iter().find(|p| p.id == "cw8").unwrap()
    }

    fn total_deposits(s: &dyn Store) -> f64 {
        regis(s).accounts[0].total_deposits.unwrap()
    }

    /// The summary, each line with its runs of spaces squeezed.
    fn squeezed(summary: &str) -> Vec<String> {
        summary.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect()
    }

    /// Typed: a deposit of 1 000 on 03/11, then a point on 27/11 recounting
    /// CW8 at `shares` (a buy or sale of November never typed).
    fn recounted(s: &dyn Store, balance: f64, shares: f64) {
        setup(s);
        enter(s, vec![deposit(d(11, 3), 1000.0)]);
        enter(s, vec![releve(d(11, 27), balance, 0.0, &[("cw8", shares)])]);
    }

    fn buy_before_a_recount_is_counted_by_the_point(h: &dyn Harness) {
        let s = h.store();
        recounted(s, 1250.0, 15.0);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 20), 5.0, 50.0, 0.0)]);
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(statuses(&r), [Status::Correct, Status::Counted]);
        let reason = "d\u{e9}j\u{e0} compt\u{e9} par le point du 27/11/2026";
        assert_eq!(r.verdicts[1].reason.as_deref(), Some(reason));
        assert!(r.verdicts[1].op.is_none());
        let lines = squeezed(&r.summary);
        assert!(!lines.iter().any(|l| l == "\u{c0} ajouter"), "{}", r.summary);
        let row = format!("20/11 Achat 5 \u{d7} {LINE} \u{2212}250,00 \u{20ac} {reason}");
        assert!(lines.windows(2).any(|w| w[0] == "Non import\u{e9}e : 1 op\u{e9}ration" && w[1] == row), "{}", r.summary);
        let before = h.fingerprint();
        let saved = save(s, &req).unwrap();
        assert_eq!(saved.import_id, None, "nothing to write");
        assert_eq!(h.fingerprint(), before, "nothing written");
        let p = cw8(s);
        assert_eq!((p.shares_at(d(11, 20)), p.shares_at(d(11, 27)), p.shares_at(d(11, 30)), p.shares), (Some(10.0), Some(15.0), Some(15.0), 15.0));
        assert_eq!(p.avg_cost, 400.0, "the PRU keeps the point's");
        // A buy after the point: added.
        let after = save(s, &request(vec![trade(ImportKind::Buy, d(11, 28), 2.0, 50.0, 0.0)])).unwrap();
        assert_eq!(statuses(&after.report), [Status::Add]);
        let p = cw8(s);
        assert_eq!((p.shares_at(d(11, 27)), p.shares_at(d(11, 28)), p.shares), (Some(15.0), Some(17.0), 17.0));
    }

    fn sale_before_a_recount_is_counted_by_the_point(h: &dyn Harness) {
        let s = h.store();
        recounted(s, 1650.0, 7.0);
        let req = request(vec![
            cash(ImportKind::Deposit, d(11, 3), 1000.0),
            trade(ImportKind::Sell, d(11, 20), 3.0, 50.0, 0.0),
            cash(ImportKind::Fee, d(11, 29), -1.99),
        ]);
        let saved = save(s, &req).unwrap();
        assert!(saved.report.errors.is_empty(), "{:?}", saved.report.errors);
        assert_eq!(statuses(&saved.report), [Status::Correct, Status::Counted, Status::Add]);
        let lines = squeezed(&saved.report.summary);
        let row = format!("20/11 Vente 3 \u{d7} {LINE} +150,00 \u{20ac} d\u{e9}j\u{e0} compt\u{e9} par le point du 27/11/2026");
        assert!(lines.contains(&row), "{}", saved.report.summary);
        let data = regis(s);
        assert_eq!(data.imports[0].added.len(), 1, "only the fee");
        assert_eq!(balances(&data, d(11, 1)), rows(&[("03/11", 1500.0), ("27/11", 1650.0), ("29/11", 1648.01)]));
        let p = cw8(s);
        assert_eq!((p.shares_at(d(11, 20)), p.shares_at(d(11, 27)), p.shares), (Some(10.0), Some(7.0), 7.0));
        assert_eq!(p.avg_cost, 400.0);
    }

    fn buy_before_a_line_fix_is_refused(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![deposit(d(11, 3), 1000.0)]);
        // A line fix applies today (01/12): shares, no cash.
        enter(s, vec![Op::PositionFix { position_id: "cw8".into(), shares: 15.0, avg_cost: 400.0, asset_class: None }]);
        let before = h.fingerprint();
        let message = "Achat 5 \u{d7} Amundi MSCI World du 20/11/2026 : parts corrig\u{e9}es le 01/12/2026 apr\u{e8}s cet achat. \
                       Supprime la correction, puis relance.";
        let bare = request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 20), 5.0, 50.0, 0.0)]);
        for req in [bare.clone(), closing(bare, 1250.0, 15.0)] {
            let r = check(s, &req);
            assert_eq!(r.errors, vec![Issue { index: Some(1), message: message.into() }]);
            assert!(matches!(save(s, &req), Err(StorageError::Invalid(ref m)) if m == message));
            assert_eq!(h.fingerprint(), before, "refused: nothing written");
        }
        let r = check(s, &request(vec![trade(ImportKind::Sell, d(11, 20), 3.0, 50.0, 0.0)]));
        let sale = "Vente 3 \u{d7} Amundi MSCI World du 20/11/2026 : parts corrig\u{e9}es le 01/12/2026 apr\u{e8}s cette vente. \
                    Supprime la correction, puis relance.";
        assert_eq!(r.errors, vec![Issue { index: Some(0), message: sale.into() }]);
    }

    fn left_out_buy_held_by_a_point_after_the_period_reconciles(h: &dyn Harness) {
        let s = h.store();
        recounted(s, 1250.0, 15.0);
        let mut req = closing(
            request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 20), 5.0, 50.0, 0.0)]),
            1250.0,
            15.0,
        );
        req.period_to = d(11, 25);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Correct, Status::Counted]);
        assert!(r.summary.contains("\nEsp\u{e8}ces au 25/11 : 1 250,00 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        assert!(r.summary.contains("\nParts au 25/11 : 1 ligne = relev\u{e9} \u{2713}"), "{}", r.summary);
        let before = h.fingerprint();
        let saved = save(s, &req).unwrap();
        assert_eq!(saved.import_id, None, "nothing written for that line");
        assert_eq!(h.fingerprint(), before);
        assert_eq!(cw8(s).shares, 15.0);
    }

    fn left_out_deposit_held_by_a_point_after_the_period_reconciles(h: &dyn Harness) {
        let s = h.store();
        paid_in_point(s, true);
        let mut req = closing(request(vec![cash(ImportKind::Deposit, d(11, 5), 600.0)]), 1100.0, 10.0);
        req.period_to = d(11, 20);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Counted]);
        assert!(r.summary.contains("\nEsp\u{e8}ces au 20/11 : 1 100,00 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        let before = h.fingerprint();
        assert_eq!(save(s, &req).unwrap().import_id, None);
        assert_eq!(h.fingerprint(), before);
    }

    fn left_out_buy_held_by_a_point_inside_the_period_adds_nothing(h: &dyn Harness) {
        let s = h.store();
        recounted(s, 1250.0, 15.0);
        let req = closing(
            request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 20), 5.0, 50.0, 0.0)]),
            1250.0,
            15.0,
        );
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert!(r.summary.contains("\nEsp\u{e8}ces au 30/11 : 1 250,00 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        assert!(r.summary.contains("\nParts au 30/11 : 1 ligne = relev\u{e9} \u{2713}"), "{}", r.summary);
    }

    fn left_out_buy_after_a_cash_point_in_the_period_moves_only_shares(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        // The cash after the buy typed on 22/11; the line recounted on 27/11.
        enter(s, vec![deposit(d(11, 3), 1000.0)]);
        enter(s, vec![correction(d(11, 22), 1250.0)]);
        enter(s, vec![releve(d(11, 27), 1250.0, 0.0, &[("cw8", 15.0)])]);
        let mut req = closing(
            request(vec![cash(ImportKind::Deposit, d(11, 3), 1000.0), trade(ImportKind::Buy, d(11, 20), 5.0, 50.0, 0.0)]),
            1250.0,
            15.0,
        );
        req.period_to = d(11, 25);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert!(r.summary.contains("\nEsp\u{e8}ces au 25/11 : 1 250,00 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        assert!(r.summary.contains("\nParts au 25/11 : 1 ligne = relev\u{e9} \u{2713}"), "{}", r.summary);
    }

    fn deposit_after_a_point_is_not_its_contribution(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        enter(s, vec![releve(d(11, 10), 1500.0, 1000.0, &[])]);
        let mut req = closing(request(vec![cash(ImportKind::Deposit, d(11, 20), 1000.0)]), 2500.0, 10.0);
        req.period_from = d(11, 11);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Add]);
        assert!(r.summary.contains("\nEsp\u{e8}ces au 30/11 : 2 500,00 \u{20ac} = relev\u{e9} \u{2713}"), "{}", r.summary);
        save(s, &req).unwrap();
        assert_eq!(regis(s).imports[0].added.len(), 1);
        assert_eq!(total_deposits(s), 2500.0);
    }

    fn monthly_same_amount_deposits_across_two_statements(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        // A point on 30/09, then one on 25/10 with October's 500 paid in.
        enter(s, vec![correction(d(9, 30), 500.0)]);
        enter(s, vec![releve(d(10, 25), 1000.0, 500.0, &[])]);
        let month = |from: NaiveDate, to: NaiveDate, day: NaiveDate, end: f64| {
            let mut req = closing(request(vec![cash(ImportKind::Deposit, day, 500.0)]), end, 10.0);
            (req.period_from, req.period_to) = (from, to);
            req
        };
        let october = month(d(10, 1), d(10, 31), d(10, 12), 1000.0);
        let r = check(s, &october);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Correct], "in the point of 25/10");
        assert_eq!(save(s, &october).unwrap().import_id, None);
        // November's deposit, 11 days after the point: not the point's.
        let november = month(d(11, 1), d(11, 30), d(11, 5), 1500.0);
        let r = check(s, &november);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Add]);
        save(s, &november).unwrap();
        assert_eq!(total_deposits(s), 1500.0);
    }

    fn deposits_beside_the_one_matching_a_points_contribution_are_not_added(h: &dyn Harness) {
        // 1 000 on 20/11 matches the contribution slot (7 days); on 05/11 it is too far (22 days).
        for day in [d(11, 20), d(11, 5)] {
            let whole = JsonHarness::new("beside_whole");
            let s = whole.store();
            paid_in_point(s, true);
            let req = request(vec![cash(ImportKind::Deposit, day, 1000.0), cash(ImportKind::Deposit, d(11, 12), 200.0)]);
            let r = check(s, &req);
            assert_eq!(statuses(&r), [Status::Counted, Status::Counted], "{day}");
            let warning = "point du 27/11/2026 : vers\u{e9} 1 000,00 \u{20ac} \u{2260} relev\u{e9} 1 200,00 \u{20ac}";
            assert!(r.warnings.contains(&issue(warning)), "{day}: {:?}", r.warnings);
            let before = whole.fingerprint();
            assert_eq!(save(s, &req).unwrap().import_id, None);
            assert_eq!(whole.fingerprint(), before);
            assert_eq!(total_deposits(s), 1500.0, "versé unchanged");
        }
        // The same lines, the point's window straddling the period: covered, no warning.
        let s = h.store();
        paid_in_point(s, false);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 20), 1000.0), cash(ImportKind::Deposit, d(11, 12), 200.0)]);
        let r = check(s, &req);
        assert_eq!(statuses(&r), [Status::Counted, Status::Counted]);
        assert!(r.verdicts.iter().all(|v| v.reason.as_deref() == Some("compris dans le point du 27/11/2026")), "{:?}", r.verdicts);
        assert!(!r.warnings.iter().any(|w| w.message.contains("point du")), "{:?}", r.warnings);
        let before = h.fingerprint();
        assert_eq!(save(s, &req).unwrap().import_id, None);
        assert_eq!(h.fingerprint(), before);
        assert_eq!(total_deposits(s), 1500.0);
    }

    /// A point on 27/11 at 1 500, with 1 000 paid in since the one before:
    /// 31/10 (`inside`: its window lies in November), else 31/01.
    fn paid_in_point(s: &dyn Store, inside: bool) -> String {
        setup(s);
        if inside {
            enter(s, vec![correction(d(10, 31), 500.0)]);
        }
        let point = enter(s, vec![releve(d(11, 27), 1500.0, 1000.0, &[])]);
        assert_eq!(total_deposits(s), 1500.0);
        point[0].id.clone()
    }

    fn deposits_making_up_a_points_contribution_are_already_right(h: &dyn Harness) {
        let s = h.store();
        let point = paid_in_point(s, true);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 5), 600.0), cash(ImportKind::Deposit, d(11, 12), 400.0)]);
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(statuses(&r), [Status::Correct, Status::Correct]);
        assert!(r.verdicts.iter().all(|v| v.operation_id.as_deref() == Some(point.as_str())), "{:?}", r.verdicts);
        assert!(r.summary.contains("\nD\u{e9}j\u{e0} juste : 2 op\u{e9}rations"), "{}", r.summary);
        assert!(!r.summary.contains("\u{c0} ajouter"), "{}", r.summary);
        let before = h.fingerprint();
        let saved = save(s, &req).unwrap();
        assert_eq!(saved.import_id, None, "nothing to write");
        assert_eq!(h.fingerprint(), before, "nothing written");
        assert_eq!(total_deposits(s), 1500.0, "versé unchanged");
    }

    fn deposits_in_a_point_the_statement_shows_in_part_are_covered(h: &dyn Harness) {
        let s = h.store();
        // The point's window starts on 01/02: November shows only part of it.
        paid_in_point(s, false);
        let req = request(vec![cash(ImportKind::Deposit, d(11, 5), 600.0), cash(ImportKind::Deposit, d(11, 12), 300.0)]);
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(statuses(&r), [Status::Counted, Status::Counted]);
        let reason = "compris dans le point du 27/11/2026";
        assert!(r.verdicts.iter().all(|v| v.reason.as_deref() == Some(reason) && v.op.is_none()), "{:?}", r.verdicts);
        assert!(!r.warnings.iter().any(|w| w.message.contains("point du")), "no warning: {:?}", r.warnings);
        let lines = squeezed(&r.summary);
        assert!(lines.contains(&"Non import\u{e9}es : 2 op\u{e9}rations".to_string()), "{}", r.summary);
        assert!(lines.contains(&format!("12/11 Versement +300,00 \u{20ac} {reason}")), "{}", r.summary);
        assert!(r.summary.ends_with("\nRien \u{e0} enregistrer."), "{}", r.summary);
        let before = h.fingerprint();
        assert_eq!(save(s, &req).unwrap().import_id, None, "nothing to write");
        assert_eq!(h.fingerprint(), before, "nothing written");
        assert_eq!(total_deposits(s), 1500.0);
        // A window that ends after the period: covered too.
        let h2 = JsonHarness::new("covered_end");
        paid_in_point(h2.store(), true);
        let mut early = request(vec![cash(ImportKind::Deposit, d(11, 5), 600.0)]);
        early.period_to = d(11, 20);
        let r = check(h2.store(), &early);
        assert_eq!(statuses(&r), [Status::Counted]);
        assert_eq!(r.verdicts[0].reason.as_deref(), Some(reason));
        assert!(!r.warnings.iter().any(|w| w.message.contains("point du")), "{:?}", r.warnings);
    }

    fn nothing_to_save_with_lines_left_out_ends_neutral(h: &dyn Harness) {
        let s = h.store();
        setup(s);
        edit(s, |data| data.entries.push(typed_balance("e1", d(11, 3), 650.0)));
        let req = closing(request(vec![cash(ImportKind::Deposit, d(11, 1), 100.0)]), 650.0, 10.0);
        let r = check(s, &req);
        assert!(r.errors.is_empty() && r.warnings.is_empty(), "{:?}", r);
        assert_eq!(statuses(&r), [Status::Before]);
        assert!(r.summary.ends_with("\nRien \u{e0} enregistrer."), "{}", r.summary);
        assert!(!r.summary.contains("tout est d\u{e9}j\u{e0} juste"), "{}", r.summary);
        assert!(!r.all_right());
    }

    fn deposits_not_making_up_a_points_contribution_are_not_imported(h: &dyn Harness) {
        let s = h.store();
        paid_in_point(s, true);
        let req = request(vec![
            cash(ImportKind::Deposit, d(11, 5), 600.0),
            cash(ImportKind::Deposit, d(11, 12), 300.0),
            cash(ImportKind::Deposit, d(11, 29), 50.0),
        ]);
        let r = check(s, &req);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(statuses(&r), [Status::Counted, Status::Counted, Status::Add]);
        let reason = "dans le point du 27/11/2026 (vers\u{e9} 1 000,00 \u{20ac} \u{2260} relev\u{e9} 900,00 \u{20ac})";
        assert!(r.verdicts[..2].iter().all(|v| v.reason.as_deref() == Some(reason) && v.op.is_none()), "{:?}", r.verdicts);
        let warning = "point du 27/11/2026 : vers\u{e9} 1 000,00 \u{20ac} \u{2260} relev\u{e9} 900,00 \u{20ac}";
        assert!(r.warnings.contains(&issue(warning)), "{:?}", r.warnings);
        let lines = squeezed(&r.summary);
        assert!(lines.contains(&format!("05/11 Versement +600,00 \u{20ac} {reason}")), "{}", r.summary);
        assert!(lines.contains(&"Non import\u{e9}es : 2 op\u{e9}rations".to_string()), "{}", r.summary);
        assert!(lines.contains(&format!("{warning}")), "{}", r.summary);
        let saved = save(s, &req).unwrap();
        assert_eq!(regis(s).imports[0].added.len(), 1, "only the deposit after the point");
        assert_eq!(saved.report.verdicts, r.verdicts);
        assert_eq!(total_deposits(s), 1550.0);
    }

    /// A record from before `places` reads (`None`: the placement rule);
    /// "no cash entry" (`Some([])`) is not lost on the way back.
    #[test]
    fn correction_places_round_trip() {
        let legacy: Corrected =
            serde_json::from_value(serde_json::json!({ "operation_id": "op", "before": fee(d(11, 15), 1.99) })).unwrap();
        assert_eq!(legacy.places, None);
        let back = serde_json::to_value(&legacy).unwrap();
        assert!(back.get("places").is_none(), "{back}");
        let no_cash = Corrected { places: Some(vec![]), ..legacy };
        let back = serde_json::to_value(&no_cash).unwrap();
        assert_eq!(back["places"], serde_json::json!([]));
        assert_eq!(serde_json::from_value::<Corrected>(back).unwrap(), no_cash);
        // A place from an earlier build: only its day.
        let place: EntryPlace = serde_json::from_value(serde_json::json!({ "account_id": "pea", "date": "2026-11-27" })).unwrap();
        let bare = EntryPlace { account_id: "pea".into(), date: d(11, 27), points: 0, rank: 0, prev_point: None, next_points: vec![] };
        assert_eq!(place, bare);
        assert_eq!(serde_json::to_value(&place).unwrap(), serde_json::json!({ "account_id": "pea", "date": "2026-11-27", "points": 0, "rank": 0 }));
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
        check_writes_nothing,
        save_applies_adds_and_fixes_keeping_points,
        save_refuses_with_blocking_error,
        reconciliation_without_point_blocks,
        reconciliation_with_point_warns,
        opening_gap_warns_and_period_change_decides,
        closing_cash_right_with_a_different_opening_is_a_tick,
        before_line_is_named_by_the_resolved_line,
        new_line_without_ticker_carries_the_marker,
        before_lines_are_listed_not_applied,
        import_confirms_matching_dca_occurrence,
        save_twice_is_idempotent,
        undo_restores_state,
        undo_refused_when_later_op_depends,
        summary_lists_sections,
        edit_imported_fee_before_point_is_accepted,
        edit_imported_buy_fees_keeps_cash,
        undo_skips_operation_deleted_by_hand,
        undo_after_account_deleted_marks_undone,
        list_imports_most_recent_first,
        engine_refusal_is_reported,
        same_day_buy_goes_before_sale,
        save_with_nothing_to_change_writes_nothing,
        fix_after_same_day_point_keeps_its_side,
        date_fix_undoes_back_after_the_point,
        fix_keeps_its_rank_among_the_day,
        hand_edit_of_corrected_op_keeps_its_side,
        hand_edit_of_imported_op_refuses_negative_cash,
        hand_delete_of_imported_op_refuses_negative_cash,
        undo_after_a_later_import_keeps_the_side,
        undo_after_hand_delete_between_two_points,
        undo_gives_back_a_buy_without_cash,
        undo_after_hand_redating_keeps_the_side,
        undo_after_hand_delete_of_an_earlier_point,
        undo_after_hand_delete_of_the_first_of_three_points,
        undo_after_a_new_point_the_same_day,
        undo_after_a_new_point_and_an_earlier_one_deleted,
        undo_refused_while_a_later_import_fixed_the_same_op,
        undo_after_the_points_after_it_were_edited_and_deleted,
        undo_after_the_next_point_moved_to_the_evening,
        undo_after_the_previous_point_deleted_keeps_the_order,
        undo_after_a_movement_after_it_deleted_stays_after_its_point,
        buy_before_a_recount_is_counted_by_the_point,
        sale_before_a_recount_is_counted_by_the_point,
        buy_before_a_line_fix_is_refused,
        left_out_buy_held_by_a_point_after_the_period_reconciles,
        left_out_deposit_held_by_a_point_after_the_period_reconciles,
        left_out_buy_held_by_a_point_inside_the_period_adds_nothing,
        left_out_buy_after_a_cash_point_in_the_period_moves_only_shares,
        deposits_beside_the_one_matching_a_points_contribution_are_not_added,
        deposit_after_a_point_is_not_its_contribution,
        monthly_same_amount_deposits_across_two_statements,
        deposits_making_up_a_points_contribution_are_already_right,
        deposits_not_making_up_a_points_contribution_are_not_imported,
        deposits_in_a_point_the_statement_shows_in_part_are_covered,
        nothing_to_save_with_lines_left_out_ends_neutral,
    );
}
