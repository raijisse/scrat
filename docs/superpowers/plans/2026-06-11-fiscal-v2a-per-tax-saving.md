# Fiscal V2a — PER Tax Saving Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compute and display the exact income-tax saving of deductible PER contributions for a (possibly multi-declarant, multi-household) fiscal household, with a Dashboard foyer panel and a per-card line.

**Architecture:** A pure Rust `tax` module holds the versioned bracket table and the differential engine (`IR(R) − IR(R − versement)`), kept separate from a new `households.json` store (first-class fiscal-household entity, outside per-profile data). The engine aggregates deductible PER contributions across each declarant's profile `data.json`. Tauri commands expose savings + household CRUD; React renders the foyer panel (maquette C, auto-adapting to 1/2 declarants with an integrated/cloisonné display toggle) and a per-PER-card line (maquette B).

**Tech Stack:** Rust (Tauri 2, serde, chrono), React 19 + TypeScript, vitest + cargo test.

**Spec:** `docs/superpowers/specs/2026-06-11-fiscal-v2a-per-tax-saving-design.md`

**Conventions:** commits in English. Rust tests: `cd src-tauri && cargo test`. TS tests: `npx vitest run` from repo root (note: `pnpm exec`/`npm` may hit `ERR_PNPM_IGNORED_BUILDS`; use `node_modules/.bin/tsc --noEmit` and `npx vitest run` directly). Storage tests are protected from real data by the `SCRAT_DATA_DIR` guard.

---

### Task 1: Versioned bracket table + pure IR engine

**Files:**
- Create: `src-tauri/src/tax_brackets_2026.json`
- Create: `src-tauri/src/tax.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod tax;` near `pub mod envelopes;`)

- [ ] **Step 1: Create the bracket file** `src-tauri/src/tax_brackets_2026.json`

```json
{
  "year": 2026,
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

> Bracket thresholds are placeholder-accurate for the 2025 barème; verify
> against the loi de finances 2026 at implementation. The structure is final.

- [ ] **Step 2: Write the failing tests** (in `tax.rs`)

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_brackets_parse_ordered() {
        let b = brackets();
        assert_eq!(b.len(), 5);
        // ascending thresholds, last is open-ended
        assert_eq!(b[0].rate, 0.0);
        assert!(b.last().unwrap().up_to.is_none());
        assert_eq!(b.last().unwrap().rate, 0.45);
    }

    #[test]
    fn test_impot_par_part_zero_below_first_threshold() {
        assert_eq!(impot_par_part(10_000.0), 0.0);
    }

    #[test]
    fn test_impot_par_part_progressive() {
        // 40 000 €: 0% up to 11497, 11% on (29315-11497), 30% on (40000-29315)
        let expected = 0.11 * (29_315.0 - 11_497.0) + 0.30 * (40_000.0 - 29_315.0);
        assert!((impot_par_part(40_000.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_impot_foyer_applies_quotient() {
        // 80 000 € over 2 parts == 2 × impot_par_part(40 000)
        let expected = 2.0 * impot_par_part(40_000.0);
        assert!((impot_foyer(80_000.0, 2.0) - expected).abs() < 0.01);
    }

    #[test]
    fn test_parts_from_household_composition() {
        assert_eq!(parts_for(1, 0), 1.0);      // single, no kids
        assert_eq!(parts_for(2, 0), 2.0);      // couple
        assert_eq!(parts_for(2, 2), 3.0);      // couple + 2 kids (0.5+0.5)
        assert_eq!(parts_for(2, 3), 4.0);      // 3rd kid = +1.0
    }
}
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `cd src-tauri && cargo test tax::` — Expected: FAIL (module/functions not found). Add `pub mod tax;` to `lib.rs` first if needed.

- [ ] **Step 4: Implement** `tax.rs` (top of file)

```rust
use serde::Deserialize;
use std::sync::OnceLock;

const BRACKETS_JSON: &str = include_str!("tax_brackets_2026.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Bracket {
    pub up_to: Option<f64>, // exclusive upper bound of this bracket; None = open-ended
    pub rate: f64,
}

#[derive(Debug, Deserialize)]
struct BracketsFile {
    #[allow(dead_code)]
    year: u16,
    parts_per_child: Vec<f64>,
    brackets: Vec<Bracket>,
}

fn file() -> &'static BracketsFile {
    static F: OnceLock<BracketsFile> = OnceLock::new();
    F.get_or_init(|| serde_json::from_str(BRACKETS_JSON).expect("invalid embedded tax brackets"))
}

pub fn brackets() -> &'static [Bracket] {
    &file().brackets
}

/// Progressive tax on a per-part quotient. Sums each bracket slice × its rate.
pub fn impot_par_part(quotient: f64) -> f64 {
    if quotient <= 0.0 {
        return 0.0;
    }
    let mut tax = 0.0;
    let mut lower = 0.0;
    for b in brackets() {
        let upper = b.up_to.unwrap_or(f64::INFINITY);
        if quotient <= lower {
            break;
        }
        let slice = quotient.min(upper) - lower;
        if slice > 0.0 {
            tax += slice * b.rate;
        }
        lower = upper;
    }
    tax
}

/// Household tax via the family quotient: tax(income/parts) × parts.
pub fn impot_foyer(revenu_total: f64, parts: f64) -> f64 {
    if parts <= 0.0 {
        return 0.0;
    }
    impot_par_part(revenu_total / parts) * parts
}

