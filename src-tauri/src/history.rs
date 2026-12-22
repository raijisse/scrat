//! Daily net-worth history + period-sensitive perf.
//!
//! Pure functions in the same family as compute_projection / compute_maturities:
//! computed inside get_all_data, consumed identically by Tauri and the web server.

use crate::price_history::PriceHistory;
use crate::storage::{Account, AppData, Position};
use chrono::{Datelike, Months, NaiveDate};
use serde::Serialize;
use std::collections::HashMap;

/// Piecewise-linear series over dated points: clamped flat outside the
/// observed range, linear between points, same-date duplicates keep the last.
pub(crate) struct DatedSeries {
    points: Vec<(NaiveDate, f64)>,
}

impl DatedSeries {
    pub(crate) fn from_points(mut points: Vec<(NaiveDate, f64)>) -> Self {
        points.sort_by_key(|(d, _)| *d);
        points.dedup_by(|removed, kept| {
            if kept.0 == removed.0 {
                kept.1 = removed.1; // duplicate dates: the later (removed) value wins
                true
            } else {
                false
            }
        });
        DatedSeries { points }
    }

    pub(crate) fn value_at(&self, date: NaiveDate) -> Option<f64> {
        let pts = &self.points;
        if pts.is_empty() {
            return None;
        }
        if date <= pts[0].0 {
            return Some(pts[0].1);
        }
        if date >= pts[pts.len() - 1].0 {
            return Some(pts[pts.len() - 1].1);
        }
        let idx = pts.partition_point(|(d, _)| *d <= date);
        let (d1, v1) = pts[idx - 1];
        let (d2, v2) = pts[idx];
        let span = (d2 - d1).num_days() as f64;
        let pos = (date - d1).num_days() as f64;
        Some(v1 + (v2 - v1) * (pos / span))
    }

    /// Step-hold lookup: the last known value at or before `date` (piecewise
    /// constant), clamped to the first/last point outside the range. Unlike
    /// `value_at`, it never interpolates — correct for quantities that change in
    /// discrete steps on observation dates (cash balances), where interpolating
    /// fabricates intermediate values that never existed (e.g. smearing a stock
    /// purchase's cash drop backwards onto the preceding day).
    pub(crate) fn value_at_hold(&self, date: NaiveDate) -> Option<f64> {
        let pts = &self.points;
        if pts.is_empty() {
            return None;
        }
        if date <= pts[0].0 {
            return Some(pts[0].1);
        }
        let idx = pts.partition_point(|(d, _)| *d <= date);
        Some(pts[idx - 1].1)
    }
}

/// Cash series for one account: initial_balance anchored at the global series
/// start, then the account's dated Entry balances.
/// INVARIANT: for accounts holding positions, Entry.balance is the CASH part
/// only — the position market value is added separately. This mirrors the
/// long-standing dashboard/net_worth semantics (latest_balance + portfolio).
pub(crate) fn cash_series(account: &Account, data: &AppData, series_start: NaiveDate) -> DatedSeries {
    // The synthetic initial_balance point must never land mid-series: with
    // grounded starts the global series_start can postdate this account's
    // first entries (e.g. grounded by a later portfolio anchor), and a point
    // inserted between real entries would corrupt the interpolation.
    let first_entry = data.entries.iter().filter(|e| e.account_id == account.id).map(|e| e.date).min();
    let anchor = first_entry.map_or(series_start, |f| series_start.min(f));
    let mut points: Vec<(NaiveDate, f64)> = vec![(anchor, account.initial_balance)];
    for e in data.entries.iter().filter(|e| e.account_id == account.id) {
        points.push((e.date, e.balance));
    }
    DatedSeries::from_points(points)
}

/// Equity series for one property: share × (estimated_value − crd), value
/// interpolated between updates, CRD held (property_equity::hold_crd).
/// No updates → flat purchase_price (mirrors compute_net_worth). With loans,
/// the CRD comes from their schedules (property_equity), up to `today`.
pub(crate) fn equity_series(property_id: &str, data: &AppData, today: NaiveDate) -> DatedSeries {
    let prop = data.properties.iter().find(|p| p.id == property_id);
    let Some(prop) = prop else { return DatedSeries::from_points(vec![]) };
    if crate::property_equity::has_loans(data, property_id) {
        return DatedSeries::from_points(crate::property_equity::equity_points_with_loans(data, prop, today));
    }
    let mut statements: Vec<(NaiveDate, f64, f64)> = data
        .property_updates
        .iter()
        .enumerate()
        .filter(|(_, u)| u.property_id == property_id)
        .map(|(i, u)| (u.date, u.estimated_value, crate::property_equity::crd_of_statement(data, i).0))
        .collect();
    if statements.is_empty() {
        // Single-point series: value_at always clamps, so no date arithmetic ever touches the MIN sentinel.
        return DatedSeries::from_points(vec![(NaiveDate::MIN, prop.purchase_price * prop.share)]);
    }
    // Same day: the last entered wins (stable sort, as DatedSeries::from_points).
    statements.sort_by_key(|(d, _, _)| *d);
    statements.dedup_by(|removed, kept| {
        if kept.0 == removed.0 {
            *kept = *removed;
            true
        } else {
            false
        }
    });
    DatedSeries::from_points(crate::property_equity::hold_crd(&statements, prop.share))
}

/// First date at which an account's holdings are DATED: the earliest
/// shares_history event over its positions. From there every line's quantity
/// is known — a line whose first event is later did not exist yet
/// (add_position records the creation day). None when a position has no
/// history at all (legacy, not seeded yet): the anchored path applies.
pub(crate) fn coverage_start(positions: &[Position]) -> Option<NaiveDate> {
    if positions.iter().any(|p| p.shares_history.is_empty()) {
        return None;
    }
    positions.iter().flat_map(|p| p.shares_history.iter().map(|s| s.date)).min()
}

/// Direct valuation: Σ shares_at(d) × close(d). None before the account's
/// coverage start (pre-feature past → anchoring, or not grounded yet); inside
/// the covered zone a line whose first event is later counts 0 shares.
/// A position without price data values at shares × avg_cost (same fallback
/// as build_portfolio_from_cache).
///
/// NOTE for callers chaining `.or_else(anchored_invest_value)`: an unpriced
/// ticker still yields Some(avg_cost basis) in the covered zone, so the
/// anchored path is never consulted there — a step can appear at the zone
/// boundary if the boundary anchor differs from shares × avg_cost.
pub(crate) fn direct_invest_value(positions: &[Position], prices: &PriceHistory, date: NaiveDate) -> Option<f64> {
    if coverage_start(positions).is_none_or(|c| date < c) {
        return None;
    }
    let mut total = 0.0;
    for p in positions {
        // Returning None for the whole account until its NEWEST line existed
        // sent every purchase day to the anchored path (fabricated dips).
        let shares = p.shares_at(date).unwrap_or(0.0);
        let unit = prices.close_on(&p.ticker, date).unwrap_or(p.avg_cost);
        total += shares * unit;
    }
    Some(total)
}

/// Price index shaped by CURRENT shares (the only quantities we know for the
/// pre-feature past). None when no position has any price data.
fn price_index(positions: &[Position], prices: &PriceHistory, date: NaiveDate) -> Option<f64> {
    let mut sum = 0.0;
    let mut any = false;
    for p in positions {
        if let Some(close) = prices.close_on(&p.ticker, date) {
            sum += p.shares * close;
            any = true;
        }
    }
    any.then_some(sum)
}

/// Anchored past valuation: between two anchors the curve follows the price
/// index, affinely rescaled to pass EXACTLY through both anchors. Degenerate
/// cases (flat/missing index) fall back to linear interpolation. Before the
/// first anchor, scale by index ratio; flat without index.
pub(crate) fn anchored_invest_value(
    positions: &[Position],
    prices: &PriceHistory,
    anchors: &[(NaiveDate, f64)],
    date: NaiveDate,
) -> Option<f64> {
    if anchors.is_empty() {
        return None;
    }
    let (d_first, v_first) = anchors[0];
    let (d_last, v_last) = anchors[anchors.len() - 1];

    if date <= d_first {
        if let (Some(i_d), Some(i_first)) = (price_index(positions, prices, date), price_index(positions, prices, d_first)) {
            if i_first > 0.0 {
                return Some(v_first * i_d / i_first);
            }
        }
        return Some(v_first);
    }
    if date >= d_last {
        return Some(v_last);
    }

    let idx = anchors.partition_point(|(d, _)| *d <= date);
    let (d1, v1) = anchors[idx - 1];
    let (d2, v2) = anchors[idx];

    let span = (d2 - d1).num_days() as f64;
    let frac = (date - d1).num_days() as f64 / span;
    let lin_v = v1 + (v2 - v1) * frac; // LEVEL: linear between the anchor values

    if let (Some(i_d), Some(i1), Some(i2)) = (
        price_index(positions, prices, date),
        price_index(positions, prices, d1),
        price_index(positions, prices, d2),
    ) {
        // SHAPE from the price index, as a BOUNDED ratio: modulate the linear
        // value path by how far the index sits above/below ITS OWN linear path.
        // The old affine rescaled by (v2-v1)/(i2-i1), which amplifies wildly
        // (here ~20×) when share counts changed between the snapshot and now —
        // the anchor values (past shares) and the current-shares index diverge,
        // shrinking (i2-i1) while (v2-v1) stays large. A ratio can't amplify:
        // a 2% index dip moves the value ~2%, never thousands of €.
        let lin_i = i1 + (i2 - i1) * frac;
        if lin_i > 0.0 {
            return Some(lin_v * (i_d / lin_i));
        }
    }
    // No usable index → pure linear between the anchor values.
    Some(lin_v)
}

#[derive(Debug, Clone, Serialize)]
pub struct DividendReceived {
    pub account_id: String,
    pub ticker: String,
    /// Ex-dividend date (gross estimate — display only, never fed into valuation/perf).
    pub date: NaiveDate,
    pub amount: f64,
}

/// Estimated dividends: shares held at the ex-date × gross amount per share.
/// Skips dates the shares_history doesn't cover (no invented quantities).
/// NOTE: dividends of deleted positions are not included — their Position rows
/// are gone, so the sum understates for positions sold during the window.
pub fn compute_dividends(data: &AppData, prices: &PriceHistory) -> Vec<DividendReceived> {
    let mut out = Vec::new();
    for position in &data.positions {
        let Some(events) = prices.dividends.get(&position.ticker) else { continue };
        for ev in events {
            if let Some(shares) = position.shares_at(ev.date) {
                if shares > 0.0 {
                    out.push(DividendReceived {
                        account_id: position.account_id.clone(),
                        ticker: position.ticker.clone(),
                        date: ev.date,
                        amount: shares * ev.amount,
                    });
                }
            }
        }
    }
    out.sort_by_key(|r| r.date);
    out
}

