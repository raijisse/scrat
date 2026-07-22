# Projections v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rendre le rythme de projection robuste aux mois exceptionnels (prime annuelle) et ajouter une surcouche optionnelle d'intérêts composés sur la projection long terme.

**Architecture :** Le backend Rust (`projection.rs`) devient la seule source du rythme dé-bruité — il calcule un `monthly_growth` sur une fenêtre de 12 mois en écartant automatiquement les pics (détection robuste médiane/MAD), expose la métadonnée par mois, et applique les overrides utilisateur persistés. Le front React consomme ce rythme (les 3 surfaces iOS/Mac/PWA en héritent) et applique la capitalisation composée **côté client** pour un slider fluide.

**Tech Stack :** Rust (Tauri + Axum, chrono, serde), React + TypeScript (Vite, recharts), vitest, cargo test.

## Global Constraints

- Rythme : fenêtre `PACE_WINDOW = 12` mois complets ; détection d'outlier seulement si `>= MIN_PACE_SAMPLE = 4` mois ; seuil robuste `OUTLIER_K = 3.5` ; fallback relatif `OUTLIER_RELATIVE = 2.0` quand MAD = 0 ; **pics uniquement** (jamais les creux).
- Intérêts : un **seul taux global**, slider **0 → 8 %/an, pas 0,5 %, défaut 3 %** (`0.03`), **off par défaut**. Capitalisation mensuelle : `rm = (1+r)^(1/12) − 1`.
- Un taux à `0` doit redonner **exactement** le comportement linéaire actuel (non-régression).
- On ne touche PAS à `objective_deadline` (hardcodé `2026-12-31`).
- Persistance backend dans `AppData` (synchronisée LWW via `modified_at`), pas de localStorage.
- Toute nouvelle commande de mutation doit être câblée sur **toute la chaîne** : `storage.rs` → `commands/*.rs` (+ `lib.rs` invoke_handler) → `web_server.rs` (payload + handler + route) → front `web-api.ts` (wrapper) → `web-invoke.ts` (case) → `ios-invoke.ts` (set `WRITES`).
- `dashboard.rs` (HTML serveur statique) hérite automatiquement du rythme dé-bruité (il appelle `compute_projection`) ; la surcouche intérêts (interactive, client-only) n'y est **pas** rendue. Alignement complet de `dashboard.rs` = hors périmètre v1.

---

### Task 1: Helpers de statistiques robustes (médiane / MAD / outlier)

**Files:**
- Modify: `src-tauri/src/projection.rs` (ajout de fonctions privées + constantes, et tests dans le module `#[cfg(test)]` existant)

**Interfaces:**
- Produces (privé au module `projection`) :
  - `fn median(values: &[f64]) -> f64`
  - `fn mad(values: &[f64], med: f64) -> f64`
  - `fn is_high_outlier(value: f64, med: f64, mad_val: f64, k: f64) -> bool`
  - constantes `PACE_WINDOW: usize = 12`, `MIN_PACE_SAMPLE: usize = 4`, `OUTLIER_K: f64 = 3.5`, `OUTLIER_RELATIVE: f64 = 2.0`

- [ ] **Step 1: Écrire les tests d'échec** — ajouter dans `mod tests` de `src-tauri/src/projection.rs` :

```rust
    #[test]
    fn test_median_odd_even() {
        assert_eq!(median(&[3.0, 1.0, 2.0]), 2.0);
        assert_eq!(median(&[4.0, 1.0, 3.0, 2.0]), 2.5);
        assert_eq!(median(&[]), 0.0);
    }

    #[test]
    fn test_mad_basic() {
        // values [1,2,3,4,5], median 3, deviations [2,1,0,1,2], median-of-dev = 1
        assert_eq!(mad(&[1.0, 2.0, 3.0, 4.0, 5.0], 3.0), 1.0);
    }

    #[test]
    fn test_is_high_outlier_mad_path() {
        // steady 500s with some spread → a 5000 is a high outlier, a 500 is not
        let vals = [400.0, 500.0, 600.0, 550.0, 5000.0];
        let m = median(&vals);
        let d = mad(&vals, m);
        assert!(is_high_outlier(5000.0, m, d, OUTLIER_K));
        assert!(!is_high_outlier(500.0, m, d, OUTLIER_K));
    }

    #[test]
    fn test_is_high_outlier_zero_mad_relative_fallback() {
        // identical months → MAD = 0 → relative fallback flags a value > 2× median
        let vals = [500.0, 500.0, 500.0, 500.0, 5000.0];
        let m = median(&vals); // 500
        let d = mad(&vals, m); // 0
        assert_eq!(d, 0.0);
        assert!(is_high_outlier(5000.0, m, d, OUTLIER_K)); // 5000 > 500*2
        assert!(!is_high_outlier(500.0, m, d, OUTLIER_K));
    }
```

- [ ] **Step 2: Lancer les tests pour vérifier l'échec**

Run: `cd src-tauri && cargo test --lib projection::tests::test_median_odd_even projection::tests::test_mad_basic projection::tests::test_is_high_outlier_mad_path projection::tests::test_is_high_outlier_zero_mad_relative_fallback`
Expected: FAIL à la compilation (`cannot find function median` …).

- [ ] **Step 3: Implémenter les helpers** — ajouter en haut de `src-tauri/src/projection.rs`, juste après les `use` (avant `AccountProjection`) :

```rust
const PACE_WINDOW: usize = 12;
const MIN_PACE_SAMPLE: usize = 4;
const OUTLIER_K: f64 = 3.5;
/// Fallback quand le MAD est nul (≥ moitié des mois identiques) : on flague un
/// mois qui dépasse ce multiple de la médiane. Couvre le cas « épargne stable
/// + prime annuelle ».
const OUTLIER_RELATIVE: f64 = 2.0;

/// Médiane d'une tranche (n'a pas besoin d'être pré-triée).
fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut v: Vec<f64> = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Median absolute deviation autour d'une médiane donnée.
fn mad(values: &[f64], med: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let deviations: Vec<f64> = values.iter().map(|x| (x - med).abs()).collect();
    median(&deviations)
}

/// Un mois est un outlier HAUT (pic) si son score robuste dépasse `k`.
/// Score robuste = (x − médiane) / (1.4826 · MAD). Si MAD = 0, on retombe sur
/// un seuil relatif à la médiane. Jamais vrai pour un mois anormalement bas.
fn is_high_outlier(value: f64, med: f64, mad_val: f64, k: f64) -> bool {
    if mad_val > 0.0 {
        (value - med) / (1.4826 * mad_val) > k
    } else {
        med > 0.0 && value > med * OUTLIER_RELATIVE
    }
}
```

- [ ] **Step 4: Lancer les tests pour vérifier le succès**

