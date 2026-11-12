//! L'id de profil du chemin devient un nom de dossier sur disque : il doit être
//! validé côté serveur sur toutes les routes {profile}, et une lecture ne doit
//! jamais rien créer. Reproduit le path traversal prouvé pendant l'audit
//! (GET /api/accounts/..%2F..%2Fescaped avec un simple lien de partage).
mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use scrat_lib::{quotes, storage, web_server};
use tower::ServiceExt;

const OWNER: &str = "owner-token";

/// (méthode, chemin avec `{p}` à la place du profil). Couvre toutes les routes
/// {profile} de build_router.
const PROFILE_ROUTES: &[(&str, &str)] = &[
    ("GET", "/api/accounts/{p}"),
    ("GET", "/api/projection/{p}"),
    ("GET", "/api/snapshots/{p}"),
    ("GET", "/api/properties/{p}"),
    ("GET", "/api/net-worth/{p}"),
    ("GET", "/api/badges/{p}"),
    ("GET", "/api/ultimate-target/{p}"),
    ("GET", "/api/currency/{p}"),
    ("GET", "/api/all/{p}"),
    ("GET", "/api/simulate-per/{p}?household_id=h&extra=1"),
    ("GET", "/api/portfolio/{p}/acc"),
    ("POST", "/api/currency/{p}"),
    ("POST", "/api/entry/{p}"),
    ("POST", "/api/entries/{p}"),
    ("DELETE", "/api/entry/{p}/e1"),
    ("DELETE", "/api/account/{p}/a1"),
    ("PUT", "/api/account/{p}/a1"),
    ("POST", "/api/account/{p}"),
    ("POST", "/api/property-update/{p}"),
    ("POST", "/api/property/{p}"),
    ("POST", "/api/account-target/{p}"),
    ("POST", "/api/pace-override/{p}"),
    ("POST", "/api/projection-interest/{p}"),
    ("POST", "/api/account-envelope/{p}"),
    ("POST", "/api/position-asset-class/{p}"),
    ("POST", "/api/account-asset-class/{p}"),
    ("POST", "/api/ultimate-target/{p}"),
    ("DELETE", "/api/ultimate-target/{p}"),
    ("POST", "/api/yearly-targets/{p}"),
    ("POST", "/api/position/{p}"),
    ("DELETE", "/api/position/{p}/pos1"),
    ("PUT", "/api/position/{p}/pos1"),
];

fn request(method: &str, uri: &str, token: &str) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from("{}"))
        .unwrap()
}

async fn send(req: Request<Body>) -> (StatusCode, String) {
    let router = web_server::build_router(OWNER.to_string(), quotes::new_cache(), None);
    let resp = router.oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

/// Tous les fichiers sous `root` (pour prouver qu'une requête n'a rien écrit).
fn files_under(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() { out.push(p.clone()); out.extend(files_under(&p)); } else { out.push(p); }
        }
    }
    out
}

#[tokio::test]
async fn share_token_path_traversal_is_refused_and_writes_nothing() {
    let (dir, _guard) = common::set_temp_data_dir("sec-traversal");
    // Dossier de données imbriqué : si la faille revient, « ../../escaped »
    // atterrit dans `dir` (observable et nettoyé) plutôt qu'au-dessus du TMPDIR.
    let base = dir.join("nest").join("data");
    std::fs::create_dir_all(&base).unwrap();
    std::env::set_var("SCRAT_DATA_DIR", &base);
    let share = common::legacy_share("Marie");
    let escaped = dir.join("escaped");
    let before = files_under(&dir);

    let uri = format!("/api/accounts/..%2F..%2Fescaped?token={}", share.token);
    let req = Request::builder().method("GET").uri(&uri).body(Body::empty()).unwrap();
    let (status, body) = send(req).await;

    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(!escaped.exists(), "le GET ne doit rien écrire hors du dossier de données");
    assert_eq!(files_under(&dir), before, "ni dans le dossier de données");
}