#[derive(Debug, Clone, Serialize)]
pub struct DailyPoint {
    pub date: NaiveDate,
    pub total: f64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct PerfStat {
    pub gain_eur: f64,
    /// Percentage points (e.g. 5.2 = +5,2 %). None when the basis is ≤ 0.
    pub gain_pct: Option<f64>,
    /// Money-weighted (XIRR) annualized return, percentage points (e.g. 8.0 = +8 %/an).
    #[serde(default)]
    pub return_annualized: Option<f64>,
    /// Cumulative return over the window (percent). Derived from the raw XIRR rate, not from the percent-scaled return_annualized.
    #[serde(default)]
    pub return_cumulative: Option<f64>,
    /// Days between the window's effective start (`w_start` / `grounded`) and `today`, when a return was computed. `None` when no window applies (the lifetime-only fallback of « Tout » when nothing is datable).
    #[serde(default)]
    pub return_span_days: Option<i64>,
    /// Les mêmes flux rejoués sur chaque indice de référence (clé = ticker),
    /// cf. benchmark.rs. Vide quand rien n'a pu être rejoué.
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub benchmarks: HashMap<String, crate::benchmark::BenchmarkStat>,
    /// Flux XIRR de la mesure (apports négatifs, valeur finale en dernier) :
    /// ce que benchmark.rs rejoue. Interne, jamais sérialisé.
    #[serde(skip)]
    pub(crate) flows: Vec<(NaiveDate, f64)>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct PeriodPerf {
    pub m1: Option<PerfStat>,
    pub m3: Option<PerfStat>,
    pub y1: Option<PerfStat>,
    pub ytd: Option<PerfStat>,
    pub all: Option<PerfStat>,
}

/// Earliest date with any user data (entries, portfolio snapshots, property updates).
pub fn earliest_date(data: &AppData) -> Option<NaiveDate> {
    let entry_min = data.entries.iter().map(|e| e.date).min();
    let snap_min = data
        .portfolio_snapshots
        .keys()
        .filter_map(|k| NaiveDate::parse_from_str(&format!("{}-01", &k[..7.min(k.len())]), "%Y-%m-%d").ok())
        .min();
    let prop_min = data.property_updates.iter().map(|u| u.date).min();
    [entry_min, snap_min, prop_min].into_iter().flatten().min()
}

/// Quantity held at `day`: the dated history when there is one (a line typed
/// in later held nothing then → None), current shares for a legacy undated line.
pub(crate) fn held_at(p: &Position, day: NaiveDate) -> Option<f64> {
    if p.shares_history.is_empty() { Some(p.shares) } else { p.shares_at(day) }
}

/// Value of an account's month-end snapshot: Σ quantity held at `last_day` ×
/// close (avg_cost when unpriced). Snapshots are created lazily, often weeks
/// later: current shares would persist a back-projection that later serves as
/// an anchor. None when no line was held at month end — nothing was observed.
pub(crate) fn month_end_snapshot_value(
    positions: &[&Position],
    closes: &HashMap<String, f64>,
    last_day: NaiveDate,
) -> Option<f64> {
    if positions.iter().all(|p| held_at(p, last_day).is_none()) {
        return None;
    }
    Some(
        positions
            .iter()
            .map(|p| held_at(p, last_day).unwrap_or(0.0) * closes.get(&p.ticker).copied().unwrap_or(p.avg_cost))
            .sum(),
    )
}

/// Last day of the month encoded in a portfolio_snapshots key prefix "YYYY-MM".
pub(crate) fn month_end(prefix: &str) -> Option<NaiveDate> {
    let first = NaiveDate::parse_from_str(&format!("{prefix}-01"), "%Y-%m-%d").ok()?;
    let next = if first.month() == 12 {
        NaiveDate::from_ymd_opt(first.year() + 1, 1, 1)?
    } else {
        NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1)?
    };
    Some(next - chrono::Duration::days(1))
}

/// Anchors for one account's invest part: month-end portfolio snapshots
/// (strictly before today), plus the live value as final anchor. Sorted.
/// Snapshot values are month-end by construction: they are lazily created by
/// get_all_data using the close of the month's last day (never user-entered),
/// so dating them at month_end() is exact.
fn invest_anchors(
    account_id: &str,
    data: &AppData,
    portfolio_values: &HashMap<String, f64>,
    today: NaiveDate,
    coverage: Option<NaiveDate>,
) -> Vec<(NaiveDate, f64)> {
    let suffix = format!("_{account_id}");
    let mut anchors: Vec<(NaiveDate, f64)> = data
        .portfolio_snapshots
        .iter()
        .filter(|(k, _)| k.len() == 8 + account_id.len() && k.as_bytes().get(7) == Some(&b'_') && k.ends_with(&suffix))
        .filter_map(|(k, v)| month_end(&k[..7]).map(|d| (d, *v)))
        .filter(|(d, _)| *d < today)
        // A month that ended before the first dated quantity was valued with the
        // shares held when the snapshot was CREATED (often the day the lines were
        // typed in, sometimes only some of them): a back-projection, not an anchor.
        .filter(|(d, _)| coverage.is_none_or(|c| *d >= c))
        .collect();
    if let Some(live) = portfolio_values.get(account_id) {
        anchors.push((today, *live));
    }
    anchors.sort_by_key(|(d, _)| *d);
    anchors
}

/// First date at which an account's value is grounded in real observations.
/// - with dated positions: max(first entry, coverage start) — entries older
///   than the lines may hold the TOTAL account value (typed before any line
///   existed), so cash + titres only means something from the coverage start.
/// - with legacy (undated) positions: max(first entry, first month-end anchor)
///   — position value unknown before the first anchor, since pre-anchor
///   projection uses CURRENT shares.
/// - without positions: first entry date.
/// - None = undatable (no entries, no anchors): the account contributes its
///   initial_balance flat (legacy semantics — constant, no fabricated dynamics).
fn grounded_from(
    account: &Account,
    data: &AppData,
    anchors: &[(NaiveDate, f64)],
    coverage: Option<NaiveDate>,
) -> Option<NaiveDate> {
    let first_entry = data.entries.iter().filter(|e| e.account_id == account.id).map(|e| e.date).min();
    let has_positions = data.positions.iter().any(|p| p.account_id == account.id);
    if has_positions {
        let first_anchor = coverage.or_else(|| anchors.first().map(|(d, _)| *d));
        match (first_entry, first_anchor) {
            (Some(e), Some(a)) => Some(e.max(a)),
            (None, Some(a)) => Some(a),  // pure brokerage: cash treated as 0
            // Positions but no anchor yet (first weeks of use): ground to the
            // first entry — cash is real from there, invest contributes 0
            // until the first anchor/shares_history coverage exists.
            (Some(e), None) => Some(e),
            (None, None) => None,
        }
    } else {
        first_entry
    }
}

pub fn compute_history(
    data: &AppData,
    prices: &PriceHistory,
    portfolio_values: &HashMap<String, f64>,
    today: NaiveDate,
) -> (Vec<DailyPoint>, PeriodPerf, HashMap<String, Vec<DailyPoint>>) {
    // Anchors and grounded dates come first: the series start is the earliest
    // grounded date (an account contributes 0 before its grounded date — no
    // invented values), and the cash series need that start.
    let coverage_list: Vec<Option<NaiveDate>> = data
        .accounts
        .iter()
        .map(|account| {
            let positions: Vec<Position> =
                data.positions.iter().filter(|p| p.account_id == account.id).cloned().collect();
            coverage_start(&positions)
        })
        .collect();
    let anchors_list: Vec<Vec<(NaiveDate, f64)>> = data
        .accounts
        .iter()
        .zip(&coverage_list)
        .map(|(account, cov)| invest_anchors(&account.id, data, portfolio_values, today, *cov))
        .collect();
    let grounded_list: Vec<Option<NaiveDate>> = data
        .accounts
        .iter()
        .zip(anchors_list.iter().zip(&coverage_list))
        .map(|(account, (anchors, cov))| {
            // The live (today) anchor must not count as history: a brand-new
            // account would otherwise ground to today instead of its first entry.
            let past: Vec<_> = anchors.iter().copied().filter(|(d, _)| *d < today).collect();
            grounded_from(account, data, &past, *cov)
        })
        .collect();
    let grounded_start = grounded_list.iter().flatten().copied().min();
    // Fallback: no grounded account → legacy start (flat initial_balance
    // accounts and property updates can still draw a curve).
    let Some(start) = grounded_start.or_else(|| earliest_date(data)) else {
        return (vec![], lifetime_only_perf(data, portfolio_values), HashMap::new());
    };

    struct AccountCtx<'a> {
        account: &'a Account,
        cash: DatedSeries,
        positions: Vec<Position>,
        anchors: Vec<(NaiveDate, f64)>,
        /// First real observation; before it the account contributes 0.
        grounded: Option<NaiveDate>,
        /// Positions but no entries: cash is unknown, treated as 0.
        pure_brokerage: bool,
    }
    let contexts: Vec<AccountCtx> = data
        .accounts
        .iter()
        .zip(anchors_list.into_iter().zip(grounded_list))
        .map(|(account, (anchors, grounded))| {
            let positions: Vec<Position> =
                data.positions.iter().filter(|p| p.account_id == account.id).cloned().collect();
            let has_entries = data.entries.iter().any(|e| e.account_id == account.id);
            AccountCtx {
                account,
                cash: cash_series(account, data, start),
                pure_brokerage: !positions.is_empty() && !has_entries,
                positions,
                anchors,
                grounded,
            }
        })
        .collect();
    let equity_seriess: Vec<DatedSeries> =
        data.properties.iter().map(|p| equity_series(&p.id, data, today)).collect();