Run: `cd src-tauri && cargo test --lib projection::tests::test_median_odd_even projection::tests::test_mad_basic projection::tests::test_is_high_outlier_mad_path projection::tests::test_is_high_outlier_zero_mad_relative_fallback`
Expected: PASS (4 tests). Note : `is_high_outlier`/`OUTLIER_RELATIVE` peuvent déclencher un warning `dead_code` tant qu'ils ne sont pas utilisés — normal, résolu en Task 2.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/projection.rs
git commit -m "feat(projection): helpers stats robustes (médiane/MAD/outlier)"
```

---

### Task 2: Dé-bruiter `compute_projection` (fenêtre 12 mois + exclusion des pics) + `PaceMonth`

**Files:**
- Modify: `src-tauri/src/projection.rs` (structs `PaceMonth` + `AccountProjection`, corps de `compute_projection`, tests)

**Interfaces:**
- Produces :
  - `pub struct PaceMonth { pub month: String, pub contribution: f64, pub excluded: bool, pub auto: bool }`
  - `AccountProjection` gagne le champ `pub pace_months: Vec<PaceMonth>`
- Consumes : helpers de Task 1. **Note :** l'application des overrides utilisateur arrive en Task 3 ; ici `excluded == auto`.

- [ ] **Step 1: Écrire/mettre à jour les tests** — dans `mod tests`, **remplacer** le test existant `test_rolling_3month_avg` par la version 12-mois ci-dessous et **ajouter** les deux nouveaux tests :

```rust
    #[test]
    fn test_pace_12month_window_no_outliers() {
        // 6 mois complets, contributions 200/200/200/800/800/800 (aucun pic net)
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 200.0, balance: 12900.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 200.0, balance: 13300.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 200.0, balance: 13700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 800.0, balance: 14700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 800.0, balance: 15700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "6".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 6, 15).unwrap(), contribution: 800.0, balance: 16700.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 7, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // médiane 500, MAD 300 → aucun outlier → moyenne des 6 mois = 500
        assert_eq!(ap.monthly_avg_contribution, 500.0);
        assert_eq!(ap.pace_months.len(), 6);
        assert!(ap.pace_months.iter().all(|p| !p.excluded));
    }

    #[test]
    fn test_pace_excludes_high_outlier() {
        // 5 mois : 500 partout sauf un pic à 5000 (prime) en avril
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // avril exclu → moyenne des 4 mois restants = 500
        assert_eq!(ap.monthly_avg_contribution, 500.0);
        let april = ap.pace_months.iter().find(|p| p.month == "2026-04").unwrap();
        assert!(april.excluded);
        assert!(april.auto);
    }

    #[test]
    fn test_pace_fallback_below_min_sample() {
        // 2 mois complets seulement → pas de détection, moyenne simple, aucun flag
        let data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 25).unwrap(), contribution: 1382.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(), contribution: 800.0, balance: 15000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 3, 15).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        assert!((ap.monthly_avg_contribution - 1091.0).abs() < 1.0);
        assert!(ap.pace_months.iter().all(|p| !p.excluded && !p.auto));
    }
```

- [ ] **Step 2: Lancer les tests pour vérifier l'échec**

Run: `cd src-tauri && cargo test --lib projection::`
Expected: FAIL à la compilation (`no field pace_months on AccountProjection`).

- [ ] **Step 3: Ajouter la struct `PaceMonth` et le champ `pace_months`** — dans `src-tauri/src/projection.rs`, ajouter `PaceMonth` avant `AccountProjection`, puis ajouter le champ :

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceMonth {
    pub month: String,       // "2026-05"
    pub contribution: f64,
    pub excluded: bool,      // état effectif (auto ∪ override utilisateur)
    pub auto: bool,          // ce que l'auto-détection seule a décidé
}
```

Dans `AccountProjection`, ajouter le champ après `on_track` :

```rust
    pub on_track: bool,
    pub pace_months: Vec<PaceMonth>,
}
```

- [ ] **Step 4: Réécrire le bloc de calcul du rythme** dans `compute_projection` — **remplacer** les lignes actuelles (du `let current_month = ...` jusqu'au `let monthly_growth = monthly_avg_contribution + monthly_avg_gain;` inclus, ~lignes 63-86) par :

```rust
        let current_month = today.format("%Y-%m").to_string();

        // Fenêtre : les PACE_WINDOW derniers mois complets (mois courant partiel exclu).
        let window: Vec<&&MonthlySnapshot> = account_snapshots
            .iter()
            .filter(|s| s.month != current_month)
            .rev()
            .take(PACE_WINDOW)
            .collect();

        let contribs: Vec<f64> = window.iter().map(|s| s.total_contributions).collect();
        let detect = contribs.len() >= MIN_PACE_SAMPLE;
        let (med, mad_val) = if detect {
            let m = median(&contribs);
            (m, mad(&contribs, m))
        } else {
            (0.0, 0.0)
        };

        // Métadonnée par mois. `excluded == auto` ici (les overrides arrivent en Task 3).
        let mut pace_months: Vec<PaceMonth> = window
            .iter()
            .map(|s| {
                let auto = detect && is_high_outlier(s.total_contributions, med, mad_val, OUTLIER_K);
                PaceMonth {
                    month: s.month.clone(),
                    contribution: s.total_contributions,
                    excluded: auto,
                    auto,
                }
            })
            .collect();

        // Garde-fou : si tout est exclu, on n'exclut rien (évite un rythme nul).
        if !pace_months.is_empty() && pace_months.iter().all(|p| p.excluded) {
            for p in pace_months.iter_mut() {
                p.excluded = false;
            }
        }

        let excluded_set: std::collections::HashSet<String> = pace_months
            .iter()
            .filter(|p| p.excluded)
            .map(|p| p.month.clone())
            .collect();

        let retained: Vec<&&MonthlySnapshot> = window
            .iter()
            .filter(|s| !excluded_set.contains(&s.month))
            .cloned()
            .collect();
        let recent_count = retained.len() as f64;

        let monthly_avg_contribution = if recent_count > 0.0 {
            retained.iter().map(|s| s.total_contributions).sum::<f64>() / recent_count
        } else {
            0.0
        };

        // Pour les comptes titres, capital_gain n'est pas fiable → 0 (conservateur).
        let monthly_avg_gain = if portfolio_value > 0.0 {
            0.0
        } else if recent_count > 0.0 {
            retained.iter().map(|s| s.capital_gain).sum::<f64>() / recent_count
        } else {
            0.0
        };

        let monthly_growth = monthly_avg_contribution + monthly_avg_gain;
```

- [ ] **Step 5: Ajouter `pace_months` au littéral `AccountProjection`** — dans le `per_account.push(AccountProjection { ... })`, ajouter le champ après `on_track` :

```rust
            on_track,
            pace_months,
        });
```

- [ ] **Step 6: Corriger les littéraux `AccountProjection` restants** — le `test_no_entries_projection` et autres tests n'instancient pas `AccountProjection` directement (ils passent par `compute_projection`), donc rien à faire côté tests. Lancer un build pour confirmer :

Run: `cd src-tauri && cargo build --lib`
Expected: compile sans erreur (warnings éventuels OK).

- [ ] **Step 7: Lancer toute la suite `projection`**

Run: `cd src-tauri && cargo test --lib projection::`
Expected: PASS (tous les tests, dont `test_projection_with_entries`, `test_already_reached`, `test_current_month_excluded_from_lookback` inchangés — leurs données ont < 4 mois complets donc fallback = moyenne simple identique).

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src/projection.rs
git commit -m "feat(projection): rythme dé-bruité (fenêtre 12 mois, exclusion des pics) + métadonnée PaceMonth"
```

---

### Task 3: Overrides utilisateur persistés (`pace_overrides`)

**Files:**
- Modify: `src-tauri/src/storage.rs` (struct `PaceOverride`, champ `AppData.pace_overrides`, littéraux, fn `set_pace_override`)
- Modify: `src-tauri/src/projection.rs` (appliquer les overrides dans `compute_projection`, test)

**Interfaces:**
- Produces :
  - `pub struct PaceOverride { pub account_id: String, pub month: String, pub included: bool }`
  - `pub fn set_pace_override(profile: &str, account_id: &str, month: &str, included: bool) -> Result<(), StorageError>`
  - `AppData.pace_overrides: Vec<PaceOverride>`
- Consumes : `PaceMonth`/`compute_projection` de Task 2.

- [ ] **Step 1: Écrire le test d'échec** — dans `src-tauri/src/projection.rs` `mod tests`, ajouter (réutilise le scénario du pic d'avril de Task 2, mais avec un override qui force la ré-inclusion) :

```rust
    #[test]
    fn test_pace_override_forces_include() {
        let mut data = make_data(vec![
            Entry { id: "1".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 1, 15).unwrap(), contribution: 500.0, balance: 13000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "2".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(), contribution: 500.0, balance: 13500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "3".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(), contribution: 500.0, balance: 14000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "4".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 4, 15).unwrap(), contribution: 5000.0, balance: 19000.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
            Entry { id: "5".into(), account_id: "pea".into(), date: NaiveDate::from_ymd_opt(2026, 5, 15).unwrap(), contribution: 500.0, balance: 19500.0, deductible: false, modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap() },
        ]);
        data.pace_overrides = vec![crate::storage::PaceOverride {
            account_id: "pea".into(), month: "2026-04".into(), included: true,
        }];
        let today = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let proj = compute_projection(&data, today, &HashMap::new());
        let ap = &proj.per_account[0];
        // avril ré-inclus par l'override → moyenne (500*4 + 5000)/5 = 1400
        assert!((ap.monthly_avg_contribution - 1400.0).abs() < 0.01);
        let april = ap.pace_months.iter().find(|p| p.month == "2026-04").unwrap();
        assert!(!april.excluded); // effectif = inclus
        assert!(april.auto);      // mais l'algo l'aurait exclu
    }
