# Répartition par classes d'actifs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Afficher sur le Dashboard un donut de répartition du patrimoine par classes d'actifs réelles (9 classes), avec dérivation automatique + override manuel et tranche « À classer » actionnable.

**Architecture:** Le backend (module Rust `allocation.rs`) calcule la répartition à partir des données déjà assemblées par `get_all_data` (soldes cash, portfolios valorisés, immobilier net) et l'expose dans `DashboardData` — via les DEUX chemins existants : commande Tauri (`commands/mod.rs`) et route Axum (`web_server.rs`). Le front est du rendu pur (composant `AssetAllocationCard`). Les overrides sont des champs `Option<AssetClass>` sur `Account`/`Position`, posés par deux commandes setter dédiées.

**Tech Stack:** Rust (Tauri 2 + Axum), serde JSON storage, React 19 + TypeScript, recharts 3, vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-07-09-repartition-classes-actifs-design.md`

## Global Constraints

- **Convention solde** : `storage::latest_balance(data, account)` = cash HORS titres ; la valeur du portefeuille s'ajoute par-dessus (cf. `net_worth.rs:33-35`). Ne jamais soustraire les titres du solde.
- **Tests Rust** : jamais de data-dir réel. Toujours `common::set_temp_data_dir("tag")` (garde `SCRAT_DATA_DIR`). Ne JAMAIS setter `SCRAT_ALLOW_DEFAULT_DIR` dans un test.
- **Montants € côté front** : toujours via `useMoney()` (`src/utils/money.ts`), jamais de formatage direct — sinon le mode privacy fuit.
- **Libellés UI en français** ; enums serde en `snake_case` (idem `EnvelopeType`).
- **Git** : travail directement sur `main`, commit à la fin de CHAQUE tâche (historique d'incident : travail non commité perdu).
- Commandes de vérification : `cargo test --manifest-path src-tauri/Cargo.toml`, `npm test`, `npx tsc --noEmit`.
- Tauri convertit les args JS `camelCase` en params Rust `snake_case` : `invoke("set_position_asset_class", { positionId, assetClass })`.

---

### Task 1: Enum `AssetClass` + champs `asset_class` (Rust + TS)

**Files:**
- Modify: `src-tauri/src/storage.rs` (enum après `EnvelopeType` ~l.93 ; champs dans `Account` ~l.124 et `Position` ~l.188 ; littéraux `Account{}`/`Position{}` à compléter)
- Modify: `src/types.ts`
- Test: `src-tauri/tests/asset_class.rs` (nouveau)

**Interfaces:**
- Produces: `storage::AssetClass` (enum publique, 9 variantes, serde snake_case), `Account.asset_class: Option<AssetClass>`, `Position.asset_class: Option<AssetClass>` ; TS `AssetClass` (union), `Account.asset_class?`, `Position.asset_class?`.

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `src-tauri/tests/asset_class.rs` :

```rust
mod common;

use scrat_lib::storage::{self, AssetClass};

/// JSON antérieur à la feature : aucun champ asset_class nulle part.
const PRE_FEATURE_JSON: &str = r##"{
    "accounts": [
        {"id":"a1","label":"PER","initial_balance":1000.0,"target":2000.0,"color":"#fff","envelope_type":"per"}
    ],
    "entries": [],
    "positions": [
        {"id":"p1","account_id":"a1","ticker":"ESE.PA","label":"BNP S&P 500","shares":10.0,"avg_cost":20.0}
    ],
    "objective_deadline": "2026-12-31"
}"##;

#[test]
fn pre_feature_json_loads_with_no_asset_class() {
    let (dir, _guard) = common::set_temp_data_dir("ac-backcompat");
    std::fs::create_dir_all(dir.join("regis")).unwrap();
    std::fs::write(dir.join("regis").join("data.json"), PRE_FEATURE_JSON).unwrap();

    let data = storage::load_data("regis").unwrap();
    assert_eq!(data.accounts[0].asset_class, None);
    assert_eq!(data.positions[0].asset_class, None);
}

#[test]
fn asset_class_serde_is_snake_case() {
    assert_eq!(serde_json::to_string(&AssetClass::FundsEuro).unwrap(), "\"funds_euro\"");
    assert_eq!(
        serde_json::from_str::<AssetClass>("\"private_equity\"").unwrap(),
        AssetClass::PrivateEquity
    );
}
```

- [ ] **Step 2: Vérifier l'échec**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test asset_class`
Expected: FAIL à la compilation — `no AssetClass in storage`, `no field asset_class`.

- [ ] **Step 3: Implémenter dans `storage.rs`**

Après le bloc `impl EnvelopeType` (~l.93), ajouter :

```rust
/// Classe d'actif réelle (≠ enveloppe fiscale). Sert à la répartition du
/// patrimoine. None sur Account/Position = dérivation automatique.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetClass {
    Stocks,
    Bonds,
    FundsEuro,
    MoneyMarket,
    Cash,
    RealEstate,
    Crypto,
    Commodities,
    PrivateEquity,
}
```

Dans `Account`, après `legacy_category` (~l.124) :

```rust
    /// Override manuel de la classe d'actif de la part cash du compte
    /// (= tout le compte s'il n'a pas de positions). None = dérivation auto.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_class: Option<AssetClass>,
```

Dans `Position`, après `shares_history` (~l.188) :

```rust
    /// Override manuel de la classe d'actif du titre. None = Actions par défaut.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_class: Option<AssetClass>,
```

Puis `cargo build --manifest-path src-tauri/Cargo.toml` et ajouter `asset_class: None,` à CHAQUE littéral que le compilateur signale. Sites connus :
- `storage.rs` : `add_account` (~l.987), `add_position` (~l.909), données d'exemple (~l.274-276, 3 littéraux `Account`)
- helpers de tests inline : `aggregation.rs:77`, `envelopes.rs:181`, `envelopes.rs:306`, `projection.rs:138`, `tax.rs:446`, `history.rs:519` (Position), `history.rs:534`, `net_worth.rs:90`

- [ ] **Step 4: Vérifier le passage**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS (tout le suite, y compris `asset_class`).

