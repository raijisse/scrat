//! Bank statement imports (format 14): what an import wrote, kept so it can
//! be listed and undone exactly, and the pure planner that compares a
//! statement with what is already entered.

use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use super::model::AppData;
use super::operations::{NewLine, Op};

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
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Verdict {
    /// Index of the statement line in `ImportRequest.operations`.
    pub index: usize,
    pub status: Status,
    /// The entered operation matched (Correct / Fix).
    pub operation_id: Option<String>,
    pub changes: Vec<String>,
    /// Fix: the corrected operation. Add: the new one. Else None.
    pub op: Option<Op>,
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
}

/// Primary slots first (they win ties), then embedded ones.
fn slots_of(data: &AppData, existing: &[Existing]) -> Vec<Slot> {
    let mut primary = Vec::new();
    let mut embedded = Vec::new();
    for (k, e) in existing.iter().enumerate() {
        let cash = |kind, amount: f64, emb: bool| Slot {
            owner: k, embedded: emb, kind, date: e.date, position: None, ticker: None, shares: None, amount,
        };
        match &e.op {
            Op::Deposit { amount, .. } => primary.push(cash(ImportKind::Deposit, amount.abs(), false)),
            Op::Withdrawal { amount, .. } => primary.push(cash(ImportKind::Withdrawal, amount.abs(), false)),
            Op::Fee { amount, .. } => primary.push(cash(ImportKind::Fee, amount.abs(), false)),
            Op::Releve { contribution, .. } => embedded.push(cash(ImportKind::Deposit, contribution.abs(), true)),
            Op::Dividend { amount, reinvest, .. } => {
                primary.push(cash(ImportKind::Dividend, amount.abs(), false));
                if let Some(r) = reinvest {
                    let ticker = data.positions.iter().find(|p| p.id == r.position_id).map(|p| p.ticker.clone());
                    embedded.push(Slot {
                        owner: k, embedded: true, kind: ImportKind::Buy, date: e.date,
                        position: Some(r.position_id.clone()), ticker,
                        shares: (r.price > 0.0).then(|| amount.abs() / r.price), amount: amount.abs(),
                    });
                }
            }
            _ => {}
        }
        match &e.op {
            Op::Buy { shares, deposit, .. } => {
                primary.push(Slot {
                    owner: k, embedded: false, kind: ImportKind::Buy, date: e.date,
                    position: e.position.clone(), ticker: e.ticker.clone(), shares: Some(*shares), amount: 0.0,
                });
                if *deposit > 0.0 {
                    embedded.push(cash(ImportKind::Deposit, *deposit, true));
                }
            }
            Op::Sell { shares, .. } => primary.push(Slot {
                owner: k, embedded: false, kind: ImportKind::Sell, date: e.date,
                position: e.position.clone(), ticker: e.ticker.clone(), shares: Some(*shares), amount: 0.0,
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

/// Compare a statement with what is entered: line by line, what is right,
/// what to correct, what to add; plus the blocking checks. Pure.
/// `isins`: position id → ISIN, resolved by the caller (network).
#[allow(dead_code)] // wired by the import commands (Task 5)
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

    // Entries typed by hand before operations existed: cut-off date D.
    let cutoff = data
        .entries
        .iter()
        .filter(|e| e.account_id == req.account && e.operation_id.is_none())
        .map(|e| e.date)
        .max();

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
                            "Ligne inconnue dans le compte : donner le ticker pour la créer, ou position_id.".into(),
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
    let slots = slots_of(data, &existing);
    let lo = req.period_from - chrono::Duration::days(WINDOW_DAYS);
    let hi = req.period_to + chrono::Duration::days(WINDOW_DAYS);
    let mut used = vec![false; slots.len()];
    let mut verdicts: Vec<Verdict> = Vec::new();
    // Entered operation matched per statement line (for the oversell check).
    let mut matched_of: HashMap<usize, usize> = HashMap::new();

    for l in &lines {
        if l.before {
            verdicts.push(Verdict { index: l.i, status: Status::Before, operation_id: None, changes: vec![], op: None });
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
                        changes: vec![], op: None,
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
            }),
        }
    }

    // 4. Oversell check (after matching: what the statement itself adds or
    // sells on the line, and the sale being corrected, count).
    for l in lines.iter().filter(|l| l.src.kind == ImportKind::Sell && !l.before) {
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
        Verdict { index: l.i, status: Status::Correct, operation_id: Some(e.id.clone()), changes, op: None }
    } else {
        Verdict { index: l.i, status: Status::Fix, operation_id: Some(e.id.clone()), changes, op: Some(fixed) }
    }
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
