//! Foyers fiscaux d'un foyer Scrat (lot E) : QUI compose chaque foyer fiscal.
//! Le calcul d'un foyer fiscal (barème, plafond PER, simulateur) reste dans
//! `tax.rs`, qui reçoit ici un foyer fiscal sous la forme d'un `Household`.
//!
//! - Mariés ou pacsés (et foyer à un déclarant) : imposition commune, un seul
//!   foyer fiscal, le foyer lui-même (id inchangé).
//! - En couple (concubinage) : chaque déclarant est son propre foyer fiscal,
//!   id `"<foyer>/<profil>"` : ses parts (1 + les enfants qui lui sont
//!   rattachés), sa TMI, son plafond PER sans mutualisation (la case 6QR est
//!   réservée aux couples imposés en commun), son abattement d'assurance-vie
//!   de 4 600 € (celui d'une personne seule, `exit_tax::AV_ALLOWANCE`).
//!
//! Sources (consultées le 2026-11-25) :
//! - concubins : « chacun votre propre déclaration », le parent qui prend
//!   l'enfant à charge a 1,5 part pour un enfant, 2 pour deux, 3 pour trois
//!   (vérifiée le 2026-04-15) :
//!   https://www.service-public.gouv.fr/particuliers/vosdroits/F34088
//!   Limite : la charge partagée (¼ de part chacun) n'est pas modélisée.
//! - mutualisation des plafonds PER (case 6QR) : couples mariés ou pacsés
//!   soumis à imposition commune, BOI-IR-BASE-20-50-30-20260217 :
//!   https://bofip.impots.gouv.fr/bofip/1117-PGP.html/identifiant=BOI-IR-BASE-20-50-30-20260217
//! - abattement assurance-vie 4 600 € / 9 200 € (couple marié ou pacsé) :
//!   https://www.service-public.gouv.fr/particuliers/vosdroits/F22414 (vérifiée le 2026-04-15)

use crate::storage::{CoupleStatus, Household};

/// Séparateur d'un id de foyer fiscal « en couple » : `"<foyer>/<profil>"`.
pub const UNIT_SEP: char = '/';

/// Le foyer se déclare en deux foyers fiscaux (couple « en couple »).
pub fn is_separate(h: &Household) -> bool {
    h.status == CoupleStatus::Cohabiting && h.declarants.len() >= 2
}

/// Id du foyer fiscal d'un déclarant « en couple ».
pub fn unit_id(household_id: &str, profile_id: &str) -> String {
    format!("{household_id}{UNIT_SEP}{profile_id}")
}

/// Le foyer Scrat d'un id de foyer fiscal (lui-même pour un couple marié).
pub fn household_of(unit_id: &str) -> &str {
    unit_id.split_once(UNIT_SEP).map_or(unit_id, |(h, _)| h)
}

/// Les foyers fiscaux du foyer, dans l'ordre de ses déclarants.
pub fn tax_units(h: &Household) -> Vec<Household> {
    if !is_separate(h) {
        return vec![h.clone()];
    }
    h.declarants
        .iter()
        .map(|d| {
            let children = d.children.unwrap_or(0);
            Household {
                id: unit_id(&h.id, &d.profile_id),
                label: h.label.clone(),
                parts: crate::tax::parts_for(1, children),
                declarants: vec![d.clone()],
                mutualize_ceilings: false,
                modified_at: h.modified_at,
                children: Some(children),
                status: CoupleStatus::Married,
            }
        })
        .collect()
}

/// Le foyer fiscal d'un profil déclarant, s'il en est un.
pub fn unit_of(h: &Household, profile: &str) -> Option<Household> {
    tax_units(h).into_iter().find(|u| u.declarants.iter().any(|d| d.profile_id == profile))
}

