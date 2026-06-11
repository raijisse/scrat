# Fiscal V2b — PER Ceiling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add opt-in PER deductibility-ceiling tracking (3 modes per declarant + foyer mutualisation) and make the V2a simulator cap the deductible part at the remaining ceiling.

**Architecture:** Extends the V2a fiscal stack. `Declarant` gains a ceiling mode + amount; `Household` gains a mutualisation flag; the embedded brackets file gains the PASS constant. A pure `tax.rs` layer resolves each declarant's ceiling, computes remaining capacity (per-declarant or pooled), and the existing `simulate` caps the deductible portion. A `ceiling_status` rides in `DashboardData` (desktop + web). The FoyerPanel shows remaining-ceiling lines and a simulator overshoot signal; HouseholdModal gains the mode controls.

**Tech Stack:** Rust (Tauri 2, serde, chrono), React 19 + TypeScript, vitest + cargo test.

**Spec:** `docs/superpowers/specs/2026-06-11-fiscal-v2b-per-ceiling-design.md`

**Conventions:** commits in English. Rust: `cd src-tauri && cargo test`. TS: `npx vitest run` + `node_modules/.bin/tsc --noEmit` from root (`pnpm`/`npm` may hit `ERR_PNPM_IGNORED_BUILDS`; use the binaries directly). Storage tests are guarded by `SCRAT_DATA_DIR`; the integration test crate is `scrat_lib`, with a shared `common::set_temp_data_dir(prefix) -> (PathBuf, MutexGuard)` helper.

---

### Task 1: CeilingMode + Declarant/Household fields + PASS constant + resolve_ceiling

**Files:**
- Modify: `src-tauri/src/storage.rs` (Declarant ~line 262, Household ~line 267, tests)
- Modify: `src-tauri/src/tax_brackets_2026.json`
- Modify: `src-tauri/src/tax.rs` (BracketsFile ~line 13, new `pass()` + `resolve_ceiling` + tests)

- [ ] **Step 1: Add `pass` to the brackets file** `src-tauri/src/tax_brackets_2026.json` (insert `"pass"` after `"year"`):

```json
{
  "year": 2026,
  "pass": 47100,
  "parts_per_child": [0.5, 0.5, 1.0],
  "brackets": [
    { "up_to": 11497,  "rate": 0.00 },
    { "up_to": 29315,  "rate": 0.11 },
    { "up_to": 83823,  "rate": 0.30 },
    { "up_to": 180294, "rate": 0.41 },
    { "up_to": null,   "rate": 0.45 }
  ]
}
```

> PASS value (plafond annuel Sécurité sociale) is the 2025 figure as a placeholder — **verify against the loi de finances 2026 at implementation**. Structure is final.

- [ ] **Step 2: Write the failing tests.** In `storage.rs` tests module:

```rust
#[test]
fn test_declarant_ceiling_defaults_on_legacy() {
    let old = r#"{"profile_id":"regis","taxable_income":45000.0}"#;
    let d: Declarant = serde_json::from_str(old).unwrap();
    assert_eq!(d.ceiling_mode, CeilingMode::Disabled);
    assert!(d.ceiling_amount.is_none());
}

#[test]
fn test_household_mutualize_defaults_false_on_legacy() {
    let old = r#"{"id":"f","label":"F","parts":2.0,"declarants":[]}"#;
    let h: Household = serde_json::from_str(old).unwrap();
    assert!(!h.mutualize_ceilings);
}

#[test]
fn test_ceiling_mode_snake_case() {
    assert_eq!(serde_json::to_string(&CeilingMode::Exact).unwrap(), "\"exact\"");
    let m: CeilingMode = serde_json::from_str("\"estimated\"").unwrap();
    assert_eq!(m, CeilingMode::Estimated);
}
```

In `tax.rs` tests module:

