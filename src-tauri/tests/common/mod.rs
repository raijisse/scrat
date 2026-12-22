use scrat_lib::ctx::AppCtx;
use scrat_lib::price_history::PriceCache;
use scrat_lib::storage::{self, JsonStore, Store};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

/// Une instance de test : un dossier temporaire propre au test, avec le
/// dossier de données (`data/`, ou plus profond) et le cache des cours
/// (`cache/`). Aucune variable d'environnement n'est modifiée : les tests
/// tournent en parallèle. Le dossier est effacé à la fin du test.
#[allow(dead_code)]
pub struct TestEnv {
    root: PathBuf,
    data: PathBuf,
    store: Arc<JsonStore>,
    pub ctx: AppCtx,
}

#[allow(dead_code)]
impl TestEnv {
    /// Dossier de données `<racine>/data`.
    pub fn new(tag: &str) -> Self {
        Self::with_data_dir(tag, &["data"])
    }

    /// Dossier de données imbriqué `<racine>/data/nest/data` : une écriture
    /// qui s'en échapperait par `../..` reste observable sous `data_dir()`.
    pub fn nested(tag: &str) -> Self {
        Self::with_data_dir(tag, &["data", "nest", "data"])
    }

    fn with_data_dir(tag: &str, parts: &[&str]) -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("scrat-test-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let data = parts.iter().fold(root.clone(), |p, part| p.join(part));
        std::fs::create_dir_all(&data).unwrap();
        let store = Arc::new(JsonStore::new(&data));
        let dyn_store: Arc<dyn Store> = store.clone();
        let ctx = AppCtx::new(dyn_store, PriceCache::in_dir(&root.join("cache")));
        TestEnv { root, data, store, ctx }
    }

    /// `<racine>/data` : le dossier que les tests inspectent.
    pub fn data_dir(&self) -> PathBuf {
        self.root.join("data")
    }

    /// Le dossier de données du store (= `data_dir()` sauf `nested`).
    pub fn store_dir(&self) -> &Path {
        &self.data
    }

    pub fn store(&self) -> &dyn Store {
        &*self.store
    }

    /// Le backend JSON lui-même (écriture brute d'un `data.json`).
    pub fn json(&self) -> &JsonStore {
        &self.store
    }

    pub fn router(&self, token: &str) -> axum::Router {
        scrat_lib::web_server::build_router(token.to_string(), self.ctx.clone(), None)
    }
}

impl Drop for TestEnv {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// Un lien de partage d'avant le périmètre (ni profil ni foyer), tel qu'il
/// existe encore dans shares.json : l'API n'en crée plus.
#[allow(dead_code)]
pub fn legacy_share(t: &TestEnv, label: &str) -> storage::ShareToken {
    let token = storage::ShareToken {
        id: format!("legacy-{label}"),
        token: format!("legacy-token-{label}"),
        label: label.into(),
        created_at: chrono::Utc::now(),
        expires_at: None,
        profile_id: None,
        household_id: None,
        kind: Default::default(),
    };
    storage::write_with(t.store(), |uow| {
        uow.shares_mut()?.tokens.push(token.clone());
        Ok(())
    })
    .unwrap();
    token
}