#[tokio::test]
async fn limited_share_is_refused_on_every_route_outside_its_profile() {
    // comm04 : un lien « pour eva » lisait /api/accounts/<n'importe qui>.
    let (dir, _guard) = common::set_temp_data_dir("sec-limited-share");
    for id in ["eva", "regis"] {
        storage::add_profile(storage::Profile { id: id.into(), name: id.into(), color: "#000".into() }).unwrap();
    }
    let share = storage::add_share("Parents".into(), None, storage::ShareTarget::Profile("eva".into())).unwrap();
    let before = files_under(&dir);
    for other in ["regis", "zzz", "..%2F..%2Fescaped"] {
        for (method, path) in PROFILE_ROUTES {
            let uri = path.replace("{p}", other);
            let (status, body) = send(request(method, &uri, &share.token)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {uri} → {status} {body}");
        }
    }
    // Son propre profil : lisible, jamais modifiable.
    for (method, path) in PROFILE_ROUTES {
        let uri = path.replace("{p}", "eva");
        let (status, body) = send(request(method, &uri, &share.token)).await;
        if *method == "GET" && !uri.contains("simulate-per") {
            assert_ne!(status, StatusCode::FORBIDDEN, "{method} {uri} → {status} {body}");
        } else {
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {uri} → {status} {body}");
        }
    }
    assert!(!dir.join("escaped").exists() && !dir.join("zzz").exists());
    assert_eq!(files_under(&dir), before, "aucune écriture");
}

#[tokio::test]
async fn every_profile_route_rejects_unsafe_ids_with_400() {
    let (dir, _guard) = common::set_temp_data_dir("sec-all-routes");
    let base = dir.join("nest").join("data"); // cf. test précédent
    std::fs::create_dir_all(&base).unwrap();
    std::env::set_var("SCRAT_DATA_DIR", &base);
    for bad in ["..%2F..%2Fescaped", "..", "Eva", "cache"] {
        for (method, path) in PROFILE_ROUTES {
            let uri = path.replace("{p}", bad);
            let (status, body) = send(request(method, &uri, OWNER)).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{method} {uri} → {status} {body}");
            assert!(body.to_lowercase().contains("identifiant de profil invalide"), "{method} {uri} → {body}");
        }
    }
    assert!(!dir.join("escaped").exists());
    assert!(!base.join("cache").exists());
}

#[tokio::test]
async fn unknown_profile_is_404_on_every_route_and_creates_nothing() {
    let (dir, _guard) = common::set_temp_data_dir("sec-unknown");
    for (method, path) in PROFILE_ROUTES {
        let uri = path.replace("{p}", "zzz");
        let (status, body) = send(request(method, &uri, OWNER)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri} → {status} {body}");
    }
    assert!(!dir.join("zzz").exists(), "aucun dossier pour un profil inconnu");
}

#[tokio::test]
async fn readonly_get_of_unknown_profile_creates_nothing() {
    // Constat de l'audit : GET /api/accounts/zzz?token=<partage> → 200 et zzz/data.json créé.
    let (dir, _guard) = common::set_temp_data_dir("sec-ro-unknown");
    let share = common::legacy_share("Marie");
    let before = files_under(&dir);
    for uri in ["/api/accounts/zzz", "/api/all/zzz"] {
        let (status, body) = send(request("GET", uri, &share.token)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri} → {body}");
    }
    assert!(!dir.join("zzz").exists());
    assert_eq!(files_under(&dir), before);
}

#[tokio::test]
async fn readonly_get_of_known_profile_without_data_writes_nothing() {
    // « regis » est connu (listé dans profiles.json : premier lancement neutre,
    // plus de liste par défaut) mais n'a pas encore de data.json : la lecture
    // renvoie des données vides sans les écrire.
    let (dir, _guard) = common::set_temp_data_dir("sec-ro-known");
    storage::add_profile(storage::Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into() }).unwrap();
    let share = common::legacy_share("Marie");
    let before = files_under(&dir);
    let (status, body) = send(request("GET", "/api/all/regis", &share.token)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!dir.join("regis").exists(), "le GET ne doit pas créer le dossier du profil");
    assert_eq!(files_under(&dir), before);
}

#[tokio::test]
async fn owner_write_to_known_profile_still_creates_its_data() {
    let (dir, _guard) = common::set_temp_data_dir("sec-owner-write");
    // Profil créé par l'onboarding (aucun profil implicite au premier lancement).
    storage::add_profile(storage::Profile { id: "regis".into(), name: "Régis".into(), color: "#000".into() }).unwrap();
    // Première écriture réelle de l'onboarding : un compte (une saisie sur un
    // compte inconnu est refusée).
    let body = r#"{"label":"Livret A","envelope_type":"livret_a","initial_balance":100.0,"target":0.0,"opening_date":null,"total_deposits":null}"#;
    let req = Request::builder()
        .method("POST").uri("/api/account/regis")
        .header("authorization", format!("Bearer {OWNER}"))
        .header("content-type", "application/json")
        .body(Body::from(body)).unwrap();
    let (status, text) = send(req).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(dir.join("regis").join("data.json").exists());
}

#[tokio::test]
async fn post_profiles_rejects_unsafe_id() {
    let (dir, _guard) = common::set_temp_data_dir("sec-add-profile");
    let req = Request::builder()
        .method("POST").uri("/api/profiles")
        .header("authorization", format!("Bearer {OWNER}"))
        .header("content-type", "application/json")
        .body(Body::from(r##"{"id":"../x","name":"X","color":"#000"}"##)).unwrap();
    let (status, body) = send(req).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(!storage::load_profiles().unwrap().profiles.iter().any(|p| p.id == "../x"));
    assert!(!dir.join("..").join("x").exists());
}