```rust
#[test]
fn test_pass_present_and_positive() {
    assert!(pass() > 0.0);
}

#[test]
fn test_resolve_ceiling_disabled_is_none() {
    let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
        ceiling_mode: CeilingMode::Disabled, ceiling_amount: None };
    assert!(resolve_ceiling(&d).is_none());
}

#[test]
fn test_resolve_ceiling_exact_returns_amount() {
    let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
        ceiling_mode: CeilingMode::Exact, ceiling_amount: Some(8000.0) };
    assert_eq!(resolve_ceiling(&d), Some(8000.0));
}

#[test]
fn test_resolve_ceiling_estimated_clamps() {
    let p = pass();
    // mid-range income: 10% of income, between floor and cap
    let d = Declarant { profile_id: "p".into(), taxable_income: 50_000.0,
        ceiling_mode: CeilingMode::Estimated, ceiling_amount: None };
    assert!((resolve_ceiling(&d).unwrap() - 5000.0).abs() < 0.01);
    // low income: floored at 10% of PASS
    let low = Declarant { profile_id: "p".into(), taxable_income: 1000.0,
        ceiling_mode: CeilingMode::Estimated, ceiling_amount: None };
    assert!((resolve_ceiling(&low).unwrap() - 0.10 * p).abs() < 0.01);
    // very high income: capped at 10% of 8 PASS
    let high = Declarant { profile_id: "p".into(), taxable_income: 5_000_000.0,
        ceiling_mode: CeilingMode::Estimated, ceiling_amount: None };
    assert!((resolve_ceiling(&high).unwrap() - 0.10 * 8.0 * p).abs() < 0.01);
}
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `cd src-tauri && cargo test ceiling` — Expected: FAIL (`CeilingMode`/`resolve_ceiling`/`pass` not found).

- [ ] **Step 4: Implement the storage changes.** In `storage.rs`, add the enum above `Declarant`:

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CeilingMode {
    #[default]
    Disabled,
    Exact,
    Estimated,
}
```

Add fields to `Declarant`:

```rust
pub struct Declarant {
    pub profile_id: String,
    pub taxable_income: f64,
    #[serde(default)]
    pub ceiling_mode: CeilingMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceiling_amount: Option<f64>,
}
```

Add to `Household`:

```rust
pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,
    pub declarants: Vec<Declarant>,
    #[serde(default)]
    pub mutualize_ceilings: bool,
}
```

Run `cargo build`; fix every `Declarant { ... }` / `Household { ... }` literal the compiler flags (existing tests in `storage.rs`, `tax.rs`, `commands/tax.rs`, `tests/households.rs`) by adding `ceiling_mode: CeilingMode::Disabled, ceiling_amount: None` and `mutualize_ceilings: false`. Import `CeilingMode` where needed.

- [ ] **Step 5: Implement `pass()` + `resolve_ceiling` in `tax.rs`.** Add `pass: f64` to the `BracketsFile` struct (after `year`):

```rust
struct BracketsFile {
    #[allow(dead_code)]
    year: u16,
    pass: f64,
    parts_per_child: Vec<f64>,
    brackets: Vec<Bracket>,
}
```

Add the accessor + resolver (near `parts_for`):

```rust
use crate::storage::{CeilingMode, Declarant};

pub fn pass() -> f64 {
    file().pass
}

/// Resolved deductibility ceiling for a declarant. None when tracking is off.
/// `estimated` uses taxable_income as a proxy for professional income (an
/// approximation, labelled "estimation" in the UI), clamped between 10% of PASS
/// and 10% of 8 PASS. No 3-year carryforward (that's captured by `exact`).
pub fn resolve_ceiling(d: &Declarant) -> Option<f64> {
    match d.ceiling_mode {
        CeilingMode::Disabled => None,
        CeilingMode::Exact => d.ceiling_amount,
        CeilingMode::Estimated => {
            let p = pass();
            Some((0.10 * d.taxable_income).clamp(0.10 * p, 0.10 * 8.0 * p))
        }
    }
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `cd src-tauri && cargo test` — Expected: full PASS (new + existing).

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/tax.rs src-tauri/src/tax_brackets_2026.json src-tauri/tests
git commit -m "feat: ceiling mode/amount fields, mutualize flag, PASS constant, resolve_ceiling"
```

---

### Task 2: ceiling_status + deductible_capacity (cross-profile, mutualisation)

**Files:**
- Modify: `src-tauri/src/tax.rs`

- [ ] **Step 1: Write the failing tests** (tax.rs tests; reuse the `per_account`/`deductible_entry`/`Map` helpers already in this test module from V2a — confirm their presence first):

