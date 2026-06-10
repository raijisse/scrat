use crate::storage::EnvelopeType;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

/// Plafonds réglementaires — update yearly by adding a new file
/// and switching this include (a data diff, not a code change).
const RULES_JSON: &str = include_str!("envelope_rules_2026.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Basis {
    Balance,
    Deposits,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EnvelopeRule {
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
}

#[derive(Debug, Deserialize)]
struct RulesFile {
    #[allow(dead_code)]
    year: u16,
    envelopes: HashMap<EnvelopeType, EnvelopeRule>,
}

fn rules() -> &'static HashMap<EnvelopeType, EnvelopeRule> {
    static RULES: OnceLock<HashMap<EnvelopeType, EnvelopeRule>> = OnceLock::new();
    RULES.get_or_init(|| {
        let parsed: RulesFile =
            serde_json::from_str(RULES_JSON).expect("invalid embedded envelope rules");
        parsed.envelopes
    })
}

pub fn rule_for(t: EnvelopeType) -> &'static EnvelopeRule {
    rules().get(&t).expect("envelope type missing from rules file")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::EnvelopeType;

    #[test]
    fn test_rules_parse_and_cover_all_types() {
        let all = [
            EnvelopeType::LivretA, EnvelopeType::Ldds, EnvelopeType::Lep,
            EnvelopeType::Pea, EnvelopeType::PeaPme, EnvelopeType::Per,
            EnvelopeType::Pee, EnvelopeType::Other,
        ];
        for t in all {
            let rule = rule_for(t);
            assert!(!rule.label.is_empty(), "{t:?} missing from rules file");
            // basis must be present iff plafond is present
            assert_eq!(rule.plafond.is_some(), rule.basis.is_some(), "{t:?}");
        }
        assert_eq!(rule_for(EnvelopeType::LivretA).plafond, Some(22950.0));
        assert_eq!(rule_for(EnvelopeType::Pea).basis, Some(Basis::Deposits));
    }
}
