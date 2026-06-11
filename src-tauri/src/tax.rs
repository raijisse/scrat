use serde::Deserialize;
use std::sync::OnceLock;

const BRACKETS_JSON: &str = include_str!("tax_brackets_2026.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Bracket {
    pub up_to: Option<f64>, // exclusive upper bound; None = open-ended
    pub rate: f64,
}

#[derive(Debug, Deserialize)]
struct BracketsFile {
    #[allow(dead_code)]
    year: u16,
    parts_per_child: Vec<f64>,
    brackets: Vec<Bracket>,
}

fn file() -> &'static BracketsFile {
    static F: OnceLock<BracketsFile> = OnceLock::new();
    F.get_or_init(|| serde_json::from_str(BRACKETS_JSON).expect("invalid embedded tax brackets"))
}

pub fn brackets() -> &'static [Bracket] {
    &file().brackets
}

/// Progressive tax on a per-part quotient. Sums each bracket slice × its rate.
pub fn impot_par_part(quotient: f64) -> f64 {
    if quotient <= 0.0 {
        return 0.0;
    }
    let mut tax = 0.0;
    let mut lower = 0.0;
    for b in brackets() {
        let upper = b.up_to.unwrap_or(f64::INFINITY);
        if quotient <= lower {
            break;
        }
        let slice = quotient.min(upper) - lower;
        if slice > 0.0 {
            tax += slice * b.rate;
        }
        lower = upper;
    }
    tax
}

/// Household tax via the family quotient: tax(income/parts) × parts.
pub fn impot_foyer(revenu_total: f64, parts: f64) -> f64 {
    if parts <= 0.0 {
        return 0.0;
    }
    impot_par_part(revenu_total / parts) * parts
}

/// Family-quotient parts from composition. declarants is 1 or 2; children use
/// the parts_per_child schedule (0.5, 0.5, then 1.0 each beyond the 2nd).
pub fn parts_for(declarants: u32, children: u32) -> f64 {
    let mut parts = declarants as f64;
    let schedule = &file().parts_per_child;
    for i in 0..children as usize {
        parts += *schedule.get(i).unwrap_or(schedule.last().unwrap_or(&1.0));
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_brackets_parse_ordered() {
        let b = brackets();
        assert_eq!(b.len(), 5);
        assert_eq!(b[0].rate, 0.0);
        assert!(b.last().unwrap().up_to.is_none());
        assert_eq!(b.last().unwrap().rate, 0.45);
    }

    #[test]
    fn test_impot_par_part_zero_below_first_threshold() {
        assert_eq!(impot_par_part(10_000.0), 0.0);
    }

    #[test]
    fn test_impot_par_part_progressive() {
        let expected = 0.11 * (29_315.0 - 11_497.0) + 0.30 * (40_000.0 - 29_315.0);
        assert!((impot_par_part(40_000.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_impot_foyer_applies_quotient() {
        let expected = 2.0 * impot_par_part(40_000.0);
        assert!((impot_foyer(80_000.0, 2.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_parts_from_household_composition() {
        assert_eq!(parts_for(1, 0), 1.0);
        assert_eq!(parts_for(2, 0), 2.0);
        assert_eq!(parts_for(2, 2), 3.0);
        assert_eq!(parts_for(2, 3), 4.0);
    }

    #[test]
    fn test_brackets_json_invariants() {
        // Guards the yearly-update workflow: thresholds must be strictly ascending,
        // and exactly one bracket (the last) is open-ended. A transposed or
        // mis-shaped row would otherwise produce silently-wrong tax numbers.
        let b = brackets();
        // exactly one open-ended bracket, and it is the last
        let open_count = b.iter().filter(|x| x.up_to.is_none()).count();
        assert_eq!(open_count, 1, "exactly one open-ended bracket expected");
        assert!(b.last().unwrap().up_to.is_none(), "the last bracket must be open-ended");
        // finite thresholds strictly ascending
        let finite: Vec<f64> = b.iter().filter_map(|x| x.up_to).collect();
        for w in finite.windows(2) {
            assert!(w[0] < w[1], "bracket thresholds must be strictly ascending: {} !< {}", w[0], w[1]);
        }
        // rates in [0,1], non-decreasing (progressive scale)
        for w in b.windows(2) {
            assert!(w[0].rate <= w[1].rate, "rates must be non-decreasing");
        }
        for x in b {
            assert!((0.0..=1.0).contains(&x.rate), "rate out of [0,1]: {}", x.rate);
        }
    }

    #[test]
    fn test_impot_par_part_top_brackets_golden() {
        // Pins the 41% and 45% bands so the downstream IR(R)-IR(R-v) differential
        // is anchored at the high end, not just the 30% band.
        // 250 000 €: full slices of the 4 lower bands + 45% on the remainder.
        let expected = 0.11 * (29_315.0 - 11_497.0)
            + 0.30 * (83_823.0 - 29_315.0)
            + 0.41 * (180_294.0 - 83_823.0)
            + 0.45 * (250_000.0 - 180_294.0);
        assert!((impot_par_part(250_000.0) - expected).abs() < 0.01);
    }
}
