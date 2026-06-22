# iOS thin-client — Phase 1 (CORS serveur) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permettre au webview iOS (origine cross-site) d'appeler l'API du serveur Mac en ajoutant une couche **CORS** au serveur Axum, sans casser l'auth par token existante.

**Architecture:** Une `CorsLayer` (tower-http) est appliquée comme **couche la plus externe** sur le router final, *après* le `route_layer(auth_middleware)`. Ainsi le préflight `OPTIONS` est intercepté et répondu par la couche CORS **avant** l'auth (le préflight n'a pas de token), et les en-têtes `Access-Control-Allow-*` sont ajoutés aux réponses. L'API restant token-gated + Tailscale-only, un CORS permissif (origine `Any`) est acceptable. Spec : `docs/superpowers/specs/2026-06-22-ios-thin-client-design.md` (§3, §6 Ph1).

**Tech Stack:** Rust, Axum 0.8, tower-http 0.6 (feature `cors`). Tests `#[tokio::test]` + `tower::ServiceExt::oneshot`.

---

## File Structure

- **Modify** `src-tauri/Cargo.toml` — ajouter la feature `cors` à `tower-http` (déjà présent en `["fs"]`).
- **Modify** `src-tauri/src/web_server.rs` — imports CORS + une `CorsLayer` appliquée sur le `app` final dans `build_router` ; tests dans le module `#[cfg(test)]`.

---

## Task 1 : couche CORS sur le serveur Axum

**Files:**
- Modify: `src-tauri/Cargo.toml` (feature `cors`)
- Modify: `src-tauri/src/web_server.rs` (imports + `CorsLayer` dans `build_router`, ~ligne 763)
- Test: `src-tauri/src/web_server.rs` (module `#[cfg(test)]`)

- [ ] **Step 1 : Écrire les tests rouges** (dans le module `#[cfg(test)] mod tests` de `web_server.rs`, à côté de `api_sync_accepts_valid_bearer`)

```rust
#[tokio::test]
async fn cors_preflight_allowed_without_auth() {
    let (_dir, _guard) = set_temp_data_dir("cors-preflight");
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
    // Préflight OPTIONS : envoyé par le navigateur SANS token.
    let req = Request::builder()
        .method("OPTIONS").uri("/api/profiles")
        .header("origin", "http://tauri.localhost")
        .header("access-control-request-method", "GET")
        .header("access-control-request-headers", "authorization")
        .body(Body::empty()).unwrap();
    let resp = router.oneshot(req).await.unwrap();
    assert!(resp.status().is_success(), "préflight OPTIONS → succès (pas 401/405)");
    assert!(resp.headers().contains_key("access-control-allow-origin"),
            "en-tête Access-Control-Allow-Origin présent sur le préflight");
}

#[tokio::test]
async fn cors_header_on_authenticated_get() {
    let (_dir, _guard) = set_temp_data_dir("cors-get");
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);
    let req = Request::builder()
        .method("GET").uri("/api/profiles")
        .header("origin", "http://tauri.localhost")
        .header("authorization", "Bearer owner-token")
        .body(Body::empty()).unwrap();
    let resp = router.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(resp.headers().contains_key("access-control-allow-origin"),
            "en-tête CORS ajouté aux réponses authentifiées");
}
```

- [ ] **Step 2 : Lancer → échec attendu**

Run: `cd /Users/regisrauzy/Documents/perso/scrat/src-tauri && cargo test --lib web_server::tests::cors_preflight_allowed_without_auth web_server::tests::cors_header_on_authenticated_get`
Expected: FAIL — sans CORS, l'`OPTIONS` ne renvoie pas d'en-tête `Access-Control-Allow-Origin` (et tombe en 401/405), et le GET n'a pas l'en-tête.

- [ ] **Step 3a : Activer la feature `cors`** dans `src-tauri/Cargo.toml`

Remplacer la ligne :
```toml
tower-http = { version = "0.6", features = ["fs"] }
```
par :
```toml
tower-http = { version = "0.6", features = ["fs", "cors"] }
```

- [ ] **Step 3b : Imports** en tête de `src-tauri/src/web_server.rs` (après les `use` existants)

```rust
use tower_http::cors::{Any, CorsLayer};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
```

- [ ] **Step 3c : Appliquer la `CorsLayer`** sur le `app` final de `build_router` (~lignes 756-763). Remplacer :
```rust
    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
        }
        None => api,
    };
    app
}
```
par :
```rust
    let app = match dist_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(&index)))
        }
        None => api,
    };
    // CORS en couche LA PLUS EXTERNE : le préflight OPTIONS est répondu ici, avant l'auth
    // (le préflight n'a pas de token). API token-gated + Tailscale-only → origine Any OK.
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers([AUTHORIZATION, CONTENT_TYPE]);
    app.layer(cors)
}
```

- [ ] **Step 4 : Lancer → vert + non-régression**

Run: `cd /Users/regisrauzy/Documents/perso/scrat/src-tauri && cargo test --lib web_server::tests`
Expected: les 2 nouveaux tests passent ET les anciens (`api_sync_rejects_missing_auth` → toujours 401, `api_sync_accepts_valid_bearer` → 200, etc.) restent verts (la `CorsLayer` ajoute des en-têtes mais ne change pas les status des requêtes non-préflight). Puis `cargo build` → OK.

- [ ] **Step 5 : Commit**

```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/web_server.rs
git commit -m "feat(ios): couche CORS sur le serveur Axum (origine Any, token-gated)"
```

---

## Vérification finale Phase 1
- [ ] `cd src-tauri && cargo test --lib web_server::tests` → tout vert.
- [ ] `cargo build` → OK.
- [ ] Revue : `OPTIONS` sur une route API renvoie les en-têtes `Access-Control-Allow-*` sans token ; les réponses API portent `Access-Control-Allow-Origin` ; l'auth token inchangée.

**Sortie Ph1 = le webview iOS pourra atteindre le Mac en cross-origin.** Les plans **Ph2 (front thin-client : base URL configurable, routage iOS, cache offline, mode read-only, setup serveur)** et **Ph3 (retraits sync + dédup)** seront écrits ensuite, contre le code réel (`web-api.ts`, `main.tsx`).

> Note : l'**origine exacte** du webview Tauri iOS (`http://tauri.localhost` / `tauri://localhost` / autre) importe peu ici puisqu'on autorise `Any` ; à confirmer seulement si on resserre le CORS plus tard.
