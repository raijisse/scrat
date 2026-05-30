use scrat_lib::web_server::build_router;
use axum::body::Body;
use axum::http::{Request, StatusCode, Method};
use tower::ServiceExt; // for oneshot

#[tokio::test]
async fn cors_preflight_is_allowed_without_auth() {
    std::env::set_var("SCRAT_DATA_DIR", std::env::temp_dir().join("scrat-cors-test"));
    let cache = scrat_lib::quotes::new_cache();
    let app = build_router("test-token".to_string(), cache, None);

    let res = app
        .oneshot(
            Request::builder()
                .method(Method::OPTIONS)
                .uri("/api/profiles")
                .header("Origin", "tauri://localhost")
                .header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "authorization")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert!(res.status() == StatusCode::OK || res.status() == StatusCode::NO_CONTENT,
        "preflight status was {}", res.status());
    assert!(res.headers().contains_key("access-control-allow-origin"));
}

#[tokio::test]
async fn api_still_requires_token_after_cors() {
    std::env::set_var("SCRAT_DATA_DIR", std::env::temp_dir().join("scrat-cors-test2"));
    let cache = scrat_lib::quotes::new_cache();
    let app = build_router("test-token".to_string(), cache, None);

    let res = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/profiles")
                .header("Origin", "tauri://localhost")
                // No Authorization header → must be rejected.
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}