- [ ] **Step 5: Types TypeScript**

Dans `src/types.ts`, en tête de fichier après `EnvelopeType` :

```typescript
export type AssetClass =
  | "stocks"
  | "bonds"
  | "funds_euro"
  | "money_market"
  | "cash"
  | "real_estate"
  | "crypto"
  | "commodities"
  | "private_equity";
```

Ajouter `asset_class?: AssetClass | null;` en dernier champ des interfaces `Account` (~l.43) et `Position` (~l.140).

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src src-tauri/tests/asset_class.rs src/types.ts
git commit -m "feat(allocation): enum AssetClass + overrides Account/Position (serde back-compat)"
```

---

### Task 2: Setters d'override — storage, commandes Tauri, routes web, couche invoke

**Files:**
- Modify: `src-tauri/src/storage.rs` (après `set_account_envelope`, ~l.860)
- Modify: `src-tauri/src/commands/accounts.rs`, `src-tauri/src/commands/portfolio.rs`
- Modify: `src-tauri/src/lib.rs` (registre `generate_handler`, ~l.89)
- Modify: `src-tauri/src/web_server.rs` (payloads ~l.56, handlers ~l.499, routes ~l.737)
- Modify: `src/web-api.ts`, `src/web-invoke.ts`
- Test: `src-tauri/tests/asset_class.rs` (extension), `src/__tests__/web-invoke.test.ts` (extension)

**Interfaces:**
- Consumes: `storage::AssetClass` (Task 1).
- Produces: `storage::set_position_asset_class(profile: &str, position_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError>` ; `storage::set_account_asset_class(profile: &str, account_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError>` ; commandes Tauri `set_position_asset_class{positionId, assetClass}` / `set_account_asset_class{accountId, assetClass}` ; routes `POST /api/position-asset-class/{profile}` et `POST /api/account-asset-class/{profile}`.

- [ ] **Step 1: Tests storage qui échouent**

Ajouter à `src-tauri/tests/asset_class.rs` (et compléter l'import : `use scrat_lib::storage::{self, AssetClass, EnvelopeType};`) :

```rust
#[test]
fn set_position_asset_class_persists_clears_and_handles_missing() {
    let (_dir, _guard) = common::set_temp_data_dir("ac-set-pos");
    let acc = storage::add_account("t", "CTO".into(), EnvelopeType::Cto, 0.0, 0.0, None, None).unwrap();
    let pos = storage::add_position("t", acc.id.clone(), "OBLI.PA".into(), "ETF Oblig".into(), 5.0, 100.0).unwrap();

    assert!(storage::set_position_asset_class("t", &pos.id, Some(AssetClass::Bonds)).unwrap());
    assert_eq!(storage::load_data("t").unwrap().positions[0].asset_class, Some(AssetClass::Bonds));

    assert!(storage::set_position_asset_class("t", &pos.id, None).unwrap());
    assert_eq!(storage::load_data("t").unwrap().positions[0].asset_class, None);

    assert!(!storage::set_position_asset_class("t", "missing", Some(AssetClass::Crypto)).unwrap());
}

#[test]
fn set_account_asset_class_persists() {
    let (_dir, _guard) = common::set_temp_data_dir("ac-set-acct");
    let acc = storage::add_account("t", "Coinbase".into(), EnvelopeType::Other, 500.0, 0.0, None, None).unwrap();
    assert!(storage::set_account_asset_class("t", &acc.id, Some(AssetClass::Crypto)).unwrap());
    assert_eq!(storage::load_data("t").unwrap().accounts[0].asset_class, Some(AssetClass::Crypto));
}
```

- [ ] **Step 2: Vérifier l'échec**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test asset_class`
Expected: FAIL compile — `set_position_asset_class` introuvable.

- [ ] **Step 3: Implémenter les setters storage**

Dans `storage.rs`, après `set_account_envelope` (même idiome que `update_position` l.924) :

```rust
pub fn set_position_asset_class(profile: &str, position_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(pos) = data.positions.iter_mut().find(|p| p.id == position_id) {
        pos.asset_class = asset_class;
        pos.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn set_account_asset_class(profile: &str, account_id: &str, asset_class: Option<AssetClass>) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.asset_class = asset_class;
        account.modified_at = Utc::now();
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}
```

- [ ] **Step 4: Vérifier le passage**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test asset_class`
Expected: PASS (4 tests).

- [ ] **Step 5: Commandes Tauri + enregistrement**

Dans `src-tauri/src/commands/portfolio.rs` (imports déjà en place) :

```rust
#[tauri::command]
pub fn set_position_asset_class(state: State<'_, AppState>, position_id: String, asset_class: Option<storage::AssetClass>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_position_asset_class(&profile, &position_id, asset_class).map_err(se)
}
```

Dans `src-tauri/src/commands/accounts.rs` (même modèle que `set_account_envelope` l.161) :

```rust
#[tauri::command]
pub fn set_account_asset_class(state: State<'_, AppState>, account_id: String, asset_class: Option<storage::AssetClass>) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_account_asset_class(&profile, &account_id, asset_class).map_err(se)
}
```

(Si `storage::` n'est pas déjà importé sous cette forme dans `accounts.rs`, utiliser le chemin d'import existant du fichier.)

Dans `src-tauri/src/lib.rs`, ajouter au `generate_handler![]` :
- `commands::accounts::set_account_asset_class,` (après `set_account_envelope`, l.111)
- `commands::portfolio::set_position_asset_class,` (après `update_position`, l.126)

- [ ] **Step 6: Routes web Axum**

Dans `src-tauri/src/web_server.rs`, à côté de `SetAccountEnvelopePayload` (l.56) :

```rust
#[derive(Deserialize)]
struct SetPositionAssetClassPayload {
    position_id: String,
    asset_class: Option<storage::AssetClass>,
}

#[derive(Deserialize)]
struct SetAccountAssetClassPayload {
    account_id: String,
    asset_class: Option<storage::AssetClass>,
}
```

Handlers, après `post_account_envelope` (l.499) :

```rust
async fn post_position_asset_class(
    Path(profile): Path<String>,
    Json(payload): Json<SetPositionAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_position_asset_class(&profile, &payload.position_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}

async fn post_account_asset_class(
    Path(profile): Path<String>,
    Json(payload): Json<SetAccountAssetClassPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::set_account_asset_class(&profile, &payload.account_id, payload.asset_class)
        .map_err(storage_err)?;
    Ok(Json(updated))
}
```

Routes, dans `build_router` après `/api/account-envelope/{profile}` (l.737) :

```rust
.route("/api/position-asset-class/{profile}", post(post_position_asset_class))
.route("/api/account-asset-class/{profile}", post(post_account_asset_class))
```

- [ ] **Step 7: Couche invoke web (front)**

Dans `src/web-api.ts`, après `setAccountEnvelope` (l.181) :

```typescript
export function setPositionAssetClass(
  profile: string,
  positionId: string,
  assetClass: string | null,
): Promise<boolean> {
  return postJson(`/api/position-asset-class/${profile}`, {
    position_id: positionId,
    asset_class: assetClass,
  });
}

export function setAccountAssetClass(
  profile: string,
  accountId: string,
  assetClass: string | null,
): Promise<boolean> {
  return postJson(`/api/account-asset-class/${profile}`, {
    account_id: accountId,
    asset_class: assetClass,
  });
}
```

Dans `src/web-invoke.ts`, deux cases dans le `switch` (après `set_account_envelope`, l.45) :

```typescript
      case "set_position_asset_class":
        return api.setPositionAssetClass(_currentProfile, args!.positionId, args!.assetClass ?? null);
      case "set_account_asset_class":
        return api.setAccountAssetClass(_currentProfile, args!.accountId, args!.assetClass ?? null);
```

Test dans `src/__tests__/web-invoke.test.ts` (même modèle que le test `add_account`) :

```typescript
  it("route les setters de classe d'actif avec le profil courant", async () => {
    const api = fakeApi();
    api.setPositionAssetClass = vi.fn().mockResolvedValue(true);
    api.setAccountAssetClass = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api);
    await invoke("set_position_asset_class", { positionId: "p1", assetClass: "bonds" });
    expect(api.setPositionAssetClass).toHaveBeenCalledWith("regis", "p1", "bonds");
    await invoke("set_account_asset_class", { accountId: "a1", assetClass: null });
    expect(api.setAccountAssetClass).toHaveBeenCalledWith("regis", "a1", null);
  });
```

- [ ] **Step 8: Vérifier tout**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm test`
Expected: PASS partout.

- [ ] **Step 9: Commit**

```bash
git add src-tauri src/web-api.ts src/web-invoke.ts src/__tests__/web-invoke.test.ts
git commit -m "feat(allocation): setters set_{position,account}_asset_class (Tauri + web + invoke)"
```

---

### Task 3: Module `allocation.rs` — calcul de la répartition (cœur métier, TDD)

**Files:**
- Create: `src-tauri/src/allocation.rs`
- Modify: `src-tauri/src/lib.rs` (l.1 : ajouter `pub mod allocation;` après `pub mod aggregation;`)

**Interfaces:**
- Consumes: `storage::{AppData, Account, Position, AssetClass, EnvelopeType, latest_balance}`, `commands::portfolio::{Portfolio, PortfolioLine}`.
- Produces: `allocation::compute_allocation(data: &AppData, portfolios: &HashMap<String, Portfolio>, total_equity: f64) -> Allocation` avec `Allocation { slices: Vec<AllocationSlice>, unclassified: Vec<UnclassifiedItem>, total: f64 }`, `AllocationSlice { asset_class: AssetClass, amount: f64, pct: f64 }`, `UnclassifiedItem { id: String, kind: UnclassifiedKind, label: String, amount: f64 }`, `UnclassifiedKind::{Account, Position}` (serde `"account"`/`"position"`).

- [ ] **Step 1: Créer le module avec les tests qui échouent**

Créer `src-tauri/src/allocation.rs` avec les types, une implémentation `todo!()` et les tests, puis déclarer `pub mod allocation;` dans `lib.rs` :

```rust
//! Répartition du patrimoine par classes d'actifs réelles.
//!
//! Convention (net_worth.rs) : latest_balance = cash hors titres ; les
//! positions valorisées s'ajoutent par-dessus. Précédence : override
//! explicite > règle d'enveloppe > « À classer ».

use crate::commands::portfolio::Portfolio;
use crate::storage::{self, AppData, AssetClass, EnvelopeType};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
pub struct AllocationSlice {
    pub asset_class: AssetClass,
    pub amount: f64,
    /// Pourcentage du patrimoine total (« À classer » inclus au dénominateur).
    pub pct: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UnclassifiedKind {
    Account,
    Position,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnclassifiedItem {
    pub id: String,
    pub kind: UnclassifiedKind,
    pub label: String,
    pub amount: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Allocation {
    /// Une tranche par classe non vide, triées par montant décroissant.
    pub slices: Vec<AllocationSlice>,
    /// Éléments sans règle fiable ni override, en attente de classement.
    pub unclassified: Vec<UnclassifiedItem>,
    pub total: f64,
}

/// Classe automatique de la part cash d'un compte. None = pas de règle
/// fiable (PER/PEE/Other : contenu réel inconnaissable) → « À classer ».
fn cash_class(envelope: EnvelopeType) -> Option<AssetClass> {
    match envelope {
        EnvelopeType::LivretA | EnvelopeType::Ldds | EnvelopeType::Lep | EnvelopeType::Pel => {
            Some(AssetClass::MoneyMarket)
        }
        EnvelopeType::AssuranceVie => Some(AssetClass::FundsEuro),
        EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::Cto => Some(AssetClass::Cash),
        EnvelopeType::Per | EnvelopeType::Pee | EnvelopeType::Other => None,
    }
}

pub fn compute_allocation(
    data: &AppData,
    portfolios: &HashMap<String, Portfolio>,
    total_equity: f64,
) -> Allocation {
    let mut by_class: HashMap<AssetClass, f64> = HashMap::new();
    let mut unclassified: Vec<UnclassifiedItem> = Vec::new();

    // Part cash de chaque compte.
    for account in &data.accounts {
        let cash = storage::latest_balance(data, account);
        if cash <= 0.0 {
            continue;
        }
        match account.asset_class.or_else(|| cash_class(account.envelope_type)) {
            Some(class) => *by_class.entry(class).or_insert(0.0) += cash,
            None => unclassified.push(UnclassifiedItem {
                id: account.id.clone(),
                kind: UnclassifiedKind::Account,
                label: account.label.clone(),
                amount: cash,
            }),
        }
    }

    // Positions valorisées (repli prix de revient quand la quote manque).
    for portfolio in portfolios.values() {
        for line in &portfolio.lines {
            let value = line
                .market_value
                .unwrap_or(line.position.shares * line.position.avg_cost);
            if value <= 0.0 {
                continue;
            }
            let class = line.position.asset_class.unwrap_or(AssetClass::Stocks);
            *by_class.entry(class).or_insert(0.0) += value;
        }
    }

    // Immobilier net — même convention que net_worth (équité déjà calculée).
    if total_equity > 0.0 {
        *by_class.entry(AssetClass::RealEstate).or_insert(0.0) += total_equity;
    }

    let unclassified_total: f64 = unclassified.iter().map(|u| u.amount).sum();
    let total: f64 = by_class.values().sum::<f64>() + unclassified_total;

    let mut slices: Vec<AllocationSlice> = by_class
        .into_iter()
        .map(|(asset_class, amount)| AllocationSlice {
            asset_class,
            amount,
            pct: if total > 0.0 { amount / total * 100.0 } else { 0.0 },
        })
        .collect();
    slices.sort_by(|a, b| b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal));
    unclassified.sort_by(|a, b| b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal));

    Allocation { slices, unclassified, total }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::portfolio::PortfolioLine;
    use crate::storage::{Account, Position};
    use chrono::{NaiveDate, Utc};

    fn base_data() -> AppData {
        AppData {
            accounts: vec![],
            entries: vec![],
            properties: vec![],
            property_updates: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
            badges: HashMap::new(),
            ultimate_target: None,
            currency: "EUR".into(),
            positions: vec![],
            portfolio_snapshots: HashMap::new(),
            tombstones: vec![],
            modified_at: Utc::now(),
        }
    }

    fn account(id: &str, envelope: EnvelopeType, initial: f64, class: Option<AssetClass>) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance: initial,
            target: 0.0,
            color: "#fff".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type: envelope,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
            asset_class: class,
            modified_at: Utc::now(),
        }
    }

    fn position(id: &str, account_id: &str, shares: f64, avg_cost: f64, class: Option<AssetClass>) -> Position {
        Position {
            id: id.into(),
            account_id: account_id.into(),
            ticker: id.into(),
            label: id.into(),
            shares,
            avg_cost,
            shares_history: vec![],
            asset_class: class,
            modified_at: Utc::now(),
        }
    }

    /// Portfolio minimal : (position, market_value éventuel) par ligne.
    fn portfolio_of(lines: Vec<(Position, Option<f64>)>) -> Portfolio {
        let lines: Vec<PortfolioLine> = lines
            .into_iter()
            .map(|(position, market_value)| PortfolioLine {
                position,
                current_price: None,
                change_pct: None,
                market_value,
                unrealized_gain: None,
                unrealized_gain_pct: None,
            })
            .collect();
        Portfolio { lines, total_cost: 0.0, total_value: 0.0, total_gain: 0.0, total_gain_pct: 0.0 }
    }

    fn amount_of(alloc: &Allocation, class: AssetClass) -> f64 {
        alloc.slices.iter().find(|s| s.asset_class == class).map(|s| s.amount).unwrap_or(0.0)
    }

    #[test]
    fn livret_cash_is_money_market() {
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 10_000.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::MoneyMarket), 10_000.0);
        assert_eq!(alloc.total, 10_000.0);
        assert!(alloc.unclassified.is_empty());
    }

    #[test]
    fn av_cash_is_funds_euro_and_pea_cash_is_cash() {
        let mut data = base_data();
        data.accounts.push(account("av", EnvelopeType::AssuranceVie, 5_000.0, None));
        data.accounts.push(account("pea", EnvelopeType::Pea, 300.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::FundsEuro), 5_000.0);
        assert_eq!(amount_of(&alloc, AssetClass::Cash), 300.0);
    }

    #[test]
    fn positions_default_to_stocks_unless_overridden() {
        let mut data = base_data();
        data.accounts.push(account("cto", EnvelopeType::Cto, 0.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![
                (position("etf-monde", "cto", 10.0, 100.0, None), Some(1_500.0)),
                (position("etf-oblig", "cto", 10.0, 50.0, Some(AssetClass::Bonds)), Some(600.0)),
            ]),
        );
        let alloc = compute_allocation(&data, &portfolios, 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Stocks), 1_500.0);
        assert_eq!(amount_of(&alloc, AssetClass::Bonds), 600.0);
    }

    #[test]
    fn account_override_beats_envelope_rule() {
        let mut data = base_data();
        data.accounts.push(account("coinbase", EnvelopeType::Other, 800.0, Some(AssetClass::Crypto)));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Crypto), 800.0);
        assert!(alloc.unclassified.is_empty());
    }

    #[test]
    fn per_without_override_is_unclassified_and_counts_in_total() {
        let mut data = base_data();
        data.accounts.push(account("per", EnvelopeType::Per, 4_000.0, None));
        data.accounts.push(account("livret", EnvelopeType::LivretA, 6_000.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert_eq!(alloc.unclassified.len(), 1);
        assert_eq!(alloc.unclassified[0].kind, UnclassifiedKind::Account);
        assert_eq!(alloc.unclassified[0].amount, 4_000.0);
        assert_eq!(alloc.total, 10_000.0);
        // pct des tranches calculé sur le total « À classer » inclus
        assert_eq!(amount_of(&alloc, AssetClass::MoneyMarket), 6_000.0);
        assert!((alloc.slices[0].pct - 60.0).abs() < 1e-9);
    }

    #[test]
    fn missing_quote_falls_back_to_cost_basis() {
        let mut data = base_data();
        data.accounts.push(account("cto", EnvelopeType::Cto, 0.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![(position("illiquide", "cto", 4.0, 25.0, None), None)]),
        );
        let alloc = compute_allocation(&data, &portfolios, 0.0);
        assert_eq!(amount_of(&alloc, AssetClass::Stocks), 100.0);
    }

    #[test]
    fn property_equity_is_real_estate() {
        let data = base_data();
        let alloc = compute_allocation(&data, &HashMap::new(), 150_000.0);
        assert_eq!(amount_of(&alloc, AssetClass::RealEstate), 150_000.0);
    }

    #[test]
    fn zero_cash_produces_no_slice_and_no_unclassified() {
        let mut data = base_data();
        data.accounts.push(account("per-vide", EnvelopeType::Per, 0.0, None));
        let alloc = compute_allocation(&data, &HashMap::new(), 0.0);
        assert!(alloc.slices.is_empty());
        assert!(alloc.unclassified.is_empty());
        assert_eq!(alloc.total, 0.0);
    }

    #[test]
    fn pcts_sum_to_100_including_unclassified() {
        let mut data = base_data();
        data.accounts.push(account("livret", EnvelopeType::LivretA, 3_000.0, None));
        data.accounts.push(account("per", EnvelopeType::Per, 1_000.0, None));
        let mut portfolios = HashMap::new();
        portfolios.insert(
            "cto".to_string(),
            portfolio_of(vec![(position("etf", "cto", 10.0, 100.0, None), Some(2_000.0))]),
        );
        let alloc = compute_allocation(&data, &portfolios, 4_000.0);
        let slices_pct: f64 = alloc.slices.iter().map(|s| s.pct).sum();
        let unclassified_pct = alloc.unclassified.iter().map(|u| u.amount).sum::<f64>() / alloc.total * 100.0;
        assert!((slices_pct + unclassified_pct - 100.0).abs() < 1e-9);
        // triées par montant décroissant
        assert_eq!(alloc.slices[0].asset_class, AssetClass::RealEstate);
    }
}
```

NB : le code de `compute_allocation` ci-dessus est l'implémentation finale — l'écrire en une passe avec ses tests dans le même fichier ; la discipline TDD est portée par le step suivant qui vérifie que chaque assertion passe.

- [ ] **Step 2: Vérifier**

Run: `cargo test --manifest-path src-tauri/Cargo.toml allocation`
Expected: PASS — 9 tests.

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS (aucune régression).

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/allocation.rs src-tauri/src/lib.rs
git commit -m "feat(allocation): compute_allocation — dérivation auto, overrides, À classer"
```

---

### Task 4: Exposer `allocation` dans `DashboardData` (2 chemins) + types TS + contexte + labels

**Files:**
- Modify: `src-tauri/src/commands/mod.rs` (struct l.30-54, fonction l.190-213)
- Modify: `src-tauri/src/web_server.rs` (fin de son `get_all_data`, ~l.404-430)
- Modify: `src/types.ts`, `src/AppDataContext.tsx`, `src/utils.ts`

**Interfaces:**
- Consumes: `allocation::compute_allocation` (Task 3).
- Produces: `DashboardData.allocation: Allocation` (Rust) ; TS `Allocation`, `AllocationSlice`, `UnclassifiedItem`, `DashboardData.allocation?: Allocation` ; `useAppData().allocation: Allocation | null` ; `CLASS_LABELS: Record<AssetClass, string>` dans `src/utils.ts`.

- [ ] **Step 1: Backend — les deux chemins**

`src-tauri/src/commands/mod.rs` — champ dans la struct (après `envelope_summaries`, l.44) :

```rust
    pub allocation: crate::allocation::Allocation,
```

Dans `get_all_data`, juste après le calcul de `net_worth` (l.190-191) :

```rust
    let allocation = crate::allocation::compute_allocation(&data, &portfolios, net_worth.total_equity);
```

et dans le littéral `Ok(DashboardData { ... })`, après `envelope_summaries: ...` :

```rust
        allocation,
```

`src-tauri/src/web_server.rs` — dans son `get_all_data`, après `nw.latent_exit_tax = ...` (~l.406) :

```rust
    let allocation = crate::allocation::compute_allocation(&data, &portfolios, nw.total_equity);
```

et `allocation,` dans le littéral `let result = crate::commands::DashboardData { ... }`.

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS.

- [ ] **Step 2: Types TS + labels**

`src/types.ts`, après l'interface `Portfolio` (l.157) :

```typescript
export interface AllocationSlice {
  asset_class: AssetClass;
  amount: number;
  pct: number;
}

export interface UnclassifiedItem {
  id: string;
  kind: "account" | "position";
  label: string;
  amount: number;
}

export interface Allocation {
  slices: AllocationSlice[];
  unclassified: UnclassifiedItem[];
  total: number;
}
```

Dans `DashboardData` (l.257+), après `envelope_summaries` — optionnel car un cache offline iOS antérieur n'a pas ce champ :

```typescript
  /** Absent des caches offline antérieurs à la feature — toujours guarder. */
  allocation?: Allocation;
```

`src/utils.ts`, après `ENVELOPE_LABELS` (l.15) — importer `AssetClass` dans la ligne d'import existante de `./types` :

```typescript
export const CLASS_LABELS: Record<AssetClass, string> = {
  stocks: "Actions",
  bonds: "Obligations",
  funds_euro: "Fonds euros",
  money_market: "Monétaire",
  cash: "Cash",
  real_estate: "Immobilier",
  crypto: "Crypto",
  commodities: "Or & mat. premières",
  private_equity: "Private equity",
};
```

- [ ] **Step 3: AppDataContext**

`src/AppDataContext.tsx` — 5 ajouts, calqués sur `envelopeSummaries` :
1. Import du type : ajouter `Allocation` à la liste importée de `./types` (l.6-10).
2. Interface `AppData` (l.26) : `allocation: Allocation | null;`
3. State (l.76) : `const [allocation, setAllocation] = useState<Allocation | null>(null);`
4. Dans `reload` (l.114) : `setAllocation(data.allocation ?? null);`
5. Dans l'objet value (l.219) : ajouter `allocation,` à la liste.

Run: `npx tsc --noEmit && npm test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/commands/mod.rs src-tauri/src/web_server.rs src/types.ts src/utils.ts src/AppDataContext.tsx
git commit -m "feat(allocation): expose DashboardData.allocation (Tauri + web) + contexte front"
```

---

### Task 5: Composant `AssetAllocationCard` + intégration Dashboard

**Files:**
- Create: `src/components/AssetAllocationCard.tsx`, `src/components/AssetAllocationCard.css`
- Modify: `src/pages/DashboardPage.tsx`
- Test: `src/components/__tests__/AssetAllocationCard.test.tsx`

**Interfaces:**
- Consumes: `Allocation`, `AssetClass`, `UnclassifiedItem` (types.ts) ; `CLASS_LABELS` (utils.ts) ; `useMoney` ; `invoke("set_account_asset_class" | "set_position_asset_class")` (Task 2) ; `useAppData().allocation` (Task 4).
- Produces: `<AssetAllocationCard allocation currency onChanged />`.

- [ ] **Step 1: Tests composant qui échouent**

Créer `src/components/__tests__/AssetAllocationCard.test.tsx` :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AssetAllocationCard } from "../AssetAllocationCard";
import type { Allocation } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

const alloc: Allocation = {
  total: 10000,
  slices: [
    { asset_class: "stocks", amount: 6000, pct: 60 },
    { asset_class: "money_market", amount: 3000, pct: 30 },
  ],
  unclassified: [{ id: "per1", kind: "account", label: "PER Linxea", amount: 1000 }],
};

describe("AssetAllocationCard", () => {
  it("affiche une ligne de légende par classe + la tranche À classer", () => {
    render(<AssetAllocationCard allocation={alloc} currency="EUR" onChanged={vi.fn()} />);
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("Monétaire")).toBeInTheDocument();
    expect(screen.getByText("À classer")).toBeInTheDocument();
    expect(screen.getByText(/60[.,]0\s*%/)).toBeInTheDocument();
  });

  it("quick-classify : classer un compte appelle set_account_asset_class puis onChanged", async () => {
    const onChanged = vi.fn();
    render(<AssetAllocationCard allocation={alloc} currency="EUR" onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText("Classer PER Linxea"), { target: { value: "funds_euro" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", {
        accountId: "per1",
        assetClass: "funds_euro",
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("quick-classify : classer une position appelle set_position_asset_class", async () => {
    const a: Allocation = { ...alloc, unclassified: [{ id: "pos9", kind: "position", label: "ETC Or", amount: 500 }] };
    render(<AssetAllocationCard allocation={a} currency="EUR" onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classer ETC Or"), { target: { value: "commodities" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", {
        positionId: "pos9",
        assetClass: "commodities",
      }),
    );
  });

  it("ne rend rien quand le total est nul", () => {
    const { container } = render(
      <AssetAllocationCard allocation={{ total: 0, slices: [], unclassified: [] }} currency="EUR" onChanged={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
```

- [ ] **Step 2: Vérifier l'échec**

Run: `npm test -- src/components/__tests__/AssetAllocationCard.test.tsx`
Expected: FAIL — module `../AssetAllocationCard` introuvable.

- [ ] **Step 3: Implémenter le composant**

Créer `src/components/AssetAllocationCard.tsx` :

```tsx
import { useState } from "react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { invoke } from "../invoke-adapter";
import type { Allocation, AssetClass, UnclassifiedItem } from "../types";
import { CLASS_LABELS } from "../utils";
import { useMoney } from "../utils/money";
import "./AssetAllocationCard.css";

// Palette FIXE par classe (l'ordre des tranches suit les montants, pas les couleurs).
// Même esprit que GeoDonut : violets pour le risqué, froids pour le sécurisé,
// gris pour « À classer ».
const CLASS_COLORS: Record<AssetClass, string> = {
  stocks: "#7c3aed",
  bonds: "#00d4ff",
  funds_euro: "#20b2aa",
  money_market: "#9061f9",
  cash: "#a78bfa",
  real_estate: "#ffb300",
  crypto: "#f472b6",
  commodities: "#eab308",
  private_equity: "#6d28d9",
};
const UNCLASSIFIED_COLOR = "#9ca3af";

interface DonutSlice {
  key: string;
  label: string;
  value: number;
  pct: number;
  color: string;
}

interface Props {
  allocation: Allocation;
  currency: string;
  onChanged: () => void; // le parent recharge get_all_data
}

export function AssetAllocationCard({ allocation, currency, onChanged }: Props) {
  const money = useMoney();
  const [busyId, setBusyId] = useState<string | null>(null);

  const unclassifiedTotal = allocation.unclassified.reduce((s, u) => s + u.amount, 0);
  const slices: DonutSlice[] = allocation.slices.map((s) => ({
    key: s.asset_class,
    label: CLASS_LABELS[s.asset_class],
    value: s.amount,
    pct: s.pct,
    color: CLASS_COLORS[s.asset_class],
  }));
  if (unclassifiedTotal > 0) {
    slices.push({
      key: "unclassified",
      label: "À classer",
      value: unclassifiedTotal,
      pct: allocation.total > 0 ? (unclassifiedTotal / allocation.total) * 100 : 0,
      color: UNCLASSIFIED_COLOR,
    });
  }

  if (allocation.total <= 0 || slices.length === 0) return null;

  const classify = async (item: UnclassifiedItem, value: AssetClass) => {
    setBusyId(item.id);
    try {
      if (item.kind === "account") {
        await invoke("set_account_asset_class", { accountId: item.id, assetClass: value });
      } else {
        await invoke("set_position_asset_class", { positionId: item.id, assetClass: value });
      }
      onChanged();
    } catch (err) {
      console.error("[scrat] classify failed", err);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="alloc-card">
      <div className="alloc-donut">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const s = payload[0].payload as DonutSlice;
                return (
                  <div className="alloc-tooltip">
                    <span className="alloc-swatch" style={{ background: s.color }} />
                    <strong>{s.label}</strong>
                    <span>{money(s.value, currency)}</span>
                    <span className="alloc-tooltip-pct">{s.pct.toFixed(1)} %</span>
                  </div>
                );
              }}
            />
            <Pie data={slices} dataKey="value" nameKey="label" innerRadius={55} outerRadius={90} paddingAngle={2}>
              {slices.map((s) => (
                <Cell key={s.key} fill={s.color} stroke="var(--bg-card)" />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="alloc-legend">
        {slices.map((s) => (
          <li key={s.key} className="alloc-legend-row">
            <span className="alloc-swatch" style={{ background: s.color }} />
            <span className="alloc-legend-label">{s.label}</span>
            <span className="alloc-legend-pct">{s.pct.toFixed(1)} %</span>
            <span className="alloc-legend-amount">{money(s.value, currency)}</span>
          </li>
        ))}
      </ul>
      {allocation.unclassified.length > 0 && (
        <details className="alloc-unclassified">
          <summary>{money(unclassifiedTotal, currency)} à classer — choisis une classe</summary>
          <ul>
            {allocation.unclassified.map((u) => (
              <li key={u.id} className="alloc-unclassified-row">
                <span className="alloc-unclassified-label">{u.label}</span>
                <span className="alloc-unclassified-amount">{money(u.amount, currency)}</span>
                <select
                  className="alloc-classify"
                  aria-label={`Classer ${u.label}`}
                  defaultValue=""
                  disabled={busyId === u.id}
                  onChange={(e) => {
                    if (e.target.value) classify(u, e.target.value as AssetClass);
                  }}
                >
                  <option value="" disabled>
                    Classer…
                  </option>
                  {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                    <option key={c} value={c}>
                      {CLASS_LABELS[c]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
```

Créer `src/components/AssetAllocationCard.css` :

```css
.alloc-card {
  background: var(--bg-card);
  border-radius: 12px;
  padding: 16px;
}

.alloc-donut {
  max-width: 420px;
  margin: 0 auto;
}

.alloc-tooltip {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--bg-card);
  border: 1px solid var(--border, rgba(128, 128, 128, 0.25));
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 0.85rem;
}

.alloc-tooltip-pct {
  opacity: 0.7;
}

.alloc-swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
}

.alloc-legend {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
}

.alloc-legend-row {
  display: grid;
  grid-template-columns: 14px 1fr auto auto;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 0.9rem;
}

.alloc-legend-pct {
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.alloc-legend-amount {
  font-variant-numeric: tabular-nums;
  min-width: 90px;
  text-align: right;
}

.alloc-unclassified {
  margin-top: 12px;
  border-top: 1px solid var(--border, rgba(128, 128, 128, 0.25));
  padding-top: 10px;
  font-size: 0.9rem;
}

.alloc-unclassified summary {
  cursor: pointer;
  color: #9ca3af;
}

.alloc-unclassified ul {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
}

.alloc-unclassified-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
}

.alloc-unclassified-amount {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.alloc-classify {
  background: var(--bg, transparent);
  color: inherit;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  padding: 3px 6px;
  font-size: 0.85rem;
}
```

- [ ] **Step 4: Vérifier le passage**

Run: `npm test -- src/components/__tests__/AssetAllocationCard.test.tsx`
Expected: PASS — 4 tests.

- [ ] **Step 5: Intégrer au Dashboard**

`src/pages/DashboardPage.tsx` :
1. Import : `import { AssetAllocationCard } from "../components/AssetAllocationCard";`
2. Destructurer `allocation` dans le `useAppData()` (l.26-43).
3. Après la section « Per-section répartition » (le bloc `{sectionTotal > 0 && (...)}`, l.154-193), ajouter :

```tsx
      {/* ── Répartition par classes d'actifs ── */}
      {allocation && allocation.total > 0 && (
        <section className="dashboard-section">
          <header className="dashboard-divider"><span>Classes d'actifs</span></header>
          <AssetAllocationCard
            allocation={allocation}
            currency={currency}
            onChanged={() => reload()}
          />
        </section>
      )}
```

Run: `npx tsc --noEmit && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/AssetAllocationCard.tsx src/components/AssetAllocationCard.css src/components/__tests__/AssetAllocationCard.test.tsx src/pages/DashboardPage.tsx
git commit -m "feat(allocation): AssetAllocationCard — donut + légende + quick-classify sur le Dashboard"
```

---

### Task 6: Overrides permanents — AccountEditModal + PositionEditor (mode « correct »)

**Files:**
- Modify: `src/components/AccountEditModal.tsx`
- Modify: `src/components/PositionEditor.tsx`
- Test: `src/components/__tests__/AccountEditModal.assetClass.test.tsx`, `src/components/__tests__/PositionEditor.assetClass.test.tsx` (nouveaux, calqués sur `AccountEditModal.totalDeposits.test.tsx`)

**Interfaces:**
- Consumes: `CLASS_LABELS` (utils.ts), `AssetClass` (types.ts), commandes setter (Task 2).

- [ ] **Step 1: Tests qui échouent**

Créer `src/components/__tests__/AccountEditModal.assetClass.test.tsx` :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountEditModal } from "../AccountEditModal";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const per = { id: "per1", label: "PER", initial_balance: 4000, target: 6000, color: "#fff", target_history: {}, envelope_type: "per" } as unknown as Account;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("AccountEditModal — classe d'actif", () => {
  it("pose l'override quand on choisit une classe", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif (part cash)"), { target: { value: "funds_euro" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "per1", assetClass: "funds_euro" }),
    );
  });

  it("n'appelle pas le setter quand la classe n'a pas changé", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.anything()));
    expect(invokeMock).not.toHaveBeenCalledWith("set_account_asset_class", expect.anything());
  });

  it("efface l'override en repassant sur Automatique", async () => {
    const crypto = { ...per, id: "cb1", label: "Coinbase", envelope_type: "other", asset_class: "crypto" } as unknown as Account;
    render(<AccountEditModal account={crypto} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif (part cash)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "cb1", assetClass: null }),
    );
  });
});
```

Créer `src/components/__tests__/PositionEditor.assetClass.test.tsx` :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PositionEditor } from "../PositionEditor";
import type { Position } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const pos: Position = { id: "p1", account_id: "cto1", ticker: "OBLI.PA", label: "ETF Oblig", shares: 5, avg_cost: 100, shares_history: [] };

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("PositionEditor (correct) — classe d'actif", () => {
  it("pose l'override de classe en plus de la correction", async () => {
    render(<PositionEditor accountId="cto1" mode="correct" position={pos} currentCash={0} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif"), { target: { value: "bonds" } });
    fireEvent.click(screen.getByRole("button", { name: /ENREGISTRER/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", { positionId: "p1", assetClass: "bonds" }),
    );
    expect(invokeMock).toHaveBeenCalledWith("update_position", expect.objectContaining({ positionId: "p1" }));
  });

  it("ne touche pas à la classe si elle n'a pas changé", async () => {
    render(<PositionEditor accountId="cto1" mode="correct" position={pos} currentCash={0} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /ENREGISTRER/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", expect.anything()));
    expect(invokeMock).not.toHaveBeenCalledWith("set_position_asset_class", expect.anything());
  });
});
```

