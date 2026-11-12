//! Amortized loans: schedule, outstanding principal (CRD) at any date, borrower
//! insurance by periods. Pure: no storage, no I/O.
//! Plan: docs/superpowers/plans/2026-11-12-sqlite-operations-pret.md §5, §10.

use chrono::{DateTime, Months, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoanKind {
    Amortissable,
    InFine,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DeferralKind {
    /// Interest (and insurance) only during the deferral.
    #[default]
    Partiel,
    /// Interest capitalised into the principal during the deferral.
    Total,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InsuranceMode {
    /// Fixed monthly premium (`monthly`).
    Fixed,
    /// Annual rate applied to the CRD at the start of each installment (`annual_rate`).
    RateOnCrd,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Loan {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub property_id: Option<String>,
    pub label: String,
    pub kind: LoanKind,
    pub principal: f64,
    /// Decimal (0.035 = 3.5 %). 0 = PTZ.
    pub annual_rate: f64,
    /// Total number of installments, deferral included.
    pub duration_months: u32,
    /// Funds released (déblocage).
    pub start_date: NaiveDate,
    pub first_payment_date: NaiveDate,
    #[serde(default)]
    pub deferral_months: u32,
    #[serde(default)]
    pub deferral_kind: DeferralKind,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// Outstanding principal observed on a bank statement at `date`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoanAdjustment {
    pub id: String,
    pub loan_id: String,
    pub date: NaiveDate,
    pub outstanding: f64,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// A borrower insurance contract in force from `start_date` until the next period
/// of the same loan (switching insurer opens a new period).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoanInsurancePeriod {
    pub id: String,
    pub loan_id: String,
    pub start_date: NaiveDate,
    /// Insurer.
    pub label: String,
    pub mode: InsuranceMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monthly: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub annual_rate: Option<f64>,
    #[serde(default = "epoch")]
    pub modified_at: DateTime<Utc>,
}

/// One row of the theoretical schedule. `payment = principal + interest`
/// (insurance excluded). During a total deferral the interest is capitalised:
/// `payment` is 0 and `principal` is negative (the CRD grows).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Installment {
    /// 1-based.
    pub number: u32,
    pub date: NaiveDate,
    pub payment: f64,
    pub principal: f64,
    pub interest: f64,
    pub insurance: f64,
    pub crd_after: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LoanView {
    pub loan_id: String,
    /// Regular installment after any deferral, principal + interest (interest
    /// only for an in fine loan).
    pub monthly_payment: f64,
    /// Insurance of the next installment after `today` (0 once repaid).
    pub current_insurance: f64,
    pub end_date: NaiveDate,
    /// Effective CRD (schedule corrected by the latest adjustment).
    pub crd_today: f64,
    pub capital_repaid: f64,
    /// Interest of the installments dated ≤ today (capitalised interest included).
    pub interest_paid: f64,
    pub insurance_paid: f64,
    pub total_interest: f64,
    pub total_insurance: f64,
    /// Interest + insurance over the whole loan.
    pub total_cost: f64,
    pub schedule: Vec<Installment>,
}

fn epoch() -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp(0, 0).unwrap()
}

// Upper bounds catch a percentage typed where a decimal is expected (3.5 for 0.035).
const MAX_LOAN_RATE: f64 = 0.20;
const MAX_INSURANCE_RATE: f64 = 0.05;
const MAX_DURATION_MONTHS: u32 = 480;

/// `+ 0.0` turns -0.0 into 0.0, so the front never displays "-0".
fn round_cents(x: f64) -> f64 {
    (x * 100.0).round() / 100.0 + 0.0
}

/// Date of installment `k` (1-based): first payment date + (k − 1) months,
/// clamped to the end of shorter months.
pub fn installment_date(loan: &Loan, k: u32) -> NaiveDate {
    // Offset from the first date rather than chaining months, so that
    // 31 Jan → 29 Feb → 31 Mar keeps the 31st.
    loan.first_payment_date
        .checked_add_months(Months::new(k.saturating_sub(1)))
        .unwrap_or(NaiveDate::MAX)
}

/// Regular installment (principal + interest) over the `n` months left after the deferral.
fn regular_payment(kind: LoanKind, crd: f64, r: f64, n: u32) -> f64 {
    if n == 0 {
        return 0.0;
    }
    match kind {
        LoanKind::InFine => round_cents(crd * r),
        LoanKind::Amortissable if r == 0.0 => round_cents(crd / n as f64),
        LoanKind::Amortissable => round_cents(crd * r / (1.0 - (1.0 + r).powi(-(n as i32)))),
    }
}

fn insurance_for(loan_id: &str, periods: &[LoanInsurancePeriod], date: NaiveDate, crd_before: f64) -> f64 {
    // max_by_key returns the last of equal maxima: two periods starting the same
    // day resolve to the last inserted, as same-day entries do elsewhere.
    let in_force = periods
        .iter()
        .filter(|p| p.loan_id == loan_id && p.start_date <= date)
        .max_by_key(|p| p.start_date);
    match in_force {
        None => 0.0,
        Some(p) => match p.mode {
            InsuranceMode::Fixed => round_cents(p.monthly.unwrap_or(0.0)),
            InsuranceMode::RateOnCrd => round_cents(p.annual_rate.unwrap_or(0.0) / 12.0 * crd_before),
        },
    }
}

/// Schedule and regular payment.
fn amortize(loan: &Loan, insurance: &[LoanInsurancePeriod]) -> (Vec<Installment>, f64) {
    let r = loan.annual_rate / 12.0;
    let total = loan.duration_months;
    let deferral = loan.deferral_months.min(total);
    let mut crd = round_cents(loan.principal);
    let mut regular = 0.0;
    let mut rows = Vec::with_capacity(total as usize);
    for k in 1..=total {
        let date = installment_date(loan, k);
        let interest = round_cents(crd * r);
        let principal = if k <= deferral {
            match loan.deferral_kind {
                DeferralKind::Partiel => 0.0,
                DeferralKind::Total => -interest,
            }
        } else {
            if k == deferral + 1 {
                // On the CRD at the end of the deferral: a total deferral has grown it.
                regular = regular_payment(loan.kind, crd, r, total - deferral);
            }
            match loan.kind {
                // The last installment absorbs the rounding so the CRD ends at exactly 0.
                _ if k == total => crd,
                LoanKind::InFine => 0.0,
                LoanKind::Amortissable => (regular - interest).min(crd),
            }
        };
        let principal = round_cents(principal);
        let crd_after = round_cents(crd - principal);
        rows.push(Installment {
            number: k,
            date,
            payment: round_cents(principal + interest),
            principal,
            interest,
            insurance: insurance_for(&loan.id, insurance, date, crd),
            crd_after,
        });
        crd = crd_after;
    }
    (rows, regular)
}

/// Theoretical schedule with insurance. Insurance periods of other loans are ignored.
pub fn schedule(loan: &Loan, insurance: &[LoanInsurancePeriod]) -> Vec<Installment> {
    amortize(loan, insurance).0
}

/// 0 before release, principal until the first installment, then the CRD after
/// the last installment dated ≤ `date` (an installment counts as paid on its day).
fn scheduled_crd(loan: &Loan, rows: &[Installment], date: NaiveDate) -> f64 {
    if date < loan.start_date {
        return 0.0;
    }
    match rows.partition_point(|row| row.date <= date) {
        0 => round_cents(loan.principal),
        paid => rows[paid - 1].crd_after,
    }
}

fn effective_crd(loan: &Loan, rows: &[Installment], adjustments: &[LoanAdjustment], date: NaiveDate) -> f64 {
    let scheduled = scheduled_crd(loan, rows, date);
    // An adjustment where the schedule is 0 (before release) gives no ratio: skipped.
    let ratio = adjustments
        .iter()
        .filter(|a| a.loan_id == loan.id && a.date <= date)
        .filter_map(|a| {
            let at = scheduled_crd(loan, rows, a.date);
            (at > 0.0).then_some((a.date, a.outstanding / at))
        })
        .max_by_key(|(day, _)| *day);
    match ratio {
        Some((_, ratio)) => round_cents(scheduled * ratio),
        None => scheduled,
    }
}

/// Effective CRD at `date`: the schedule rescaled by the latest adjustment dated
/// ≤ `date` (CRD × observed / scheduled at the adjustment date). Adjustments of
/// other loans are ignored.
pub fn crd_at(loan: &Loan, adjustments: &[LoanAdjustment], date: NaiveDate) -> f64 {
    let (rows, _) = amortize(loan, &[]);
    effective_crd(loan, &rows, adjustments, date)
}

fn sum_cents(rows: &[Installment], field: fn(&Installment) -> f64) -> f64 {
    round_cents(rows.iter().map(field).sum())
}

pub fn loan_view(
    loan: &Loan,
    adjustments: &[LoanAdjustment],
    insurance: &[LoanInsurancePeriod],
    today: NaiveDate,
) -> LoanView {
    let (schedule, monthly_payment) = amortize(loan, insurance);
    let crd_today = effective_crd(loan, &schedule, adjustments, today);
    let paid = schedule.partition_point(|row| row.date <= today);
    let past = &schedule[..paid];
    // Total deferral grows the CRD above the principal: nothing repaid yet, not a negative amount.
    let capital_repaid = if today < loan.start_date { 0.0 } else { round_cents((loan.principal - crd_today).max(0.0)) };
    let interest_paid = sum_cents(past, |row| row.interest);
    let insurance_paid = sum_cents(past, |row| row.insurance);
    let total_interest = sum_cents(&schedule, |row| row.interest);
    let total_insurance = sum_cents(&schedule, |row| row.insurance);
    LoanView {
        loan_id: loan.id.clone(),
        monthly_payment,
        current_insurance: schedule.get(paid).map_or(0.0, |row| row.insurance),
        end_date: schedule.last().map_or(loan.first_payment_date, |row| row.date),
        crd_today,
        capital_repaid,
        interest_paid,
        insurance_paid,
        total_interest,
        total_insurance,
        total_cost: round_cents(total_interest + total_insurance),
        schedule,
    }
}

pub fn validate_loan(loan: &Loan) -> Result<(), String> {
    if !(loan.principal.is_finite() && loan.principal > 0.0) {
        return Err("Le montant emprunté doit être supérieur à 0\u{a0}€.".into());
    }
    if !(0.0..MAX_LOAN_RATE).contains(&loan.annual_rate) {
        return Err("Le taux doit être compris entre 0\u{a0}% et 20\u{a0}%.".into());
    }
    if !(1..=MAX_DURATION_MONTHS).contains(&loan.duration_months) {
        return Err(format!("La durée doit être comprise entre 1 et {MAX_DURATION_MONTHS} mois."));
    }
    if loan.deferral_months >= loan.duration_months {
        return Err("Le différé doit être plus court que la durée du prêt.".into());
    }
    if loan.first_payment_date < loan.start_date {
        return Err("La première échéance ne peut pas précéder le déblocage des fonds.".into());
    }
    Ok(())
}

/// Only the field of the period's mode may be set, so a stored period is never ambiguous.
pub fn validate_insurance_period(period: &LoanInsurancePeriod) -> Result<(), String> {
    match period.mode {
        InsuranceMode::Fixed => {
            let Some(monthly) = period.monthly else {
                return Err("Indique le montant mensuel de l'assurance.".into());
            };
            if !(monthly.is_finite() && monthly >= 0.0) {
                return Err("Le montant de l'assurance doit être positif ou nul.".into());
            }
            if period.annual_rate.is_some() {
                return Err("Une assurance à montant fixe n'a pas de taux.".into());
            }
        }
        InsuranceMode::RateOnCrd => {
            let Some(rate) = period.annual_rate else {
                return Err("Indique le taux de l'assurance.".into());
            };
            if !(0.0..MAX_INSURANCE_RATE).contains(&rate) {
                return Err("Le taux de l'assurance doit être compris entre 0\u{a0}% et 5\u{a0}%.".into());
            }
            if period.monthly.is_some() {
                return Err("Une assurance au taux sur le restant dû n'a pas de montant fixe.".into());
            }
        }
    }
    Ok(())
}

pub fn validate_adjustment(loan: &Loan, adjustment: &LoanAdjustment) -> Result<(), String> {
    if !(adjustment.outstanding.is_finite() && adjustment.outstanding >= 0.0) {
        return Err("Le restant dû ne peut pas être négatif.".into());
    }
    if adjustment.date < loan.start_date {
        return Err("La correction ne peut pas précéder le déblocage du prêt.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    fn loan(principal: f64, annual_rate: f64, duration_months: u32) -> Loan {
        Loan {
            id: "L1".into(),
            property_id: Some("P1".into()),
            label: "Prêt principal".into(),
            kind: LoanKind::Amortissable,
            principal,
            annual_rate,
            duration_months,
            start_date: d(2024, 1, 10),
            first_payment_date: d(2024, 2, 5),
            deferral_months: 0,
            deferral_kind: DeferralKind::Partiel,
            modified_at: epoch(),
        }
    }

    fn fixed(id: &str, start: NaiveDate, monthly: f64) -> LoanInsurancePeriod {
        LoanInsurancePeriod {
            id: id.into(),
            loan_id: "L1".into(),
            start_date: start,
            label: "Banque".into(),
            mode: InsuranceMode::Fixed,
            monthly: Some(monthly),
            annual_rate: None,
            modified_at: epoch(),
        }
    }

    fn on_crd(id: &str, start: NaiveDate, annual_rate: f64) -> LoanInsurancePeriod {
        LoanInsurancePeriod {
            id: id.into(),
            loan_id: "L1".into(),
            start_date: start,
            label: "Délégation".into(),
            mode: InsuranceMode::RateOnCrd,
            monthly: None,
            annual_rate: Some(annual_rate),
            modified_at: epoch(),
        }
    }

    fn adj(id: &str, date: NaiveDate, outstanding: f64) -> LoanAdjustment {
        LoanAdjustment { id: id.into(), loan_id: "L1".into(), date, outstanding, modified_at: epoch() }
    }

    fn cents(x: f64) -> i64 {
        (x * 100.0).round() as i64
    }

    fn sum(rows: &[Installment], f: impl Fn(&Installment) -> f64) -> f64 {
        (rows.iter().map(f).sum::<f64>() * 100.0).round() / 100.0
    }

    /// Every row keeps payment = principal + interest and chains the CRD.
    fn assert_consistent(l: &Loan, rows: &[Installment]) {
        assert_eq!(rows.len() as u32, l.duration_months);
        let mut crd = l.principal;
        for (i, row) in rows.iter().enumerate() {
            assert_eq!(row.number, i as u32 + 1);
            assert_eq!(cents(row.payment), cents(row.principal + row.interest), "row {}", row.number);
            assert_eq!(cents(row.crd_after), cents(crd - row.principal), "row {}", row.number);
            crd = row.crd_after;
        }
        assert_eq!(rows.last().unwrap().crd_after, 0.0);
    }

    // --- Amortization -------------------------------------------------------

    #[test]
    fn mortgage_200k_at_3_5_over_20_years_matches_closed_form() {
        let l = loan(200_000.0, 0.035, 240);
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);

        let r: f64 = 0.035 / 12.0;
        let exact = 200_000.0 * r / (1.0 - (1.0 + r).powi(-240));
        assert_eq!(cents(exact), 115_992);
        assert!(rows[..239].iter().all(|row| row.payment == 1159.92));

        assert_eq!((rows[0].interest, rows[0].principal, rows[0].crd_after), (583.33, 576.59, 199_423.41));
        assert_eq!((rows[239].payment, rows[239].principal, rows[239].interest), (1159.78, 1156.41, 3.37));

        // Closed-form balance after k payments, with the unrounded payment.
        for k in [1, 60, 120, 180, 239] {
            let g = (1.0 + r).powi(k);
            let closed = 200_000.0 * g - exact * (g - 1.0) / r;
            assert!((rows[k as usize - 1].crd_after - closed).abs() < 0.5, "k={k}");
        }
        assert_eq!(rows[119].crd_after, 117_298.78);

        let total_interest = sum(&rows, |row| row.interest);
        assert_eq!(total_interest, 78_380.66);
        assert!((total_interest - (exact * 240.0 - 200_000.0)).abs() < 1.0);
        assert_eq!(sum(&rows, |row| row.payment), 278_380.66);
    }

    #[test]
    fn mortgage_over_25_years_matches_plan_reference() {
        let l = loan(200_000.0, 0.035, 300);
        let view = loan_view(&l, &[], &[], d(2024, 1, 1));
        assert_eq!(view.monthly_payment, 1001.25);
        assert_eq!(view.total_interest, 100_373.59);
        assert_consistent(&l, &view.schedule);
    }

    #[test]
    fn ptz_at_zero_rate_repays_principal_evenly() {
        let l = loan(40_000.0, 0.0, 240);
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        assert!(rows.iter().all(|row| row.interest == 0.0));
        assert!(rows[..239].iter().all(|row| row.payment == 166.67));
        assert_eq!(rows[239].payment, 165.87);
        assert_eq!(loan_view(&l, &[], &[], d(2024, 1, 1)).total_cost, 0.0);
    }

    #[test]
    fn ptz_with_total_deferral_keeps_crd_flat_then_amortizes() {
        let mut l = loan(30_000.0, 0.0, 180);
        l.deferral_months = 60;
        l.deferral_kind = DeferralKind::Total;
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        for row in &rows[..60] {
            assert_eq!((row.payment, row.principal, row.interest, row.crd_after), (0.0, 0.0, 0.0, 30_000.0));
            // No "-0" in the JSON sent to the front.
            assert!(row.principal.is_sign_positive());
        }
        assert!(rows[60..].iter().all(|row| row.payment == 250.0));
        assert_eq!(loan_view(&l, &[], &[], d(2024, 1, 1)).monthly_payment, 250.0);
    }

    #[test]
    fn partial_deferral_pays_interest_only_then_amortizes_over_remaining_months() {
        let mut l = loan(100_000.0, 0.03, 120);
        l.deferral_months = 12;
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        for row in &rows[..12] {
            assert_eq!((row.payment, row.principal, row.interest, row.crd_after), (250.0, 0.0, 250.0, 100_000.0));
        }
        let r: f64 = 0.03 / 12.0;
        let exact = 100_000.0 * r / (1.0 - (1.0 + r).powi(-108));
        assert_eq!(cents(exact), 105_769);
        assert!(rows[12..119].iter().all(|row| row.payment == 1057.69));
        assert_eq!(rows[12].crd_after, 99_192.31);
        assert_eq!(rows[119].payment, 1058.2);
        assert_eq!(sum(&rows, |row| row.interest), 17_231.03);
    }

    #[test]
    fn total_deferral_capitalises_interest() {
        let mut l = loan(100_000.0, 0.03, 120);
        l.deferral_months = 12;
        l.deferral_kind = DeferralKind::Total;
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        let mut crd = 100_000.0;
        for row in &rows[..12] {
            assert_eq!(row.payment, 0.0);
            assert_eq!(row.principal, -row.interest);
            assert_eq!(cents(row.crd_after), cents(crd + row.interest));
            crd = row.crd_after;
        }
        assert_eq!(rows[0].interest, 250.0);
        assert_eq!(rows[11].crd_after, 103_041.59);

        // Payment computed on the capitalised principal over the 108 remaining months.
        let r: f64 = 0.03 / 12.0;
        let exact = 103_041.59 * r / (1.0 - (1.0 + r).powi(-108));
        let view = loan_view(&l, &[], &[], d(2024, 1, 1));
        assert_eq!(cents(view.monthly_payment), cents(exact));
        assert_eq!(view.monthly_payment, 1089.86);
        assert_eq!(view.total_interest, 17_705.47);
        // Capitalised interest is repaid later, so total payments − principal = interest.
        assert_eq!(sum(&rows, |row| row.payment), 117_705.47);
    }

    #[test]
    fn in_fine_pays_interest_then_principal_at_the_end() {
        let mut l = loan(100_000.0, 0.024, 60);
        l.kind = LoanKind::InFine;
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        for row in &rows[..59] {
            assert_eq!((row.payment, row.principal, row.interest, row.crd_after), (200.0, 0.0, 200.0, 100_000.0));
        }
        assert_eq!((rows[59].payment, rows[59].principal, rows[59].interest), (100_200.0, 100_000.0, 200.0));
        let view = loan_view(&l, &[], &[], d(2024, 1, 1));
        assert_eq!(view.monthly_payment, 200.0);
        assert_eq!(view.total_interest, 12_000.0);
    }

    #[test]
    fn single_installment_loan_repays_everything_at_once() {
        let l = loan(1_000.0, 0.12, 1);
        let rows = schedule(&l, &[]);
        assert_consistent(&l, &rows);
        assert_eq!((rows[0].payment, rows[0].interest), (1010.0, 10.0));
        assert_eq!(loan_view(&l, &[], &[], d(2024, 1, 1)).monthly_payment, 1010.0);
    }

    // --- Dates --------------------------------------------------------------

    #[test]
    fn installments_on_the_31st_clamp_to_month_end_and_keep_the_day() {
        let mut l = loan(10_000.0, 0.02, 14);
        l.start_date = d(2027, 12, 15);
        l.first_payment_date = d(2028, 1, 31);
        let dates: Vec<NaiveDate> = schedule(&l, &[]).iter().map(|row| row.date).collect();
        assert_eq!(dates[0], d(2028, 1, 31));
        assert_eq!(dates[1], d(2028, 2, 29)); // leap year
        assert_eq!(dates[2], d(2028, 3, 31));
        assert_eq!(dates[3], d(2028, 4, 30));
        assert_eq!(dates[13], d(2029, 2, 28));
        assert_eq!(installment_date(&l, 3), d(2028, 3, 31));
        assert_eq!(loan_view(&l, &[], &[], d(2028, 1, 1)).end_date, d(2029, 2, 28));
    }

    // --- Insurance ----------------------------------------------------------

    #[test]
    fn insurance_switch_changes_only_insurance_and_total_cost() {
        let l = loan(200_000.0, 0.035, 240);
        let switch = d(2027, 6, 1);
        let before = [fixed("I1", d(2024, 1, 10), 45.0)];
        let after = [fixed("I1", d(2024, 1, 10), 45.0), on_crd("I2", switch, 0.0012)];

        let a = schedule(&l, &before);
        let b = schedule(&l, &after);
        for (x, y) in a.iter().zip(&b) {
            assert_eq!((x.date, x.payment, x.principal, x.interest, x.crd_after), (y.date, y.payment, y.principal, y.interest, y.crd_after));
            assert_eq!(x.insurance, 45.0);
            if y.date < switch {
                assert_eq!(y.insurance, 45.0);
            } else {
                let crd_before = y.crd_after + y.principal;
                assert_eq!(cents(y.insurance), cents(0.0012 / 12.0 * crd_before));
            }
        }
        // 2027-06-05: first installment under the new contract.
        let first_new = b.iter().find(|row| row.date >= switch).unwrap();
        assert_eq!(first_new.date, d(2027, 6, 5));
        assert!(first_new.insurance < 45.0);

        let va = loan_view(&l, &[], &before, d(2030, 1, 1));
        let vb = loan_view(&l, &[], &after, d(2030, 1, 1));
        assert_eq!(va.crd_today, vb.crd_today);
        assert_eq!(va.total_interest, vb.total_interest);
        assert_eq!(va.total_insurance, 45.0 * 240.0);
        assert!(vb.total_insurance < va.total_insurance);
        assert_eq!(cents(vb.total_cost), cents(vb.total_interest + vb.total_insurance));
        assert_eq!(cents(vb.total_cost - va.total_cost), cents(vb.total_insurance - va.total_insurance));
    }

    #[test]
    fn insurance_applies_only_from_its_start_and_only_to_its_loan() {
        let l = loan(100_000.0, 0.03, 120);
        let mut other = fixed("X", d(2020, 1, 1), 99.0);
        other.loan_id = "L2".into();
        let periods = [other, fixed("I1", d(2024, 4, 1), 20.0)];
        let rows = schedule(&l, &periods);
        // 2024-02-05 and 2024-03-05 precede the contract.
        assert_eq!((rows[0].insurance, rows[1].insurance, rows[2].insurance), (0.0, 0.0, 20.0));
    }

    #[test]
    fn insurance_is_charged_during_deferral() {
        let mut l = loan(100_000.0, 0.03, 120);
        l.deferral_months = 12;
        l.deferral_kind = DeferralKind::Total;
        let rows = schedule(&l, &[on_crd("I1", d(2024, 1, 1), 0.0048)]);
        assert_eq!(rows[0].insurance, 40.0); // 0.48 % / 12 × 100 000
        assert_eq!(rows[1].insurance, 40.1); // CRD grew to 100 250
    }

    #[test]
    fn same_day_insurance_periods_resolve_to_the_last_inserted() {
        let l = loan(100_000.0, 0.03, 12);
        let rows = schedule(&l, &[fixed("A", d(2024, 1, 10), 10.0), fixed("B", d(2024, 1, 10), 12.0)]);
        assert_eq!(rows[0].insurance, 12.0);
    }

    // --- CRD at a date ------------------------------------------------------

    #[test]
    fn crd_follows_release_first_installment_and_end() {
        let l = loan(200_000.0, 0.035, 240);
        let rows = schedule(&l, &[]);
        assert_eq!(crd_at(&l, &[], d(2024, 1, 9)), 0.0);
        assert_eq!(crd_at(&l, &[], d(2024, 1, 10)), 200_000.0);
        assert_eq!(crd_at(&l, &[], d(2024, 2, 4)), 200_000.0);
        assert_eq!(crd_at(&l, &[], d(2024, 2, 5)), rows[0].crd_after);
        assert_eq!(crd_at(&l, &[], d(2024, 3, 4)), rows[0].crd_after);
        assert_eq!(crd_at(&l, &[], d(2024, 3, 5)), rows[1].crd_after);
        assert_eq!(crd_at(&l, &[], d(2044, 1, 4)), rows[238].crd_after);
        assert_eq!(crd_at(&l, &[], d(2044, 1, 5)), 0.0);
        assert_eq!(crd_at(&l, &[], d(2060, 1, 1)), 0.0);
    }

    #[test]
    fn adjustment_rescales_the_schedule_from_its_date() {
        let l = loan(200_000.0, 0.035, 240);
        let rows = schedule(&l, &[]);
        let plain_at = |date| crd_at(&l, &[], date);
        let at_adj = plain_at(d(2026, 3, 20));
        let observed = at_adj * 0.9;
        let adjustments = [adj("A1", d(2026, 3, 20), observed)];

        assert_eq!(crd_at(&l, &adjustments, d(2026, 3, 19)), plain_at(d(2026, 3, 19)));
        assert_eq!(cents(crd_at(&l, &adjustments, d(2026, 3, 20))), cents(observed));
        let later = d(2030, 7, 1);
        assert_eq!(cents(crd_at(&l, &adjustments, later)), cents(plain_at(later) * 0.9));
        assert_eq!(crd_at(&l, &adjustments, d(2044, 1, 5)), 0.0);
        // The schedule itself stays theoretical.
        assert_eq!(schedule(&l, &[]), rows);
    }

    #[test]
    fn latest_adjustment_wins_and_foreign_or_pre_release_ones_are_ignored() {
        let l = loan(200_000.0, 0.035, 240);
        let plain = |date| crd_at(&l, &[], date);
        let mut foreign = adj("F", d(2026, 1, 1), 1.0);
        foreign.loan_id = "L2".into();
        let adjustments = [
            adj("A1", d(2025, 1, 15), plain(d(2025, 1, 15)) * 0.95),
            adj("A2", d(2027, 1, 15), plain(d(2027, 1, 15)) * 0.80),
            foreign,
            // Before release the scheduled CRD is 0: no ratio, ignored.
            adj("A0", d(2023, 12, 1), 50_000.0),
        ];
        assert_eq!(crd_at(&l, &adjustments, d(2024, 6, 1)), plain(d(2024, 6, 1)));
        assert_eq!(cents(crd_at(&l, &adjustments, d(2026, 6, 1))), cents(plain(d(2026, 6, 1)) * 0.95));
        assert_eq!(cents(crd_at(&l, &adjustments, d(2028, 6, 1))), cents(plain(d(2028, 6, 1)) * 0.80));
        assert_eq!(crd_at(&l, &adjustments, d(2024, 1, 1)), 0.0);
    }

    #[test]
    fn adjustment_to_zero_marks_the_loan_repaid() {
        let l = loan(200_000.0, 0.035, 240);
        let adjustments = [adj("A1", d(2030, 2, 10), 0.0)];
        assert_eq!(crd_at(&l, &adjustments, d(2035, 1, 1)), 0.0);
        assert!(crd_at(&l, &adjustments, d(2030, 2, 9)) > 0.0);
    }

    // --- View ---------------------------------------------------------------

    #[test]
    fn view_sums_past_installments_and_whole_loan_cost() {
        let l = loan(200_000.0, 0.035, 240);
        let ins = [fixed("I1", d(2024, 1, 10), 40.0)];
        let today = d(2026, 11, 12);
        let v = loan_view(&l, &[], &ins, today);
        let past: Vec<&Installment> = v.schedule.iter().filter(|row| row.date <= today).collect();
        assert_eq!(past.len(), 34); // 2024-02-05 .. 2026-11-05

        assert_eq!(v.loan_id, "L1");
        assert_eq!(v.monthly_payment, 1159.92);
        assert_eq!(v.current_insurance, 40.0);
        assert_eq!(v.end_date, d(2044, 1, 5));
        assert_eq!(v.crd_today, past.last().unwrap().crd_after);
        assert_eq!(cents(v.capital_repaid), cents(200_000.0 - v.crd_today));
        assert_eq!(cents(v.interest_paid), cents(past.iter().map(|row| row.interest).sum::<f64>()));
        assert_eq!(v.insurance_paid, 34.0 * 40.0);
        // What was paid splits exactly into capital and interest.
        assert_eq!(cents(v.capital_repaid + v.interest_paid), cents(34.0 * 1159.92));
        assert_eq!(v.total_interest, 78_380.66);
        assert_eq!(v.total_insurance, 9_600.0);
        assert_eq!(v.total_cost, 87_980.66);
        assert_eq!(v.schedule.len(), 240);
    }

    #[test]
    fn view_before_release_and_after_end() {
        let l = loan(200_000.0, 0.035, 240);
        let ins = [fixed("I1", d(2024, 1, 10), 40.0)];
        let before = loan_view(&l, &[], &ins, d(2023, 6, 1));
        assert_eq!((before.crd_today, before.capital_repaid, before.interest_paid, before.insurance_paid), (0.0, 0.0, 0.0, 0.0));
        assert_eq!(before.current_insurance, 40.0);

        let after = loan_view(&l, &[], &ins, d(2045, 1, 1));
        assert_eq!((after.crd_today, after.capital_repaid, after.current_insurance), (0.0, 200_000.0, 0.0));
        assert_eq!(after.interest_paid, after.total_interest);
        assert_eq!(after.insurance_paid, after.total_insurance);
    }

    #[test]
    fn view_uses_corrected_crd_and_never_reports_negative_capital_repaid() {
        let l = loan(200_000.0, 0.035, 240);
        let today = d(2026, 11, 12);
        let plain = crd_at(&l, &[], today);
        // 2026-11-06: after the 2026-11-05 installment, so the scheduled CRD equals today's.
        let v = loan_view(&l, &[adj("A1", d(2026, 11, 6), plain * 0.9)], &[], today);
        assert_eq!(cents(v.crd_today), cents(plain * 0.9));
        assert_eq!(cents(v.capital_repaid), cents(200_000.0 - v.crd_today));

        let mut deferred = loan(100_000.0, 0.03, 120);
        deferred.deferral_months = 12;
        deferred.deferral_kind = DeferralKind::Total;
        let v = loan_view(&deferred, &[], &[], d(2024, 8, 1));
        assert!(v.crd_today > 100_000.0);
        assert_eq!(v.capital_repaid, 0.0);
    }

    // --- Validation ---------------------------------------------------------

    #[test]
    fn validate_loan_accepts_a_regular_loan_and_ptz() {
        assert_eq!(validate_loan(&loan(200_000.0, 0.035, 240)), Ok(()));
        assert_eq!(validate_loan(&loan(40_000.0, 0.0, 480)), Ok(()));
        let mut same_day = loan(1_000.0, 0.01, 1);
        same_day.first_payment_date = same_day.start_date;
        assert_eq!(validate_loan(&same_day), Ok(()));
    }

    #[test]
    fn validate_loan_rejects_out_of_range_fields_in_french() {
        type Mutation = fn(&mut Loan);
        let cases: [(Mutation, &str); 9] = [
            (|l| l.principal = 0.0, "montant"),
            (|l| l.principal = f64::INFINITY, "montant"),
            (|l| l.annual_rate = -0.01, "taux"),
            (|l| l.annual_rate = 0.20, "taux"),
            (|l| l.annual_rate = f64::NAN, "taux"),
            (|l| l.duration_months = 0, "durée"),
            (|l| l.duration_months = 481, "durée"),
            (|l| l.deferral_months = 240, "différé"),
            (|l| l.first_payment_date = d(2024, 1, 9), "échéance"),
        ];
        for (mutate, word) in cases {
            let mut l = loan(200_000.0, 0.035, 240);
            mutate(&mut l);
            let err = validate_loan(&l).expect_err(word);
            assert!(err.contains(word), "{err}");
        }
    }

    #[test]
    fn validate_insurance_period_requires_the_field_of_its_mode() {
        assert_eq!(validate_insurance_period(&fixed("I", d(2024, 1, 1), 35.5)), Ok(()));
        assert_eq!(validate_insurance_period(&fixed("I", d(2024, 1, 1), 0.0)), Ok(()));
        assert_eq!(validate_insurance_period(&on_crd("I", d(2024, 1, 1), 0.0034)), Ok(()));

        let mut p = fixed("I", d(2024, 1, 1), 35.5);
        p.monthly = None;
        assert!(validate_insurance_period(&p).unwrap_err().contains("montant"));
        p.monthly = Some(-1.0);
        assert!(validate_insurance_period(&p).unwrap_err().contains("montant"));
        p.monthly = Some(35.5);
        p.annual_rate = Some(0.003);
        assert!(validate_insurance_period(&p).unwrap_err().contains("taux"));

        let mut p = on_crd("I", d(2024, 1, 1), 0.0034);
        p.annual_rate = None;
        assert!(validate_insurance_period(&p).unwrap_err().contains("taux"));
        p.annual_rate = Some(0.05);
        assert!(validate_insurance_period(&p).unwrap_err().contains("taux"));
        p.annual_rate = Some(0.0034);
        p.monthly = Some(20.0);
        assert!(validate_insurance_period(&p).unwrap_err().contains("montant"));
    }

    #[test]
    fn validate_adjustment_rejects_negative_or_pre_release_values() {
        let l = loan(200_000.0, 0.035, 240);
        assert_eq!(validate_adjustment(&l, &adj("A", d(2026, 1, 1), 150_000.0)), Ok(()));
        assert_eq!(validate_adjustment(&l, &adj("A", d(2026, 1, 1), 0.0)), Ok(()));
        assert!(validate_adjustment(&l, &adj("A", d(2026, 1, 1), -1.0)).unwrap_err().contains("restant dû"));
        assert!(validate_adjustment(&l, &adj("A", d(2023, 1, 1), 1.0)).unwrap_err().contains("déblocage"));
    }

    // --- Serde --------------------------------------------------------------

    #[test]
    fn serde_uses_snake_case_and_defaults() {
        let json = r#"{"id":"L1","label":"PTZ","kind":"in_fine","principal":1000.0,
            "annual_rate":0.0,"duration_months":12,"start_date":"2024-01-10",
            "first_payment_date":"2024-02-10"}"#;
        let l: Loan = serde_json::from_str(json).unwrap();
        assert_eq!(l.kind, LoanKind::InFine);
        assert_eq!((l.deferral_months, l.deferral_kind), (0, DeferralKind::Partiel));
        assert_eq!((l.property_id.as_deref(), l.modified_at), (None, epoch()));

        let mut l = loan(1.0, 0.0, 1);
        l.deferral_kind = DeferralKind::Total;
        let v = serde_json::to_value(&l).unwrap();
        assert_eq!((v["kind"].as_str(), v["deferral_kind"].as_str()), (Some("amortissable"), Some("total")));
        assert_eq!(v["start_date"], "2024-01-10");

        let v = serde_json::to_value(on_crd("I", d(2024, 1, 1), 0.003)).unwrap();
        assert_eq!(v["mode"], "rate_on_crd");
        assert!(v.get("monthly").is_none());
        let back: LoanInsurancePeriod = serde_json::from_value(v).unwrap();
        assert_eq!((back.mode, back.annual_rate), (InsuranceMode::RateOnCrd, Some(0.003)));
    }
}