```

- [ ] **Step 2: Lancer le test pour vérifier l'échec**

Run: `cd src-tauri && cargo test --lib projection::tests::test_pace_override_forces_include`
Expected: FAIL compilation (`no field pace_overrides on AppData` / `PaceOverride` inconnu).

- [ ] **Step 3: Ajouter `PaceOverride` + champ `AppData`** — dans `src-tauri/src/storage.rs`, ajouter la struct près des autres structs de données (au-dessus de `pub struct AppData`) :

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaceOverride {
    pub account_id: String,
    pub month: String,   // "2026-05"
    pub included: bool,  // true = force-inclure un mois que l'auto-détection exclut
}
```

Dans `pub struct AppData`, ajouter après `pub tombstones: Vec<Tombstone>,` :

```rust
    #[serde(default)]
    pub pace_overrides: Vec<PaceOverride>,
```

- [ ] **Step 4: Ajouter le champ à tous les littéraux `AppData`** — au minimum `AppData::default_data()` (storage.rs) et `make_data()` (projection.rs tests). Ajouter `pace_overrides: vec![],`. Puis laisser le compilateur lister les autres :

Run: `cd src-tauri && cargo build --lib 2>&1 | grep -A2 "missing field"`
Expected: 0 ligne une fois tous les littéraux corrigés (chercher chaque `AppData {` signalé et ajouter `pace_overrides: vec![],`).

- [ ] **Step 5: Appliquer les overrides dans `compute_projection`** — dans `src-tauri/src/projection.rs`, **remplacer** le `map` qui construit `pace_months` (introduit en Task 2) par une version qui consulte `data.pace_overrides` :

```rust
        let mut pace_months: Vec<PaceMonth> = window
            .iter()
            .map(|s| {
                let auto = detect && is_high_outlier(s.total_contributions, med, mad_val, OUTLIER_K);
                let override_incl = data
                    .pace_overrides
                    .iter()
                    .find(|o| o.account_id == account.id && o.month == s.month)
                    .map(|o| o.included);
                let excluded = match override_incl {
                    Some(included) => !included, // l'override gagne
                    None => auto,
                };
                PaceMonth {
                    month: s.month.clone(),
                    contribution: s.total_contributions,
                    excluded,
                    auto,
                }
            })
            .collect();
```

- [ ] **Step 6: Ajouter le setter storage** — dans `src-tauri/src/storage.rs`, près de `set_ultimate_target` :

```rust
/// Force-inclure (ou ré-exclure) un mois du calcul de rythme d'un compte.
/// Remplace tout override existant pour la même paire (compte, mois).
pub fn set_pace_override(
    profile: &str,
    account_id: &str,
    month: &str,
    included: bool,
) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.pace_overrides
        .retain(|o| !(o.account_id == account_id && o.month == month));
    data.pace_overrides.push(PaceOverride {
        account_id: account_id.to_string(),
        month: month.to_string(),
        included,
    });
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}
```

- [ ] **Step 7: Lancer les tests**

Run: `cd src-tauri && cargo test --lib projection:: && cargo test --lib storage::`
Expected: PASS (dont `test_pace_override_forces_include`).

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/projection.rs
git commit -m "feat(projection): overrides de rythme persistés (pace_overrides)"
```

---

### Task 4: Commande `set_pace_override` (Tauri + HTTP)

**Files:**
- Create: `src-tauri/src/commands/projection.rs`
- Modify: `src-tauri/src/commands/mod.rs` (`pub mod projection;`)
- Modify: `src-tauri/src/lib.rs` (invoke_handler)
- Modify: `src-tauri/src/web_server.rs` (payload + handler + route)

**Interfaces:**
- Produces : commande Tauri `set_pace_override(account_id, month, included) -> bool` + route HTTP `POST /api/pace-override/{profile}`.
- Consumes : `storage::set_pace_override` de Task 3.

- [ ] **Step 1: Créer le module de commandes** — `src-tauri/src/commands/projection.rs` :

```rust
use super::AppState;
use crate::storage::{self, StorageError};
use tauri::State;

fn se(e: StorageError) -> String {
    e.to_string()
}

#[tauri::command]
pub fn set_pace_override(
    state: State<'_, AppState>,
    account_id: String,
    month: String,
    included: bool,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_pace_override(&profile, &account_id, &month, included).map_err(se)?;
    Ok(true)
}
```

- [ ] **Step 2: Déclarer le module** — dans `src-tauri/src/commands/mod.rs`, ajouter avec les autres `pub mod` :

```rust
pub mod projection;
```

- [ ] **Step 3: Enregistrer la commande** — dans `src-tauri/src/lib.rs`, dans le `tauri::generate_handler![...]` (près de `commands::accounts::set_account_target,` ligne ~106), ajouter :

```rust
            commands::projection::set_pace_override,
```

- [ ] **Step 4: Ajouter payload + handler + route HTTP** — dans `src-tauri/src/web_server.rs` :

Payload (près des autres `struct Set...Payload`) :

```rust
#[derive(Deserialize)]
struct SetPaceOverridePayload {
    account_id: String,
    month: String,
    included: bool,
}
```

Handler (près de `post_account_target`) :

```rust
async fn post_pace_override(
    Path(profile): Path<String>,
    Json(payload): Json<SetPaceOverridePayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_pace_override(&profile, &payload.account_id, &payload.month, payload.included)
        .map_err(storage_err)?;
    Ok(Json(true))
}
```

Route (dans le `Router`, près de `.route("/api/account-target/{profile}", post(post_account_target))`) :

```rust
        .route("/api/pace-override/{profile}", post(post_pace_override))
```

- [ ] **Step 5: Build backend complet**

Run: `cd src-tauri && cargo build`
Expected: compile sans erreur.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/commands/projection.rs src-tauri/src/commands/mod.rs src-tauri/src/lib.rs src-tauri/src/web_server.rs
git commit -m "feat(projection): commande set_pace_override (Tauri + HTTP)"
```

---

### Task 5: Persistance des intérêts + plomberie `DashboardData`

**Files:**
- Modify: `src-tauri/src/storage.rs` (champs `AppData` + `default_interest_rate` + fn `set_projection_interest`)
- Modify: `src-tauri/src/commands/projection.rs` (commande `set_projection_interest`)
- Modify: `src-tauri/src/lib.rs` (invoke_handler)
- Modify: `src-tauri/src/web_server.rs` (payload + handler + route + assemblage `DashboardData`)
- Modify: `src-tauri/src/commands/mod.rs` (struct `DashboardData` + assemblage `get_all_data`)

**Interfaces:**
- Produces :
  - `AppData.projection_interest_enabled: bool`, `AppData.projection_interest_rate: f64`
  - `pub fn set_projection_interest(profile, enabled, rate) -> Result<(), StorageError>`
  - commande Tauri `set_projection_interest(enabled, rate) -> bool` + route `POST /api/projection-interest/{profile}`
  - `DashboardData` gagne `projection_interest_enabled: bool` + `projection_interest_rate: f64`