- [ ] **Step 2: Vérifier l'échec**

Run: `npm test -- src/components/__tests__/AccountEditModal.assetClass.test.tsx src/components/__tests__/PositionEditor.assetClass.test.tsx`
Expected: FAIL — `getByLabelText("Classe d'actif …")` introuvable.

- [ ] **Step 3: Implémenter AccountEditModal**

Dans `src/components/AccountEditModal.tsx` :
1. Imports : ajouter `AssetClass` au type import de `../types` ; ajouter `CLASS_LABELS` à l'import de `../utils` (l.4).
2. State (après `totalDeposits`, l.21) :

```tsx
  const [assetClass, setAssetClass] = useState<AssetClass | "">(account.asset_class ?? "");
```

3. Dans `submit`, après le `await invoke("update_account", {...})` (l.49) :

```tsx
      if ((account.asset_class ?? "") !== assetClass) {
        await invoke("set_account_asset_class", {
          accountId: account.id,
          assetClass: assetClass || null,
        });
      }
```

4. Champ dans le formulaire, après le champ « Type d'enveloppe » (l.75) :

```tsx
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-asset-class">Classe d'actif (part cash)</label>
              <select id="edit-account-asset-class" className="form-input" value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as AssetClass | "")}>
                <option value="">Automatique</option>
                {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                  <option key={c} value={c}>{CLASS_LABELS[c]}</option>
                ))}
              </select>
            </div>
```

