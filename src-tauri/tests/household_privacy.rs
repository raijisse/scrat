//! Le payload get_all_data d'un profil ne doit contenir que les foyers fiscaux
//! dont il est déclarant : sur une instance partagée, la fixture de Bianca
//! (hors foyer) exposait les revenus imposables de Régis et d'Eva.
mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use scrat_lib::storage::{self, CeilingMode, Declarant, Household, Profile};
use tower::ServiceExt;

fn household(id: &str, members: &[(&str, f64)]) -> Household {
    Household {
        id: id.into(),
        label: id.into(),
        parts: members.len() as f64,
        declarants: members
            .iter()
            .map(|(p, income)| Declarant {
                profile_id: (*p).into(),
                taxable_income: *income,
                ceiling_mode: CeilingMode::Estimated,
                ceiling_amount: None,
                ..Default::default()
            })
            .collect(),
        mutualize_ceilings: false,
        modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        ..Default::default()
    }
}

async fn all_data(t: &common::TestEnv, profile: &str) -> (serde_json::Value, String) {
    let router = t.router("owner");
    let req = Request::builder()
        .method("GET")
        .uri(format!("/api/all/{profile}"))
        .header("authorization", "Bearer owner")
        .body(Body::empty())
        .unwrap();
    let resp = router.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    (serde_json::from_str(&text).unwrap(), text)
}

fn household_ids(v: &serde_json::Value, key: &str, id_field: &str) -> Vec<String> {
    let mut ids: Vec<String> = v[key]
        .as_array()
        .unwrap_or_else(|| panic!("{key} absent"))
        .iter()
        .map(|h| h[id_field].as_str().unwrap().to_string())
        .collect();
    ids.sort();
    ids
}

#[tokio::test]
async fn all_data_only_carries_the_profiles_own_households() {
    let t = common::TestEnv::new("household-privacy");
    for (id, name) in [("eva", "Eva"), ("bianca", "Bianca")] {
        storage::ops::add_profile(t.store(), Profile { id: id.into(), name: name.into(), color: "#000".into(), birth_year: None }).unwrap();
    }
    storage::ops::set_household(t.store(), household("couple", &[("regis", 59_651.0), ("eva", 33_083.0)])).unwrap();
    storage::ops::set_household(t.store(), household("solo", &[("bianca", 41_000.0)])).unwrap();

    let (bianca, text) = all_data(&t, "bianca").await;
    assert_eq!(household_ids(&bianca, "households", "id"), vec!["solo"]);
    assert_eq!(household_ids(&bianca, "tax_savings", "household_id"), vec!["solo"]);
    assert_eq!(household_ids(&bianca, "ceiling_status", "household_id"), vec!["solo"]);
    assert!(!text.contains("59651") && !text.contains("33083"), "revenus d'un autre foyer exposés");

    let (eva, _) = all_data(&t, "eva").await;
    assert_eq!(household_ids(&eva, "households", "id"), vec!["couple"]);
    assert_eq!(household_ids(&eva, "tax_savings", "household_id"), vec!["couple"]);
    assert_eq!(household_ids(&eva, "ceiling_status", "household_id"), vec!["couple"]);
}