- [ ] **Step 1: Écrire le test storage d'échec** — dans `src-tauri/src/storage.rs` `mod tests` (le module `#[cfg(test)] mod tests` en fin de fichier), ajouter. Le helper `with_temp_data_dir(|| { ... })` (défini dans ce module, il pose `SCRAT_DATA_DIR` sur un dossier temp puis nettoie) et le profil `"regis"` sont le pattern des tests d'écriture existants :

```rust
    #[test]
    fn test_set_projection_interest_persists() {
        with_temp_data_dir(|| {
            set_projection_interest("regis", true, 0.05).unwrap();
            let data = load_data("regis").unwrap();
            assert!(data.projection_interest_enabled);
            assert!((data.projection_interest_rate - 0.05).abs() < 1e-9);
        });
    }
```

- [ ] **Step 2: Lancer le test pour vérifier l'échec**

Run: `cd src-tauri && cargo test --lib storage::tests::test_set_projection_interest_persists`
Expected: FAIL compilation (`set_projection_interest` + champs inconnus).

- [ ] **Step 3: Ajouter les champs `AppData` + le défaut** — dans `src-tauri/src/storage.rs`, dans `pub struct AppData` après `pace_overrides` :

```rust
    #[serde(default)]
    pub projection_interest_enabled: bool,
    #[serde(default = "default_interest_rate")]
    pub projection_interest_rate: f64,
```

Ajouter le helper près de `default_currency` :

```rust
fn default_interest_rate() -> f64 {
    0.03
}
```

- [ ] **Step 4: Corriger les littéraux `AppData`** — ajouter `projection_interest_enabled: false, projection_interest_rate: 0.03,` à `default_data()`, à `make_data()` (projection.rs) et à tout littéral signalé :

Run: `cd src-tauri && cargo build --lib 2>&1 | grep -A2 "missing field"`
Expected: 0 ligne une fois corrigé.

- [ ] **Step 5: Ajouter le setter storage** — dans `src-tauri/src/storage.rs`, après `set_pace_override` :

```rust
/// Active/désactive la surcouche d'intérêts composés et fixe le taux annuel.
pub fn set_projection_interest(
    profile: &str,
    enabled: bool,
    rate: f64,
) -> Result<(), StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    data.projection_interest_enabled = enabled;
    data.projection_interest_rate = rate;
    data.modified_at = Utc::now();
    save_data(profile, &data)?;
    Ok(())
}
```

- [ ] **Step 6: Ajouter la commande Tauri** — dans `src-tauri/src/commands/projection.rs` :

```rust
#[tauri::command]
pub fn set_projection_interest(
    state: State<'_, AppState>,
    enabled: bool,
    rate: f64,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    storage::set_projection_interest(&profile, enabled, rate).map_err(se)?;
    Ok(true)
}
```

Enregistrer dans `src-tauri/src/lib.rs` (invoke_handler) :

```rust
            commands::projection::set_projection_interest,
```

- [ ] **Step 7: Ajouter payload + handler + route HTTP** — dans `src-tauri/src/web_server.rs` :

```rust
#[derive(Deserialize)]
struct SetProjectionInterestPayload {
    enabled: bool,
    rate: f64,
}

async fn post_projection_interest(
    Path(profile): Path<String>,
    Json(payload): Json<SetProjectionInterestPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    storage::set_projection_interest(&profile, payload.enabled, payload.rate)
        .map_err(storage_err)?;
    Ok(Json(true))
}
```

Route :

```rust
        .route("/api/projection-interest/{profile}", post(post_projection_interest))
```

- [ ] **Step 8: Plomber `DashboardData`** — dans `src-tauri/src/commands/mod.rs`, ajouter à la struct `DashboardData` (après `ultimate_target`) :

```rust
    pub projection_interest_enabled: bool,
    pub projection_interest_rate: f64,
```

Dans l'assemblage `get_all_data` (`Ok(DashboardData { ... })`, près de `ultimate_target: data.ultimate_target.clone(),`) :

```rust
        projection_interest_enabled: data.projection_interest_enabled,
        projection_interest_rate: data.projection_interest_rate,
```

Dans `src-tauri/src/web_server.rs`, l'autre assemblage `DashboardData` (près de `ultimate_target: data.ultimate_target.clone(),`, ~ligne 429) :

```rust
        projection_interest_enabled: data.projection_interest_enabled,
        projection_interest_rate: data.projection_interest_rate,
```

- [ ] **Step 9: Build + tests backend**

Run: `cd src-tauri && cargo build && cargo test --lib storage::tests::test_set_projection_interest_persists`
Expected: compile + PASS.

- [ ] **Step 10: Commit**

```bash
git add src-tauri/src
git commit -m "feat(projection): persistance intérêts composés + set_projection_interest + DashboardData"
```

---

### Task 6: Maths front — capitalisation composée dans `projections.ts`

**Files:**
- Modify: `src/utils/projections.ts` (étendre `computeYearlyCheckpoints`, ajouter `monthsToTargetWithInterest`)
- Create: `src/utils/__tests__/projections.test.ts`

**Interfaces:**
- Produces :
  - `computeYearlyCheckpoints(currentNetWorth, monthlyAvg, target, annualRate?: number)` — `annualRate` optionnel, défaut `0`
  - `monthsToTargetWithInterest(current, monthlyAvg, target, annualRate?: number): number | null`

- [ ] **Step 1: Écrire les tests d'échec** — `src/utils/__tests__/projections.test.ts` :

```ts
import { describe, it, expect } from "vitest";
import { computeYearlyCheckpoints, monthsToTargetWithInterest } from "../projections";

describe("computeYearlyCheckpoints — intérêts composés", () => {
  it("taux 0 => identique au linéaire (non-régression)", () => {
    const now = new Date();
    const monthsFirstYear = 12 - now.getMonth();
    const cps = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0);
    // première année : accumulé = 10000 + 1000 * (mois restants dans l'année)
    expect(cps[0].projected).toBeCloseTo(10000 + 1000 * monthsFirstYear, 2);
  });

  it("un taux positif projette au-dessus du linéaire", () => {
    const linear = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0);
    const withRate = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0.05);
    // au 3e checkpoint disponible, la courbe composée dépasse la linéaire
    const i = Math.min(2, linear.length - 1, withRate.length - 1);
    expect(withRate[i].projected).toBeGreaterThan(linear[i].projected);
  });

  it("monthlyAvg<=0 et taux 0 => aucun checkpoint", () => {
    expect(computeYearlyCheckpoints(10000, 0, 50000, 0)).toEqual([]);
  });
});

describe("monthsToTargetWithInterest", () => {
  it("cible déjà atteinte => 0", () => {
    expect(monthsToTargetWithInterest(60000, 500, 50000, 0)).toBe(0);
  });

  it("taux 0 => division linéaire arrondie au mois sup", () => {
    // (50000 - 10000) / 1000 = 40 mois
    expect(monthsToTargetWithInterest(10000, 1000, 50000, 0)).toBe(40);
  });

  it("un taux positif atteint la cible plus tôt", () => {
    const linear = monthsToTargetWithInterest(10000, 1000, 50000, 0)!;
    const withRate = monthsToTargetWithInterest(10000, 1000, 50000, 0.06)!;
    expect(withRate).toBeLessThan(linear);
  });

  it("pace nul et taux nul => null", () => {
    expect(monthsToTargetWithInterest(10000, 0, 50000, 0)).toBeNull();
  });
});
```

- [ ] **Step 2: Lancer les tests pour vérifier l'échec**

Run: `npx vitest run src/utils/__tests__/projections.test.ts`
Expected: FAIL (`monthsToTargetWithInterest` non exporté ; 4e argument ignoré).

