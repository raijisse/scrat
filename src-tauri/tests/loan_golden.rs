//! Parité serveur ↔ front des prêts : le front recalcule un échéancier (aperçu
//! du formulaire, démo) avec src/utils/loans.ts. Les deux calculs sont
//! comparés, chacun de son côté, au même fichier :
//! src/utils/__tests__/fixtures/loans.golden.json (lu ici et par
//! src/utils/__tests__/loans.test.ts). Le régénérer après un changement voulu
//! de loans.rs : `cargo test --test loan_golden -- --ignored write_loan_golden`.

use chrono::NaiveDate;
use scrat_lib::loans::{
    loan_view, DeferralKind, InsuranceMode, Loan, LoanAdjustment, LoanInsurancePeriod, LoanKind,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const GOLDEN: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/utils/__tests__/fixtures/loans.golden.json");

#[derive(Serialize, Deserialize)]
struct Case {
    name: String,
    loan: Loan,
    #[serde(default)]
    adjustments: Vec<LoanAdjustment>,
    #[serde(default)]
    insurance: Vec<LoanInsurancePeriod>,
    today: NaiveDate,
    view: Value,
}

#[derive(Serialize, Deserialize)]
struct Golden {
    cases: Vec<Case>,
}

fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

fn epoch() -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::from_timestamp(0, 0).unwrap()
}

#[allow(clippy::too_many_arguments)]
fn loan(id: &str, kind: LoanKind, principal: f64, rate: f64, months: u32, start: &str, first: &str, deferral: (u32, DeferralKind)) -> Loan {
    Loan {
        id: id.into(),
        property_id: Some("bien".into()),
        label: id.into(),
        kind,
        principal,
        annual_rate: rate,
        duration_months: months,
        start_date: d(start),
        first_payment_date: d(first),
        deferral_months: deferral.0,
        deferral_kind: deferral.1,
        modified_at: epoch(),
    }
}

fn period(id: &str, loan_id: &str, start: &str, mode: InsuranceMode, amount: f64) -> LoanInsurancePeriod {
    let fixed = mode == InsuranceMode::Fixed;
    LoanInsurancePeriod {
        id: id.into(),
        loan_id: loan_id.into(),
        start_date: d(start),
        label: id.into(),
        mode,
        monthly: fixed.then_some(amount),
        annual_rate: (!fixed).then_some(amount),
        modified_at: epoch(),
    }
}

fn adjustment(id: &str, loan_id: &str, date: &str, outstanding: f64) -> LoanAdjustment {
    LoanAdjustment { id: id.into(), loan_id: loan_id.into(), date: d(date), outstanding, modified_at: epoch() }
}

fn case(name: &str, loan: Loan, adjustments: Vec<LoanAdjustment>, insurance: Vec<LoanInsurancePeriod>, today: &str) -> Case {
    let today = d(today);
    let view = serde_json::to_value(loan_view(&loan, &adjustments, &insurance, today)).unwrap();
    Case { name: name.into(), loan, adjustments, insurance, today, view }
}

/// Une échéance, un différé, un mode d'assurance, une correction : chaque branche de loans.rs.
fn cases() -> Vec<Case> {
    use DeferralKind::{Partiel, Total};
    use InsuranceMode::{Fixed, RateOnCrd};
    use LoanKind::{Amortissable, InFine};
    let none = (0, Partiel);
    vec![
        case("200 000 € à 3,5 % sur 25 ans", loan("a", Amortissable, 200_000.0, 0.035, 300, "2024-01-10", "2024-02-05", none), vec![], vec![], "2026-11-12"),
        case("PTZ, différé total de 5 ans", loan("ptz", Amortissable, 40_000.0, 0.0, 240, "2023-06-01", "2023-07-01", (60, Total)), vec![], vec![], "2026-11-12"),
        case(
            "différé partiel, assurance sur le restant dû",
            loan("p", Amortissable, 150_000.0, 0.041, 300, "2025-03-15", "2025-04-15", (24, Partiel)),
            vec![],
            vec![period("ins", "p", "2025-03-15", RateOnCrd, 0.0034)],
            "2026-11-12",
        ),
        case(
            "différé total avec intérêts",
            loan("t", Amortissable, 100_000.0, 0.04, 180, "2024-09-01", "2024-10-05", (12, Total)),
            vec![],
            vec![period("ins", "t", "2024-09-01", Fixed, 18.5)],
            "2026-11-12",
        ),
        case("in fine", loan("f", InFine, 100_000.0, 0.03, 120, "2022-01-20", "2022-02-20", none), vec![], vec![period("ins", "f", "2022-01-20", Fixed, 20.0)], "2026-11-12"),
        case(
            "changement d'assurance (même jour : la dernière saisie)",
            loan("s", Amortissable, 240_000.0, 0.0145, 300, "2021-06-15", "2021-07-05", none),
            vec![],
            vec![
                period("banque", "s", "2021-06-15", Fixed, 72.0),
                period("delegation", "s", "2025-03-05", RateOnCrd, 0.0012),
                period("delegation-corrigee", "s", "2025-03-05", RateOnCrd, 0.0011),
                period("autre-pret", "x", "2021-06-15", Fixed, 999.0),
            ],
            "2026-11-12",
        ),
        case(
            "corrections du restant dû",
            loan("c", Amortissable, 200_000.0, 0.02, 240, "2020-01-10", "2020-02-10", none),
            vec![
                adjustment("avant", "c", "2019-12-01", 1.0),
                adjustment("ancienne", "c", "2023-05-20", 150_000.0),
                adjustment("recente", "c", "2025-02-11", 130_000.0),
                adjustment("autre-pret", "x", "2025-03-01", 1.0),
            ],
            vec![],
            "2026-11-12",
        ),
        case("échéances le 31", loan("m", Amortissable, 30_000.0, 0.05, 30, "2024-01-15", "2024-01-31", none), vec![], vec![period("ins", "m", "2024-01-15", RateOnCrd, 0.003)], "2024-03-30"),
        case("avant le déblocage", loan("b", Amortissable, 120_000.0, 0.033, 180, "2027-02-01", "2027-03-01", none), vec![], vec![], "2026-11-12"),
        case("une seule échéance", loan("u", Amortissable, 5_000.0, 0.06, 1, "2026-01-01", "2026-02-01", none), vec![], vec![], "2026-11-12"),
    ]
}

#[test]
fn server_matches_the_golden_file_shared_with_the_front() {
    let golden: Golden = serde_json::from_str(&std::fs::read_to_string(GOLDEN).expect("loans.golden.json")).unwrap();
    assert!(golden.cases.len() >= 10);
    for c in &golden.cases {
        let view = serde_json::to_value(loan_view(&c.loan, &c.adjustments, &c.insurance, c.today)).unwrap();
        assert_eq!(view, c.view, "{} : loans.rs a changé, régénérer le fichier (voir l'en-tête) et vérifier src/utils/loans.ts", c.name);
    }
}

#[test]
#[ignore = "régénère le fichier de parité"]
fn write_loan_golden() {
    let json = serde_json::to_string(&Golden { cases: cases() }).unwrap();
    std::fs::write(GOLDEN, json + "\n").unwrap();
}
