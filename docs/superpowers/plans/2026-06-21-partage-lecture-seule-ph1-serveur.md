# Partage en lecture seule — Phase 1 (serveur) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner au serveur Scrat des **tokens capability read-only** (création/listing/révocation, expiration optionnelle) et **refuser toute écriture** pour ces tokens, sans casser l'accès owner existant.

**Architecture:** Un nouveau magasin `shares.json` (mêmes patterns que `profiles.json`). Le `auth_middleware` du serveur Axum résout un **scope** (`Owner` | `ReadOnly`) à partir du Bearer ; il refuse les méthodes mutantes (POST/PUT/DELETE) en scope `ReadOnly` (403) et injecte le scope en extension de requête. Des endpoints `/api/shares` (owner-only) gèrent les tokens, doublés de commandes Tauri pour l'app desktop. Spec : `docs/superpowers/specs/2026-06-21-partage-profil-lecture-seule-design.md` (§4.1, §7, §8 Ph1).

**Tech Stack:** Rust, Axum, `chrono` (0.4, serde), `uuid` (v4), `serde_json`. Tests `#[tokio::test]` + `tower::ServiceExt::oneshot`.

---

## File Structure

- **Create** `src-tauri/src/commands/shares.rs` — commandes Tauri `create_share` / `list_shares` / `revoke_share` (fines, délèguent à `storage`).
- **Modify** `src-tauri/src/storage.rs` — structs `ShareToken`/`Shares` + `shares_file_path` + `load_shares`/`save_shares` + `add_share`/`remove_share`/`find_valid_share` (à côté de `Profile`/`load_profiles`, même pattern).
- **Modify** `src-tauri/src/web_server.rs` — enum `Scope`, `auth_middleware` scope-aware + enforcement read-only, handlers `post_shares`/`get_shares`/`delete_share`, routes `/api/shares`.
- **Modify** `src-tauri/src/commands/mod.rs` — `pub mod shares;`.
- **Modify** `src-tauri/src/lib.rs` — enregistrer les 3 commandes dans `invoke_handler`.

Chaque tâche produit un changement compilable + testé, commité séparément.

---

## Task 1 : Logique pure des tokens capability (validité)

**Files:**
- Modify: `src-tauri/src/storage.rs` (ajouter les structs + `impl`)
- Test: `src-tauri/src/storage.rs` (module `#[cfg(test)]` existant)

- [ ] **Step 1 : Écrire le test rouge (validité / expiration — pur, sans disque)**

Ajouter dans le module de tests de `storage.rs` :

```rust
#[test]
fn share_token_is_valid_until_expiry() {
    use chrono::{Utc, Duration};
    let now = Utc::now();
    let no_expiry = ShareToken {
        id: "a".into(), token: "t".into(), label: "Marie".into(),
        created_at: now, expires_at: None,
    };
    let future = ShareToken { expires_at: Some(now + Duration::hours(1)), ..no_expiry.clone() };
    let past   = ShareToken { expires_at: Some(now - Duration::hours(1)), ..no_expiry.clone() };

    assert!(no_expiry.is_valid(now), "pas d'expiration → toujours valide");
    assert!(future.is_valid(now), "expiration future → valide");
    assert!(!past.is_valid(now), "expiration passée → invalide");
}

#[test]
fn shares_find_valid_matches_token_and_skips_expired() {
    use chrono::{Utc, Duration};
    let now = Utc::now();
    let mk = |id: &str, tok: &str, exp: Option<i64>| ShareToken {
        id: id.into(), token: tok.into(), label: "x".into(), created_at: now,
        expires_at: exp.map(|h| now + Duration::hours(h)),
    };
    let shares = Shares { shares: vec![mk("1", "good", None), mk("2", "stale", Some(-1))] };

    assert_eq!(shares.find_valid("good", now).map(|s| s.id.clone()), Some("1".into()));
    assert!(shares.find_valid("stale", now).is_none(), "token expiré → None");
    assert!(shares.find_valid("nope", now).is_none(), "token inconnu → None");
}
```

- [ ] **Step 2 : Lancer le test → échec attendu**