- [ ] **Step 3: Réécrire `computeYearlyCheckpoints` + ajouter `monthsToTargetWithInterest`** — dans `src/utils/projections.ts`, **remplacer** la fonction `computeYearlyCheckpoints` par :

```ts
export function computeYearlyCheckpoints(
  currentNetWorth: number,
  monthlyAvg: number,
  target: number,
  annualRate: number = 0,
): YearlyCheckpoint[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (monthlyAvg <= 0 && rm <= 0) return checkpoints;
  let accumulated = currentNetWorth;
  let startMonth = now.getMonth(); // 0-11, on démarre au mois courant
  for (let year = currentYear; accumulated < target && year <= currentYear + 20; year++) {
    for (let m = startMonth; m <= 11; m++) {
      accumulated = accumulated * (1 + rm) + monthlyAvg;
      if (accumulated >= target) break;
    }
    checkpoints.push({ year, projected: Math.min(accumulated, target) });
    if (accumulated >= target) break;
    startMonth = 0;
  }
  return checkpoints;
}

/**
 * Nombre de mois pour atteindre `target` depuis `current`, avec versement
 * mensuel `monthlyAvg` et capitalisation mensuelle au taux annuel `annualRate`.
 * Retourne 0 si déjà atteint, null si hors d'atteinte (> 100 ans) ou pace nul.
 */
export function monthsToTargetWithInterest(
  current: number,
  monthlyAvg: number,
  target: number,
  annualRate: number = 0,
): number | null {
  if (current >= target) return 0;
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (monthlyAvg <= 0 && rm <= 0) return null;
  let acc = current;
  for (let m = 1; m <= 1200; m++) {
    acc = acc * (1 + rm) + monthlyAvg;
    if (acc >= target) return m;
  }
  return null;
}
```

- [ ] **Step 4: Lancer les tests pour vérifier le succès**

Run: `npx vitest run src/utils/__tests__/projections.test.ts`
Expected: PASS (7 assertions).

- [ ] **Step 5: Vérifier la non-régression TS globale**