    let mut points = Vec::new();
    // Per-account daily values, published only from each account's grounded
    // date (the `continue` below skips pre-grounded days). Undatable accounts
    // (grounded None) publish their flat value every day — real, just static.
    let mut account_history: HashMap<String, Vec<DailyPoint>> = HashMap::new();
    let mut invest_by_date: HashMap<NaiveDate, f64> = HashMap::new();
    // First observed value of each account, captured when the loop crosses its
    // grounded date — the window perf treats it as an external flow when the
    // account enters tracking strictly inside a window.
    let mut value_at_grounded: Vec<f64> = vec![0.0; contexts.len()];
    let mut date = start;
    while date <= today {
        let mut total = 0.0;
        let mut invest_total = 0.0;
        for (i, ctx) in contexts.iter().enumerate() {
            if ctx.grounded.is_some_and(|g| date < g) {
                continue; // not yet grounded: contributes 0 (no invented values)
            }
            let cash = if ctx.pure_brokerage {
                0.0
            } else {
                // Step-hold, not interpolate: cash moves in discrete steps on
                // transaction dates. Interpolating smears a later balance change
                // (e.g. cash spent on shares) backwards onto in-between days,
                // fabricating dips that never happened.
                ctx.cash.value_at_hold(date).unwrap_or(ctx.account.initial_balance)
            };
            let invest = if ctx.positions.is_empty() {
                0.0
            } else if date == today {
                // Today always uses the live value when available.
                portfolio_values.get(&ctx.account.id).copied().unwrap_or_else(|| {
                    direct_invest_value(&ctx.positions, prices, date).unwrap_or(0.0)
                })
            } else {
                direct_invest_value(&ctx.positions, prices, date)
                    .or_else(|| anchored_invest_value(&ctx.positions, prices, &ctx.anchors, date))
                    .unwrap_or(0.0)
            };
            let value = cash + invest;
            if ctx.grounded == Some(date) {
                value_at_grounded[i] = value;
            }
            account_history
                .entry(ctx.account.id.clone())
                .or_default()
                .push(DailyPoint { date, total: value });
            total += value;
            // Perf basis = full value (cash + positions) of investment-envelope
            // accounts. Accounts without positions (fonds euros, opaque pockets)
            // are tracked by balance — their gains legitimately count as perf.
            if ctx.account.envelope_type.is_investment() {
                invest_total += value;
            }
        }
        for eq in &equity_seriess {
            total += eq.value_at(date).unwrap_or(0.0);
        }
        // total includes property equity; invest_by_date deliberately does NOT
        // (perf covers Actions & Fonds only, per spec).
        invest_by_date.insert(date, invest_total);
        points.push(DailyPoint { date, total });
        date += chrono::Duration::days(1);
    }

    // Perf can't start before the first INVESTMENT observation: a livret may
    // ground the global series months earlier, and compounding the XIRR over
    // days where nothing was invested inflates the cumulative and the span.
    // An undatable (flat) investment account is there from `start`.
    let perf_start = {
        let invest_grounded: Vec<Option<NaiveDate>> = contexts
            .iter()
            .filter(|c| c.account.envelope_type.is_investment())
            .map(|c| c.grounded)
            .collect();
        if invest_grounded.iter().any(Option::is_none) {
            start
        } else {
            invest_grounded.into_iter().flatten().min().map_or(start, |d| d.max(start))
        }
    };
    // Per-window perf: gain = V_end − V_start − versements(fenêtre).
    let window_perf = |raw_start: NaiveDate| -> Option<PerfStat> {
        let w_start = raw_start.max(perf_start); // clamp: no window before the first invested day
        let v_start = *invest_by_date.get(&w_start)?;
        let v_end = *invest_by_date.get(&today)?;
        let mut versements = 0.0;
        // Money-weighted cashflows, built in lockstep with the versements sum so
        // the two can never diverge: gain subtracts exactly the movements XIRR
        // discounts. Investor outflows (initial value + versements) are negative,
        // the final value positive.
        let mut cfs: Vec<(NaiveDate, f64)> = vec![(w_start, -v_start)];
        for (i, ctx) in contexts.iter().enumerate() {
            if !ctx.account.envelope_type.is_investment() {
                continue;
            }
            // An account entering tracking STRICTLY inside the window is an
            // external flow: its first observed value counts as a versement.
            // At the boundary (g == w_start) it is already in V_start.
            // Contributions up to the grounded date are baked into that first
            // value — only contributions after it count separately.
            let entered = ctx.grounded.filter(|g| *g > w_start && *g <= today);
            if let Some(g) = entered {
                versements += value_at_grounded[i];
                cfs.push((g, -value_at_grounded[i]));
            }
            // entered.is_some() → floor = g: contributions on/before g are
            // already inside value_at_grounded[i], counting them would double.
            // entered.is_none() → floor = w_start: standard window filter.
            let flow_floor = entered.unwrap_or(w_start);
            for e in data
                .entries
                .iter()
                .filter(|e| e.account_id == ctx.account.id && e.date > flow_floor && e.date <= today)
            {
                versements += e.contribution;
                cfs.push((e.date, -e.contribution));
            }
        }
        cfs.push((today, v_end));

        let gain_eur = v_end - v_start - versements;
        let gain_pct = (v_start > 0.0).then(|| gain_eur / v_start * 100.0);

        // `raw` is the annualized XIRR ratio (e.g. 0.08). Cumulative is derived
        // from it before it is rescaled to percent.
        let raw = xirr(&cfs);
        let span_days = (today - w_start).num_days();
        let span_years = span_days as f64 / 365.0;
        let return_cumulative = raw.map(|r| ((1.0 + r).powf(span_years) - 1.0) * 100.0);
        let return_annualized = raw.map(|r| r * 100.0);

        Some(PerfStat {
            gain_eur,
            gain_pct,
            return_annualized,
            return_cumulative,
            return_span_days: Some(span_days),
            flows: cfs,
            ..Default::default()
        })
    };

    let has_investments = data.accounts.iter().any(|a| a.envelope_type.is_investment());
    let perf = PeriodPerf {
        m1: has_investments.then(|| today.checked_sub_months(Months::new(1)).and_then(|d| window_perf(d))).flatten(),
        m3: has_investments.then(|| today.checked_sub_months(Months::new(3)).and_then(|d| window_perf(d))).flatten(),
        y1: has_investments.then(|| today.checked_sub_months(Months::new(12)).and_then(|d| window_perf(d))).flatten(),
        ytd: has_investments.then(|| NaiveDate::from_ymd_opt(today.year(), 1, 1).and_then(|d| window_perf(d))).flatten(),
        // Same flows for the gain € and the XIRR: a lifetime gain next to a
        // windowed rate showed opposite signs (Eva « +924 € · −12,0 % »). The
        // lifetime « vs total versé » belongs to the account cards, labelled so.
        all: has_investments.then(|| window_perf(perf_start)).flatten(),
    };
    (points, perf, account_history)
}

/// Fallback « Tout » when nothing is datable (no grounded account, no dated
/// data): the lifetime perf of accountRows.ts, gain only, no rate —
/// versed = total_deposits ?? initial_balance + Σ contributions,
/// current = latest cash balance + live portfolio value.
fn lifetime_only_perf(data: &AppData, portfolio_values: &HashMap<String, f64>) -> PeriodPerf {
    let mut gain = 0.0;
    let mut versed_total = 0.0;
    let mut any = false;
    for account in data.accounts.iter().filter(|a| a.envelope_type.is_investment()) {
        any = true;
        let contributions: f64 = data
            .entries
            .iter()
            .filter(|e| e.account_id == account.id)
            .map(|e| e.contribution)
            .sum();
        let versed = account.total_deposits.unwrap_or(account.initial_balance + contributions);
        let cash = crate::storage::latest_balance(data, account);
        let current = cash + portfolio_values.get(&account.id).copied().unwrap_or(0.0);
        gain += current - versed;
        versed_total += versed;
    }
    let all = (any && versed_total > 0.0).then(|| PerfStat {
        gain_eur: gain,
        gain_pct: Some(gain / versed_total * 100.0),
        return_annualized: None,
        return_cumulative: None,
        return_span_days: None,
        ..Default::default()
    });
    PeriodPerf { m1: None, m3: None, y1: None, ytd: None, all }
}

/// Rendement money-weighted (XIRR) « Tout » par compte d'investissement.
/// Mêmes conventions que le rendement global : −valeur initiale à la date
/// grounded, −versements datés (postérieurs à grounded), +valeur finale à
/// `today`. Seuls les comptes d'investissement ; `return_*` = None si le XIRR
/// n'est pas résoluble (série vide/mono-jour). Absent pour un compte sans
/// ligne jamais réobservé après sa 1re saisie (rien de mesuré).
pub fn account_returns(
    data: &AppData,
    account_history: &HashMap<String, Vec<DailyPoint>>,
    today: NaiveDate,
) -> HashMap<String, PerfStat> {
    let mut out = HashMap::new();
    for account in data.accounts.iter().filter(|a| a.envelope_type.is_investment()) {
        let Some(series) = account_history.get(&account.id) else { continue };
        let (Some(first), Some(last)) = (series.first(), series.last()) else { continue };
        let grounded = first.date;
        // A balance never re-observed after its first entry (no newer entry,
        // no line to price) has no measurable return: its flat step-hold value
        // printed a fabricated « +0,0 % » (Eva's PER).
        let has_positions = data.positions.iter().any(|p| p.account_id == account.id);
        let reobserved = data.entries.iter().any(|e| e.account_id == account.id && e.date > grounded);
        if !has_positions && !reobserved {
            continue;
        }
        let v0 = first.total;
        let v_end = last.total;
        let mut versements = 0.0;
        let mut cfs: Vec<(NaiveDate, f64)> = vec![(grounded, -v0)];
        for e in data
            .entries
            .iter()
            .filter(|e| e.account_id == account.id && e.date > grounded && e.date <= today)
        {
            versements += e.contribution;
            cfs.push((e.date, -e.contribution));
        }
        cfs.push((today, v_end));
        let raw = xirr(&cfs);
        let span_days = (today - grounded).num_days();
        let span_years = span_days as f64 / 365.0;
        let gain_eur = v_end - v0 - versements;
        let gain_pct = (v0 > 0.0).then(|| gain_eur / v0 * 100.0);
        out.insert(
            account.id.clone(),
            PerfStat {
                gain_eur,
                gain_pct,
                return_annualized: raw.map(|r| r * 100.0),
                return_cumulative: raw.map(|r| ((1.0 + r).powf(span_years) - 1.0) * 100.0),
                return_span_days: Some(span_days),
                flows: cfs,
                ..Default::default()
            },
        );
    }
    out
}