/// Le foyer fiscal d'id `id` parmi les foyers (id d'un foyer marié, ou
/// `"<foyer>/<profil>"` d'un déclarant en couple).
pub fn find_unit(households: &[Household], id: &str) -> Option<Household> {
    households.iter().flat_map(tax_units).find(|u| u.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{AppData, CeilingMode, Declarant};
    use crate::tax::{ceiling_status, compute_tax_saving, simulate};
    use std::collections::HashMap;

    fn couple(status: CoupleStatus) -> Household {
        Household {
            id: "foyer".into(),
            label: "Foyer".into(),
            parts: 2.0,
            declarants: vec![
                Declarant { profile_id: "a".into(), taxable_income: 60_000.0, ceiling_mode: CeilingMode::Exact, ceiling_amount: Some(8_000.0), children: Some(1), ..Default::default() },
                Declarant { profile_id: "b".into(), taxable_income: 20_000.0, ceiling_mode: CeilingMode::Exact, ceiling_amount: Some(4_000.0), ..Default::default() },
            ],
            mutualize_ceilings: true,
            status,
            ..Default::default()
        }
    }

    #[test]
    fn married_or_pacsed_is_one_tax_household_unchanged() {
        let h = couple(CoupleStatus::Married);
        let units = tax_units(&h);
        assert_eq!(units.len(), 1);
        assert_eq!((units[0].id.as_str(), units[0].parts, units[0].declarants.len()), ("foyer", 2.0, 2));
        assert!(units[0].mutualize_ceilings);
        assert_eq!(household_of("foyer"), "foyer");
    }

    #[test]
    fn cohabiting_is_one_tax_household_per_declarant_with_their_children() {
        let units = tax_units(&couple(CoupleStatus::Cohabiting));
        let ids: Vec<_> = units.iter().map(|u| (u.id.as_str(), u.parts, u.declarants[0].profile_id.as_str())).collect();
        // a : 1 part + ½ pour son enfant ; b : 1 part.
        assert_eq!(ids, [("foyer/a", 1.5, "a"), ("foyer/b", 1.0, "b")]);
        assert!(units.iter().all(|u| !u.mutualize_ceilings && u.declarants.len() == 1));
        assert_eq!(household_of("foyer/b"), "foyer");
        assert_eq!(unit_of(&couple(CoupleStatus::Cohabiting), "b").unwrap().id, "foyer/b");
        assert_eq!(find_unit(&[couple(CoupleStatus::Cohabiting)], "foyer/a").unwrap().parts, 1.5);
        assert!(find_unit(&[couple(CoupleStatus::Cohabiting)], "foyer").is_none());
    }

    #[test]
    fn a_single_declarant_stays_one_tax_household_whatever_the_status() {
        let mut h = couple(CoupleStatus::Cohabiting);
        h.declarants.truncate(1);
        assert_eq!(tax_units(&h).iter().map(|u| u.id.as_str()).collect::<Vec<_>>(), ["foyer"]);
    }

    /// Mariés : 80 000 € sur 2 parts, TMI 30 %. En couple : 60 000 € sur 1,5
    /// part (40 000 € par part, TMI 30 %) et 20 000 € sur 1 part (TMI 11 %).
    #[test]
    fn cohabiting_has_two_marginal_rates() {
        let data: HashMap<String, AppData> = HashMap::new();
        let married = compute_tax_saving(&tax_units(&couple(CoupleStatus::Married))[0], &data, 2026);
        assert_eq!(married.marginal_rate, 0.30);
        let rates: Vec<_> = tax_units(&couple(CoupleStatus::Cohabiting))
            .iter()
            .map(|u| {
                let s = compute_tax_saving(u, &data, 2026);
                (s.household_id, s.marginal_rate, s.complete)
            })
            .collect();
        assert_eq!(rates, [("foyer/a".to_string(), 0.30, true), ("foyer/b".to_string(), 0.11, true)]);
    }

    /// Le calcul d'un foyer fiscal (tax.rs, lot A : plafonnement du quotient
    /// familial, décote) s'applique à chacun en couple, avec les règles d'une
    /// personne seule : 1 part de base, décote « célibataire ».
    #[test]
    fn cohabiting_households_get_the_single_quotient_cap_and_decote() {
        use crate::tax::{base_parts_of, impot_bareme, impot_foyer};
        let units = tax_units(&couple(CoupleStatus::Cohabiting));
        let (a, b) = (&units[0], &units[1]);
        assert_eq!((base_parts_of(a), base_parts_of(b)), (1.0, 1.0));
        // a : 60 000 € sur 1,5 part, la demi-part de l'enfant est plafonnée.
        assert!(impot_foyer(60_000.0, a.parts, base_parts_of(a)) > impot_bareme(60_000.0, a.parts) + 1.0);
        // b : 20 000 € sur 1 part, sous le seuil de la décote d'une personne seule.
        assert!(impot_foyer(20_000.0, b.parts, base_parts_of(b)) < impot_bareme(20_000.0, b.parts) - 1.0);
        // Mariés : 2 parts de base pour le même couple.
        assert_eq!(base_parts_of(&tax_units(&couple(CoupleStatus::Married))[0]), 2.0);
    }

    /// Ni 6QR ni cases partagées en couple : la déclaration de chacun ne porte
    /// que ses versements (sa case 6NS).
    #[test]
    fn cohabiting_declarations_are_one_per_person_without_6qr() {
        use crate::tax::per_declaration;
        let data: HashMap<String, AppData> = HashMap::new();
        for u in tax_units(&couple(CoupleStatus::Cohabiting)) {
            let d = per_declaration(&u, &data, 2027);
            assert_eq!(d.per_declarant.len(), 1, "{}", u.id);
            assert!(!d.mutualize, "{}", u.id);
        }
    }

    /// Pas de 6QR hors imposition commune : chacun son plafond, même si le
    /// foyer avait coché la mutualisation quand il était marié.
    #[test]
    fn cohabiting_ceilings_are_not_pooled() {
        let data: HashMap<String, AppData> = HashMap::new();
        let married = ceiling_status(&tax_units(&couple(CoupleStatus::Married))[0], &data, 2026);
        assert!(married.mutualized);
        assert_eq!(married.pool_ceiling, Some(12_000.0));
        for u in tax_units(&couple(CoupleStatus::Cohabiting)) {
            let st = ceiling_status(&u, &data, 2026);
            assert!(!st.mutualized, "{}", u.id);
            assert_eq!((st.pool_ceiling, st.pool_remaining), (None, None));
            assert_eq!(st.per_declarant.len(), 1);
        }
        // Le simulateur de b est plafonné à SES 4 000 €, pas au pot du couple.
        let b = unit_of(&couple(CoupleStatus::Cohabiting), "b").unwrap();
        let sim = simulate(&b, &data, 2026, 6_000.0);
        assert!(sim.deductible_capped);
        assert_eq!(sim.marginal_rate, 0.11);
    }
}