/// Family-quotient parts from composition. declarants is 1 or 2;
/// children use the parts_per_child schedule (0.5, 0.5, then 1.0 each).
pub fn parts_for(declarants: u32, children: u32) -> f64 {
    let mut parts = declarants as f64;
    let schedule = &file().parts_per_child;
    for i in 0..children as usize {
        parts += *schedule.get(i).unwrap_or(schedule.last().unwrap_or(&1.0));
    }
    parts
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd src-tauri && cargo test tax::` — Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/tax.rs src-tauri/src/tax_brackets_2026.json src-tauri/src/lib.rs
git commit -m "feat: versioned IR bracket table and family-quotient engine"
```

---

### Task 2: Household model + households.json store

**Files:**
- Modify: `src-tauri/src/storage.rs` (structs + load/save + tests)

- [ ] **Step 1: Write the failing tests** (storage.rs tests module)

```rust
#[test]
fn test_household_serde_roundtrip() {
    let h = Households {
        households: vec![Household {
            id: "foyer-1".into(),
            label: "Foyer".into(),
            parts: 2.0,
            declarants: vec![
                Declarant { profile_id: "regis".into(), taxable_income: 45000.0 },
                Declarant { profile_id: "eva".into(), taxable_income: 38000.0 },
            ],
        }],
    };
    let json = serde_json::to_string(&h).unwrap();
    let parsed: Households = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.households[0].declarants.len(), 2);
    assert_eq!(parsed.households[0].parts, 2.0);
}

#[test]
fn test_load_households_absent_returns_empty() {
    let dir = std::env::temp_dir().join(format!("scrat-hh-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::env::set_var("SCRAT_DATA_DIR", &dir);
    let hh = load_households().unwrap();
    assert!(hh.households.is_empty());
    std::env::remove_var("SCRAT_DATA_DIR");
    std::fs::remove_dir_all(&dir).ok();
}
```

Note: this fs test sets `SCRAT_DATA_DIR`. To respect the single-setter rule the V1 work established, prefer adding it to `src-tauri/tests/` integration suite using `common::set_temp_data_dir` if that helper is reachable; if you keep it as a unit test, confirm no other unit test reads the data dir concurrently and document it. (The serde roundtrip test needs no env.)

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test household` — Expected: FAIL (types/`load_households` missing).

- [ ] **Step 3: Implement structs** (storage.rs, near `Profile`)

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Declarant {
    pub profile_id: String,
    pub taxable_income: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,
    pub declarants: Vec<Declarant>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Households {
    #[serde(default)]
    pub households: Vec<Household>,
}
```

- [ ] **Step 4: Implement load/save** (storage.rs, near `load_profiles`)

```rust
fn households_file_path() -> PathBuf {
    base_dir().join("households.json")
}

pub fn load_households() -> Result<Households, StorageError> {
    let path = households_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&content)?)
    } else {
        Ok(Households::default())
    }
}

pub fn save_households(hh: &Households) -> Result<(), StorageError> {
    let path = households_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(hh)?;
    let tmp = path.with_extension("json.scrat-tmp");
    fs::write(&tmp, &json)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}
```

- [ ] **Step 5: Run to verify pass**

Run: `cd src-tauri && cargo test household` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/storage.rs
git commit -m "feat: fiscal household model and households.json store"
```

---

### Task 3: `deductible` flag on Entry (model + plumbing)

**Files:**
- Modify: `src-tauri/src/storage.rs` (Entry struct ~115, `add_entry` ~476, tests)
- Modify: `src-tauri/src/commands/accounts.rs` (`add_entry` command ~37)

- [ ] **Step 1: Write the failing tests** (storage.rs tests)

```rust
#[test]
fn test_entry_deductible_defaults_false_on_legacy() {
    let old = r#"{"id":"e1","account_id":"per","date":"2026-01-10","contribution":1000.0,"balance":1000.0}"#;
    let e: Entry = serde_json::from_str(old).unwrap();
    assert!(!e.deductible);
}

#[test]
fn test_entry_deductible_roundtrip() {
    let e = Entry {
        id: "e1".into(), account_id: "per".into(),
        date: NaiveDate::from_ymd_opt(2026, 1, 10).unwrap(),
        contribution: 1000.0, balance: 1000.0, deductible: true,
    };
    let json = serde_json::to_string(&e).unwrap();
    assert!(json.contains("\"deductible\":true"));
    let parsed: Entry = serde_json::from_str(&json).unwrap();
    assert!(parsed.deductible);
}
```

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test deductible` — Expected: FAIL (no field).

- [ ] **Step 3: Add the field** to `Entry` (storage.rs:115)

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub account_id: String,
    pub date: NaiveDate,
    pub contribution: f64,
    pub balance: f64,
    #[serde(default)]
    pub deductible: bool,
}
```

- [ ] **Step 4: Thread it through `add_entry`** (storage.rs). Change the signature and the `Entry { … }` literal:

```rust
pub fn add_entry(profile: &str, account_id: String, date: NaiveDate, contribution: f64, balance: f64, deductible: bool) -> Result<Entry, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if contribution > 0.0 {
        if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
            if let Some(ref mut td) = account.total_deposits {
                *td += contribution;
            }
        }
    }
    let entry = Entry {
        id: Uuid::new_v4().to_string(),
        account_id,
        date,
        contribution,
        balance,
        deductible,
    };
    data.entries.push(entry.clone());
    save_data(profile, &data)?;
    Ok(entry)
}
```

- [ ] **Step 5: Update the command** (commands/accounts.rs:37)

```rust
#[tauri::command]
pub fn add_entry(state: State<'_, AppState>, account_id: String, date: String, contribution: f64, balance: f64, deductible: Option<bool>) -> Result<Entry, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    let entry = storage::add_entry(&profile, account_id, parsed_date, contribution, balance, deductible.unwrap_or(false)).map_err(se)?;
    Ok(entry)
}
```

`deductible: Option<bool>` keeps old front-end callers working (absent → false). Run `cargo build`; fix any other `storage::add_entry(` / `add_entry(` call site the compiler flags (e.g. `web_server.rs` post_entry handler, tests) by passing the new arg (`false` where not relevant).

- [ ] **Step 6: Run full Rust suite**

Run: `cd src-tauri && cargo test` — Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src
git commit -m "feat: deductible flag on Entry, threaded through add_entry"
```

---

### Task 4: Tax-saving computation (cross-profile aggregation + simulator)

**Files:**
- Modify: `src-tauri/src/tax.rs`

- [ ] **Step 1: Write the failing tests** (tax.rs tests)

```rust
use crate::storage::{Account, AppData, Declarant, Entry, EnvelopeType, Household};
use std::collections::HashMap as Map;

fn per_account(id: &str) -> Account {
    Account {
        id: id.into(), label: "PER".into(), initial_balance: 0.0, target: 0.0,
        color: "#fff".into(), target_history: std::collections::HashMap::new(),
        total_deposits: None, envelope_type: EnvelopeType::Per, opening_date: None,
        needs_typing: false, legacy_category: None,
    }
}

fn deductible_entry(account_id: &str, year: i32, amount: f64) -> Entry {
    Entry {
        id: format!("e-{account_id}-{amount}"), account_id: account_id.into(),
        date: chrono::NaiveDate::from_ymd_opt(year, 6, 1).unwrap(),
        contribution: amount, balance: amount, deductible: true,
    }
}

#[test]
fn test_saving_captures_bracket_crossing() {
    // Single declarant, 1 part. Income 31000, deductible 2000 -> 29000.
    // With the real barème the saving = IR(31000) - IR(29000).
    let hh = Household {
        id: "h".into(), label: "F".into(), parts: 1.0,
        declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 31_000.0 }],
    };
    let mut data = AppData::default_data();
    data.accounts = vec![per_account("per1")];
    data.entries = vec![deductible_entry("per1", 2026, 2000.0)];
    let mut per_profile: Map<String, AppData> = Map::new();
    per_profile.insert("p".into(), data);

    let s = compute_tax_saving(&hh, &per_profile, 2026);
    let expected = impot_foyer(31_000.0, 1.0) - impot_foyer(29_000.0, 1.0);
    assert!((s.total_saving - expected).abs() < 0.01);
    assert_eq!(s.total_deductible, 2000.0);
    // single declarant => its saving equals the total
    assert!((s.per_declarant[0].saving - s.total_saving).abs() < 0.01);
}

#[test]
fn test_per_declarant_sums_to_total() {
    let hh = Household {
        id: "h".into(), label: "F".into(), parts: 2.0,
        declarants: vec![
            Declarant { profile_id: "a".into(), taxable_income: 50_000.0 },
            Declarant { profile_id: "b".into(), taxable_income: 40_000.0 },
        ],
    };
    let mut da = AppData::default_data(); da.accounts = vec![per_account("pa")];
    da.entries = vec![deductible_entry("pa", 2026, 3000.0)];
    let mut db = AppData::default_data(); db.accounts = vec![per_account("pb")];
    db.entries = vec![deductible_entry("pb", 2026, 1000.0)];
    let mut m: Map<String, AppData> = Map::new();
    m.insert("a".into(), da); m.insert("b".into(), db);

    let s = compute_tax_saving(&hh, &m, 2026);
    let sum: f64 = s.per_declarant.iter().map(|d| d.saving).sum();
    assert!((sum - s.total_saving).abs() < 0.01);
    assert_eq!(s.total_deductible, 4000.0);
}

#[test]
fn test_only_current_year_deductible_per_counted() {
    let hh = Household {
        id: "h".into(), label: "F".into(), parts: 1.0,
        declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0 }],
    };
    let mut data = AppData::default_data();
    data.accounts = vec![per_account("per1")];
    data.entries = vec![
        deductible_entry("per1", 2026, 2000.0),
        deductible_entry("per1", 2025, 5000.0),          // prior year: ignored
        Entry { deductible: false, ..deductible_entry("per1", 2026, 9000.0) }, // non-deductible: ignored
    ];
    let mut m: Map<String, AppData> = Map::new();
    m.insert("p".into(), data);
    let s = compute_tax_saving(&hh, &m, 2026);
    assert_eq!(s.total_deductible, 2000.0);
}

#[test]
fn test_simulate_adds_extra() {
    let hh = Household {
        id: "h".into(), label: "F".into(), parts: 1.0,
        declarants: vec![Declarant { profile_id: "p".into(), taxable_income: 50_000.0 }],
    };
    let m: Map<String, AppData> = Map::new(); // no contributions yet
    let sim = simulate(&hh, &m, 2026, 3000.0);
    let expected = impot_foyer(50_000.0, 1.0) - impot_foyer(47_000.0, 1.0);
    assert!((sim - expected).abs() < 0.01);
}
```

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test compute_tax_saving` — Expected: FAIL.

- [ ] **Step 3: Implement** (tax.rs)

```rust
use crate::storage::{AppData, Household};
use chrono::Datelike;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
pub struct DeclarantSaving {
    pub profile_id: String,
    pub deductible: f64,
    pub saving: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TaxSaving {
    pub household_id: String,
    pub total_deductible: f64,
    pub total_saving: f64,
    pub per_declarant: Vec<DeclarantSaving>,
    pub marginal_rate: f64,
    pub complete: bool, // false when income/parts missing -> "à compléter"
}

/// Sum of current-year deductible contributions on a declarant's PER accounts.
fn deductible_per_total(data: &AppData, year: i32) -> f64 {
    let per_ids: std::collections::HashSet<&str> = data
        .accounts
        .iter()
        .filter(|a| a.envelope_type == crate::storage::EnvelopeType::Per)
        .map(|a| a.id.as_str())
        .collect();
    data.entries
        .iter()
        .filter(|e| e.deductible && e.contribution > 0.0 && e.date.year() == year
            && per_ids.contains(e.account_id.as_str()))
        .map(|e| e.contribution)
        .sum()
}

/// Marginal bracket rate at a given household income (for display).
fn marginal_rate_at(revenu_total: f64, parts: f64) -> f64 {
    if parts <= 0.0 { return 0.0; }
    let q = revenu_total / parts;
    let mut rate = 0.0;
    let mut lower = 0.0;
    for b in brackets() {
        if q > lower { rate = b.rate; }
        lower = b.up_to.unwrap_or(f64::INFINITY);
    }
    rate
}

/// Compute the tax saving for ONE household. `per_profile` maps each declarant's
/// profile_id to its loaded AppData. The per-declarant split is a marginal
/// cascade in declarant order: each declarant's saving is the differential of
/// removing its deductible amount from the income already reduced by the
/// previous declarants. The cascade sums exactly to IR(R) − IR(R − Σ).
pub fn compute_tax_saving(household: &Household, per_profile: &HashMap<String, AppData>, year: i32) -> TaxSaving {
    let parts = household.parts;
    let revenu: f64 = household.declarants.iter().map(|d| d.taxable_income).sum();
    let complete = parts > 0.0 && !household.declarants.is_empty()
        && household.declarants.iter().all(|d| d.taxable_income > 0.0);

    let mut per_declarant = Vec::new();
    let mut consumed = 0.0; // total deductible already removed (cascade)
    for d in &household.declarants {
        let ded = per_profile.get(&d.profile_id).map(|ad| deductible_per_total(ad, year)).unwrap_or(0.0);
        let before = impot_foyer(revenu - consumed, parts);
        let after = impot_foyer(revenu - consumed - ded, parts);
        per_declarant.push(DeclarantSaving {
            profile_id: d.profile_id.clone(),
            deductible: ded,
            saving: if complete { before - after } else { 0.0 },
        });
        consumed += ded;
    }

    let total_deductible = consumed;
    let total_saving = if complete {
        impot_foyer(revenu, parts) - impot_foyer(revenu - total_deductible, parts)
    } else { 0.0 };

    TaxSaving {
        household_id: household.id.clone(),
        total_deductible,
        total_saving,
        per_declarant,
        marginal_rate: marginal_rate_at(revenu, parts),
        complete,
    }
}

/// Simulator: saving if `extra` additional deductible €uros are paid by the
/// household this year (on top of what's already there).
pub fn simulate(household: &Household, per_profile: &HashMap<String, AppData>, year: i32, extra: f64) -> f64 {
    let parts = household.parts;
    let revenu: f64 = household.declarants.iter().map(|d| d.taxable_income).sum();
    let already: f64 = household.declarants.iter()
        .map(|d| per_profile.get(&d.profile_id).map(|ad| deductible_per_total(ad, year)).unwrap_or(0.0))
        .sum();
    let base = revenu - already;
    impot_foyer(base, parts) - impot_foyer(base - extra, parts)
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd src-tauri && cargo test` — Expected: PASS (all, incl. 4 new).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/tax.rs
git commit -m "feat: cross-profile PER tax-saving computation and simulator"
```

---

### Task 5: Tauri commands + DashboardData field

**Files:**
- Create: `src-tauri/src/commands/tax.rs`
- Modify: `src-tauri/src/commands/mod.rs` (mod decl + DashboardData + get_all_data)
- Modify: `src-tauri/src/web_server.rs` (DashboardData construction site)
- Modify: `src-tauri/src/lib.rs` (handler registration)

- [ ] **Step 1: Write the command module** `src-tauri/src/commands/tax.rs`

```rust
use crate::storage::{self, AppData, Household, Households, StorageError};
use crate::tax::{compute_tax_saving, simulate, TaxSaving};
use crate::commands::AppState;
use chrono::{Datelike, Local};
use std::collections::HashMap;
use tauri::State;

fn se(e: StorageError) -> String { e.to_string() }

/// Load each declarant's AppData once, keyed by profile_id (deduplicated).
fn load_declarant_data(households: &[Household]) -> HashMap<String, AppData> {
    let mut map = HashMap::new();
    for h in households {
        for d in &h.declarants {
            if !map.contains_key(&d.profile_id) {
                if let Ok(data) = storage::load_data(&d.profile_id) {
                    map.insert(d.profile_id.clone(), data);
                }
            }
        }
    }
    map
}

pub fn compute_all_savings() -> Result<Vec<TaxSaving>, StorageError> {
    let households = storage::load_households()?.households;
    let data = load_declarant_data(&households);
    let year = Local::now().year();
    Ok(households.iter().map(|h| compute_tax_saving(h, &data, year)).collect())
}

#[tauri::command]
pub fn get_tax_saving(_state: State<'_, AppState>) -> Result<Vec<TaxSaving>, String> {
    compute_all_savings().map_err(se)
}

#[tauri::command]
pub fn get_households(_state: State<'_, AppState>) -> Result<Vec<Household>, String> {
    Ok(storage::load_households().map_err(se)?.households)
}

#[tauri::command]
pub fn set_household(_state: State<'_, AppState>, household: Household) -> Result<(), String> {
    let mut hh = storage::load_households().map_err(se)?;
    if let Some(existing) = hh.households.iter_mut().find(|h| h.id == household.id) {
        *existing = household;
    } else {
        hh.households.push(household);
    }
    storage::save_households(&hh).map_err(se)
}

#[tauri::command]
pub fn delete_household(_state: State<'_, AppState>, household_id: String) -> Result<(), String> {
    let mut hh = storage::load_households().map_err(se)?;
    hh.households.retain(|h| h.id != household_id);
    storage::save_households(&hh).map_err(se)
}

#[tauri::command]
pub fn simulate_per_contribution(_state: State<'_, AppState>, household_id: String, extra: f64) -> Result<f64, String> {
    let households = storage::load_households().map_err(se)?.households;
    let h = households.iter().find(|h| h.id == household_id)
        .ok_or_else(|| "household not found".to_string())?;
    let data = load_declarant_data(&households);
    let year = Local::now().year();
    Ok(simulate(h, &data, year, extra))
}
```

- [ ] **Step 2: Register the module & commands.** In `commands/mod.rs` add `pub mod tax;` next to `pub mod accounts;`. In `lib.rs` `generate_handler!`, add:

```rust
commands::tax::get_tax_saving,
commands::tax::get_households,
commands::tax::set_household,
commands::tax::delete_household,
commands::tax::simulate_per_contribution,
```

- [ ] **Step 3: Add `tax_savings` to `DashboardData`.** In `commands/mod.rs` struct add:

```rust
pub tax_savings: Vec<crate::tax::TaxSaving>,
```

Run `cargo build`; fix BOTH construction sites the compiler flags (`commands/mod.rs::get_all_data`, `web_server.rs` handler) by adding:

```rust
tax_savings: crate::commands::tax::compute_all_savings().unwrap_or_default(),
```

- [ ] **Step 4: Build & test**

Run: `cd src-tauri && cargo build && cargo test` — Expected: builds clean, all PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src
git commit -m "feat: tax-saving and household Tauri commands + DashboardData"
```

---

### Task 6: TypeScript types + adapters

**Files:**
- Modify: `src/types.ts` (Entry, DashboardData, new interfaces)

- [ ] **Step 1: Write the failing test** `src/__tests__/tax-types.test.ts`

```ts
import { describe, it, expect } from "vitest";
import type { Household, TaxSaving } from "../types";

describe("tax types", () => {
  it("shapes a household and a saving", () => {
    const h: Household = {
      id: "f1", label: "Foyer", parts: 2,
      declarants: [{ profile_id: "regis", taxable_income: 45000 }],
    };
    const s: TaxSaving = {
      household_id: "f1", total_deductible: 2000, total_saving: 600,
      per_declarant: [{ profile_id: "regis", deductible: 2000, saving: 600 }],
      marginal_rate: 0.3, complete: true,
    };
    expect(h.declarants[0].profile_id).toBe("regis");
    expect(s.total_saving).toBe(600);
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run tax-types` — Expected: FAIL (types missing).

- [ ] **Step 3: Add types** (`src/types.ts`)

```ts
export interface Declarant {
  profile_id: string;
  taxable_income: number;
}

export interface Household {
  id: string;
  label: string;
  parts: number;
  declarants: Declarant[];
}

export interface DeclarantSaving {
  profile_id: string;
  deductible: number;
  saving: number;
}

export interface TaxSaving {
  household_id: string;
  total_deductible: number;
  total_saving: number;
  per_declarant: DeclarantSaving[];
  marginal_rate: number;
  complete: boolean;
}
```

Add `deductible?: boolean;` to the `Entry` interface, and `tax_savings: TaxSaving[];` to `DashboardData`.

- [ ] **Step 4: Run to verify pass + typecheck**

Run: `npx vitest run tax-types && node_modules/.bin/tsc --noEmit` — Expected: PASS, no errors.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/__tests__/tax-types.test.ts
git commit -m "feat: household and tax-saving TS types"
```

---

### Task 7: Deductible checkbox in EntryForm (default on for PER)

**Files:**
- Modify: `src/components/EntryForm.tsx`
- Test: `src/components/__tests__/EntryForm.test.tsx` (create if absent)

- [ ] **Step 1: Write the failing test** `src/components/__tests__/EntryForm.test.tsx`

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EntryForm } from "../EntryForm";
import type { Account } from "../../types";

const per = { id: "per1", label: "PER", envelope_type: "per" } as unknown as Account;
const livret = { id: "la", label: "Livret A", envelope_type: "livret_a" } as unknown as Account;

describe("EntryForm deductible checkbox", () => {
  it("shows a checked deductible checkbox when the selected account is a PER", () => {
    render(<EntryForm accounts={[per]} onEntryAdded={() => {}} />);
    const cb = screen.getByLabelText(/déductible/i) as HTMLInputElement;
    expect(cb).toBeInTheDocument();
    expect(cb.checked).toBe(true);
  });

  it("hides the deductible checkbox for non-PER accounts", () => {
    render(<EntryForm accounts={[livret]} onEntryAdded={() => {}} />);
    expect(screen.queryByLabelText(/déductible/i)).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run EntryForm` — Expected: FAIL.

- [ ] **Step 3: Implement.** In `EntryForm.tsx`: track the selected account, add a `deductible` state defaulting to true, show the checkbox only for PER, pass it to `invoke`.

```tsx
// near other state:
const [deductible, setDeductible] = useState(true);
const selectedAccount = accounts.find((a) => a.id === accountId);
const isPer = selectedAccount?.envelope_type === "per";

// in handleSubmit's invoke payload, add:
//   deductible: isPer ? deductible : false,
```

Add to the invoke call:

```tsx
await invoke("add_entry", {
  accountId,
  date,
  contribution: parseFloat(contribution) || 0,
  balance: parseFloat(balance),
  deductible: isPer ? deductible : false,
});
```

And render the checkbox (only for PER), before the submit button:

```tsx
{isPer && (
  <label className="entry-form-deductible">
    <input
      type="checkbox"
      checked={deductible}
      onChange={(e) => setDeductible(e.target.checked)}
    />
    Versement déductible
  </label>
)}
```

- [ ] **Step 4: Run to verify pass + typecheck**

Run: `npx vitest run EntryForm && node_modules/.bin/tsc --noEmit` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/EntryForm.tsx src/components/__tests__/EntryForm.test.tsx
git commit -m "feat: deductible checkbox for PER contributions"
```

---

### Task 8: Household management modal + Dashboard CTA

**Files:**
- Create: `src/components/HouseholdModal.tsx` + `.css`
- Modify: `src/AppDataContext.tsx` (expose households + reload)
- Modify: `src/pages/DashboardPage.tsx` (mount CTA/panel host)
- Test: `src/components/__tests__/HouseholdModal.test.tsx`

- [ ] **Step 1: Write the failing tests** `HouseholdModal.test.tsx`

```tsx
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HouseholdModal } from "../HouseholdModal";
import type { Profile } from "../../types";

const profiles = [
  { id: "regis", name: "Régis", color: "#0f0" },
  { id: "eva", name: "Eva", color: "#0ff" },
] as unknown as Profile[];

describe("HouseholdModal", () => {
  it("lets you pick declarant profiles and shows an income field per picked declarant", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    expect(screen.getByLabelText(/revenu.*Régis/i)).toBeInTheDocument();
  });

  it("derives parts from couple + children", () => {
    render(<HouseholdModal profiles={profiles} household={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Régis/));
    fireEvent.click(screen.getByLabelText(/Eva/));
    const parts = screen.getByLabelText(/parts/i) as HTMLInputElement;
    expect(parts.value).toBe("2");
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run HouseholdModal` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement the modal** `HouseholdModal.tsx` (reuse EntryFormModal CSS classes; import `./EntryFormModal.css`).

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Household, Profile } from "../types";
import "./EntryFormModal.css";
import "./HouseholdModal.css";

interface Props {
  profiles: Profile[];
  household: Household | null; // null = create
  onClose: () => void;
  onSaved: () => void;
}

export function HouseholdModal({ profiles, household, onClose, onSaved }: Props) {
  const [label, setLabel] = useState(household?.label ?? "Mon foyer");
  const [picked, setPicked] = useState<Record<string, boolean>>(
    Object.fromEntries((household?.declarants ?? []).map((d) => [d.profile_id, true]))
  );
  const [income, setIncome] = useState<Record<string, string>>(
    Object.fromEntries((household?.declarants ?? []).map((d) => [d.profile_id, String(d.taxable_income)]))
  );
  const [children, setChildren] = useState("0");
  const [partsOverride, setPartsOverride] = useState<string>(household ? String(household.parts) : "");

  const pickedIds = profiles.filter((p) => picked[p.id]).map((p) => p.id);
  // derive parts: 1 or 2 declarants + children schedule (0.5, 0.5, then 1.0)
  const derivedParts = (() => {
    let parts = pickedIds.length || 1;
    const n = parseInt(children) || 0;
    for (let i = 0; i < n; i++) parts += i < 2 ? 0.5 : 1.0;
    return parts;
  })();
  const parts = partsOverride !== "" ? parseFloat(partsOverride) : derivedParts;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">Foyer fiscal</div>
        <div className="modal-body">
          <label htmlFor="hh-label">Nom du foyer</label>
          <input id="hh-label" className="form-input" value={label} onChange={(e) => setLabel(e.target.value)} />

          <fieldset>
            <legend>Déclarants</legend>
            {profiles.map((p) => (
              <div key={p.id}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={p.name}
                    checked={!!picked[p.id]}
                    onChange={(e) => setPicked({ ...picked, [p.id]: e.target.checked })}
                  />
                  {p.name}
                </label>
                {picked[p.id] && (
                  <input
                    className="form-input"
                    type="number"
                    aria-label={`Revenu imposable de ${p.name}`}
                    placeholder="Revenu net imposable (barème)"
                    value={income[p.id] ?? ""}
                    onChange={(e) => setIncome({ ...income, [p.id]: e.target.value })}
                  />
                )}
              </div>
            ))}
          </fieldset>

          <label htmlFor="hh-children">Enfants à charge</label>
          <input id="hh-children" className="form-input" type="number" value={children} onChange={(e) => setChildren(e.target.value)} />

          <label htmlFor="hh-parts">Parts (quotient familial)</label>
          <input id="hh-parts" className="form-input" type="number" step="0.5"
            value={partsOverride !== "" ? partsOverride : String(parts)}
            onChange={(e) => setPartsOverride(e.target.value)} />

          <p className="form-hint">Estimation : décote, plafonnement du quotient et CEHR non pris en compte.</p>

          <div className="modal-actions">
            <button className="inline-edit-ok" onClick={async () => {
              const declarants = pickedIds.map((id) => ({ profile_id: id, taxable_income: parseFloat(income[id] || "0") }));
              const payload: Household = {
                id: household?.id ?? `foyer-${pickedIds.join("-") || "1"}`,
                label, parts, declarants,
              };
              await invoke("set_household", { household: payload });
              onSaved();
              onClose();
            }}>Enregistrer</button>
            <button className="inline-edit-cancel" onClick={onClose}>Annuler</button>
          </div>
        </div>
      </div>
    </div>
  );
}
```

(`HouseholdModal.css` may be minimal — fieldset spacing only; the shell is shared.)

- [ ] **Step 4: Expose households via context.** In `AppDataContext.tsx`, add `households: Household[]` to the context value, fetch with `invoke<Household[]>("get_households")` inside the existing `reload()` (store via `useState`), default `[]`.

- [ ] **Step 5: Run to verify pass + typecheck**

Run: `npx vitest run HouseholdModal && node_modules/.bin/tsc --noEmit` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/HouseholdModal.tsx src/components/HouseholdModal.css src/AppDataContext.tsx
git commit -m "feat: household management modal + context wiring"
```

---

### Task 9: Foyer panel on the Dashboard (maquette C + toggle + simulator)

**Files:**
- Create: `src/components/FoyerPanel.tsx` + `.css`
- Modify: `src/pages/DashboardPage.tsx` (mount panel above the cards grid)
- Test: `src/components/__tests__/FoyerPanel.test.tsx`

- [ ] **Step 1: Write the failing tests** `FoyerPanel.test.tsx`

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FoyerPanel } from "../FoyerPanel";
import type { Household, TaxSaving, Profile } from "../../types";

const profiles = [{ id: "regis", name: "Régis", color: "#0f0" }, { id: "eva", name: "Eva", color: "#0ff" }] as unknown as Profile[];
const couple: Household = { id: "f1", label: "Foyer", parts: 2, declarants: [
  { profile_id: "regis", taxable_income: 45000 }, { profile_id: "eva", taxable_income: 38000 }] };
const coupleSaving: TaxSaving = { household_id: "f1", total_deductible: 2040, total_saving: 612,
  per_declarant: [{ profile_id: "regis", deductible: 1800, saving: 540 }, { profile_id: "eva", deductible: 240, saving: 72 }],
  marginal_rate: 0.30, complete: true };

describe("FoyerPanel", () => {
  it("shows the total saving and a per-declarant breakdown for a 2-declarant household", () => {
    render(<FoyerPanel household={couple} saving={coupleSaving} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/612/)).toBeInTheDocument();
    expect(screen.getByText(/Régis/)).toBeInTheDocument();
    expect(screen.getByText(/Eva/)).toBeInTheDocument();
  });

  it("renders an 'à compléter' state when the household is incomplete", () => {
    const incomplete: TaxSaving = { ...coupleSaving, complete: false, total_saving: 0 };
    render(<FoyerPanel household={couple} saving={incomplete} profiles={profiles} currency="EUR" />);
    expect(screen.getByText(/à compléter/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run FoyerPanel` — Expected: FAIL.

- [ ] **Step 3: Implement** `FoyerPanel.tsx`. Auto-adapts to declarant count; for 2 declarants shows the integrated/cloisonné toggle (preference persisted in `localStorage` keyed by household id — desktop/web consistent, no backend churn). Simulator slider calls `simulate_per_contribution`.

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Household, TaxSaving, Profile } from "../types";
import { useMoney } from "../utils/money";
import "./FoyerPanel.css";

interface Props {
  household: Household;
  saving: TaxSaving;
  profiles: Profile[];
  currency: string;
}

export function FoyerPanel({ household, saving, profiles, currency }: Props) {
  const money = useMoney();
  const isCouple = household.declarants.length >= 2;
  const storeKey = `scrat.foyer.integrated.${household.id}`;
  const [integrated, setIntegrated] = useState(() => localStorage.getItem(storeKey) !== "false");
  const [extra, setExtra] = useState(0);
  const [simSaving, setSimSaving] = useState<number | null>(null);

  const nameOf = (pid: string) => profiles.find((p) => p.id === pid)?.name ?? pid;
  const toggle = () => { const v = !integrated; setIntegrated(v); localStorage.setItem(storeKey, String(v)); };

  if (!saving.complete) {
    return (
      <section className="foyer-panel foyer-incomplete">
        <span className="foyer-title">{household.label} — économie d'impôt</span>
        <p className="foyer-hint">À compléter : renseigne le revenu et les parts du foyer.</p>
      </section>
    );
  }

  return (
    <section className="foyer-panel">
      <header className="foyer-head">
        <span className="foyer-title">{household.label} · {household.parts} parts</span>
        {isCouple && (
          <button className="foyer-toggle" onClick={toggle}>
            {integrated ? "Vue intégrée" : "Vue cloisonnée"}
          </button>
        )}
      </header>

      <div className="foyer-saving">− {money(saving.total_saving, currency)}</div>
      <div className="foyer-sub">
        via {money(saving.total_deductible, currency)} versés en déductible · TMI {(saving.marginal_rate * 100).toFixed(0)}%
      </div>

      {isCouple && integrated && (
        <ul className="foyer-breakdown">
          {saving.per_declarant.map((d) => (
            <li key={d.profile_id}>
              {nameOf(d.profile_id)} · {money(d.deductible, currency)} → − {money(d.saving, currency)}
            </li>
          ))}
        </ul>
      )}

      <div className="foyer-sim">
        <label>Si je verse en plus : {money(extra, currency)}</label>
        <input type="range" min={0} max={10000} step={500} value={extra}
          onChange={async (e) => {
            const v = parseInt(e.target.value);
            setExtra(v);
            const s = await invoke<number>("simulate_per_contribution", { householdId: household.id, extra: v });
            setSimSaving(s);
          }} />
        {simSaving != null && extra > 0 && (
          <span className="foyer-sim-result">→ + {money(simSaving, currency)} d'économie</span>
        )}
      </div>
    </section>
  );
}
```

- [ ] **Step 4: Mount in DashboardPage.** Above the account cards grid, render one `FoyerPanel` per household (from context `households` + `tax_savings`), or a "Configurer mon foyer fiscal" button (opening `HouseholdModal`) when `households` is empty. Match the matching `tax_savings.find((s) => s.household_id === h.id)`.

- [ ] **Step 5: Run to verify pass + typecheck**

Run: `npx vitest run FoyerPanel && node_modules/.bin/tsc --noEmit` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/FoyerPanel.tsx src/components/FoyerPanel.css src/pages/DashboardPage.tsx
git commit -m "feat: foyer tax-saving panel on dashboard (maquette C)"
```

---

### Task 10: Per-PER-card tax-saving line (maquette B)

**Files:**
- Modify: `src/components/AccountCard.tsx` (+ CSS)
- Modify: `src/pages/DashboardPage.tsx` / `src/pages/ComptesPage.tsx` (pass the per-account saving)
- Test: `src/components/__tests__/AccountCard.test.tsx` (extend)

- [ ] **Step 1: Write the failing test** (extend AccountCard.test.tsx)

```tsx
it("shows the deductible tax-saving line on a PER card", () => {
  const perAccount = { ...account, envelope_type: "per" } as unknown as Account;
  render(
    <MemoryRouter>
      <AccountCard account={perAccount} projection={projection} snapshots={[]}
        portfolio={null} currency="EUR" onTargetChanged={() => {}}
        portfolioSnapshots={{}} positions={[]}
        perSaving={{ deductible: 1800, saving: 540 }} />
    </MemoryRouter>
  );
  expect(screen.getByText(/déductible/i)).toBeInTheDocument();
  expect(screen.getByText(/540/)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run AccountCard` — Expected: FAIL.

- [ ] **Step 3: Implement.** Add optional prop `perSaving?: { deductible: number; saving: number }` to AccountCard. Render, only when present, a line under the existing meta block:

```tsx
{perSaving && (
  <div className="account-per-saving">
    Versé déductible : {money(perSaving.deductible, currency)} · éco. impôt − {money(perSaving.saving, currency)}
  </div>
)}
```

CSS `.account-per-saving`: 9px uppercase tertiary text like the V1 plafond labels.

- [ ] **Step 4: Wire from pages.** Where `<AccountCard>` is rendered for a PER account, pass `perSaving` derived from `tax_savings`: find the household whose declarant owns this account's profile, then its `per_declarant` entry. Since the current profile owns the displayed accounts, use the current profile's `per_declarant` row from the matching household. If not resolvable, omit the prop (line simply doesn't show).

- [ ] **Step 5: Run to verify pass + typecheck**

Run: `npx vitest run AccountCard && node_modules/.bin/tsc --noEmit` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/AccountCard.tsx src/components/AccountCard.css src/pages
git commit -m "feat: per-PER-card tax-saving line (maquette B)"
```

---

### Task 11: Manual verification on the real foyer + final suites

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

In the app: create the Régis+Eva household (pacsés, 2 parts), enter both taxable incomes, flag a known deductible PER contribution, and confirm the foyer panel's saving matches a hand-computed `IR(R) − IR(R − versement)` (Régis validates the figure — real amounts stay out of any committed file). Check: the integrated/cloisonné toggle changes only the display, not the total. Then kill the app, `rm -rf $TMP`.

- [ ] **Step 3: Commit any polish** surfaced by the manual check.

```bash
git add -A && git commit -m "chore: fiscal V2a polish after manual verification"
```

---

## Self-review notes

- **Spec coverage:** bracket engine + differential (T1, T4), multi-household model + households.json (T2), deductible flag + migration (T3), cross-profile aggregation + per-declarant cascade + simulator (T4), commands + DashboardData both sites (T5), TS types (T6), deductible checkbox default-on for PER (T7), household entry UI desktop-pattern (T8), foyer panel auto-adapt + integrated/cloisonné toggle + simulator (T9), per-card line maquette B (T10), manual real-foyer check (T11). "Estimation" labelling appears in T8 modal + T1 note. Decote/QF-cap/CEHR explicitly out (spec) — not built.
- **Type consistency:** `Household`/`Declarant`/`TaxSaving`/`DeclarantSaving` field names identical across Rust (T1/T2/T4) and TS (T6); `set_household`/`get_tax_saving`/`simulate_per_contribution` command names match between T5 and the T8/T9 callers; `deductible` field name consistent T3/T6/T7.
- **Known follow-ups (not V2a):** plafond épargne retraite (V2b), horloges (V2c), card text density (open UI point), exact 2026 bracket thresholds to confirm at T1.
- **Web note:** household mutations have no web route by design; the web bundle reads `tax_savings` via `/api/all` (T5) so the panel renders read-only on iPhone, while edit affordances should be gated `isTauri` (reuse `src/platform.ts` from V1) in T8/T9 — apply the same gating pattern V1 used for envelope editing.