Run: `npx tsc --noEmit`
Expected: 0 erreur (l'appel existant à `computeYearlyCheckpoints` dans `UltimateTargetCard.tsx` reste valide grâce au paramètre optionnel).

- [ ] **Step 6: Commit**

```bash
git add src/utils/projections.ts src/utils/__tests__/projections.test.ts
git commit -m "feat(projections): capitalisation composée (computeYearlyCheckpoints + monthsToTargetWithInterest)"
```

---

### Task 7: Chip d'exclusion de rythme (UI + wiring `set_pace_override`)

**Files:**
- Modify: `src/types.ts` (type `PaceMonth` + champ `AccountProjection.pace_months`)
- Create: `src/components/PaceExclusionChip.tsx`
- Create: `src/components/PaceExclusionChip.css`
- Modify: `src/components/UltimateTargetCard.tsx` (afficher le chip)
- Modify: `src/web-api.ts` (wrapper `setPaceOverride`)
- Modify: `src/web-invoke.ts` (case `set_pace_override`)
- Modify: `src/ios-invoke.ts` (ajouter `set_pace_override` à `WRITES`)
- Create: `src/components/__tests__/PaceExclusionChip.test.tsx`

**Interfaces:**
- Consumes : `AccountProjection.pace_months` (Task 2), commande `set_pace_override` (Task 4).
- Produces : `<PaceExclusionChip accounts={...} paceMonths={...} currency onChange />`.

- [ ] **Step 1: Ajouter les types** — dans `src/types.ts`, ajouter avant `AccountProjection` :

```ts
export interface PaceMonth {
  month: string; // "2026-05"
  contribution: number;
  excluded: boolean;
  auto: boolean;
}
```

Et dans `interface AccountProjection`, ajouter après `on_track` — **optionnel** pour ne pas casser les nombreuses fixtures `Projection` existantes (TotalCard.test, DashboardPage.test, etc.) ni les caches offline antérieurs à la feature :

```ts
  on_track: boolean;
  pace_months?: PaceMonth[];
}
```

- [ ] **Step 2: Câbler le wrapper web-api** — dans `src/web-api.ts`, près de `setAccountTarget` :

```ts
export function setPaceOverride(
  profile: string,
  accountId: string,
  month: string,
  included: boolean,
): Promise<boolean> {
  return postJson(`/api/pace-override/${profile}`, {
    account_id: accountId,
    month,
    included,
  });
}
```

- [ ] **Step 3: Câbler le dispatch web-invoke** — dans `src/web-invoke.ts`, ajouter un `case` près de `set_account_target` :

```ts
      case "set_pace_override":
        return api.setPaceOverride(_currentProfile, args!.accountId, args!.month, args!.included);
```

- [ ] **Step 4: Autoriser la commande côté iOS** — dans `src/ios-invoke.ts`, ajouter `"set_pace_override"` au `Set` `WRITES` :

```ts
  "set_currency", "set_household", "delete_household", "set_pace_override",
```

- [ ] **Step 5: Écrire le test composant d'échec** — `src/components/__tests__/PaceExclusionChip.test.tsx` :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PaceExclusionChip } from "../PaceExclusionChip";
import type { PaceMonth } from "../../types";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
// useMoney rend un formateur simple
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${Math.round(n)} €` }));

beforeEach(() => invokeMock.mockClear());

const excluded: { accountId: string; pm: PaceMonth } = {
  accountId: "livret-a",
  pm: { month: "2026-05", contribution: 3200, excluded: true, auto: true },
};

describe("PaceExclusionChip", () => {
  it("n'affiche rien si aucun mois exclu", () => {
    const { container } = render(
      <PaceExclusionChip items={[]} currency="EUR" onChange={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("affiche le mois exclu et appelle set_pace_override au clic sur rétablir", async () => {
    const onChange = vi.fn();
    render(
      <PaceExclusionChip
        items={[excluded]}
        currency="EUR"
        onChange={onChange}
      />,
    );
    expect(screen.getByText(/exceptionnel/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /rétablir/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_pace_override", {
        accountId: "livret-a",
        month: "2026-05",
        included: true,
      }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });
});
```

- [ ] **Step 6: Lancer le test pour vérifier l'échec**

Run: `npx vitest run src/components/__tests__/PaceExclusionChip.test.tsx`
Expected: FAIL (`PaceExclusionChip` inexistant).

- [ ] **Step 7: Créer le composant** — `src/components/PaceExclusionChip.tsx` :

```tsx
import { invoke } from "../invoke-adapter";
import { useMoney } from "../utils/money";
import type { PaceMonth } from "../types";
import "./PaceExclusionChip.css";

export interface PaceExclusionItem {
  accountId: string;
  pm: PaceMonth;
}

interface Props {
  items: PaceExclusionItem[];
  currency: string;
  onChange: () => void;
}

const MONTHS_FR = [
  "janv.", "févr.", "mars", "avr.", "mai", "juin",
  "juil.", "août", "sept.", "oct.", "nov.", "déc.",
];

function labelMonth(month: string): string {
  const [, m] = month.split("-");
  const idx = parseInt(m, 10) - 1;
  return MONTHS_FR[idx] ?? month;
}

export function PaceExclusionChip({ items, currency, onChange }: Props) {
  const money = useMoney();
  const excluded = items.filter((it) => it.pm.excluded);
  if (excluded.length === 0) return null;

  const restore = async (it: PaceExclusionItem) => {
    await invoke("set_pace_override", {
      accountId: it.accountId,
      month: it.pm.month,
      included: true,
    });
    onChange();
  };

  return (
    <div className="pace-exclusion-chip">
      {excluded.map((it) => (
        <span key={`${it.accountId}-${it.pm.month}`} className="pace-exclusion-line">
          hors 1 mois exceptionnel · {labelMonth(it.pm.month)} +{money(it.pm.contribution, currency)}
          <button
            type="button"
            className="pace-exclusion-restore"
            onClick={() => restore(it)}
          >
            rétablir
          </button>
        </span>
      ))}
    </div>
  );
}
```

- [ ] **Step 8: Créer le CSS** — `src/components/PaceExclusionChip.css` :

```css
.pace-exclusion-chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 4px;
}
.pace-exclusion-line {
  font-size: 0.78rem;
  color: var(--text-secondary);
}
.pace-exclusion-restore {
  background: none;
  border: none;
  color: var(--violet);
  cursor: pointer;
  font-size: 0.78rem;
  padding: 0 0 0 6px;
  text-decoration: underline;
}
```

- [ ] **Step 9: Afficher le chip dans `UltimateTargetCard`** — dans `src/components/UltimateTargetCard.tsx` :

Ajouter l'import :

```tsx
import { PaceExclusionChip, type PaceExclusionItem } from "./PaceExclusionChip";
```

Construire la liste des mois exclus (après le calcul de `monthlyAvg`, ~ligne 78) :

```tsx
  const paceItems: PaceExclusionItem[] = (projection?.per_account ?? []).flatMap((a) =>
    (a.pace_months ?? []).map((pm) => ({ accountId: a.account_id, pm })),
  );
```

Afficher le chip juste après le bloc `ultimate-pace` (après la `</div>` de `paceMonths`, avant `<YearlyCheckpoints ... />`) :

```tsx
      <PaceExclusionChip items={paceItems} currency={currency} onChange={onTargetSet} />
```

- [ ] **Step 10: Lancer tests + tsc**

Run: `npx vitest run src/components/__tests__/PaceExclusionChip.test.tsx && npx tsc --noEmit`
Expected: PASS + 0 erreur.

- [ ] **Step 11: Commit**

```bash
git add src/types.ts src/components/PaceExclusionChip.tsx src/components/PaceExclusionChip.css src/components/UltimateTargetCard.tsx src/components/__tests__/PaceExclusionChip.test.tsx src/web-api.ts src/web-invoke.ts src/ios-invoke.ts
git commit -m "feat(projection): chip d'exclusion de rythme + rétablir (UI)"
```

---

### Task 8: Toggle + slider intérêts composés dans `UltimateTargetCard`

**Files:**
- Modify: `src/types.ts` (champs `DashboardData.projection_interest_enabled` + `projection_interest_rate`)
- Modify: `src/components/UltimateTargetCard.tsx` (toggle + slider + recalcul)
- Modify: `src/components/UltimateTargetCard.css` (styles toggle/slider)
- Modify: `src/AppDataContext.tsx` (exposer `projectionInterestEnabled` / `projectionInterestRate` dans le contexte)
- Modify: `src/pages/ObjectifsPage.tsx` (lire depuis `useAppData()` + passer les 2 props)
- Modify: `src/web-api.ts` (wrapper `setProjectionInterest`)
- Modify: `src/web-invoke.ts` (case `set_projection_interest`)
- Modify: `src/ios-invoke.ts` (ajouter `set_projection_interest` à `WRITES`)
- Modify: `src/components/__tests__/` — un test d'intégration léger du recalcul (voir Step 6)

**Interfaces:**
- Consumes : `computeYearlyCheckpoints(..., annualRate)` + `monthsToTargetWithInterest` (Task 6), commande `set_projection_interest` (Task 5), champs `DashboardData` (Task 5).
- Produces : `UltimateTargetCard` accepte `interestEnabled: boolean` + `interestRate: number`.

- [ ] **Step 1: Ajouter les champs `DashboardData` TS** — dans `src/types.ts`, dans `interface DashboardData`, après `ultimate_target: UltimateTarget | null;` — **optionnels** (caches offline antérieurs + fixtures `DashboardData` existantes) :

```ts
  projection_interest_enabled?: boolean;
  projection_interest_rate?: number;
```

- [ ] **Step 2: Câbler le wrapper web-api** — dans `src/web-api.ts`, près de `setUltimateTarget` :

```ts
export function setProjectionInterest(
  profile: string,
  enabled: boolean,
  rate: number,
): Promise<boolean> {
  return postJson(`/api/projection-interest/${profile}`, { enabled, rate });
}
```

- [ ] **Step 3: Câbler le dispatch web-invoke** — dans `src/web-invoke.ts`, près de `set_ultimate_target` :

```ts
      case "set_projection_interest":
        return api.setProjectionInterest(_currentProfile, args!.enabled, args!.rate);
```

- [ ] **Step 4: Autoriser la commande côté iOS** — dans `src/ios-invoke.ts`, ajouter à `WRITES` :

```ts
  "set_pace_override", "set_projection_interest",
```

> (Remplace la ligne `WRITES` mise à jour en Task 7 pour inclure les deux.)

- [ ] **Step 5: Étendre `UltimateTargetCard`** — dans `src/components/UltimateTargetCard.tsx` :

Ajouter les deux props à l'interface `Props` :

```tsx
  currency: string;
  interestEnabled: boolean;
  interestRate: number;
}
```

Déstructurer + états locaux (en haut du composant, après `const money = useMoney();`) :

```tsx
  const [interestOn, setInterestOn] = useState(interestEnabled);
  const [rate, setRate] = useState(interestRate);
```

(et ajouter `interestEnabled, interestRate` dans la signature `export function UltimateTargetCard({ ... })`.)

Remplacer le calcul de `checkpoints` et `paceMonths` (~lignes 79 et 91) par les versions avec taux effectif :

```tsx
  const effectiveRate = interestOn ? rate : 0;
  const checkpoints = computeYearlyCheckpoints(currentNW, monthlyAvg, ultimateTarget.amount, effectiveRate);
  const paceMonths = monthsToTargetWithInterest(currentNW, monthlyAvg, ultimateTarget.amount, effectiveRate);
```

Ajouter l'import du helper :

```tsx
import { computeYearlyCheckpoints, computeUltimateMonthlyGrowth, monthsToTargetWithInterest } from "../utils/projections";
```

Ajouter le persist :

```tsx
  const persistInterest = (enabled: boolean, r: number) => {
    void invoke("set_projection_interest", { enabled, rate: r });
  };
```

Ajouter l'UI (toggle + slider) juste avant `<YearlyCheckpoints ... />` :

```tsx
      <div className="interest-toggle-row">
        <label className="interest-toggle-label">
          <input
            type="checkbox"
            checked={interestOn}
            onChange={(e) => {
              const on = e.target.checked;
              setInterestOn(on);
              persistInterest(on, rate);
            }}
          />
          Intérêts composés
        </label>
      </div>
      {interestOn && (
        <div className="interest-slider-row">
          <input
            type="range"
            className="interest-slider"
            min={0}
            max={8}
            step={0.5}
            value={rate * 100}
            onChange={(e) => setRate(Number(e.target.value) / 100)}
            onPointerUp={() => persistInterest(true, rate)}
          />
          <span className="interest-rate-value">{(rate * 100).toFixed(1)} %/an</span>
        </div>
      )}
```

- [ ] **Step 6: Écrire un test d'intégration léger** — `src/components/__tests__/UltimateTargetCard.interest.test.tsx` (vérifie que cocher le toggle appelle la commande et augmente les checkpoints affichés). S'inspirer d'un test existant dans `src/components/__tests__/` pour les mocks de `useMoney`/`invoke-adapter`. Test minimal :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UltimateTargetCard } from "../UltimateTargetCard";
import type { Projection, NetWorth } from "../../types";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${Math.round(n)}` }));

const projection: Projection = {
  per_account: [{
    account_id: "pea", current_balance: 10000, target: 20000,
    monthly_avg_contribution: 1000, monthly_avg_gain: 0,
    estimated_target_date: null, on_track: false, pace_months: [],
  }],
  total_current: 10000, total_target: 20000, estimated_target_date: null,
};
const netWorth: NetWorth = {
  total_savings: 10000, total_equity: 0, total: 10000, latent_exit_tax: 0, properties: [],
};

beforeEach(() => invokeMock.mockClear());

describe("UltimateTargetCard — intérêts composés", () => {
  it("cocher le toggle persiste set_projection_interest", async () => {
    render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={() => {}}
        currency="EUR"
        interestEnabled={false}
        interestRate={0.03}
      />,
    );
    fireEvent.click(screen.getByLabelText(/intérêts composés/i));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "set_projection_interest",
        expect.objectContaining({ enabled: true }),
      ),
    );
  });
});
```

- [ ] **Step 7: Threader les champs via `AppDataContext` puis `ObjectifsPage`** — `ObjectifsPage` ne reçoit pas de `data`, il lit tout via `useAppData()`. Il faut donc exposer les deux champs dans le contexte.

Dans `src/AppDataContext.tsx` :

1. `interface AppData` (le type du contexte, ~ligne 12) — ajouter après `ultimateTarget: UltimateTarget | null;` :

```tsx
  projectionInterestEnabled: boolean;
  projectionInterestRate: number;
```

2. États (près de `const [ultimateTarget, setUltimateTarget] = useState<UltimateTarget | null>(null);`, ~ligne 72) :

```tsx
  const [projectionInterestEnabled, setProjectionInterestEnabled] = useState(false);
  const [projectionInterestRate, setProjectionInterestRate] = useState(0.03);
```

3. Dans `reload`, après `setUltimateTarget(data.ultimate_target);` (~ligne 111) :

```tsx
      setProjectionInterestEnabled(data.projection_interest_enabled ?? false);
      setProjectionInterestRate(data.projection_interest_rate ?? 0.03);
```

4. Dans l'objet `value: AppData` (~ligne 219-221), ajouter les deux champs à la liste :

```tsx
    projectionInterestEnabled, projectionInterestRate,
```

Puis dans `src/pages/ObjectifsPage.tsx` : ajouter `projectionInterestEnabled, projectionInterestRate` à la déstructuration de `useAppData()` (le bloc `const { ... } = useAppData();`), et passer au composant :

```tsx
          currency={currency}
          interestEnabled={projectionInterestEnabled}
          interestRate={projectionInterestRate}
        />
```

> Si `UltimateTargetCard` est rendu ailleurs (le `tsc` du Step 9 le signalera), y passer aussi les deux nouvelles props requises.

- [ ] **Step 8: Ajouter le CSS** — dans `src/components/UltimateTargetCard.css`, ajouter :

```css
.interest-toggle-row {
  margin-top: 10px;
}
.interest-toggle-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
  color: var(--text-secondary);
  cursor: pointer;
}
.interest-slider-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.interest-slider {
  flex: 1;
}
.interest-rate-value {
  font-size: 0.85rem;
  color: var(--violet);
  min-width: 56px;
  text-align: right;
}
```

- [ ] **Step 9: Lancer tests + tsc**

Run: `npx vitest run src/components/__tests__/UltimateTargetCard.interest.test.tsx && npx tsc --noEmit`
Expected: PASS + 0 erreur.

- [ ] **Step 10: Commit**

```bash
git add src/types.ts src/components/UltimateTargetCard.tsx src/components/UltimateTargetCard.css src/pages/ObjectifsPage.tsx src/web-api.ts src/web-invoke.ts src/ios-invoke.ts src/components/__tests__/UltimateTargetCard.interest.test.tsx
git commit -m "feat(projection): toggle + slider intérêts composés (long terme)"
```

---

### Task 9: Intérêts composés = base financière seule (exclure l'immo)

**Contexte / correction :** la Task 8 applique le taux à **tout** le patrimoine net (`netWorth.total`, qui inclut l'équity immobilière). C'est faux : l'immo ne « rend » pas au taux financier, elle progresse uniquement via la réduction du CRD. On sépare donc deux flux : le **capital financier** (livrets/PEA/CTO/PER/PEE/AV) capitalise au taux `r` et reçoit les versements ; l'**équity immo** croît **uniquement** via le delta CRD mensuel, **sans** le taux. Aucune appréciation du bien n'est modélisée (décision validée avec l'utilisateur). Comme `netWorth.total = total_savings + total_equity` (`net_worth.rs:75`), la base de départ reste cohérente avec le « courant » affiché.

**Files:**
- Modify: `src/utils/projections.ts` (nouvelle signature à deux flux pour `computeYearlyCheckpoints` + `monthsToTargetWithInterest` ; `computeSavingsMonthlyGrowth` remplace `computeUltimateMonthlyGrowth`)
- Modify: `src/utils/__tests__/projections.test.ts` (adapter à la nouvelle signature + test « le taux n'affecte que le financier »)
- Modify: `src/components/UltimateTargetCard.tsx` (passer les deux flux)

**Interfaces:**
- Produces :
  - `interface ProjectionStreams { financialStart; savingsMonthly; realEstateStart; realEstateMonthly; target; annualRate? }`
  - `computeYearlyCheckpoints(inputs: ProjectionStreams): YearlyCheckpoint[]`
  - `monthsToTargetWithInterest(inputs: ProjectionStreams): number | null`
  - `computeSavingsMonthlyGrowth(projection: Projection | null): number`
- Consumes : `computeMonthlyCrdDelta` (existant), `netWorth.total_savings` / `netWorth.total_equity`.

- [ ] **Step 1: Mettre à jour les tests** — dans `src/utils/__tests__/projections.test.ts`, remplacer les appels par la forme objet et **ajouter** le test d'exclusion de l'immo :

```ts
import { describe, it, expect } from "vitest";
import { computeYearlyCheckpoints, monthsToTargetWithInterest } from "../projections";

describe("computeYearlyCheckpoints — deux flux (financier vs immo)", () => {
  it("taux 0 => somme linéaire des deux flux (non-régression)", () => {
    const now = new Date();
    const monthsFirstYear = 12 - now.getMonth();
    const cps = computeYearlyCheckpoints({
      financialStart: 10000, savingsMonthly: 1000,
      realEstateStart: 0, realEstateMonthly: 0,
      target: 1_000_000, annualRate: 0,
    });
    expect(cps[0].projected).toBeCloseTo(10000 + 1000 * monthsFirstYear, 2);
  });

  it("un taux positif projette au-dessus du linéaire (capital financier)", () => {
    const base = { financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 1_000_000 };
    const linear = computeYearlyCheckpoints({ ...base, annualRate: 0 });
    const withRate = computeYearlyCheckpoints({ ...base, annualRate: 0.05 });
    const i = Math.min(2, linear.length - 1, withRate.length - 1);
    expect(withRate[i].projected).toBeGreaterThan(linear[i].projected);
  });

  it("le taux n'affecte QUE le financier, pas l'immo", () => {
    // Tout en immo, zéro financier : un taux élevé ne doit RIEN changer.
    const immoOnly = { financialStart: 0, savingsMonthly: 0, realEstateStart: 100000, realEstateMonthly: 0, target: 1_000_000 };
    const r0 = computeYearlyCheckpoints({ ...immoOnly, annualRate: 0 });
    const r10 = computeYearlyCheckpoints({ ...immoOnly, annualRate: 0.10 });
    // Aucune croissance dans les deux cas (immo plat, financier nul) → projections identiques.
    expect(r10).toEqual(r0);
    // Même capital placé en financier, lui, croît.
    const finGrows = computeYearlyCheckpoints({ financialStart: 100000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 1_000_000, annualRate: 0.10 });
    expect(finGrows.length).toBeGreaterThan(0);
    expect(finGrows[0].projected).toBeGreaterThan(100000);
  });

  it("monthlyAvg total<=0 et taux 0 => aucun checkpoint", () => {
    expect(computeYearlyCheckpoints({ financialStart: 10000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toEqual([]);
  });
});

describe("monthsToTargetWithInterest — deux flux", () => {
  it("cible déjà atteinte => 0", () => {
    expect(monthsToTargetWithInterest({ financialStart: 40000, savingsMonthly: 500, realEstateStart: 20000, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBe(0);
  });

  it("taux 0 => équivaut à la progression linéaire cumulée", () => {
    // (50000 - 10000) / 1000 = 40 mois
    expect(monthsToTargetWithInterest({ financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBe(40);
  });

  it("un taux positif atteint la cible plus tôt (via le financier)", () => {
    const base = { financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 50000 };
    const linear = monthsToTargetWithInterest({ ...base, annualRate: 0 })!;
    const withRate = monthsToTargetWithInterest({ ...base, annualRate: 0.06 })!;
    expect(withRate).toBeLessThan(linear);
  });

  it("tout nul => null", () => {
    expect(monthsToTargetWithInterest({ financialStart: 10000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBeNull();
  });
});
```

- [ ] **Step 2: Lancer les tests pour vérifier l'échec**

Run: `npx vitest run src/utils/__tests__/projections.test.ts`
Expected: FAIL (l'ancienne signature positionnelle ne compile plus / résultats faux).

- [ ] **Step 3: Réécrire les fonctions** — dans `src/utils/projections.ts` :

Remplacer `computeYearlyCheckpoints` et `monthsToTargetWithInterest` par la forme à deux flux, et remplacer `computeUltimateMonthlyGrowth` par `computeSavingsMonthlyGrowth` :

```ts
export interface ProjectionStreams {
  /** Capital financier (livrets, PEA, CTO, PER, PEE, AV…) — capitalise au taux. */
  financialStart: number;
  /** Versements + gains mensuels moyens sur le capital financier. */
  savingsMonthly: number;
  /** Équity immobilière de départ — ne capitalise PAS au taux. */
  realEstateStart: number;
  /** Croissance mensuelle de l'équity immo (réduction du CRD). */
  realEstateMonthly: number;
  /** Objectif patrimonial total. */
  target: number;
  /** Rendement annuel appliqué au SEUL capital financier (0 = linéaire). */
  annualRate?: number;
}

export function computeYearlyCheckpoints(inputs: ProjectionStreams): YearlyCheckpoint[] {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (savingsMonthly + realEstateMonthly <= 0 && rm <= 0) return checkpoints;
  let financial = financialStart;
  let realEstate = realEstateStart;
  let startMonth = now.getMonth();
  for (let year = currentYear; financial + realEstate < target && year <= currentYear + 20; year++) {
    for (let m = startMonth; m <= 11; m++) {
      financial = financial * (1 + rm) + savingsMonthly;
      realEstate += realEstateMonthly;
      if (financial + realEstate >= target) break;
    }
    checkpoints.push({ year, projected: Math.min(financial + realEstate, target) });
    if (financial + realEstate >= target) break;
    startMonth = 0;
  }
  return checkpoints;
}

/**
 * Nombre de mois pour atteindre `target`. Le capital financier capitalise au
 * taux mensuel `(1+annualRate)^(1/12)-1` et reçoit `savingsMonthly` ; l'immo
 * croît linéairement via `realEstateMonthly` (aucun taux). 0 si déjà atteint,
 * null si hors d'atteinte (> 100 ans) ou progression nulle.
 */
export function monthsToTargetWithInterest(inputs: ProjectionStreams): number | null {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  if (financialStart + realEstateStart >= target) return 0;
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (savingsMonthly + realEstateMonthly <= 0 && rm <= 0) return null;
  let financial = financialStart;
  let realEstate = realEstateStart;
  for (let m = 1; m <= 1200; m++) {
    financial = financial * (1 + rm) + savingsMonthly;
    realEstate += realEstateMonthly;
    if (financial + realEstate >= target) return m;
  }
  return null;
}
```

Remplacer `computeUltimateMonthlyGrowth` (supprimer) par le helper « épargne seule » (les propriétés + CRD sont désormais gérés séparément par le composant) :

```ts
/** Rythme mensuel du SEUL capital financier (versements + gains), hors immo. */
export function computeSavingsMonthlyGrowth(projection: Projection | null): number {
  return projection
    ? projection.per_account.reduce(
        (sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain,
        0,
      )
    : 0;
}
```

(`computeMonthlyCrdDelta` reste inchangé et exporté.)

- [ ] **Step 4: Lancer les tests pour vérifier le succès**

Run: `npx vitest run src/utils/__tests__/projections.test.ts`
Expected: PASS.

- [ ] **Step 5: Adapter `UltimateTargetCard`** — dans `src/components/UltimateTargetCard.tsx` :

Import (remplacer `computeUltimateMonthlyGrowth` par les deux helpers) :

```tsx
import { computeYearlyCheckpoints, computeSavingsMonthlyGrowth, computeMonthlyCrdDelta, monthsToTargetWithInterest } from "../utils/projections";
```

Remplacer le calcul (`monthlyAvg` / `checkpoints` / `paceMonths`, lignes ~83-97) par :

```tsx
  const savingsMonthly = computeSavingsMonthlyGrowth(projection);
  const realEstateMonthly = computeMonthlyCrdDelta(properties, propertyUpdates);
  const effectiveRate = interestOn ? rate : 0;
  const streams = {
    financialStart: netWorth?.total_savings ?? 0,
    savingsMonthly,
    realEstateStart: netWorth?.total_equity ?? 0,
    realEstateMonthly,
    target: ultimateTarget.amount,
    annualRate: effectiveRate,
  };
  const checkpoints = computeYearlyCheckpoints(streams);
  const paceMonths = monthsToTargetWithInterest(streams);
```

`currentNW = netWorth?.total ?? 0` reste inchangé (affichage courant + barre de progression). Comme `total == total_savings + total_equity`, la base de projection (`financialStart + realEstateStart`) égale le courant affiché.

- [ ] **Step 6: Vérifier suite + tsc**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS (dont `UltimateTargetCard.interest.test.tsx` de la Task 8, dont la fixture `netWorth` a déjà `total_savings`/`total_equity`) + 0 erreur tsc.

- [ ] **Step 7: Commit**

```bash
git add src/utils/projections.ts src/utils/__tests__/projections.test.ts src/components/UltimateTargetCard.tsx
git commit -m "fix(projection): intérêts composés appliqués au seul capital financier (immo via CRD)"
```

---

## Vérification finale (après toutes les tâches)

- [ ] Backend : `cd src-tauri && cargo test` → tout vert.
- [ ] Front : `npx vitest run && npx tsc --noEmit` → tout vert.
- [ ] Build front : `npm run build` → OK.
- [ ] Vérification manuelle (skill `verify`) : lancer l'app, ouvrir « Objectif long terme », vérifier (a) le chip « hors 1 mois exceptionnel » sur un profil avec une prime, (b) le clic « rétablir » remonte le rythme, (c) le toggle intérêts + slider avance la date d'objectif et remonte les checkpoints, (d) toggle/taux persistés après reload.

## Notes de périmètre

- Le chip d'exclusion est affiché sur `UltimateTargetCard` uniquement. `TotalCard` bénéficie du rythme dé-bruité (chiffres corrigés automatiquement) mais n'affiche pas le chip en v1 (nécessiterait de threader un callback de refresh depuis la page ; follow-up facile via la métadonnée `pace_months` déjà exposée).
- `dashboard.rs` (HTML serveur statique) hérite du rythme dé-bruité (appelle `compute_projection`) mais ne rend pas la surcouche intérêts (interactive, client-only).
- Extension future documentée dans la spec : sélecteur manuel pour exclure un mois non détecté (réutilise `pace_months` + `pace_overrides`, coût marginal).