- [ ] **Step 4: Implémenter PositionEditor**

Dans `src/components/PositionEditor.tsx` :
1. Imports : `AssetClass` depuis `../types` ; `CLASS_LABELS` depuis `../utils`.
2. State (après `error`, l.24) :

```tsx
  const [assetClass, setAssetClass] = useState<AssetClass | "">(position?.asset_class ?? "");
```

3. Dans `run()`, branche `mode === "correct"`, à l'intérieur du `try` existant, après le `await invoke("update_position", ...)` (l.55) :

```tsx
        if ((position!.asset_class ?? "") !== assetClass) {
          await invoke("set_position_asset_class", { positionId: position!.id, assetClass: assetClass || null });
        }
```

4. Champ dans le bloc `{mode === "correct" && (...)}` (l.119-126), après la row Parts/PRU :

```tsx
          <label className="form-field"><span className="form-label">Classe d'actif</span>
            <select className="form-input" aria-label="Classe d'actif" value={assetClass}
              onChange={(e) => setAssetClass(e.target.value as AssetClass | "")}>
              <option value="">Automatique (Actions)</option>
              {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                <option key={c} value={c}>{CLASS_LABELS[c]}</option>
              ))}
            </select></label>
```

(attention : le bloc `mode === "correct"` rend un `<div className="pe-row">` — placer ce `<label>` juste APRÈS ce div, toujours conditionné par `mode === "correct"`.)