Run: `cd src-tauri && cargo test --lib storage::tests::share_token -- --nocapture; cargo test --lib storage::tests::shares_find_valid`
Expected: FAIL — `cannot find type ShareToken` / `Shares` (pas encore définis).

- [ ] **Step 3 : Implémenter les structs + logique (minimal)**

Dans `storage.rs`, près de `pub struct Profile` (vers la ligne 443), ajouter :

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareToken {
    pub id: String,
    pub token: String,
    pub label: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
    #[serde(default)]
    pub expires_at: Option<chrono::DateTime<chrono::Utc>>,
}

impl ShareToken {
    /// Valide tant qu'il n'est pas expiré (`expires_at` nul = jamais).
    pub fn is_valid(&self, now: chrono::DateTime<chrono::Utc>) -> bool {
        self.expires_at.map_or(true, |e| e > now)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Shares {
    #[serde(default)]
    pub shares: Vec<ShareToken>,
}

impl Shares {
    /// Le ShareToken correspondant au secret `token` s'il existe ET n'est pas expiré.
    pub fn find_valid(&self, token: &str, now: chrono::DateTime<chrono::Utc>) -> Option<&ShareToken> {
        self.shares.iter().find(|s| s.token == token && s.is_valid(now))
    }
}
```

- [ ] **Step 4 : Lancer les tests → vert**

Run: `cd src-tauri && cargo test --lib storage::tests::share_token storage::tests::shares_find_valid`
Expected: PASS (2 tests).

- [ ] **Step 5 : Commit**

```bash
git add src-tauri/src/storage.rs
git commit -m "feat(shares): ShareToken/Shares + validité-par-expiration (logique pure)"
```

---

## Task 2 : Persistance `shares.json` + add/remove

**Files:**
- Modify: `src-tauri/src/storage.rs`
- Test: `src-tauri/src/storage.rs` (module `#[cfg(test)]`)

- [ ] **Step 1 : Écrire le test rouge (round-trip disque)**

> Les tests de `storage.rs` sont aujourd'hui **purs** (logique en mémoire) : aucun helper disque n'existe. Ajoute ce helper dans le module `#[cfg(test)]` (le guard impose `SCRAT_DATA_DIR` ; l'env étant global, on sérialise via un lock) :
>
> ```rust
> fn with_temp_data_dir<T>(f: impl FnOnce() -> T) -> T {
>     use std::sync::{Mutex, OnceLock};
>     static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
>     let _g = LOCK.get_or_init(|| Mutex::new(())).lock().unwrap_or_else(|e| e.into_inner());
>     let dir = std::env::temp_dir().join(format!("scrat-shares-test-{}", std::process::id()));
>     let _ = std::fs::remove_dir_all(&dir);
>     std::fs::create_dir_all(&dir).unwrap();
>     std::env::set_var("SCRAT_DATA_DIR", &dir);
>     let out = f();
>     std::env::remove_var("SCRAT_DATA_DIR");
>     let _ = std::fs::remove_dir_all(&dir);
>     out
> }
> ```

```rust
#[test]
fn shares_persist_add_and_remove() {
    with_temp_data_dir(|| {
        // Vide au départ.
        assert!(load_shares().unwrap().shares.is_empty());

        let created = add_share("Marie".into(), None).unwrap();
        assert_eq!(created.label, "Marie");
        assert!(!created.token.is_empty() && !created.id.is_empty());

        // Persisté et relisible.
        let loaded = load_shares().unwrap();
        assert_eq!(loaded.shares.len(), 1);
        assert_eq!(loaded.find_valid(&created.token, chrono::Utc::now()).map(|s| s.id.clone()),
                   Some(created.id.clone()));

        // Révocation.
        assert!(remove_share(&created.id).unwrap(), "remove existant → true");
        assert!(load_shares().unwrap().shares.is_empty());
        assert!(!remove_share(&created.id).unwrap(), "remove inexistant → false");
    });
}
```

- [ ] **Step 2 : Lancer → échec attendu**

Run: `cd src-tauri && cargo test --lib storage::tests::shares_persist`
Expected: FAIL — `cannot find function load_shares` / `add_share` / `remove_share`.

- [ ] **Step 3 : Implémenter persistance + ops (mirror `load_profiles`/`save_profiles`)**

Dans `storage.rs`, à côté de `profiles_file_path`/`load_profiles`/`save_profiles` :

```rust
fn shares_file_path() -> PathBuf {
    base_dir().join("shares.json")
}

pub fn load_shares() -> Result<Shares, StorageError> {
    let path = shares_file_path();
    if !path.exists() {
        return Ok(Shares::default());
    }
    let content = fs::read_to_string(&path)?;
    Ok(serde_json::from_str(&content)?)
}

pub fn save_shares(shares: &Shares) -> Result<(), StorageError> {
    let path = shares_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(shares)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

/// Génère un token capability et le persiste. Token + id = UUID v4 (hex).
pub fn add_share(label: String, expires_at: Option<chrono::DateTime<chrono::Utc>>) -> Result<ShareToken, StorageError> {
    let mut shares = load_shares()?;
    let token = ShareToken {
        id: uuid::Uuid::new_v4().simple().to_string(),
        token: uuid::Uuid::new_v4().simple().to_string(),
        label,
        created_at: chrono::Utc::now(),
        expires_at,
    };
    shares.shares.push(token.clone());
    save_shares(&shares)?;
    Ok(token)
}

/// Supprime par id. `true` si un partage a été retiré.
pub fn remove_share(id: &str) -> Result<bool, StorageError> {
    let mut shares = load_shares()?;
    let before = shares.shares.len();
    shares.shares.retain(|s| s.id != id);
    let removed = shares.shares.len() != before;
    if removed {
        save_shares(&shares)?;
    }
    Ok(removed)
}
```

- [ ] **Step 4 : Lancer → vert**

Run: `cd src-tauri && cargo test --lib storage::tests::shares_persist`
Expected: PASS.

- [ ] **Step 5 : Commit**

```bash
git add src-tauri/src/storage.rs
git commit -m "feat(shares): persistance shares.json + add_share/remove_share"
```

---

## Task 3 : Enforcement read-only dans le serveur web

**Files:**
- Modify: `src-tauri/src/web_server.rs` (enum `Scope`, `auth_middleware`)
- Test: `src-tauri/src/web_server.rs` (module `#[cfg(test)]`)

- [ ] **Step 1 : Écrire les tests rouges (capability : GET 200 / POST 403 ; expiré 401)**

Dans le module de tests de `web_server.rs` (à côté de `api_sync_accepts_valid_bearer`) :

```rust
#[tokio::test]
async fn readonly_token_can_read_but_not_write() {
    let (_dir, _guard) = set_temp_data_dir("ro-read-write");
    // Un partage valide existe.
    let share = storage::add_share("Marie".to_string(), None).unwrap();
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

    // GET avec le token capability → autorisé (200).
    let get = Request::builder()
        .method("GET").uri("/api/profiles")
        .header("authorization", format!("Bearer {}", share.token))
        .body(Body::empty()).unwrap();
    assert_eq!(router.clone().oneshot(get).await.unwrap().status(), StatusCode::OK,
               "token read-only → lecture OK");

    // POST avec le token capability → refusé (403).
    let post = Request::builder()
        .method("POST").uri("/api/sync")
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {}", share.token))
        .body(store_body()).unwrap();
    assert_eq!(router.oneshot(post).await.unwrap().status(), StatusCode::FORBIDDEN,
               "token read-only → écriture interdite (403)");
}

#[tokio::test]
async fn expired_share_token_is_unauthorized() {
    let (_dir, _guard) = set_temp_data_dir("ro-expired");
    let expired = Some(chrono::Utc::now() - chrono::Duration::hours(1));
    let share = storage::add_share("Old".to_string(), expired).unwrap();
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

    let get = Request::builder()
        .method("GET").uri("/api/profiles")
        .header("authorization", format!("Bearer {}", share.token))
        .body(Body::empty()).unwrap();
    assert_eq!(router.oneshot(get).await.unwrap().status(), StatusCode::UNAUTHORIZED,
               "token capability expiré → 401");
}
```

- [ ] **Step 2 : Lancer → échec attendu**

Run: `cd src-tauri && cargo test --lib web_server::tests::readonly_token web_server::tests::expired_share`
Expected: FAIL — actuellement un token non-owner renvoie 401 partout (le GET capability donne 401, pas 200).

- [ ] **Step 3 : Implémenter le scope dans `auth_middleware`**

Remplacer le `match provided { ... }` (lignes ~145-148) et ajouter l'enum. En tête du fichier (zone des types) :

```rust
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope { Owner, ReadOnly }
```

Nouveau corps de `auth_middleware` (garde la signature `AxumState(expected_token): AxumState<Arc<String>>`) :

```rust
async fn auth_middleware(
    AxumState(expected_token): AxumState<Arc<String>>,
    Query(query): Query<TokenQuery>,
    mut req: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let provided = query.token.or_else(|| {
        req.headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|s| s.to_owned())
    });
    let provided = provided.ok_or(StatusCode::UNAUTHORIZED)?;

    // Résolution du scope.
    let scope = if provided == *expected_token {
        Scope::Owner
    } else {
        let shares = storage::load_shares().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        match shares.find_valid(&provided, chrono::Utc::now()) {
            Some(_) => Scope::ReadOnly,
            None => return Err(StatusCode::UNAUTHORIZED),
        }
    };

    // Read-only ne peut pas muter.
    if scope == Scope::ReadOnly
        && matches!(*req.method(), axum::http::Method::POST | axum::http::Method::PUT
                                   | axum::http::Method::DELETE | axum::http::Method::PATCH)
    {
        return Err(StatusCode::FORBIDDEN);
    }

    // Disponible aux handlers (ex. /api/shares owner-only).
    req.extensions_mut().insert(scope);
    Ok(next.run(req).await)
}
```

> Ajouter les imports nécessaires en tête : `use axum::http::Method;` n'est pas requis si on utilise le chemin complet `axum::http::Method::POST` comme ci-dessus. `Request` et `Next` sont déjà importés (middleware existant).

- [ ] **Step 4 : Lancer → vert**

Run: `cd src-tauri && cargo test --lib web_server::tests::readonly_token web_server::tests::expired_share web_server::tests::api_sync`
Expected: PASS (les anciens tests `api_sync_*` restent verts : owner inchangé, absence de token → 401).

- [ ] **Step 5 : Commit**

```bash
git add src-tauri/src/web_server.rs
git commit -m "feat(shares): scope Owner/ReadOnly + refus d'écriture (403) pour tokens capability"
```

---

## Task 4 : Endpoints `/api/shares` (owner-only) + commandes Tauri

**Files:**
- Create: `src-tauri/src/commands/shares.rs`
- Modify: `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/web_server.rs`
- Test: `src-tauri/src/web_server.rs`

- [ ] **Step 1 : Écrire les tests rouges (gestion owner-only)**

Dans le module de tests de `web_server.rs` :

```rust
#[tokio::test]
async fn owner_can_create_and_list_shares() {
    let (_dir, _guard) = set_temp_data_dir("shares-owner-crud");
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

    // POST /api/shares (owner) → 200 + renvoie un token.
    let create = Request::builder()
        .method("POST").uri("/api/shares")
        .header("content-type", "application/json")
        .header("authorization", "Bearer owner-token")
        .body(Body::from(r#"{"label":"Marie"}"#)).unwrap();
    let resp = router.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // GET /api/shares (owner) → contient "Marie".
    let list = Request::builder()
        .method("GET").uri("/api/shares")
        .header("authorization", "Bearer owner-token")
        .body(Body::empty()).unwrap();
    let resp = router.oneshot(list).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
    assert!(String::from_utf8_lossy(&bytes).contains("Marie"));
}

#[tokio::test]
async fn readonly_token_cannot_list_shares() {
    let (_dir, _guard) = set_temp_data_dir("shares-ro-denied");
    let share = storage::add_share("Marie".to_string(), None).unwrap();
    let router = build_router("owner-token".to_string(), quotes::new_cache(), None);

    // GET /api/shares avec un token capability → 403 (owner-only, malgré GET).
    let list = Request::builder()
        .method("GET").uri("/api/shares")
        .header("authorization", format!("Bearer {}", share.token))
        .body(Body::empty()).unwrap();
    assert_eq!(router.oneshot(list).await.unwrap().status(), StatusCode::FORBIDDEN);
}
```

- [ ] **Step 2 : Lancer → échec attendu**

Run: `cd src-tauri && cargo test --lib web_server::tests::owner_can_create web_server::tests::readonly_token_cannot_list`
Expected: FAIL — route `/api/shares` inexistante (404).

- [ ] **Step 3a : Handlers HTTP `/api/shares` (owner-only via `Extension<Scope>`)**

Dans `web_server.rs` (zone des handlers POST/GET) :

```rust
#[derive(serde::Deserialize)]
struct CreateShareReq {
    label: String,
    #[serde(default)]
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
}

async fn post_shares(
    Extension(scope): Extension<Scope>,
    Json(body): Json<CreateShareReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    if scope != Scope::Owner { return Err((StatusCode::FORBIDDEN, "owner only".into())); }
    let share = storage::add_share(body.label, body.expires_at).map_err(storage_err)?;
    Ok(Json(share))
}

async fn get_shares(
    Extension(scope): Extension<Scope>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    if scope != Scope::Owner { return Err((StatusCode::FORBIDDEN, "owner only".into())); }
    let shares = storage::load_shares().map_err(storage_err)?;
    Ok(Json(shares.shares))
}

async fn delete_share(
    Extension(scope): Extension<Scope>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    if scope != Scope::Owner { return Err((StatusCode::FORBIDDEN, "owner only".into())); }
    storage::remove_share(&id).map_err(storage_err)?;
    Ok(StatusCode::NO_CONTENT)
}
```

> Imports en tête : `use axum::Extension;` et `use axum::Json;` (vérifier ; `Json` est probablement déjà importé via les handlers existants). `Path` utilisé en chemin complet ci-dessus.

- [ ] **Step 3b : Brancher les routes** dans `build_router` (avant le `.route_layer(...)`, ligne ~675) :

```rust
        .route("/api/shares", post(post_shares).get(get_shares))
        .route("/api/shares/{id}", axum::routing::delete(delete_share))
```

- [ ] **Step 3c : Commandes Tauri** — créer `src-tauri/src/commands/shares.rs` :

```rust
use crate::storage::{self, ShareToken};

fn se(e: storage::StorageError) -> String { e.to_string() }

#[tauri::command]
pub fn create_share(label: String, expires_at: Option<chrono::DateTime<chrono::Utc>>) -> Result<ShareToken, String> {
    storage::add_share(label, expires_at).map_err(se)
}

#[tauri::command]
pub fn list_shares() -> Result<Vec<ShareToken>, String> {
    Ok(storage::load_shares().map_err(se)?.shares)
}

#[tauri::command]
pub fn revoke_share(id: String) -> Result<(), String> {
    storage::remove_share(&id).map_err(se)?;
    Ok(())
}
```

Dans `src-tauri/src/commands/mod.rs`, ajouter : `pub mod shares;`

Dans `src-tauri/src/lib.rs`, dans le `tauri::generate_handler![ ... ]` (à côté de `commands::profiles::add_profile`, ligne ~93) :

```rust
            commands::shares::create_share,
            commands::shares::list_shares,
            commands::shares::revoke_share,
```

- [ ] **Step 4 : Lancer → vert (+ non-régression)**

Run: `cd src-tauri && cargo test --lib web_server::tests`
Expected: PASS (nouveaux + anciens). Puis `cargo build` pour valider l'enregistrement des commandes Tauri.
Expected: build OK.

- [ ] **Step 5 : Commit**

```bash
git add src-tauri/src/commands/shares.rs src-tauri/src/commands/mod.rs src-tauri/src/lib.rs src-tauri/src/web_server.rs
git commit -m "feat(shares): endpoints /api/shares (owner-only) + commandes Tauri create/list/revoke"
```

---

## Vérification finale Phase 1

- [ ] `cd src-tauri && cargo test --lib` → tout vert.
- [ ] `cd src-tauri && cargo build` → OK.
- [ ] Revue manuelle : un token capability ne peut **que** lire (GET) ; toute mutation → 403 ; expiré/révoqué → 401 ; `/api/shares` owner-only (même en GET) ; `shares.json` créé dans le data-dir.

**Sortie Phase 1 = API serveur prête.** Les plans Ph2 (profil distant + cache côté app) et Ph3 (UX) seront écrits ensuite, contre cette API réelle.