/// XIRR : taux annualisé `r` tel que Σ cf_i / (1+r)^(jours_i/365) = 0, résolu
/// par bisection. `None` si < 2 flux, pas de flux non nul, ou aucun changement
/// de signe de la VAN sur [−0.999, 10] (flux dégénérés).
pub(crate) fn xirr(cashflows: &[(NaiveDate, f64)]) -> Option<f64> {
    if cashflows.len() < 2 { return None; }
    let t0 = cashflows.iter().map(|(dte, _)| *dte).min()?;
    // Zero time-span (every flow on one date — e.g. an account opened today, or
    // a brand-new user on day 1 where all windows clamp to `start == today`): no
    // meaningful annualized rate exists. Return None ("—") rather than the search
    // band's -0.999 boundary, honoring "jamais un chiffre inventé".
    let t_max = cashflows.iter().map(|(dte, _)| *dte).max()?;
    if t_max == t0 {
        return None;
    }
    let npv = |r: f64| -> f64 {
        cashflows.iter().map(|(dte, cf)| {
            let years = (*dte - t0).num_days() as f64 / 365.0;
            cf / (1.0 + r).powf(years)
        }).sum()
    };
    let (mut lo, mut hi) = (-0.999_f64, 10.0_f64);
    let (mut f_lo, f_hi) = (npv(lo), npv(hi));
    if f_lo == 0.0 { return Some(lo); }
    if f_lo * f_hi > 0.0 { return None; } // pas de racine dans la bande
    for _ in 0..200 {
        let mid = (lo + hi) / 2.0;
        let f_mid = npv(mid);
        if f_mid.abs() < 1e-7 || (hi - lo) < 1e-9 { return Some(mid); }
        if f_lo * f_mid < 0.0 { hi = mid; } else { lo = mid; f_lo = f_mid; }
    }
    Some((lo + hi) / 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry, EnvelopeType, Property, PropertyUpdate};
    use chrono::NaiveDate;
    use std::collections::HashMap;

    fn d(s: &str) -> NaiveDate { NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap() }

    fn pos(ticker: &str, shares: f64, history: Vec<(NaiveDate, f64)>) -> Position {
        Position {
            id: format!("pos-{ticker}"), account_id: "pea".into(), ticker: ticker.into(),
            label: ticker.into(), shares, avg_cost: 10.0,
            shares_history: history.into_iter().map(|(date, shares)| crate::storage::SharesAt { date, shares }).collect(),
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    fn prices_with(ticker: &str, points: &[(&str, f64)]) -> PriceHistory {
        let mut h = PriceHistory::default();
        h.merge_prices(ticker, points.iter().map(|(s, v)| (d(s), *v)).collect());
        h
    }

    fn make_account(id: &str, initial_balance: f64) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance,
            target: 0.0,
            color: "#fff".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type: EnvelopeType::Other,
            opening_date: None,
            needs_typing: false,
            legacy_category: None, euro_fund_rate: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            abroad: false, for_projects: None,
        }
    }

    fn base_data() -> AppData {
        AppData {
            schema_version: 0,
            accounts: vec![],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            pinned_project: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            pace_overrides: vec![],
            projection_interest_enabled: false,
            projection_interest_rate: 0.03,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operations: vec![],
            loans: vec![],
            loan_adjustments: vec![],
            loan_insurance_periods: vec![],
            plans: vec![],
            plan_occurrences: vec![],
            imports: vec![],
            ticker_zones: Default::default(),
            seen_insights: Default::default(),
            allocation_targets: Default::default(),
            subscriptions: Default::default(),
            projects: Default::default(),
            project_reserve: 0.0,
            project_parts: Default::default(),
            watchlist: Default::default(),
            price_alerts: Default::default(),
            manual_quotes: Default::default(),
        }
    }

    // --- DatedSeries tests ---

    #[test]
    fn dated_series_clamps_and_interpolates() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 100.0), (d("2026-01-11"), 200.0)]);
        assert_eq!(s.value_at(d("2025-12-25")), Some(100.0)); // clamp before
        assert_eq!(s.value_at(d("2026-01-06")), Some(150.0)); // linear inside
        assert_eq!(s.value_at(d("2026-02-01")), Some(200.0)); // clamp after
        assert_eq!(DatedSeries::from_points(vec![]).value_at(d("2026-01-01")), None);
    }

    #[test]
    fn dated_series_same_date_keeps_last() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 100.0), (d("2026-01-01"), 120.0)]);
        assert_eq!(s.value_at(d("2026-01-01")), Some(120.0));
    }

    #[test]
    fn dated_series_single_point_clamps_everywhere() {
        let s = DatedSeries::from_points(vec![(d("2026-06-01"), 500.0)]);
        assert_eq!(s.value_at(d("2025-01-01")), Some(500.0));
        assert_eq!(s.value_at(d("2026-06-01")), Some(500.0));
        assert_eq!(s.value_at(d("2027-01-01")), Some(500.0));
    }

    #[test]
    fn dated_series_exact_endpoints() {
        let s = DatedSeries::from_points(vec![(d("2026-01-01"), 0.0), (d("2026-12-31"), 365.0)]);
        assert_eq!(s.value_at(d("2026-01-01")), Some(0.0));
        assert_eq!(s.value_at(d("2026-12-31")), Some(365.0));
    }

    #[test]
    fn dated_series_three_points_interpolates_each_segment() {
        // [Jan 1 = 0, Jan 11 = 100, Jan 21 = 50]
        let s = DatedSeries::from_points(vec![
            (d("2026-01-01"), 0.0),
            (d("2026-01-11"), 100.0),
            (d("2026-01-21"), 50.0),
        ]);
        // Midpoint of first segment: Jan 6 → 50
        assert_eq!(s.value_at(d("2026-01-06")), Some(50.0));
        // Midpoint of second segment: Jan 16 → 75
        assert_eq!(s.value_at(d("2026-01-16")), Some(75.0));
    }

    // --- cash_series tests ---

    #[test]
    fn cash_series_before_first_entry_returns_initial_balance() {
        let acc = make_account("livret-a", 18700.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "livret-a".into(),
            date: d("2026-03-01"),
            contribution: 500.0,
            balance: 19200.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let series_start = d("2026-01-01");
        let s = cash_series(&acc, &data, series_start);
        // Before the entry: anchored to initial_balance at series_start
        assert_eq!(s.value_at(d("2025-12-01")), Some(18700.0)); // clamp before
        assert_eq!(s.value_at(d("2026-01-01")), Some(18700.0)); // at series_start
        assert_eq!(s.value_at(d("2026-02-01")), Some(18700.0 + 500.0 * (31.0 / 59.0))); // linear between Jan-1 and Mar-1
    }

    #[test]
    fn cash_series_after_last_entry_clamps_to_latest_balance() {
        let acc = make_account("pea", 12500.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "pea".into(),
            date: d("2026-06-01"),
            contribution: 1000.0,
            balance: 15000.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let s = cash_series(&acc, &data, d("2026-01-01"));
        // After last entry: clamped to latest balance
        assert_eq!(s.value_at(d("2026-12-31")), Some(15000.0));
        assert_eq!(s.value_at(d("2026-06-01")), Some(15000.0));
    }

    #[test]
    fn cash_series_no_entries_is_flat_at_initial_balance() {
        let acc = make_account("per", 5000.0);
        let data = base_data();
        let s = cash_series(&acc, &data, d("2026-01-01"));
        assert_eq!(s.value_at(d("2025-01-01")), Some(5000.0));
        assert_eq!(s.value_at(d("2026-01-01")), Some(5000.0));
        assert_eq!(s.value_at(d("2027-01-01")), Some(5000.0));
    }

    #[test]
    fn cash_series_ignores_entries_from_other_accounts() {
        let acc = make_account("livret-a", 18700.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        // Entry for a different account — must be ignored
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "pea".into(),
            date: d("2026-06-01"),
            contribution: 5000.0,
            balance: 999999.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let s = cash_series(&acc, &data, d("2026-01-01"));
        assert_eq!(s.value_at(d("2026-12-31")), Some(18700.0));
    }

    // --- equity_series tests ---

    #[test]
    fn equity_series_no_updates_is_flat_purchase_price() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        let s = equity_series("prop-1", &data, d("2026-11-12"));
        // No updates: flat at purchase_price × share = 290000
        assert_eq!(s.value_at(d("2020-01-01")), Some(290000.0));
        assert_eq!(s.value_at(d("2026-06-12")), Some(290000.0));
    }

    #[test]
    fn equity_series_with_updates_interpolates_share_times_equity() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 290000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        // Update 1: Jan 1, value=300k, crd=250k → equity=50k
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: d("2026-01-01"),
            estimated_value: 300000.0,
            crd: Some(250000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        // Update 2: Jan 11, value=310k, crd=240k → equity=70k
        data.property_updates.push(PropertyUpdate {
            id: "u2".into(),
            property_id: "prop-1".into(),
            date: d("2026-01-11"),
            estimated_value: 310000.0,
            crd: Some(240000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let s = equity_series("prop-1", &data, d("2026-11-12"));
        assert_eq!(s.value_at(d("2026-01-01")), Some(50000.0));  // exact first point
        // Between statements: the value is interpolated, the CRD held (it
        // only drops on installment dates, which a statement doesn't give).
        assert_eq!(s.value_at(d("2026-01-06")), Some(305000.0 - 250000.0));
        assert_eq!(s.value_at(d("2026-01-10")), Some(309000.0 - 250000.0));
        assert_eq!(s.value_at(d("2026-01-11")), Some(70000.0));  // exact second point
        assert_eq!(s.value_at(d("2026-06-01")), Some(70000.0));  // clamp after
    }

    /// Incident 2026-11-12: monthly statements after each installment (the
    /// 28th); between two of them the curve holds the CRD of the earlier one,
    /// never a prorated fraction of the next installment.
    #[test]
    fn equity_series_without_a_loan_holds_the_crd_between_statements() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "s".into(),
            label: "Studio".into(),
            purchase_price: 168000.0,
            share: 1.0,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        for (id, date, crd) in [("a", "2026-10-28", 262034.49), ("b", "2026-11-12", 262034.49), ("c", "2026-12-10", 261049.5)] {
            data.property_updates.push(PropertyUpdate {
                id: id.into(),
                property_id: "s".into(),
                date: d(date),
                estimated_value: 350000.0,
                crd: Some(crd),
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            });
        }
        let s = equity_series("s", &data, d("2026-12-10"));
        assert_eq!(s.value_at(d("2026-11-30")), Some(350000.0 - 262034.49));
        assert_eq!(s.value_at(d("2026-12-09")), Some(350000.0 - 262034.49));
        assert_eq!(s.value_at(d("2026-12-10")), Some(350000.0 - 261049.5));
    }

    #[test]
    fn equity_series_applies_share_fraction() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 200000.0,
            share: 0.5,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        data.property_updates.push(PropertyUpdate {
            id: "u1".into(),
            property_id: "prop-1".into(),
            date: d("2026-03-01"),
            estimated_value: 320000.0,
            crd: Some(220000.0),
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let s = equity_series("prop-1", &data, d("2026-11-12"));
        // equity = (320000 - 220000) * 0.5 = 50000
        assert_eq!(s.value_at(d("2026-03-01")), Some(50000.0));
    }

    #[test]
    fn equity_series_with_a_loan_uses_the_schedule_at_every_point_up_to_today() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 300000.0,
            share: 0.5,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        for (id, date, value, crd) in [("u1", "2025-01-01", 300000.0, 250000.0), ("u2", "2026-01-01", 320000.0, 240000.0)] {
            data.property_updates.push(PropertyUpdate {
                id: id.into(),
                property_id: "prop-1".into(),
                date: d(date),
                estimated_value: value,
                crd: Some(crd),
                modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
                operation_id: None,
            });
        }
        let loan = crate::loans::Loan {
            id: "main".into(),
            property_id: Some("prop-1".into()),
            label: "Prêt".into(),
            kind: crate::loans::LoanKind::Amortissable,
            principal: 200_000.0,
            annual_rate: 0.035,
            duration_months: 300,
            start_date: d("2024-01-10"),
            first_payment_date: d("2024-02-05"),
            deferral_months: 0,
            deferral_kind: crate::loans::DeferralKind::Partiel,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        };
        data.loans.push(loan.clone());
        let today = d("2026-11-12");
        let s = equity_series("prop-1", &data, today);
        let crd = |date: &str| crate::loans::crd_at(&loan, &[], d(date));
        // Relevés : valeur saisie − échéancier (le CRD saisi est ignoré).
        assert_eq!(s.value_at(d("2025-01-01")), Some((300000.0 - crd("2025-01-01")) * 0.5));
        assert_eq!(s.value_at(d("2026-01-01")), Some((320000.0 - crd("2026-01-01")) * 0.5));
        // Échéances : valeur interpolée (ou à plat) − échéancier.
        assert_eq!(s.value_at(d("2026-03-05")), Some((320000.0 - crd("2026-03-05")) * 0.5));
        assert_eq!(s.value_at(d("2024-06-05")), Some((300000.0 - crd("2024-06-05")) * 0.5));
        // Aujourd'hui : le patrimoine net du jour.
        assert_eq!(s.value_at(today), Some((320000.0 - crd("2026-11-12")) * 0.5));
        // Pas d'échéance après aujourd'hui : la courbe s'arrête à plat.
        assert_eq!(s.value_at(d("2030-01-01")), s.value_at(today));
        // Entre deux échéances, le CRD de la précédente : rien n'est remboursé au prorata.
        assert_eq!(s.value_at(d("2026-03-20")), Some((320000.0 - crd("2026-03-05")) * 0.5));
        assert_eq!(s.value_at(d("2026-04-04")), Some((320000.0 - crd("2026-03-05")) * 0.5));
        // Sans relevé : le prix d'achat moins l'échéancier.
        data.property_updates.clear();
        let s = equity_series("prop-1", &data, today);
        assert_eq!(s.value_at(d("2025-02-05")), Some((300000.0 - crd("2025-02-05")) * 0.5));
    }

    #[test]
    fn equity_series_unknown_property_returns_empty() {
        let data = base_data();
        let s = equity_series("nonexistent", &data, d("2026-11-12"));
        assert_eq!(s.value_at(d("2026-01-01")), None);
    }

    #[test]
    fn equity_series_no_updates_respects_share_fraction() {
        let mut data = base_data();
        data.properties.push(Property {
            id: "prop-1".into(),
            label: "Maison".into(),
            purchase_price: 200000.0,
            share: 0.5,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            purchase_date: None,
            usage: None,
        });
        let s = equity_series("prop-1", &data, d("2026-11-12"));
        // flat at purchase_price * share = 200000 * 0.5 = 100000 (exact in f64)
        assert_eq!(s.value_at(d("2026-01-01")), Some(100000.0));
    }

    #[test]
    fn cash_series_series_start_same_as_entry_date_uses_entry_balance() {
        // build an account with initial_balance 12500 and one entry at the same
        // date as series_start with balance 15000; value_at(that date) == 15000
        let acc = make_account("livret-a", 12500.0);
        let mut data = base_data();
        data.accounts.push(acc.clone());
        let series_start = d("2026-03-01");
        data.entries.push(Entry {
            id: "e1".into(),
            account_id: "livret-a".into(),
            date: series_start,
            contribution: 2500.0,
            balance: 15000.0,
            deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let s = cash_series(&acc, &data, series_start);
        // dedup keeps the last value for duplicate dates: entry (15000) wins over initial_balance (12500)
        assert_eq!(s.value_at(series_start), Some(15000.0));
        // flat before and after (single effective point)
        assert_eq!(s.value_at(d("2026-01-01")), Some(15000.0));
        assert_eq!(s.value_at(d("2026-12-31")), Some(15000.0));
    }

    // --- direct_invest_value tests ---

    #[test]
    fn direct_value_uses_dated_shares_times_close() {
        let prices = prices_with("BNP.PA", &[("2026-06-10", 70.0), ("2026-06-11", 72.0)]);
        let positions = vec![pos("BNP.PA", 42.0, vec![(d("2026-06-01"), 35.0), (d("2026-06-11"), 42.0)])];
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-10")), Some(35.0 * 70.0));
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-11")), Some(42.0 * 72.0));
    }

    #[test]
    fn direct_value_none_when_history_does_not_cover_date() {
        let prices = prices_with("BNP.PA", &[("2026-05-01", 70.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![(d("2026-06-01"), 35.0)])];
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-05-01")), None);
    }

    #[test]
    fn direct_value_falls_back_to_avg_cost_without_price() {
        let prices = PriceHistory::default();
        let positions = vec![pos("UNKNOWN", 10.0, vec![(d("2026-06-01"), 10.0)])];
        // 10 shares × avg_cost 10.0 (same fallback as build_portfolio_from_cache)
        assert_eq!(direct_invest_value(&positions, &prices, d("2026-06-05")), Some(100.0));
    }

    // --- anchored_invest_value tests ---

    #[test]
    fn anchored_value_passes_exactly_through_anchors() {
        let prices = prices_with("BNP.PA", &[("2026-01-31", 50.0), ("2026-02-15", 60.0), ("2026-02-28", 55.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0), (d("2026-02-28"), 1200.0)];
        let v = |day: &str| anchored_invest_value(&positions, &prices, &anchors, d(day)).unwrap();
        assert!((v("2026-01-31") - 1000.0).abs() < 1e-9);
        assert!((v("2026-02-28") - 1200.0).abs() < 1e-9);
        // Ratio-modulation: lin_v(15/02)=1000+200·15/28=1107.14, lin_i=1843.75,
        // I(15/02)=2100 → 1107.14 × 2100/1843.75 ≈ 1261 (bounded, NOT the old
        // amplified affine 1400).
        assert!((v("2026-02-15") - 1261.0).abs() < 1.0);
    }

    #[test]
    fn anchored_value_degrades_to_linear_without_prices() {
        let prices = PriceHistory::default();
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-01"), 1000.0), (d("2026-01-11"), 2000.0)];
        let v = anchored_invest_value(&positions, &prices, &anchors, d("2026-01-06")).unwrap();
        assert!((v - 1500.0).abs() < 1e-9);
    }

    #[test]
    fn anchored_value_scales_by_index_before_first_anchor() {
        let prices = prices_with("BNP.PA", &[("2026-01-10", 50.0), ("2026-01-31", 100.0)]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0)];
        // before the only anchor: scale by price index ratio 50/100
        let v = anchored_invest_value(&positions, &prices, &anchors, d("2026-01-10")).unwrap();
        assert!((v - 500.0).abs() < 1e-9);
    }

    #[test]
    fn anchored_value_hugs_the_anchors_near_the_edges() {
        // With a near-flat index at the edges, the curve stays close to each
        // anchor one day in (smooth, no jump) — and exactly equals the anchor
        // values at the anchor dates themselves.
        let prices = prices_with("BNP.PA", &[
            ("2026-01-31", 50.0), ("2026-02-01", 50.0), ("2026-02-27", 55.0), ("2026-02-28", 55.0),
        ]);
        let positions = vec![pos("BNP.PA", 35.0, vec![])];
        let anchors = vec![(d("2026-01-31"), 1000.0), (d("2026-02-28"), 1200.0)];
        let v = |day: &str| anchored_invest_value(&positions, &prices, &anchors, d(day)).unwrap();
        assert!((v("2026-01-31") - 1000.0).abs() < 1e-9); // exact at the anchor
        assert!((v("2026-02-28") - 1200.0).abs() < 1e-9); // exact at the anchor
        assert!((v("2026-02-01") - 1000.0).abs() < 10.0); // one day in → near v1
        assert!((v("2026-02-27") - 1200.0).abs() < 10.0); // one day before → near v2
    }

    #[test]
    fn anchored_value_empty_positions_falls_back_to_linear() {
        let prices = PriceHistory::default();
        let anchors = vec![(d("2026-01-01"), 1000.0), (d("2026-01-11"), 2000.0)];
        let v = anchored_invest_value(&[], &prices, &anchors, d("2026-01-06")).unwrap();
        assert!((v - 1500.0).abs() < 1e-9);
    }

    // --- compute_history tests ---

    /// base_data() + one PEA (investment) account with initial_balance 1000.
    fn invest_data() -> AppData {
        let mut data = base_data();
        let mut acc = make_account("pea", 1000.0);
        acc.envelope_type = EnvelopeType::Pea;
        data.accounts.push(acc);
        data
    }

    #[test]
    fn history_spans_first_entry_to_today_and_ends_on_live_total() {
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 1100.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (points, _, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert_eq!(points.first().unwrap().date, d("2026-06-01"));
        assert_eq!(points.last().unwrap().date, today);
        assert!((points.last().unwrap().total - 1100.0).abs() < 1e-9);
    }

    #[test]
    fn period_perf_subtracts_window_contributions() {
        let mut data = invest_data();
        // start: balance 1000 on 2026-05-01; versement 200 on 2026-06-01, balance 1300
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2026-05-01"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 200.0, balance: 1300.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let m1 = perf.m1.unwrap();
        // V_start at 2026-05-11: step-held to the last known balance (the 05-01
        // entry = 1000) — cash is piecewise-constant, never interpolated.
        let v_start = 1000.0;
        assert!((m1.gain_eur - (1300.0 - v_start - 200.0)).abs() < 1e-6);
        assert!((m1.gain_pct.unwrap() - (m1.gain_eur / v_start * 100.0)).abs() < 1e-6);
    }

    #[test]
    fn period_perf_all_pairs_gain_and_rate_from_the_same_flows() {
        // « Tout » = the window since the first investment observation, for
        // BOTH the gain € and the XIRR: a lifetime gain (vs total versé) must
        // never sit next to a windowed rate (Eva: « +924 € · −12,0 % »).
        let mut data = invest_data();
        data.accounts[0].total_deposits = Some(1200.0); // lifetime basis, ignored by « Tout »
        data.entries.push(entry("e0", "pea", "2026-03-01", 0.0, 1300.0));
        data.entries.push(entry("e1", "pea", "2026-06-01", 200.0, 1450.0));
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        let all = perf.all.unwrap();
        // window since 03-01: 1450 − 1300 − 200 = −50 (the lifetime formula would say +250)
        assert!((all.gain_eur - (-50.0)).abs() < 1e-9, "{:?}", all);
        assert!(all.return_cumulative.unwrap() < 0.0, "gain and rate must agree in sign: {:?}", all);
        assert_eq!(all.return_span_days, Some(102));
    }

    #[test]
    fn perf_span_starts_at_first_investment_observation() {
        // Eva shape: a livret grounds the global series on 02-28, the first
        // investment account only on 05-07. Compounding the XIRR over the 68
        // empty days inflated the cumulative (−12,0 % instead of −9,0 %).
        let mut data = base_data();
        let mut livret = make_account("livret", 21_490.0);
        livret.envelope_type = EnvelopeType::LivretA;
        data.accounts.push(livret);
        let mut pee = make_account("pee", 8_080.0);
        pee.envelope_type = EnvelopeType::Pee;
        data.accounts.push(pee);
        data.entries.push(entry("l", "livret", "2026-02-28", 130.0, 21_620.0));
        data.entries.push(entry("p1", "pee", "2026-05-07", 1_400.0, 9_480.0));
        data.entries.push(entry("p2", "pee", "2026-10-03", 0.0, 9_533.65));
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-11-11"));
        let all = perf.all.unwrap();
        assert_eq!(all.return_span_days, Some(188));
        assert!((all.gain_eur - 53.65).abs() < 1e-6);
        assert!((all.return_cumulative.unwrap() - 0.5659).abs() < 1e-3);
        // 1A / YTD clamp to the same first investment observation.
        assert_eq!(perf.y1.unwrap().return_span_days, Some(188));
    }

    #[test]
    fn period_perf_all_falls_back_to_lifetime_only_when_nothing_is_datable() {
        // No entry, no position: nothing grounds a window, the lifetime gain
        // (vs total versé, without any rate) is all we can say.
        let mut data = invest_data();
        data.accounts[0].total_deposits = Some(800.0);
        data.property_updates.clear();
        let (points, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        assert!(points.is_empty());
        let all = perf.all.unwrap();
        assert!((all.gain_eur - 200.0).abs() < 1e-9);
        assert!(all.return_annualized.is_none() && all.return_span_days.is_none());
    }

    #[test]
    fn period_perf_exposes_money_weighted_return() {
        let mut data = invest_data(); // PEA "pea"
        // 1000 € au début de la fenêtre y1 (= today − 12 mois), 1100 € à today, 0 versement.
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2025-06-11"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 0.0, balance: 1100.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11"); // y1 window start = 2025-06-11 (= grounded, pas de clamp)
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let y1 = perf.y1.unwrap();
        let ann = y1.return_annualized.expect("return_annualized attendu");
        assert!((ann - 10.0).abs() < 0.1, "attendu ~10 %/an, obtenu {ann}");
        // invariance cumulé = (1+r)^T − 1, T = 365/365 = 1 an → cumulé ≈ annualisé ici
        let cum = y1.return_cumulative.expect("return_cumulative attendu");
        let expected_cum = ((1.0 + ann / 100.0).powf(365.0 / 365.0) - 1.0) * 100.0;
        assert!((cum - expected_cum).abs() < 1e-6, "cumulé = (1+r)^T − 1 (à T=1 an, ≈ annualisé): {cum}");
    }

    #[test]
    fn period_perf_all_cumulative_compounds_over_multiple_years() {
        // 1000 € il y a 2 ans, 1210 € aujourd'hui, aucun versement :
        // XIRR annualisé = 10 %/an ; cumulé = (1,1² − 1) = 21 % — le cumulé ≠ l'annualisé
        // prouve que la composition (1+r)^T est bien appliquée.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2024-06-11"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 0.0, balance: 1210.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let all = perf.all.unwrap();
        let ann = all.return_annualized.expect("all.return_annualized");
        let cum = all.return_cumulative.expect("all.return_cumulative");
        assert!((ann - 10.0).abs() < 0.15, "annualisé ~10 %/an attendu, obtenu {ann}");
        assert!((cum - 21.0).abs() < 0.30, "cumulé ~21 % attendu (composition sur 2 ans), obtenu {cum}");
        assert!(cum > ann + 5.0, "le cumulé doit nettement dépasser l'annualisé sur >1 an");
    }

    #[test]
    fn perf_exposes_span_days() {
        // 1000 € il y a 2 ans, 1210 € aujourd'hui.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2024-06-11"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 0.0, balance: 1210.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert_eq!(perf.all.unwrap().return_span_days, Some(730)); // 2 ans
        let account_history = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today).2;
        let returns = account_returns(&data, &account_history, today);
        assert_eq!(returns.get("pea").unwrap().return_span_days, Some(730));
    }

    #[test]
    fn livret_accounts_are_in_total_but_not_in_perf() {
        let mut data = invest_data();
        data.accounts[0].envelope_type = EnvelopeType::LivretA;
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 500.0, balance: 1500.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let (points, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        assert!((points.last().unwrap().total - 1500.0).abs() < 1e-9);
        assert!(perf.all.is_none()); // no investment account → no perf
        assert!(perf.m1.is_none());
        assert!(perf.m3.is_none());
        assert!(perf.y1.is_none());
    }

    #[test]
    fn perf_windows_ignore_the_fabricated_pre_data_past() {
        // Régis 2026-06-12 shape: initial_balance is an OLD TOTAL (12_500),
        // a recent entry shows the real cash (1_606), month-end snapshots exist
        // for April/May, but quantities are only DATED from 2026-06-01.
        // Snapshots before the first dated quantity are back-projections
        // (valued with the shares held when they were created): not anchors.
        let mut data = invest_data();
        data.accounts[0].initial_balance = 12_500.0;
        data.entries.push(entry("e1", "pea", "2026-05-30", 2_250.0, 1_606.0));
        data.positions = vec![pos("BNP.PA", 100.0, vec![(d("2026-06-01"), 100.0)])];
        data.portfolio_snapshots.insert("2026-04_pea".into(), 5_300.0);
        data.portfolio_snapshots.insert("2026-05_pea".into(), 15_000.0);
        let prices = prices_with("BNP.PA", &[("2026-04-01", 50.0), ("2026-05-29", 50.0), ("2026-06-01", 150.0), ("2026-06-11", 152.0)]);
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 15_200.0);
        let today = d("2026-06-12");

        let (points, perf, _) = compute_history(&data, &prices, &live, today);

        // Grounded at the first dated quantity (06-01), not at a snapshot month.
        assert_eq!(points.first().unwrap().date, d("2026-06-01"));
        // y1 clamps to 06-01: V_start = 1_606 + 100 × 150 = 16_606 ;
        // V_end = 1_606 + 15_200 → gain +200, never the −10 % of the fabricated 12_500.
        let y1 = perf.y1.unwrap();
        assert!((y1.gain_eur - 200.0).abs() < 1e-6, "{:?}", y1);
    }

    #[test]
    fn entries_predating_the_coverage_keep_real_cash_at_grounded_date() {
        // grounded = first dated quantity (2026-04-01) postdates the first
        // entry: the synthetic initial_balance point of the cash series must
        // not land mid-series and shadow the real cash observed in January.
        let mut data = invest_data();
        data.accounts[0].initial_balance = 12_500.0;
        data.entries.push(entry("e1", "pea", "2026-01-15", 0.0, 1_000.0));
        data.positions = vec![pos("BNP.PA", 100.0, vec![(d("2026-04-01"), 100.0)])];
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 1_100.0);
        let (points, _, _) = compute_history(&data, &PriceHistory::default(), &live, d("2026-06-12"));
        assert_eq!(points.first().unwrap().date, d("2026-04-01"));
        // cash = the real January balance held (1_000), not 12_500 ; titres = 100 × avg_cost 10
        assert!((points.first().unwrap().total - (1_000.0 + 1_000.0)).abs() < 1e-9);
    }

    #[test]
    fn account_grounded_mid_window_counts_first_value_as_versement() {
        // Two invest accounts; the second one enters tracking inside the window:
        // its first observed value must be subtracted like a versement.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-01-01"),
            contribution: 0.0, balance: 1_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let mut cto = make_account("cto", 0.0);
        cto.envelope_type = EnvelopeType::Cto;
        data.accounts.push(cto);
        data.entries.push(Entry {
            id: "e2".into(), account_id: "cto".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 5_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-12");
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        // 1M window (since 05-12): pea flat 1_000 contributes nothing; the CTO's 5_000
        // appears mid-window but is offset as a tracking-entry versement → gain ≈ 0.
        let m1 = perf.m1.unwrap();
        assert!(m1.gain_eur.abs() < 1e-6, "tracking entry counted as gain: {:?}", m1);
    }

    #[test]
    fn positions_ground_at_their_first_dated_quantity() {
        // An entry older than the lines themselves may be the TOTAL account
        // value (balance typed before any position existed): cash + titres is
        // only meaningful from the first dated quantity.
        let mut data = invest_data();
        data.accounts[0].initial_balance = 12_500.0;
        data.entries.push(entry("e1", "pea", "2026-05-30", 0.0, 1_606.0));
        data.positions = vec![pos("BNP.PA", 10.0, vec![(d("2026-06-12"), 10.0)])];
        // no snapshots, no live value
        let (points, _, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-12"));
        assert_eq!(points.first().unwrap().date, d("2026-06-12"));
        // cash 1_606 held (not the stale 12_500 total) + 10 × avg_cost 10
        assert!((points.first().unwrap().total - 1_706.0).abs() < 1e-9);
    }

    #[test]
    fn account_history_starts_at_each_accounts_grounded_date() {
        let mut data = invest_data(); // pea, initial 1000
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-05-01"),
            contribution: 0.0, balance: 1_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let mut cto = make_account("cto", 0.0);
        cto.envelope_type = EnvelopeType::Cto;
        data.accounts.push(cto);
        data.entries.push(Entry {
            id: "e2".into(), account_id: "cto".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 5_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let (out, _, accounts_hist) =
            compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-12"));
        let _ = out;
        let pea = accounts_hist.get("pea").unwrap();
        let cto = accounts_hist.get("cto").unwrap();
        assert_eq!(pea.first().unwrap().date, d("2026-05-01"));
        assert_eq!(cto.first().unwrap().date, d("2026-06-01")); // nothing before grounding
        assert!((cto.first().unwrap().total - 5_000.0).abs() < 1e-9);
    }

    #[test]
    fn account_history_undatable_account_publishes_flat_value_every_day() {
        // Account with no entries/anchors (grounded = None) is real but static:
        // it must publish its flat initial_balance on every day of the series.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 1_100.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.accounts.push(make_account("vieux-livret", 2_000.0)); // no entries
        let (points, _, accounts_hist) =
            compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        let flat = accounts_hist.get("vieux-livret").unwrap();
        assert_eq!(flat.len(), points.len()); // every day of the series
        assert!(flat.iter().all(|p| (p.total - 2_000.0).abs() < 1e-9));
    }

    #[test]
    fn account_history_cash_step_holds_no_interpolated_dip() {
        // Regression: cash changes in discrete steps (on transaction dates), so a
        // balance drop entered on day 3 must NOT be smeared back onto day 2 by
        // linear interpolation. Real bug: a PEA cash entry of 1700.53 (Jul 25)
        // then 766.88 (Jul 27, cash spent on shares) fabricated a ~466 € dip on
        // Jul 26 (a Sunday with no entry). Reduced here to a cash-only account.
        let mut data = base_data();
        let mut livret = make_account("livret", 1_000.0);
        livret.envelope_type = EnvelopeType::LivretA;
        data.accounts.push(livret);
        data.entries.push(Entry {
            id: "a".into(), account_id: "livret".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 1_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "b".into(), account_id: "livret".into(), date: d("2026-06-03"),
            contribution: 0.0, balance: 0.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let (_pts, _perf, ah) =
            compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-03"));
        let hist = ah.get("livret").unwrap();
        let day2 = hist.iter().find(|p| p.date == d("2026-06-02")).unwrap();
        // Step-hold: last known balance (1000), NOT the interpolated 500.
        assert!((day2.total - 1_000.0).abs() < 1e-9, "expected step-held 1000, got {}", day2.total);
    }

    #[test]
    fn value_at_hold_carries_last_known_forward() {
        let s = DatedSeries::from_points(vec![(d("2026-06-01"), 1_000.0), (d("2026-06-03"), 0.0)]);
        assert_eq!(s.value_at_hold(d("2026-05-31")), Some(1_000.0)); // before first → clamp low
        assert_eq!(s.value_at_hold(d("2026-06-01")), Some(1_000.0));
        assert_eq!(s.value_at_hold(d("2026-06-02")), Some(1_000.0)); // held, NOT interpolated 500
        assert_eq!(s.value_at_hold(d("2026-06-03")), Some(0.0));
        assert_eq!(s.value_at_hold(d("2026-06-10")), Some(0.0)); // after last → clamp high
        assert_eq!(DatedSeries::from_points(vec![]).value_at_hold(d("2026-06-02")), None);
    }

    // --- compute_dividends tests ---

    #[test]
    fn dividends_received_uses_shares_at_ex_date() {
        let mut data = invest_data();
        data.positions = vec![pos("BNP.PA", 42.0, vec![(d("2026-01-01"), 35.0), (d("2026-06-01"), 42.0)])];
        let mut prices = PriceHistory::default();
        prices.merge_dividends("BNP.PA", vec![
            crate::price_history::DividendEvent { date: d("2026-05-20"), amount: 4.6 },  // 35 shares held
            crate::price_history::DividendEvent { date: d("2025-05-20"), amount: 4.0 },  // history doesn't cover → skipped
        ]);
        let received = compute_dividends(&data, &prices);
        assert_eq!(received.len(), 1);
        assert!((received[0].amount - 35.0 * 4.6).abs() < 1e-9);
        assert_eq!(received[0].account_id, "pea");
    }

    #[test]
    fn empty_data_yields_empty_history() {
        let data = invest_data();
        let (points, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-11"));
        assert!(points.is_empty());
        assert!(perf.m1.is_none());
    }

    #[test]
    fn brand_new_position_account_grounds_to_first_entry_not_today() {
        let mut data = invest_data();
        data.entries.push(crate::storage::Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-01"),
            contribution: 0.0, balance: 500.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.positions = vec![pos("BNP.PA", 10.0, vec![(d("2026-06-01"), 10.0)])];
        // no past month-end snapshot; only a live value for today
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 800.0);
        let prices = prices_with("BNP.PA", &[("2026-06-01", 80.0), ("2026-06-11", 80.0)]);
        let (points, _, _) = compute_history(&data, &prices, &live, d("2026-06-12"));
        // grounded to the first entry, not collapsed to a single today point
        assert_eq!(points.first().unwrap().date, d("2026-06-01"));
        assert!(points.len() > 1);
    }

    #[test]
    fn period_perf_exposes_ytd_window() {
        // YTD must be a Some(PerfStat) with the same shape as the month windows
        // when there is investment history within the current calendar year, and
        // None without any investment account (parallels y1).
        let year = chrono::Local::now().year();
        let today = NaiveDate::from_ymd_opt(year, 6, 15).unwrap();

        // Investment account: a balance anchor earlier this year + a contribution
        // during the year + a live value today.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(year, 2, 1).unwrap(),
            contribution: 0.0, balance: 1_000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(year, 4, 1).unwrap(),
            contribution: 200.0, balance: 1_300.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let (_pts, perf, _ah) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert!(perf.ytd.is_some(), "ytd should be computed when there is investment history");
        let ytd = perf.ytd.unwrap();
        // gain = V_end − V_start(Jan 1, clamped to data start) − versements(window)
        assert!(ytd.gain_eur.is_finite());

        // No investment accounts → ytd is None (parallels y1).
        let mut no_invest = base_data();
        let mut livret = make_account("livret-a", 5_000.0);
        livret.envelope_type = EnvelopeType::LivretA;
        no_invest.accounts.push(livret);
        no_invest.entries.push(Entry {
            id: "l1".into(), account_id: "livret-a".into(),
            date: NaiveDate::from_ymd_opt(year, 3, 1).unwrap(),
            contribution: 500.0, balance: 5_500.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let (_a, perf2, _b) = compute_history(&no_invest, &PriceHistory::default(), &HashMap::new(), today);
        assert!(perf2.ytd.is_none());
    }

    #[test]
    fn anchored_value_does_not_amplify_when_shares_changed() {
        // Régis 2026-06-13 shape: the snapshot anchor value (May shares) and the
        // current-shares index diverge, so (v2-v1) is large while the index is
        // nearly flat between anchors. The OLD affine amplified this ~100× into a
        // wild (even negative) plunge mid-window. The ratio-modulation keeps the
        // value bounded near the anchor band.
        let prices = prices_with("X", &[("2026-01-01", 10.0), ("2026-01-06", 9.5), ("2026-01-11", 10.1)]);
        let positions = vec![pos("X", 100.0, vec![])];
        let anchors = vec![(d("2026-01-01"), 1000.0), (d("2026-01-11"), 2000.0)];
        let v = anchored_invest_value(&positions, &prices, &anchors, d("2026-01-06")).unwrap();
        // Old affine: 1000 + (950-1000)*(2000-1000)/(1010-1000) = -4000 (absurd).
        assert!(v > 1000.0 && v < 2000.0, "amplified out of the anchor band: {v}");
        // ~ linear path (1500) modulated by the ~5.5% index deviation below its line.
        assert!((v - 1418.0).abs() < 30.0, "unexpected value: {v}");
    }

    // --- valorisation datée (audit « rendement d'Eva », 2026-11-11) ---

    fn entry(id: &str, acc: &str, date: &str, contribution: f64, balance: f64) -> Entry {
        Entry {
            id: id.into(), account_id: acc.into(), date: d(date), contribution, balance, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        }
    }

    #[test]
    fn pre_positions_total_is_not_double_counted_with_a_back_projected_snapshot() {
        // Eva 2026-11 shape: the PEA was tracked as ONE balance (3_800 on 05-31 =
        // cash + titres) until the lines were typed in on 06-15. The May snapshot
        // was created that day, valuing the lines at the 05-29 close (1_711,34):
        // grounding at 05-31 gave V0 = 3_800 + 1_711,34 = 5_511,34.
        let mut data = invest_data();
        data.accounts[0].initial_balance = 2_015.0;
        data.entries.push(entry("a", "pea", "2026-02-28", 275.0, 2_290.0));
        data.entries.push(entry("b", "pea", "2026-05-31", 0.0, 3_800.0));
        data.entries.push(entry("c", "pea", "2026-06-15", 450.0, 4_250.0));
        data.entries.push(entry("d", "pea", "2026-06-15", 0.0, 583.91));
        data.positions = vec![pos("SEL.PA", 73.0, vec![(d("2026-06-15"), 73.0)])];
        data.portfolio_snapshots.insert("2026-05_pea".into(), 73.0 * 23.443);
        let prices = prices_with("SEL.PA", &[("2026-05-29", 23.443), ("2026-06-15", 23.594), ("2026-11-10", 25.105)]);
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 73.0 * 25.105);
        let today = d("2026-11-11");
        let (_, _, ah) = compute_history(&data, &prices, &live, today);
        let first = ah["pea"].first().unwrap();
        assert_eq!(first.date, d("2026-06-15"));
        assert!((first.total - (583.91 + 73.0 * 23.594)).abs() < 1e-6, "V0 = {}", first.total);
        let r = &account_returns(&data, &ah, today)["pea"];
        assert!((r.gain_eur - 73.0 * (25.105 - 23.594)).abs() < 1e-6, "{:?}", r); // +110,30 €
        assert!(r.return_cumulative.unwrap() > 0.0);
    }

    #[test]
    fn line_created_after_coverage_held_zero_before_no_fabricated_dip() {
        // Régis shape: a new line bought on 06-20 (cash −100 the same day).
        // Direct valuation used to return None for the WHOLE account until the
        // newest line's first event, so the curve fell back to anchors and showed
        // a dip on each purchase day (cash down, titres not up).
        let mut data = invest_data();
        data.entries.push(entry("a", "pea", "2026-06-01", 0.0, 1_000.0));
        data.entries.push(entry("b", "pea", "2026-06-20", 0.0, 900.0));
        data.positions = vec![
            pos("A", 10.0, vec![(d("2026-06-01"), 10.0)]),
            pos("B", 5.0, vec![(d("2026-06-20"), 5.0)]),
        ];
        let mut prices = prices_with("A", &[("2026-06-01", 10.0)]);
        prices.merge_prices("B", [(d("2026-06-01"), 20.0)].into_iter().collect());
        assert_eq!(direct_invest_value(&data.positions, &prices, d("2026-06-10")), Some(100.0)); // B = 0
        assert_eq!(direct_invest_value(&data.positions, &prices, d("2026-05-31")), None); // pre-coverage
        let (_, _, ah) = compute_history(&data, &prices, &HashMap::new(), d("2026-06-30"));
        let v = |s: &str| ah["pea"].iter().find(|p| p.date == d(s)).unwrap().total;
        assert!((v("2026-06-19") - 1_100.0).abs() < 1e-9);
        assert!((v("2026-06-20") - 1_100.0).abs() < 1e-9, "purchase must be value-neutral");
    }

    #[test]
    fn account_never_reobserved_has_no_rate() {
        // Eva's PER: one entry on 05-31, nothing since → no « +0,0 % » rendement.
        let mut data = invest_data();
        data.accounts[0].envelope_type = EnvelopeType::Per;
        data.entries.push(entry("a", "pea", "2026-05-31", 0.0, 3_000.0));
        let today = d("2026-11-11");
        let (_, _, ah) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert!(!account_returns(&data, &ah, today).contains_key("pea"));
        // Re-observed later, even unchanged: the flat value is now a real 0 %.
        data.entries.push(entry("b", "pea", "2026-10-31", 0.0, 3_000.0));
        let (_, _, ah) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert!(account_returns(&data, &ah, today).contains_key("pea"));
    }

    #[test]
    fn same_day_entries_resolve_by_insertion_order_not_modified_at() {
        // One rule shared with the front (lastCash): among same-day entries the
        // last one in the vector wins — an edit keeps its slot, so correcting the
        // morning entry afterwards must not promote it over the evening one.
        let mut data = invest_data();
        let mut morning = entry("a", "pea", "2026-06-15", 0.0, 4_250.0);
        morning.modified_at = chrono::DateTime::<chrono::Utc>::from_timestamp(1_781_000_000, 0).unwrap();
        data.entries.push(morning);
        data.entries.push(entry("b", "pea", "2026-06-15", 0.0, 583.91));
        let (_, _, ah) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-20"));
        assert!((ah["pea"].last().unwrap().total - 583.91).abs() < 1e-9);
        assert!((crate::storage::latest_balance(&data, &data.accounts[0]) - 583.91).abs() < 1e-9);
    }

    // --- snapshots de fin de mois (création paresseuse, commands/mod.rs) ---

    #[test]
    fn snapshot_skips_month_before_first_dated_quantity() {
        // Lines typed in on 06-15: the May snapshot, created on 06-15, used to
        // value them at the 05-29 close as if they had been held then.
        let a = pos("SEL.PA", 73.0, vec![(d("2026-06-15"), 73.0)]);
        let b = pos("ESE.PA", 22.0, vec![(d("2026-06-15"), 22.0)]);
        let closes: HashMap<String, f64> = [("SEL.PA".to_string(), 23.443), ("ESE.PA".to_string(), 29.0)].into();
        assert_eq!(month_end_snapshot_value(&[&a, &b], &closes, d("2026-05-31")), None);
        assert!(month_end_snapshot_value(&[&a, &b], &closes, d("2026-06-30")).is_some());
    }

    #[test]
    fn snapshot_values_shares_held_at_month_end() {
        // Bought 5 more on 06-02 and a new line on 06-10, before the June visit
        // that creates the May snapshot: May must use the quantities of 05-31.
        let a = pos("A", 15.0, vec![(d("2026-03-01"), 10.0), (d("2026-06-02"), 15.0)]);
        let b = pos("B", 4.0, vec![(d("2026-06-10"), 4.0)]); // not held yet → 0
        let legacy = pos("L", 3.0, vec![]); // undated → current shares (legacy)
        let closes: HashMap<String, f64> = [("A".to_string(), 20.0), ("B".to_string(), 30.0)].into();
        let v = month_end_snapshot_value(&[&a, &b, &legacy], &closes, d("2026-05-31")).unwrap();
        // 10 × 20 + 0 × 30 + 3 × avg_cost 10 (unpriced)
        assert!((v - 230.0).abs() < 1e-9, "{v}");
    }

    #[test]
    fn legacy_undated_positions_keep_the_anchored_path() {
        // A line without any shares_history (legacy, not seeded yet) leaves the
        // account undated: the month-end snapshots stay anchors, as before.
        let mut data = invest_data();
        data.entries.push(entry("a", "pea", "2026-04-15", 0.0, 100.0));
        data.positions = vec![pos("A", 10.0, vec![(d("2026-06-01"), 10.0)]), pos("L", 3.0, vec![])];
        data.portfolio_snapshots.insert("2026-04_pea".into(), 500.0);
        assert_eq!(coverage_start(&data.positions), None);
        let (_, _, ah) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), d("2026-06-30"));
        let first = ah["pea"].first().unwrap();
        assert_eq!(first.date, d("2026-04-30"));
        assert!((first.total - (100.0 + 500.0)).abs() < 1e-9);
    }

    #[test]
    fn xirr_simple_one_year_ten_percent() {
        // -1000 à t0, +1100 un an plus tard → ~10 %/an
        let cfs = vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1100.0)];
        let r = xirr(&cfs).unwrap();
        assert!((r - 0.10).abs() < 1e-4, "attendu ~0.10, obtenu {r}");
    }

    #[test]
    fn xirr_multiple_contributions() {
        // apport initial + un versement à mi-année + valeur finale
        let cfs = vec![
            (d("2025-01-01"), -1000.0),
            (d("2025-07-01"), -500.0),
            (d("2026-01-01"), 1650.0),
        ];
        let r = xirr(&cfs).unwrap();
        assert!(r > 0.0 && r < 0.5, "taux hors bande plausible: {r}");
    }

    #[test]
    fn xirr_no_sign_change_is_none() {
        // que des sorties → pas de racine → None
        assert!(xirr(&[(d("2025-01-01"), -1000.0), (d("2026-01-01"), -50.0)]).is_none());
    }

    #[test]
    fn xirr_empty_is_none() {
        assert!(xirr(&[]).is_none());
    }

    #[test]
    fn xirr_zero_span_is_none() {
        // Tous les flux le même jour (compte ouvert aujourd'hui) → aucun taux → None.
        let cfs = vec![(d("2026-06-11"), -1000.0), (d("2026-06-11"), 1000.0)];
        assert!(xirr(&cfs).is_none());
    }

    #[test]
    fn account_returns_money_weighted_per_account() {
        let mut data = invest_data(); // PEA "pea"
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2025-06-11"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 0.0, balance: 1100.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (_, _, account_history) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let returns = account_returns(&data, &account_history, today);
        let pea = returns.get("pea").expect("le PEA doit avoir un rendement");
        let ann = pea.return_annualized.expect("return_annualized attendu");
        assert!((ann - 10.0).abs() < 0.15, "attendu ~10 %/an, obtenu {ann}");
    }

    #[test]
    fn account_returns_single_day_history_has_no_rate() {
        let mut data = invest_data(); // PEA "pea"
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 1000.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
            operation_id: None,
        });
        let today = d("2026-06-11");
        let (_, _, account_history) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        // Vérifie qu'on exerce bien le chemin mono-jour (sinon le test ne teste
        // pas le bug corrigé) : la série "pea" ne doit contenir qu'aujourd'hui.
        assert_eq!(account_history["pea"].len(), 1, "la série pea doit être mono-jour pour ce test");
        let returns = account_returns(&data, &account_history, today);
        // Le compte peut être présent (rendement None) ou absent — jamais un taux fabriqué.
        if let Some(pea) = returns.get("pea") {
            assert!(pea.return_annualized.is_none(), "mono-jour ne doit pas produire de taux");
            assert!(pea.return_cumulative.is_none());
        }
    }

    // --- Benchmark : mêmes flux rejoués sur un indice ---

    /// PEA : 1 000 € au 2025-06-11, +500 € versés le 2025-12-11, 1 650 € au
    /// 2026-06-11. Indice fictif : 100 → 125 → 150.
    fn bench_case() -> (AppData, NaiveDate, HashMap<String, std::collections::BTreeMap<NaiveDate, f64>>) {
        let mut data = invest_data();
        data.entries.push(entry("e0", "pea", "2025-06-11", 0.0, 1000.0));
        data.entries.push(entry("e1", "pea", "2025-12-11", 500.0, 1550.0));
        data.entries.push(entry("e2", "pea", "2026-06-11", 0.0, 1650.0));
        let mut prices = PriceHistory::default();
        prices.merge_prices("CW8.PA", [(d("2025-06-11"), 100.0), (d("2025-12-11"), 125.0), (d("2026-06-10"), 150.0)].into_iter().collect());
        let today = d("2026-06-11");
        let (_, _, account_history) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let mut dates = crate::benchmark::replay_dates(&data, &account_history, today);
        dates.extend(crate::benchmark::flow_dates(account_returns(&data, &account_history, today).values()));
        let levels = crate::benchmark::levels_at(&prices, &dates, today, &HashMap::new());
        (data, today, levels)
    }

    #[test]
    fn account_benchmark_replays_the_same_flows_on_the_index() {
        let (data, today, levels) = bench_case();
        let (_, _, account_history) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let mut returns = account_returns(&data, &account_history, today);
        let pea = returns.get_mut("pea").unwrap();
        crate::benchmark::attach(pea, &levels);
        let b = &pea.benchmarks["CW8.PA"];
        // 1 000 € à 100 = 10 parts ; 500 € à 125 = 4 parts ; 14 parts à 150 = 2 100 €.
        assert!((b.value_end - 2100.0).abs() < 1e-6, "{}", b.value_end);
        assert!((b.gain_eur - 600.0).abs() < 1e-6);
        // Le compte a fait moins bien que l'indice sur les mêmes flux.
        assert!(b.return_cumulative.unwrap() > pea.return_cumulative.unwrap());
        // Pas d'historique pour les autres indices : rien d'inventé.
        assert!(!pea.benchmarks.contains_key("PSP5.PA"));
    }

    #[test]
    fn window_perf_carries_its_flows_for_the_benchmark() {
        let (data, today, levels) = bench_case();
        let (_, mut perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let all = perf.all.as_mut().unwrap();
        assert_eq!(all.flows.first().map(|f| f.0), Some(d("2025-06-11")));
        assert_eq!(all.flows.last().map(|f| f.0), Some(today));
        crate::benchmark::attach(all, &levels);
        assert!((all.benchmarks["CW8.PA"].value_end - 2100.0).abs() < 1e-6);
        // Les flux restent internes : jamais dans le payload.
        let json = serde_json::to_value(&*all).unwrap();
        assert!(json.get("flows").is_none());
        assert!(json["benchmarks"]["CW8.PA"]["return_cumulative"].is_number());
    }

    #[test]
    fn replay_dates_cover_window_starts_first_points_and_entries() {
        let (data, today, _) = bench_case();
        let (_, _, account_history) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        let dates = crate::benchmark::replay_dates(&data, &account_history, today);
        for s in ["2026-05-11", "2026-03-11", "2025-06-11", "2026-01-01", "2025-12-11", "2026-06-11"] {
            assert!(dates.contains(&d(s)), "{s} manquant");
        }
    }
}