- [ ] **Step 5: Vérifier**

Run: `npm test`
Expected: PASS — y compris les suites existantes `AccountEditModal.test.tsx` et `PositionEditor.test.tsx` (aucune régression : les nouveaux champs ont des valeurs par défaut inertes).

- [ ] **Step 6: Commit**

```bash
git add src/components/AccountEditModal.tsx src/components/PositionEditor.tsx src/components/__tests__/AccountEditModal.assetClass.test.tsx src/components/__tests__/PositionEditor.assetClass.test.tsx
git commit -m "feat(allocation): overrides permanents — sélecteurs de classe (compte + position)"
```

---

### Task 7: Vérification finale de bout en bout

**Files:** aucun nouveau (vérification + éventuels correctifs).

- [ ] **Step 1: Suites complètes**

Run:
```bash
cargo test --manifest-path src-tauri/Cargo.toml
npm test
npm run build
```
Expected: tout PASS, build sans erreur TypeScript.

- [ ] **Step 2: Vérification visuelle**

Lancer l'app (`npm run tauri dev`, ou le harnais visuel headless du projet : UI web + invoke mocké + Playwright, cf. mémoire projet) et vérifier :
1. Le Dashboard affiche la section « Classes d'actifs » avec le donut et la légende (montants masqués si le mode privacy est actif).
2. Le PER (sans override) apparaît dans la tranche grise « À classer » ; la déplier montre le sélecteur ; classer le PER en « Fonds euros » recharge et déplace le montant dans la bonne tranche — la tranche grise disparaît.
3. Éditer un compte : le sélecteur « Classe d'actif (part cash) » affiche la valeur posée ; « Automatique » l'efface.
4. Corriger une position (⋯) : le sélecteur « Classe d'actif » reclasse un ETF (ex. Obligations) et le donut se met à jour.

- [ ] **Step 3: Commit final (si correctifs)**

```bash
git add -A && git commit -m "fix(allocation): ajustements post-vérification visuelle"
```