```rust
fn declarant(profile: &str, income: f64, mode: CeilingMode, amount: Option<f64>) -> Declarant {
    Declarant { profile_id: profile.into(), taxable_income: income, ceiling_mode: mode, ceiling_amount: amount }
}

#[test]
fn test_ceiling_status_per_declarant_remaining() {
    let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
        declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(8000.0))] };
    let mut data = AppData::default_data();
    data.accounts = vec![per_account("per1")];
    data.entries = vec![deductible_entry("per1", 2026, 3000.0)];
    let mut m: Map<String, AppData> = Map::new(); m.insert("p".into(), data);

    let st = ceiling_status(&hh, &m, 2026);
    let d0 = &st.per_declarant[0];
    assert_eq!(d0.ceiling, Some(8000.0));
    assert_eq!(d0.used, 3000.0);
    assert_eq!(d0.remaining, Some(5000.0));
    assert!(!st.mutualized);
    assert!(st.pool_remaining.is_none());
}

#[test]
fn test_ceiling_status_mutualized_pool() {
    let hh = Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: true,
        declarants: vec![
            declarant("a", 50_000.0, CeilingMode::Exact, Some(8000.0)),
            declarant("b", 40_000.0, CeilingMode::Exact, Some(4000.0)),
        ] };
    let mut da = AppData::default_data(); da.accounts = vec![per_account("pa")];
    da.entries = vec![deductible_entry("pa", 2026, 9000.0)]; // a overshoots own 8000
    let mut db = AppData::default_data(); db.accounts = vec![per_account("pb")];
    db.entries = vec![]; // b uses nothing
    let mut m: Map<String, AppData> = Map::new(); m.insert("a".into(), da); m.insert("b".into(), db);

    let st = ceiling_status(&hh, &m, 2026);
    assert!(st.mutualized);
    assert_eq!(st.pool_ceiling, Some(12000.0));      // 8000 + 4000
    assert_eq!(st.pool_remaining, Some(3000.0));     // 12000 - 9000 (absorbed by pool)
}

#[test]
fn test_deductible_capacity_rules() {
    // not mutualized, sum of tracked remaining
    let hh = Household { id: "h".into(), label: "F".into(), parts: 2.0, mutualize_ceilings: false,
        declarants: vec![
            declarant("a", 50_000.0, CeilingMode::Exact, Some(8000.0)),
            declarant("b", 40_000.0, CeilingMode::Disabled, None),
        ] };
    let m: Map<String, AppData> = Map::new(); // no contributions
    assert_eq!(deductible_capacity(&hh, &m, 2026), Some(8000.0)); // only a tracked

    // none tracked -> None (no cap)
    let off = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
        declarants: vec![declarant("a", 50_000.0, CeilingMode::Disabled, None)] };
    assert_eq!(deductible_capacity(&off, &m, 2026), None);
}
```

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test ceiling_status` — Expected: FAIL.

- [ ] **Step 3: Implement** (tax.rs, after `resolve_ceiling`):

```rust
#[derive(Debug, Clone, Serialize)]
pub struct DeclarantCeiling {
    pub profile_id: String,
    pub mode: CeilingMode,
    pub ceiling: Option<f64>,
    pub used: f64,
    pub remaining: Option<f64>,
    pub estimated: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CeilingStatus {
    pub household_id: String,
    pub mutualized: bool,
    pub per_declarant: Vec<DeclarantCeiling>,
    pub pool_ceiling: Option<f64>,
    pub pool_remaining: Option<f64>,
}

pub fn ceiling_status(h: &Household, per_profile: &HashMap<String, AppData>, year: i32) -> CeilingStatus {
    let per_declarant: Vec<DeclarantCeiling> = h.declarants.iter().map(|d| {
        let ceiling = resolve_ceiling(d);
        let used = per_profile.get(&d.profile_id).map(|ad| deductible_per_total(ad, year)).unwrap_or(0.0);
        let remaining = ceiling.map(|c| (c - used).max(0.0));
        DeclarantCeiling {
            profile_id: d.profile_id.clone(),
            mode: d.ceiling_mode,
            ceiling,
            used,
            remaining,
            estimated: d.ceiling_mode == CeilingMode::Estimated,
        }
    }).collect();

    let (pool_ceiling, pool_remaining) = if h.mutualize_ceilings {
        let tracked: Vec<&DeclarantCeiling> = per_declarant.iter().filter(|d| d.ceiling.is_some()).collect();
        if tracked.is_empty() {
            (None, None)
        } else {
            let pc: f64 = tracked.iter().map(|d| d.ceiling.unwrap()).sum();
            let pu: f64 = tracked.iter().map(|d| d.used).sum();
            (Some(pc), Some((pc - pu).max(0.0)))
        }
    } else {
        (None, None)
    };

    CeilingStatus {
        household_id: h.id.clone(),
        mutualized: h.mutualize_ceilings,
        per_declarant,
        pool_ceiling,
        pool_remaining,
    }
}

/// Household-level remaining deductible capacity for the simulator.
/// mutualized -> pool_remaining; else Σ remaining over tracked declarants;
/// None when no declarant is tracked (no cap -> V2a behaviour).
pub fn deductible_capacity(h: &Household, per_profile: &HashMap<String, AppData>, year: i32) -> Option<f64> {
    let st = ceiling_status(h, per_profile, year);
    if st.mutualized {
        return st.pool_remaining;
    }
    let tracked: Vec<f64> = st.per_declarant.iter().filter_map(|d| d.remaining).collect();
    if tracked.is_empty() { None } else { Some(tracked.iter().sum()) }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd src-tauri && cargo test` — Expected: full PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/tax.rs
git commit -m "feat: ceiling_status (per-declarant + mutualized pool) and deductible_capacity"
```

---

### Task 3: Ceiling-capped simulator

**Files:**
- Modify: `src-tauri/src/tax.rs` (`SimResult` ~line 186, `simulate` ~line 198)

- [ ] **Step 1: Write the failing tests** (tax.rs tests):

```rust
#[test]
fn test_simulate_uncapped_when_tracking_off() {
    let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
        declarants: vec![declarant("p", 50_000.0, CeilingMode::Disabled, None)] };
    let m: Map<String, AppData> = Map::new();
    let r = simulate(&hh, &m, 2026, 3000.0);
    let expected = impot_foyer(50_000.0, 1.0) - impot_foyer(47_000.0, 1.0);
    assert!((r.saving - expected).abs() < 0.01);
    assert!(!r.deductible_capped);
}

#[test]
fn test_simulate_caps_deductible_at_remaining() {
    let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
        declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(2000.0))] };
    let m: Map<String, AppData> = Map::new(); // nothing used yet -> remaining 2000
    let r = simulate(&hh, &m, 2026, 5000.0); // ask 5000, only 2000 deductible
    let expected = impot_foyer(50_000.0, 1.0) - impot_foyer(48_000.0, 1.0); // on 2000 only
    assert!((r.saving - expected).abs() < 0.01);
    assert!(r.deductible_capped);
}

#[test]
fn test_simulate_not_capped_when_within_remaining() {
    let hh = Household { id: "h".into(), label: "F".into(), parts: 1.0, mutualize_ceilings: false,
        declarants: vec![declarant("p", 50_000.0, CeilingMode::Exact, Some(8000.0))] };
    let m: Map<String, AppData> = Map::new();
    let r = simulate(&hh, &m, 2026, 3000.0);
    assert!(!r.deductible_capped);
}
```

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test test_simulate_caps` — Expected: FAIL (no `deductible_capped`).

- [ ] **Step 3: Implement.** Add the field to `SimResult`:

```rust
pub struct SimResult {
    pub saving: f64,
    pub marginal_rate: f64,
    pub deductible_capped: bool,
}
```

Update `simulate` (keep the existing completeness gate and `already`/`base` computation; cap the deductible at `deductible_capacity`):

```rust
pub fn simulate(
    household: &Household,
    per_profile: &HashMap<String, AppData>,
    year: i32,
    extra: f64,
) -> SimResult {
    let parts = household.parts;
    let revenu: f64 = household.declarants.iter().map(|d| d.taxable_income).sum();
    let complete = parts > 0.0 && !household.declarants.is_empty() && revenu > 0.0;
    if !complete {
        return SimResult { saving: 0.0, marginal_rate: 0.0, deductible_capped: false };
    }
    let already: f64 = household.declarants.iter()
        .map(|d| per_profile.get(&d.profile_id).map(|ad| deductible_per_total(ad, year)).unwrap_or(0.0))
        .sum();
    let base = revenu - already;

    // Cap the simulated deductible at the household's remaining ceiling, if tracked.
    let capacity = deductible_capacity(household, per_profile, year);
    let deductible = match capacity {
        Some(r) => extra.min(r),
        None => extra,
    };
    let deductible_capped = capacity.map_or(false, |r| extra > r);

    SimResult {
        saving: impot_foyer(base, parts) - impot_foyer(base - deductible, parts),
        marginal_rate: marginal_rate_at(base - deductible, parts),
        deductible_capped,
    }
}
```

Note: the existing `test_simulate_*` tests from V2a (uncapped foyers) keep passing because those households have `mutualize_ceilings: false` and `Disabled` declarants → `deductible_capacity` returns `None` → no cap. If any V2a simulate test now fails to compile due to the new `SimResult` field, it doesn't — they construct nothing of `SimResult`; they read `.saving`. Adapt only if a test asserted struct equality (none do).

- [ ] **Step 4: Run to verify pass**

Run: `cd src-tauri && cargo test` — Expected: full PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/tax.rs
git commit -m "feat: simulator caps deductible at remaining ceiling"
```

---

### Task 4: Tauri commands + DashboardData.ceiling_status + validation

**Files:**
- Modify: `src-tauri/src/commands/tax.rs` (compute helper, validate_household)
- Modify: `src-tauri/src/commands/mod.rs` (DashboardData + get_all_data)
- Modify: `src-tauri/src/web_server.rs` (DashboardData site)
- Test: `src-tauri/tests/households.rs`

- [ ] **Step 1: Write the failing test** (tests/households.rs — `validate_household` is already imported there):

```rust
#[test]
fn test_validate_rejects_negative_ceiling() {
    let mut h = valid_household();
    h.declarants[0].ceiling_mode = scrat_lib::storage::CeilingMode::Exact;
    h.declarants[0].ceiling_amount = Some(-100.0);
    assert_eq!(validate_household(&h), Err("plafond négatif".to_string()));
}

#[test]
fn test_compute_all_ceilings_empty_when_no_households() {
    let (_dir, _guard) = common::set_temp_data_dir("ceil-empty");
    let st = scrat_lib::commands::tax::compute_all_ceilings().unwrap();
    assert!(st.is_empty());
}
```

(Confirm `valid_household()` helper exists in this file from V2a; if its `Declarant`/`Household` literals lack the new fields, the Task 1 compiler-fix pass already added them.)

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test ceiling` — Expected: FAIL (`compute_all_ceilings` missing; negative-ceiling branch missing).

- [ ] **Step 3: Extend `validate_household`** in `commands/tax.rs` (add a ceiling check to the existing validation, before save):

```rust
// inside validate_household, after the existing parts / income / empty checks:
for d in &household.declarants {
    if d.ceiling_mode == crate::storage::CeilingMode::Exact {
        if let Some(amount) = d.ceiling_amount {
            if amount < 0.0 {
                return Err("plafond négatif".to_string());
            }
        }
    }
}
```

(Import `CeilingMode` if not already in scope.)

- [ ] **Step 4: Add `compute_all_ceilings`** in `commands/tax.rs` (mirrors `compute_all_savings`, reusing `load_declarant_data`):

```rust
use crate::tax::{ceiling_status, CeilingStatus};

pub fn compute_all_ceilings() -> Result<Vec<CeilingStatus>, StorageError> {
    let households = storage::load_households()?.households;
    let data = load_declarant_data(&households);
    let year = Local::now().year();
    Ok(households.iter().map(|h| ceiling_status(h, &data, year)).collect())
}

/// Degrade to empty (logged) on storage error, like dashboard_savings.
pub fn dashboard_ceilings() -> Vec<CeilingStatus> {
    match compute_all_ceilings() {
        Ok(v) => v,
        Err(e) => { eprintln!("[scrat] tax: could not compute household ceilings: {e}"); Vec::new() }
    }
}

#[tauri::command]
pub fn get_ceiling_status(_state: State<'_, AppState>) -> Result<Vec<CeilingStatus>, String> {
    compute_all_ceilings().map_err(se)
}
```

Register `commands::tax::get_ceiling_status` in `lib.rs` `generate_handler!` (next to `get_tax_saving`).

- [ ] **Step 5: Add `ceiling_status` to `DashboardData`.** In `commands/mod.rs`:

```rust
pub ceiling_status: Vec<crate::tax::CeilingStatus>,
```

Run `cargo build`; populate at BOTH sites (commands/mod.rs `get_all_data`, web_server.rs handler) with:

```rust
ceiling_status: crate::commands::tax::dashboard_ceilings(),
```

- [ ] **Step 6: Run full suite**

Run: `cd src-tauri && cargo test && cargo build` — Expected: clean build, all PASS.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src
git commit -m "feat: ceiling_status command + DashboardData + negative-ceiling validation"
```

---

### Task 5: TypeScript types + context

**Files:**
- Modify: `src/types.ts`
- Modify: `src/AppDataContext.tsx`
- Test: `src/__tests__/tax-types.test.ts` (extend)

- [ ] **Step 1: Write the failing test** (extend `src/__tests__/tax-types.test.ts`):

```ts
import type { CeilingStatus, Household } from "../types";

it("shapes a ceiling status and ceiling fields", () => {
  const h: Household = {
    id: "f1", label: "Foyer", parts: 2, mutualize_ceilings: true,
    declarants: [{ profile_id: "regis", taxable_income: 45000, ceiling_mode: "exact", ceiling_amount: 8000 }],
  };
  const c: CeilingStatus = {
    household_id: "f1", mutualized: true,
    per_declarant: [{ profile_id: "regis", mode: "exact", ceiling: 8000, used: 3000, remaining: 5000, estimated: false }],
    pool_ceiling: 8000, pool_remaining: 5000,
  };
  expect(h.declarants[0].ceiling_mode).toBe("exact");
  expect(c.pool_remaining).toBe(5000);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run tax-types` — Expected: FAIL (types missing).

- [ ] **Step 3: Add types** to `src/types.ts`:

```ts
export type CeilingMode = "disabled" | "exact" | "estimated";

export interface DeclarantCeiling {
  profile_id: string;
  mode: CeilingMode;
  ceiling: number | null;
  used: number;
  remaining: number | null;
  estimated: boolean;
}

export interface CeilingStatus {
  household_id: string;
  mutualized: boolean;
  per_declarant: DeclarantCeiling[];
  pool_ceiling: number | null;
  pool_remaining: number | null;
}
```

On the existing `Declarant` interface add `ceiling_mode?: CeilingMode;` and `ceiling_amount?: number | null;`. On `Household` add `mutualize_ceilings?: boolean;`. On `SimResult` add `deductible_capped: boolean;`. On `DashboardData` add `ceiling_status: CeilingStatus[];`.

- [ ] **Step 4: Surface in context.** In `src/AppDataContext.tsx`, add `ceilingStatus: CeilingStatus[]` state (default `[]`), populate in `reload()` from `data.ceiling_status ?? []` (same pattern as `taxSavings`), expose in the context value + interface.

- [ ] **Step 5: Run to verify pass + typecheck**

Run: `npx vitest run tax-types && node_modules/.bin/tsc --noEmit` — Expected: PASS, no errors.

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/AppDataContext.tsx src/__tests__/tax-types.test.ts
git commit -m "feat: ceiling TS types and context wiring"
```

---

### Task 6: HouseholdModal — ceiling mode controls + mutualisation toggle

**Files:**
- Modify: `src/components/HouseholdModal.tsx`
- Test: `src/components/__tests__/HouseholdModal.test.tsx` (extend)

- [ ] **Step 1: Write the failing tests** (extend HouseholdModal.test.tsx):

```tsx
it("shows a ceiling-mode select per picked declarant and an amount field only in exact mode", () => {
  render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
  fireEvent.click(screen.getByLabelText(/Régis/));
  const select = screen.getByLabelText(/Suivi du plafond.*Régis/i) as HTMLSelectElement;
  expect(select).toBeInTheDocument();
  expect(screen.queryByLabelText(/Plafond disponible.*Régis/i)).not.toBeInTheDocument();
  fireEvent.change(select, { target: { value: "exact" } });
  expect(screen.getByLabelText(/Plafond disponible.*Régis/i)).toBeInTheDocument();
});

it("has a mutualisation toggle", () => {
  render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
  expect(screen.getByLabelText(/Mutualiser les plafonds/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run HouseholdModal` — Expected: FAIL.

- [ ] **Step 3: Implement.** Add state for per-declarant ceiling mode/amount and the foyer mutualize flag, prefilled from `household` on edit:

```tsx
const [ceilingMode, setCeilingMode] = useState<Record<string, CeilingMode>>(
  Object.fromEntries((household?.declarants ?? []).map((d) => [d.profile_id, d.ceiling_mode ?? "disabled"]))
);
const [ceilingAmount, setCeilingAmount] = useState<Record<string, string>>(
  Object.fromEntries((household?.declarants ?? []).map((d) => [d.profile_id, d.ceiling_amount != null ? String(d.ceiling_amount) : ""]))
);
const [mutualize, setMutualize] = useState(household?.mutualize_ceilings ?? false);
```

Inside the per-declarant block (only when picked), after the income input:

```tsx
<label htmlFor={`ceil-mode-${p.id}`}>Suivi du plafond — {p.name}</label>
<select id={`ceil-mode-${p.id}`} aria-label={`Suivi du plafond ${p.name}`} className="form-input"
  value={ceilingMode[p.id] ?? "disabled"}
  onChange={(e) => setCeilingMode({ ...ceilingMode, [p.id]: e.target.value as CeilingMode })}>
  <option value="disabled">Désactivé</option>
  <option value="exact">Exact (avis d'imposition)</option>
  <option value="estimated">Estimation</option>
</select>
{ceilingMode[p.id] === "exact" && (
  <input className="form-input" type="number" min="0"
    aria-label={`Plafond disponible ${p.name}`}
    placeholder="Plafond épargne retraite (avis d'imposition)"
    value={ceilingAmount[p.id] ?? ""}
    onChange={(e) => setCeilingAmount({ ...ceilingAmount, [p.id]: e.target.value })} />
)}
```

Add the mutualisation toggle near the parts field:

```tsx
<label className="household-modal-mutualize">
  <input type="checkbox" checked={mutualize} onChange={(e) => setMutualize(e.target.checked)} />
  Mutualiser les plafonds (conjoints)
</label>
```

In the save payload, extend each declarant and the household:

```tsx
const declarants = pickedIds.map((id) => ({
  profile_id: id,
  taxable_income: parseFloat(income[id] || "0"),
  ceiling_mode: ceilingMode[id] ?? "disabled",
  ceiling_amount: (ceilingMode[id] === "exact" && ceilingAmount[id]) ? parseFloat(ceilingAmount[id]) : null,
}));
const payload: Household = { id: household?.id ?? `foyer-${pickedIds.join("-") || "1"}`, label, parts, declarants, mutualize_ceilings: mutualize };
```

Add `import type { CeilingMode } from "../types";` (alongside the existing type imports).

- [ ] **Step 4: Run to verify pass + typecheck**

Run: `npx vitest run HouseholdModal && node_modules/.bin/tsc --noEmit` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/HouseholdModal.tsx src/components/__tests__/HouseholdModal.test.tsx
git commit -m "feat: ceiling mode controls and mutualisation toggle in household modal"
```

---

### Task 7: FoyerPanel — remaining-ceiling lines + simulator overshoot signal

**Files:**
- Modify: `src/components/FoyerPanel.tsx` (+ CSS)
- Modify: `src/pages/DashboardPage.tsx` (pass `ceilingStatus` to FoyerPanel)
- Test: `src/components/__tests__/FoyerPanel.test.tsx` (extend)

- [ ] **Step 1: Write the failing tests** (extend FoyerPanel.test.tsx; FoyerPanel gains a `ceiling?: CeilingStatus` prop):

```tsx
import type { CeilingStatus } from "../../types";

const ceiling: CeilingStatus = {
  household_id: "f1", mutualized: false,
  per_declarant: [
    { profile_id: "regis", mode: "exact", ceiling: 8000, used: 1800, remaining: 6200, estimated: false },
    { profile_id: "eva", mode: "disabled", ceiling: null, used: 240, remaining: null, estimated: false },
  ],
  pool_ceiling: null, pool_remaining: null,
};

it("shows a remaining-ceiling line for tracked declarants", () => {
  render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" ceiling={ceiling} />);
  expect(screen.getByText(/Plafond restant/i)).toBeInTheDocument();
  expect(screen.getByText(/6\s?200/)).toBeInTheDocument();
});

it("shows no ceiling line when tracking is off everywhere", () => {
  const off: CeilingStatus = { ...ceiling, per_declarant: ceiling.per_declarant.map((d) => ({ ...d, mode: "disabled", ceiling: null, remaining: null })) };
  render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" ceiling={off} />);
  expect(screen.queryByText(/Plafond restant/i)).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run FoyerPanel` — Expected: FAIL.

- [ ] **Step 3: Implement.** Add `ceiling?: CeilingStatus` to FoyerPanel Props. Render, after the breakdown block (only when complete):

```tsx
{ceiling && (ceiling.mutualized
  ? ceiling.pool_remaining != null && (
      <div className="foyer-ceiling">Plafond restant (foyer) : {money(ceiling.pool_remaining, currency)}</div>
    )
  : ceiling.per_declarant.filter((d) => d.remaining != null).map((d) => (
      <div className="foyer-ceiling" key={d.profile_id}>
        Plafond restant · {nameOf(d.profile_id)} : {money(d.remaining as number, currency)}
        {d.estimated && <span className="foyer-ceiling-est"> (estimation)</span>}
      </div>
    ))
)}
```

Also handle "exact without amount" → `remaining` is `null` but `mode === "exact"`: show "à compléter". Add, in the non-mutualized branch, before the filtered map, a line for declarants with `mode === "exact" && ceiling == null`:

```tsx
{!ceiling.mutualized && ceiling.per_declarant.filter((d) => d.mode === "exact" && d.ceiling == null).map((d) => (
  <div className="foyer-ceiling foyer-ceiling-todo" key={`todo-${d.profile_id}`}>
    Plafond {nameOf(d.profile_id)} : à compléter
  </div>
))}
```

In the simulator result, when `sim?.deductible_capped`, append an overshoot signal:

```tsx
{sim != null && extra > 0 && (
  <span className="foyer-sim-result">
    → + {money(sim.saving, currency)} d'économie · tranche {(sim.marginal_rate * 100).toFixed(0)}%
    {sim.deductible_capped && <span className="foyer-sim-cap"> · au-delà de ton plafond, plus d'économie</span>}
  </span>
)}
```

Add CSS `.foyer-ceiling` (secondary text, like `.foyer-sub`), `.foyer-ceiling-est`/`.foyer-ceiling-todo` (muted/amber), `.foyer-sim-cap` (amber) in `FoyerPanel.css`, using theme vars `--text-secondary`/`--text-tertiary`/`--amber`.

- [ ] **Step 4: Wire from DashboardPage.** Where `<FoyerPanel>` is rendered, pass `ceiling={ceilingStatus.find((c) => c.household_id === h.id)}` (`ceilingStatus` from context, added in Task 5).

- [ ] **Step 5: Run to verify pass + typecheck**

Run: `npx vitest run && node_modules/.bin/tsc --noEmit` — Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/FoyerPanel.tsx src/components/FoyerPanel.css src/pages/DashboardPage.tsx
git commit -m "feat: remaining-ceiling lines and simulator overshoot signal in foyer panel"
```

---

### Task 8: Manual verification + final suites

- [ ] **Step 1: Full suites**

```bash
cd src-tauri && cargo test && cargo build && cd .. && npx vitest run && node_modules/.bin/tsc --noEmit
```

Expected: all PASS, build clean.

- [ ] **Step 2: ⚠️ ACTION RÉGIS — verify on a COPY of real data**

```bash
TMP=$(mktemp -d)
cp -R "$HOME/Library/Mobile Documents/com~apple~CloudDocs/scrat/." "$TMP/"
SCRAT_DATA_DIR="$TMP" SCRAT_ALLOW_DEFAULT_DIR= cargo run --manifest-path src-tauri/Cargo.toml &
```

In the app: edit the Régis+Eva household → set a ceiling mode (enter the real "Plafond épargne retraite" from the avis in `exact` mode), confirm the FoyerPanel shows "Plafond restant" = ceiling − deductible already paid; drag the simulator past the remaining ceiling and confirm the "au-delà de ton plafond" signal appears and the saving stops growing. Toggle mutualisation on a 2-declarant foyer and confirm the pool line appears. Régis validates the figures (real amounts stay out of committed files). Kill the app, `rm -rf $TMP`.

- [ ] **Step 3: Commit any polish** surfaced by the manual check.

```bash
git add -A && git commit -m "chore: fiscal V2b polish after manual verification"
```

---

## Self-review notes

- **Spec coverage:** CeilingMode + fields + PASS + resolve_ceiling (T1), ceiling_status per-declarant + mutualized pool + deductible_capacity (T2), capped simulator + deductible_capped (T3), command + DashboardData both sites + negative-ceiling validation (T4), TS types + context (T5), HouseholdModal mode controls + mutualize toggle (T6), FoyerPanel remaining lines + estimation/à-compléter labels + simulator overshoot signal (T7), manual real-avis check (T8). Opt-in default `Disabled` preserves V2a behaviour throughout; "estimation" label in T6/T7; PASS-to-confirm noted in T1.
- **Type consistency:** `CeilingMode`/`DeclarantCeiling`/`CeilingStatus` field names identical Rust (T1/T2) ↔ TS (T5); `deductible_capacity` (T2) feeds `simulate` (T3); `ceiling_status`/`get_ceiling_status`/`dashboard_ceilings`/`compute_all_ceilings` names consistent T2/T4; `mutualize_ceilings`, `ceiling_mode`, `ceiling_amount`, `deductible_capped` spelled identically across layers and the modal payload (T6).
- **Out of scope (per spec):** 3-year carryforward / revenus pro N-1 modelling (captured by `exact`), PEA/AV clocks (V2c), year-rollover banner (backlog). Exact PASS + bracket thresholds to confirm at T1.
- **Web:** `ceiling_status` reaches web via `/api/all` (T4), FoyerPanel renders read-only there (edit gated `isTauri`, already from V2a); no web mutation route added.
