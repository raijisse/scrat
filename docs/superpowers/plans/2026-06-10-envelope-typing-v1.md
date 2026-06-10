# Envelope Typing V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Type every Scrat account with a French fiscal envelope (Livret A, LDDS, LEP, PEA, PEA-PME, PER, PEE) and show the legal deposit ceiling on the account card.

**Architecture:** New Rust module `envelopes.rs` (same shape as `net_worth.rs`) computes `EnvelopeSummary` per account from year-versioned JSON rules embedded in the binary. `category` is fully replaced by `envelope_type` via a one-shot backed-up migration in `storage.rs`. Summaries ride inside `DashboardData`, so desktop, web app and iOS dashboard all get them from the existing pipe.

**Tech Stack:** Rust (Tauri 2, serde, chrono), React 19 + TypeScript, vitest + cargo test.

**Spec:** `docs/superpowers/specs/2026-06-10-envelope-typing-v1-design.md`

**Conventions:** commits in English. Run Rust tests with `cargo test` from `src-tauri/` (storage tests never touch the real data dir thanks to the `SCRAT_DATA_DIR` guard). Run TS tests with `pnpm test` from the repo root.

---

### Task 1: `EnvelopeType` enum + new `Account` fields (Rust)

**Files:**
- Modify: `src-tauri/src/storage.rs` (Account struct ~line 43, default_data ~line 141)
- Modify: `src-tauri/src/net_worth.rs:92-103` (test fixture)
- Modify: `src-tauri/src/projection.rs:141`, `src-tauri/src/aggregation.rs:85` (test fixtures)
- Test: `src-tauri/src/storage.rs` (tests module)

- [ ] **Step 1: Write the failing tests** (in `storage.rs` `mod tests`)

```rust
#[test]
fn test_envelope_type_snake_case_roundtrip() {
    let json = serde_json::to_string(&EnvelopeType::LivretA).unwrap();
    assert_eq!(json, "\"livret_a\"");
    let parsed: EnvelopeType = serde_json::from_str("\"pea_pme\"").unwrap();
    assert_eq!(parsed, EnvelopeType::PeaPme);
}

#[test]
fn test_envelope_type_unknown_falls_back_to_other() {
    // Forward-compat: a V2 type opened by a V1 binary must not crash
    let parsed: EnvelopeType = serde_json::from_str("\"assurance_vie\"").unwrap();
    assert_eq!(parsed, EnvelopeType::Other);
}

#[test]
fn test_account_legacy_file_parses_and_keeps_category() {
    let old_json = r#"{
        "id": "a1", "label": "Livret A", "initial_balance": 100.0,
        "target": 200.0, "color": "#fff", "category": "safe"
    }"#;
    let acc: Account = serde_json::from_str(old_json).unwrap();
    assert_eq!(acc.envelope_type, EnvelopeType::Other);
    assert_eq!(acc.legacy_category.as_deref(), Some("safe"));
    assert!(!acc.needs_typing);
    // legacy_category must never be written back
    let out = serde_json::to_string(&acc).unwrap();
    assert!(!out.contains("category"));
}

#[test]
fn test_envelope_category_derivation() {
    assert_eq!(EnvelopeType::LivretA.category(), "safe");
    assert_eq!(EnvelopeType::Ldds.category(), "safe");
    assert_eq!(EnvelopeType::Lep.category(), "safe");
    assert_eq!(EnvelopeType::Pea.category(), "market");
    assert_eq!(EnvelopeType::PeaPme.category(), "market");
    assert_eq!(EnvelopeType::Per.category(), "retirement");
    assert_eq!(EnvelopeType::Pee.category(), "retirement");
    assert_eq!(EnvelopeType::Other.category(), "safe");
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src-tauri && cargo test envelope`
Expected: FAIL — `EnvelopeType` not found.

- [ ] **Step 3: Implement the enum and Account changes**

In `storage.rs`, above `Account`:

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EnvelopeType {
    LivretA,
    Ldds,
    Lep,
    Pea,
    PeaPme,
    Per,
    Pee,
    #[default]
    #[serde(other)]
    Other,
}

impl EnvelopeType {
    /// Derived grouping kept for TotalCard / dashboard répartition
    /// (replaces the old free-text `category` field).
    pub fn category(&self) -> &'static str {
        match self {
            EnvelopeType::LivretA | EnvelopeType::Ldds | EnvelopeType::Lep => "safe",
            EnvelopeType::Pea | EnvelopeType::PeaPme => "market",
            EnvelopeType::Per | EnvelopeType::Pee => "retirement",
            EnvelopeType::Other => "safe",
        }
    }
}
```

Replace the `category` field on `Account` (and delete `fn default_category`):

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
    #[serde(default)]
    pub target_history: HashMap<u16, f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_deposits: Option<f64>,
    #[serde(default)]
    pub envelope_type: EnvelopeType,
    /// ISO date the envelope was opened (PEA/PER/PEE). Inert in V1,
    /// feeds the fiscal maturity clocks in V2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening_date: Option<NaiveDate>,
    /// Set by the migration when the old category could not be mapped
    /// unambiguously. Cleared when the user confirms a type.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub needs_typing: bool,
    /// Old `category` field, read for migration only, never written back.
    #[serde(default, rename = "category", skip_serializing)]
    pub legacy_category: Option<String>,
}
```

- [ ] **Step 4: Fix all construction sites (compiler-driven)**

Run: `cd src-tauri && cargo build`
The compiler lists every `Account { ... }` literal missing the new fields. Fix each one
(`storage.rs::default_data`, `net_worth.rs` test fixture, `projection.rs:141`,
`aggregation.rs:85`, `dashboard.rs:1289` if it builds an Account) by replacing
`category: "...".into()` with the typed equivalent, e.g. in `default_data()`:

```rust
Account { id: "livret-a".into(), label: "Livret A".into(), initial_balance: 18700.0, target: 22250.0, color: "#00ff9f".into(), target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::LivretA, opening_date: None, needs_typing: false, legacy_category: None },
Account { id: "per".into(), label: "PER".into(), initial_balance: 3750.0, target: 6000.0, color: "#b388ff".into(), target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::Per, opening_date: None, needs_typing: false, legacy_category: None },
Account { id: "pee".into(), label: "PEE Picta".into(), initial_balance: 2100.0, target: 6000.0, color: "#ffb300".into(), target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::Pee, opening_date: None, needs_typing: false, legacy_category: None },
Account { id: "pea".into(), label: "PEA".into(), initial_balance: 12500.0, target: 23000.0, color: "#00d4ff".into(), target_history: HashMap::new(), total_deposits: None, envelope_type: EnvelopeType::Pea, opening_date: None, needs_typing: false, legacy_category: None },
```

In `dashboard.rs:701`, replace `account.map(|a| a.category.as_str()).unwrap_or("safe")`
with `account.map(|a| a.envelope_type.category()).unwrap_or("safe")`.

- [ ] **Step 5: Run the full Rust suite**

Run: `cd src-tauri && cargo test`
Expected: PASS (including the 4 new tests).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src
git commit -m "feat: add EnvelopeType enum, replace Account.category"
```

---

### Task 2: Pure migration logic (label heuristic + category fallback)

**Files:**
- Modify: `src-tauri/src/storage.rs`
- Test: `src-tauri/src/storage.rs` (tests module)

- [ ] **Step 1: Write the failing tests**

```rust
fn legacy_account(label: &str, category: &str) -> Account {
    Account {
        id: "x".into(), label: label.into(), initial_balance: 0.0, target: 0.0,
        color: "#fff".into(), target_history: HashMap::new(), total_deposits: None,
        envelope_type: EnvelopeType::Other, opening_date: None, needs_typing: false,
        legacy_category: Some(category.into()),
    }
}

#[test]
fn test_migration_label_heuristic() {
    // (label, expected) — case- and accent-insensitive, pea_pme before pea
    let cases = [
        ("Livret A", EnvelopeType::LivretA),
        ("LIVRET A Eva", EnvelopeType::LivretA),
        ("LDDS", EnvelopeType::Ldds),
        ("Livret DD Solidaire", EnvelopeType::Ldds),
        ("LEP", EnvelopeType::Lep),
        ("PEA-PME Bourso", EnvelopeType::PeaPme),
        ("PEA", EnvelopeType::Pea),
        ("Mon pér", EnvelopeType::Per),
        ("PEE Picta", EnvelopeType::Pee),
    ];
    for (label, expected) in cases {
        let mut data = AppData::default_data();
        data.accounts = vec![legacy_account(label, "safe")];
        assert!(migrate_envelope_types(&mut data));
        assert_eq!(data.accounts[0].envelope_type, expected, "label: {label}");
        assert!(!data.accounts[0].needs_typing, "label: {label}");
        assert!(data.accounts[0].legacy_category.is_none());
    }
}

#[test]
fn test_migration_category_fallback() {
    let mut data = AppData::default_data();
    data.accounts = vec![
        legacy_account("Retraite douce", "retirement"),
        legacy_account("Compte mystère", "safe"),
        legacy_account("Trading fou", "market"),
    ];
    assert!(migrate_envelope_types(&mut data));
    assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Per);
    assert!(!data.accounts[0].needs_typing);
    // safe/market: never guess — Other + needs_typing
    for acc in &data.accounts[1..] {
        assert_eq!(acc.envelope_type, EnvelopeType::Other);
        assert!(acc.needs_typing);
    }
}

#[test]
fn test_migration_idempotent() {
    let mut data = AppData::default_data();
    data.accounts = vec![legacy_account("Livret A", "safe")];
    assert!(migrate_envelope_types(&mut data));   // first run migrates
    assert!(!migrate_envelope_types(&mut data));  // second run is a no-op
}

#[test]
fn test_migration_skips_already_typed() {
    // No legacy_category anywhere → nothing to do
    let mut data = AppData::default_data();
    assert!(!migrate_envelope_types(&mut data));
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src-tauri && cargo test migration`
Expected: FAIL — `migrate_envelope_types` not found.

- [ ] **Step 3: Implement**

In `storage.rs`, after the `Account` impl area:

```rust
/// Lowercase + strip the accents that appear in French account labels.
fn normalize_label(label: &str) -> String {
    label
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'à' | 'â' => 'a',
            'î' | 'ï' => 'i',
            'ô' => 'o',
            'û' | 'ù' | 'ü' => 'u',
            _ => c,
        })
        .collect()
}

/// Label heuristic for the category→envelope migration.
/// Longest/most specific patterns first (pea-pme before pea).
fn envelope_type_from_label(label: &str) -> Option<EnvelopeType> {
    let n = normalize_label(label);
    if n.contains("livret a") { return Some(EnvelopeType::LivretA); }
    if n.contains("ldds") || n.contains("livret dd") { return Some(EnvelopeType::Ldds); }
    if n.contains("lep") { return Some(EnvelopeType::Lep); }
    if n.contains("pea-pme") || n.contains("pea pme") { return Some(EnvelopeType::PeaPme); }
    if n.contains("pea") { return Some(EnvelopeType::Pea); }
    if n.contains("per") { return Some(EnvelopeType::Per); }
    if n.contains("pee") { return Some(EnvelopeType::Pee); }
    None
}

/// One-shot migration from the legacy `category` field to `envelope_type`.
/// Returns true when at least one account was migrated (caller must persist).
pub fn migrate_envelope_types(data: &mut AppData) -> bool {
    let mut changed = false;
    for acc in &mut data.accounts {
        let Some(category) = acc.legacy_category.take() else { continue };
        changed = true;
        match envelope_type_from_label(&acc.label) {
            Some(t) => acc.envelope_type = t,
            None if category == "retirement" => acc.envelope_type = EnvelopeType::Per,
            None => {
                // safe/market (or missing → serde default "safe"): never guess
                // between Livret A and LDDS — flag for the user instead.
                acc.envelope_type = EnvelopeType::Other;
                acc.needs_typing = true;
            }
        }
    }
    changed
}
```

Note: `Pee` must be tested before… no — `per`/`pee` don't overlap. But `pea` is a
prefix of nothing here since `pea-pme`/`pea pme` are checked first. Keep this order.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd src-tauri && cargo test migration`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/storage.rs
git commit -m "feat: category->envelope_type migration logic"
```

---

### Task 3: Wire migration into `load_data` with mandatory backup

**Files:**
- Modify: `src-tauri/src/storage.rs:337-348` (`load_data`)
- Test: `src-tauri/src/storage.rs` (tests module)

- [ ] **Step 1: Write the failing test**

The fs-level path is exercised through a temp `SCRAT_DATA_DIR`. Env vars are
process-global and cargo runs tests in parallel threads, so this is the ONE
test allowed to set it (keep it that way):

```rust
#[test]
fn test_load_data_migrates_with_backup() {
    let dir = std::env::temp_dir().join(format!("scrat-mig-{}", Uuid::new_v4()));
    std::fs::create_dir_all(dir.join("regis")).unwrap();
    std::env::set_var("SCRAT_DATA_DIR", &dir);

    let old_json = r#"{
        "accounts": [
            {"id":"a1","label":"Livret A","initial_balance":100.0,"target":200.0,"color":"#fff","category":"safe"},
            {"id":"a2","label":"Compte mystère","initial_balance":50.0,"target":100.0,"color":"#fff","category":"safe"}
        ],
        "entries": [],
        "objective_deadline": "2026-12-31"
    }"#;
    let data_path = dir.join("regis").join("data.json");
    std::fs::write(&data_path, old_json).unwrap();

    let data = load_data("regis").unwrap();
    assert_eq!(data.accounts[0].envelope_type, EnvelopeType::LivretA);
    assert!(data.accounts[1].needs_typing);

    // Backup of the pre-migration file exists and still holds the old schema
    let bak = data_path.with_extension("pre-envelope.bak");
    assert!(bak.exists());
    assert!(std::fs::read_to_string(&bak).unwrap().contains("\"category\""));

    // data.json was rewritten without the legacy field
    assert!(!std::fs::read_to_string(&data_path).unwrap().contains("\"category\""));

    // Reload: idempotent, backup untouched
    let again = load_data("regis").unwrap();
    assert_eq!(again.accounts[0].envelope_type, EnvelopeType::LivretA);

    std::env::remove_var("SCRAT_DATA_DIR");
    std::fs::remove_dir_all(&dir).ok();
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd src-tauri && cargo test test_load_data_migrates_with_backup`
Expected: FAIL — backup file does not exist (migration not wired).

- [ ] **Step 3: Implement in `load_data`**

Replace the `if path.exists()` branch body:

```rust
pub fn load_data(profile: &str) -> Result<AppData, StorageError> {
    migrate_to_profiles_if_needed();
    let path = data_file_path(profile);
    if path.exists() {
        let content = fs::read_to_string(&path)?;
        let mut data: AppData = serde_json::from_str(&content)?;
        if migrate_envelope_types(&mut data) {
            // Never persist a migration without a successful backup of the
            // pre-migration file (one-shot: an existing .bak is not refreshed).
            let bak = path.with_extension("pre-envelope.bak");
            let backup_ok = bak.exists() || fs::copy(&path, &bak).is_ok();
            if backup_ok {
                save_data(profile, &data)?;
            } else {
                eprintln!("[scrat] envelope migration: backup failed for {path:?}, migration not persisted");
            }
        }
        Ok(data)
    } else {
        let data = AppData::default_data();
        save_data(profile, &data)?;
        Ok(data)
    }
}
```

- [ ] **Step 4: Run the full Rust suite**

Run: `cd src-tauri && cargo test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/storage.rs
git commit -m "feat: run envelope migration on load with mandatory backup"
```

---

### Task 4: Year-versioned envelope rules (embedded JSON)

**Files:**
- Create: `src-tauri/src/envelope_rules_2026.json`
- Create: `src-tauri/src/envelopes.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod envelopes;` next to `pub mod net_worth;`)

- [ ] **Step 1: Create the rules file** `src-tauri/src/envelope_rules_2026.json`

```json
{
  "year": 2026,
  "envelopes": {
    "livret_a": { "label": "Livret A", "plafond": 22950,  "basis": "balance"  },
    "ldds":     { "label": "LDDS",     "plafond": 12000,  "basis": "balance"  },
    "lep":      { "label": "LEP",      "plafond": 10000,  "basis": "balance"  },
    "pea":      { "label": "PEA",      "plafond": 150000, "basis": "deposits" },
    "pea_pme":  { "label": "PEA-PME",  "plafond": 225000, "basis": "deposits" },
    "per":      { "label": "PER",      "plafond": null,   "basis": null       },
    "pee":      { "label": "PEE",      "plafond": null,   "basis": null       },
    "other":    { "label": "Autre",    "plafond": null,   "basis": null       }
  }
}
```

- [ ] **Step 2: Write the failing build-validation test** (in new `envelopes.rs`)

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::EnvelopeType;

    #[test]
    fn test_rules_parse_and_cover_all_types() {
        let all = [
            EnvelopeType::LivretA, EnvelopeType::Ldds, EnvelopeType::Lep,
            EnvelopeType::Pea, EnvelopeType::PeaPme, EnvelopeType::Per,
            EnvelopeType::Pee, EnvelopeType::Other,
        ];
        for t in all {
            let rule = rule_for(t);
            assert!(!rule.label.is_empty(), "{t:?} missing from rules file");
            // basis must be present iff plafond is present
            assert_eq!(rule.plafond.is_some(), rule.basis.is_some(), "{t:?}");
        }
        assert_eq!(rule_for(EnvelopeType::LivretA).plafond, Some(22950.0));
        assert_eq!(rule_for(EnvelopeType::Pea).basis, Some(Basis::Deposits));
    }
}
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd src-tauri && cargo test rules`
Expected: FAIL — module/function not found (add `pub mod envelopes;` to `lib.rs` first if the file itself doesn't compile).

- [ ] **Step 4: Implement the loader** (top of `envelopes.rs`)

```rust
use crate::storage::{AppData, EnvelopeType};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Plafonds réglementaires — update yearly by adding a new file
/// and switching this include (a data diff, not a code change).
const RULES_JSON: &str = include_str!("envelope_rules_2026.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Basis {
    Balance,
    Deposits,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EnvelopeRule {
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
}

#[derive(Debug, Deserialize)]
struct RulesFile {
    #[allow(dead_code)]
    year: u16,
    envelopes: HashMap<EnvelopeType, EnvelopeRule>,
}

fn rules() -> &'static HashMap<EnvelopeType, EnvelopeRule> {
    static RULES: OnceLock<HashMap<EnvelopeType, EnvelopeRule>> = OnceLock::new();
    RULES.get_or_init(|| {
        let parsed: RulesFile =
            serde_json::from_str(RULES_JSON).expect("invalid embedded envelope rules");
        parsed.envelopes
    })
}

pub fn rule_for(t: EnvelopeType) -> &'static EnvelopeRule {
    rules().get(&t).expect("envelope type missing from rules file")
}
```

Note: `EnvelopeType` as a HashMap key works because the enum derives
`Eq + Hash` and deserializes from the snake_case strings used as JSON keys.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd src-tauri && cargo test rules`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/envelopes.rs src-tauri/src/envelope_rules_2026.json src-tauri/src/lib.rs
git commit -m "feat: embedded year-versioned envelope rules"
```

---

### Task 5: `EnvelopeSummary` computation

**Files:**
- Modify: `src-tauri/src/envelopes.rs`

- [ ] **Step 1: Write the failing tests** (extend `envelopes.rs` tests; reuse the
`base_data()` fixture pattern from `net_worth.rs`, adding the new Account fields)

```rust
use crate::storage::{Account, Entry};
use chrono::NaiveDate;

fn account(envelope: EnvelopeType, initial: f64) -> Account {
    Account {
        id: "a1".into(), label: "Test".into(), initial_balance: initial,
        target: 0.0, color: "#fff".into(), target_history: HashMap::new(),
        total_deposits: None, envelope_type: envelope, opening_date: None,
        needs_typing: false, legacy_category: None,
    }
}

fn data_with(acc: Account, entries: Vec<Entry>) -> AppData {
    let mut data = AppData::default_data();
    data.accounts = vec![acc];
    data.entries = entries;
    data
}

fn entry(date: (i32, u32, u32), contribution: f64, balance: f64) -> Entry {
    Entry {
        id: format!("e-{}-{}", date.1, date.2), account_id: "a1".into(),
        date: NaiveDate::from_ymd_opt(date.0, date.1, date.2).unwrap(),
        contribution, balance,
    }
}

#[test]
fn test_balance_basis_uses_latest_entry() {
    let data = data_with(account(EnvelopeType::LivretA, 1000.0), vec![
        entry((2026, 1, 10), 500.0, 1500.0),
        entry((2026, 3, 10), 500.0, 20000.0),
    ]);
    let s = &compute_envelope_summaries(&data)[0];
    assert_eq!(s.basis_amount, 20000.0);
    assert_eq!(s.remaining, 2950.0); // 22950 - 20000
    assert!(!s.near_limit); // 87.1%
}

#[test]
fn test_balance_basis_empty_account_uses_initial() {
    let data = data_with(account(EnvelopeType::LivretA, 22950.0), vec![]);
    let s = &compute_envelope_summaries(&data)[0];
    assert_eq!(s.basis_amount, 22950.0);
    assert_eq!(s.pct, 100.0);
    assert!(s.near_limit);
}

#[test]
fn test_deposits_basis_ignores_withdrawals() {
    let data = data_with(account(EnvelopeType::Pea, 10000.0), vec![
        entry((2026, 1, 10), 5000.0, 15000.0),
        entry((2026, 2, 10), -3000.0, 12500.0), // retrait: ne réduit pas les versements
    ]);
    let s = &compute_envelope_summaries(&data)[0];
    assert_eq!(s.basis_amount, 15000.0); // 10000 initial + 5000 versé
    assert_eq!(s.remaining, 135000.0);
}

#[test]
fn test_balance_over_plafond_clamps() {
    // Intérêts capitalisés au-delà du plafond : légal, pas une erreur
    let data = data_with(account(EnvelopeType::LivretA, 23400.0), vec![]);
    let s = &compute_envelope_summaries(&data)[0];
    assert_eq!(s.pct, 100.0);
    assert_eq!(s.remaining, 0.0);
}

#[test]
fn test_no_plafond_envelope_has_no_gauge() {
    let data = data_with(account(EnvelopeType::Per, 5000.0), vec![]);
    let s = &compute_envelope_summaries(&data)[0];
    assert!(s.plafond.is_none());
    assert!(s.basis.is_none());
    assert_eq!(s.pct, 0.0);
    assert!(!s.near_limit);
}

#[test]
fn test_near_limit_threshold() {
    // 22950 * 0.90 = 20655
    for (balance, expected) in [(20654.0, false), (20655.0, true), (22000.0, true)] {
        let data = data_with(account(EnvelopeType::LivretA, balance), vec![]);
        let s = &compute_envelope_summaries(&data)[0];
        assert_eq!(s.near_limit, expected, "balance: {balance}");
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd src-tauri && cargo test envelopes`
Expected: FAIL — `compute_envelope_summaries` not found.

- [ ] **Step 3: Implement** (in `envelopes.rs`, after the rules loader)

```rust
pub const NEAR_LIMIT_PCT: f64 = 90.0;

#[derive(Debug, Clone, Serialize)]
pub struct EnvelopeSummary {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
    pub basis_amount: f64,
    pub remaining: f64,
    pub pct: f64,
    pub near_limit: bool,
}

pub fn compute_envelope_summaries(data: &AppData) -> Vec<EnvelopeSummary> {
    data.accounts
        .iter()
        .map(|account| {
            let rule = rule_for(account.envelope_type);
            let (basis_amount, remaining, pct, near_limit) = match (rule.plafond, rule.basis) {
                (Some(plafond), Some(basis)) => {
                    let amount = match basis {
                        Basis::Balance => {
                            let mut entries: Vec<_> = data
                                .entries
                                .iter()
                                .filter(|e| e.account_id == account.id)
                                .collect();
                            entries.sort_by_key(|e| e.date);
                            entries.last().map(|e| e.balance).unwrap_or(account.initial_balance)
                        }
                        Basis::Deposits => {
                            // Versements cumulés : les retraits ne les réduisent pas (règle PEA)
                            account.initial_balance
                                + data
                                    .entries
                                    .iter()
                                    .filter(|e| e.account_id == account.id && e.contribution > 0.0)
                                    .map(|e| e.contribution)
                                    .sum::<f64>()
                        }
                    };
                    let raw_pct = (amount / plafond) * 100.0;
                    let pct = raw_pct.clamp(0.0, 100.0);
                    (amount, (plafond - amount).max(0.0), pct, raw_pct >= NEAR_LIMIT_PCT)
                }
                _ => (0.0, 0.0, 0.0, false),
            };
            EnvelopeSummary {
                account_id: account.id.clone(),
                envelope_type: account.envelope_type,
                label: rule.label.clone(),
                plafond: rule.plafond,
                basis: rule.basis,
                basis_amount,
                remaining,
                pct,
                near_limit,
            }
        })
        .collect()
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd src-tauri && cargo test envelopes`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/envelopes.rs
git commit -m "feat: compute envelope summaries (plafond gauges)"
```

---

### Task 6: Tauri commands + `DashboardData` field

**Files:**
- Modify: `src-tauri/src/storage.rs` (new `set_account_envelope`)
- Modify: `src-tauri/src/commands/accounts.rs`
- Modify: `src-tauri/src/commands/mod.rs` (DashboardData ~line 27, get_all_data)
- Modify: `src-tauri/src/lib.rs:84-94` (handler registration)
- Modify: `src-tauri/src/web_server.rs` (its DashboardData construction — compiler will flag it)

- [ ] **Step 1: Write the failing test** (storage.rs tests)

```rust
#[test]
fn test_set_account_envelope_in_memory() {
    let mut data = AppData::default_data();
    data.accounts[0].needs_typing = true;
    set_account_envelope_in_memory(
        &mut data, "livret-a", EnvelopeType::Ldds,
        Some(NaiveDate::from_ymd_opt(2020, 6, 1).unwrap()),
    );
    assert_eq!(data.accounts[0].envelope_type, EnvelopeType::Ldds);
    assert_eq!(data.accounts[0].opening_date, NaiveDate::from_ymd_opt(2020, 6, 1));
    assert!(!data.accounts[0].needs_typing); // confirming any type clears the flag
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd src-tauri && cargo test set_account_envelope`
Expected: FAIL — function not found.

- [ ] **Step 3: Implement storage functions** (storage.rs, next to `set_account_target`)

```rust
pub fn set_account_envelope_in_memory(
    data: &mut AppData,
    account_id: &str,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
) -> bool {
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.envelope_type = envelope_type;
        account.opening_date = opening_date;
        account.needs_typing = false;
        true
    } else {
        false
    }
}

pub fn set_account_envelope(
    profile: &str,
    account_id: &str,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    let updated = set_account_envelope_in_memory(&mut data, account_id, envelope_type, opening_date);
    if updated {
        save_data(profile, &data)?;
    }
    Ok(updated)
}
```

- [ ] **Step 4: Add the Tauri commands** (commands/accounts.rs, following the
`set_account_target` pattern at line 72 — same `State`, `se()` error mapping):

```rust
use crate::envelopes::{compute_envelope_summaries, EnvelopeSummary};
use crate::storage::EnvelopeType;

#[tauri::command]
pub fn get_envelope_summaries(state: State<'_, AppState>) -> Result<Vec<EnvelopeSummary>, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_envelope_summaries(&data))
}

#[tauri::command]
pub fn set_account_envelope(
    state: State<'_, AppState>,
    account_id: String,
    envelope_type: EnvelopeType,
    opening_date: Option<String>,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::set_account_envelope(&profile, &account_id, envelope_type, date).map_err(se)
}
```

- [ ] **Step 5: Add `envelope_summaries` to `DashboardData`**

In `commands/mod.rs`, add to the struct:

```rust
pub envelope_summaries: Vec<crate::envelopes::EnvelopeSummary>,
```

Run `cargo build`; the compiler flags every `DashboardData { ... }` literal
(`commands/mod.rs::get_all_data` and the `web_server.rs` handler). In each,
add:

```rust
envelope_summaries: crate::envelopes::compute_envelope_summaries(&data),
```

- [ ] **Step 6: Register the commands** (lib.rs, in the `// accounts` block of
`generate_handler!`):

```rust
commands::accounts::get_envelope_summaries,
commands::accounts::set_account_envelope,
```

- [ ] **Step 7: Run the full Rust suite**

Run: `cd src-tauri && cargo test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src
git commit -m "feat: envelope commands + summaries in DashboardData"
```

---

### Task 7: iOS static dashboard parity (text-only plafond)

**Files:**
- Modify: `src-tauri/src/dashboard.rs`

- [ ] **Step 1: Locate the per-account render block**

Run: `grep -n "account" src-tauri/src/dashboard.rs | head -30` and find where each
account's balance line is emitted (near the `category` usage migrated in Task 1,
line ~701).

- [ ] **Step 2: Add the plafond text line**

Compute summaries once at the top of the HTML generation function:

```rust
let envelope_summaries = crate::envelopes::compute_envelope_summaries(data);
```

In the per-account block, after the balance line:

```rust
if let Some(summary) = envelope_summaries.iter().find(|s| s.account_id == account.id) {
    if summary.plafond.is_some() {
        html.push_str(&format!(
            "<div class=\"envelope-plafond\">{} · plafond : reste {:.0} €</div>",
            summary.label, summary.remaining
        ));
    }
}
```

(Adapt `html.push_str` to the building pattern actually used in the function —
`format!` accumulation or `write!`. Keep the text format: `"<label> · plafond : reste <X> €"`.)

- [ ] **Step 3: Build and eyeball the output**

Run: `cd src-tauri && cargo build && cargo test`
Expected: builds, all tests PASS. (Visual check happens in Task 11.)

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/dashboard.rs
git commit -m "feat: plafond text on iOS static dashboard"
```

---

### Task 8: TypeScript types + adapters

**Files:**
- Modify: `src/types.ts` (Account ~line 7, DashboardData if defined there)
- Modify: `src/utils.ts` (categoryOf helper)
- Modify: `src/components/TotalCard.tsx:178`
- Test: `src/__tests__/` or alongside (follow existing location for utils tests)

- [ ] **Step 1: Write the failing test** (e.g. `src/__tests__/envelope.test.ts`)

```ts
import { describe, it, expect } from "vitest";
import { categoryOf, ENVELOPE_LABELS } from "../utils";

describe("envelope helpers", () => {
  it("derives the legacy category from the envelope type", () => {
    expect(categoryOf("livret_a")).toBe("safe");
    expect(categoryOf("ldds")).toBe("safe");
    expect(categoryOf("lep")).toBe("safe");
    expect(categoryOf("pea")).toBe("market");
    expect(categoryOf("pea_pme")).toBe("market");
    expect(categoryOf("per")).toBe("retirement");
    expect(categoryOf("pee")).toBe("retirement");
    expect(categoryOf("other")).toBe("safe");
  });

  it("has a label for every envelope type", () => {
    expect(ENVELOPE_LABELS.livret_a).toBe("Livret A");
    expect(Object.keys(ENVELOPE_LABELS)).toHaveLength(8);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- envelope`
Expected: FAIL — `categoryOf` not exported.

- [ ] **Step 3: Implement types** (`src/types.ts`)

Replace `category?: string;` on `Account` with:

```ts
export type EnvelopeType =
  | "livret_a" | "ldds" | "lep" | "pea" | "pea_pme" | "per" | "pee" | "other";

export interface EnvelopeSummary {
  account_id: string;
  envelope_type: EnvelopeType;
  label: string;
  plafond: number | null;
  basis: "balance" | "deposits" | null;
  basis_amount: number;
  remaining: number;
  pct: number;
  near_limit: boolean;
}
```

And on `Account`:

```ts
  envelope_type: EnvelopeType;
  opening_date?: string | null;
  needs_typing?: boolean;
```

Add `envelope_summaries: EnvelopeSummary[];` to the `DashboardData` interface
(it lives in `types.ts` — confirm with `grep -n "DashboardData" src/types.ts`).

- [ ] **Step 4: Implement helpers** (`src/utils.ts`)

```ts
import type { EnvelopeType } from "./types";

export const ENVELOPE_LABELS: Record<EnvelopeType, string> = {
  livret_a: "Livret A",
  ldds: "LDDS",
  lep: "LEP",
  pea: "PEA",
  pea_pme: "PEA-PME",
  per: "PER",
  pee: "PEE",
  other: "Autre",
};

export function categoryOf(t: EnvelopeType): "safe" | "market" | "retirement" {
  switch (t) {
    case "pea":
    case "pea_pme":
      return "market";
    case "per":
    case "pee":
      return "retirement";
    default:
      return "safe";
  }
}
```

- [ ] **Step 5: Fix `TotalCard.tsx:178`**

Replace `const cat = a.category || "safe";` with:

```ts
const cat = categoryOf(a.envelope_type);
```

(import `categoryOf` from `../utils`). Then run `pnpm exec tsc --noEmit` and fix
any other `category` reference the compiler finds.

- [ ] **Step 6: Run the TS suite**

Run: `pnpm test`
Expected: PASS (existing AccountCard tests still green — their fixture casts via
`as unknown as Account`, so the removed field doesn't break them; add
`envelope_type: "other"` to fixtures the compiler complains about).

- [ ] **Step 7: Commit**

```bash
git add src/types.ts src/utils.ts src/components/TotalCard.tsx src/__tests__/envelope.test.ts
git commit -m "feat: envelope types and helpers in frontend"
```

---

### Task 9: AccountCard — badge, plafond gauge, amber pill

**Files:**
- Modify: `src/components/AccountCard.tsx` (header ~line 73, after `.account-bar` ~line 121)
- Modify: `src/components/AccountCard.css`
- Test: `src/components/__tests__/AccountCard.test.tsx`

- [ ] **Step 1: Write the failing tests** (extend the existing test file, reusing
its `account`/`projection` fixture style)

```tsx
const livretSummary = {
  account_id: "a1",
  envelope_type: "livret_a",
  label: "Livret A",
  plafond: 22950,
  basis: "balance",
  basis_amount: 20655,
  remaining: 2295,
  pct: 90,
  near_limit: true,
} as unknown as EnvelopeSummary;

it("renders the envelope badge and plafond gauge", () => {
  render(
    <MemoryRouter>
      <AccountCard account={account} projection={projection} snapshots={[]}
        portfolio={null} currency="EUR" onTargetChanged={() => {}}
        portfolioSnapshots={{}} positions={[]} envelopeSummary={livretSummary} />
    </MemoryRouter>
  );
  expect(screen.getByText("Livret A")).toBeInTheDocument(); // badge
  expect(screen.getByText(/Plafond légal/)).toBeInTheDocument();
  expect(screen.getByText(/Reste/)).toBeInTheDocument();
});

it("shows the amber pill when near the plafond", () => {
  render(/* same as above */);
  expect(screen.getByText(/Plafond à 90%/)).toBeInTheDocument();
});

it("renders badge only for envelopes without plafond", () => {
  const perSummary = { ...livretSummary, envelope_type: "per", label: "PER",
    plafond: null, basis: null, pct: 0, near_limit: false } as unknown as EnvelopeSummary;
  render(/* with envelopeSummary={perSummary} */);
  expect(screen.getByText("PER")).toBeInTheDocument();
  expect(screen.queryByText(/Plafond légal/)).not.toBeInTheDocument();
});

it("renders no envelope UI when type is other", () => {
  const otherSummary = { ...livretSummary, envelope_type: "other", label: "Autre",
    plafond: null, basis: null, near_limit: false } as unknown as EnvelopeSummary;
  render(/* with envelopeSummary={otherSummary} */);
  expect(screen.queryByText("Autre")).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test -- AccountCard`
Expected: FAIL — `envelopeSummary` prop not accepted / texts not found.

- [ ] **Step 3: Implement the component changes**

Add to `Props`: `envelopeSummary?: EnvelopeSummary;` (import the type). In the
header (after `account-name`, before `account-pct`):

```tsx
{envelopeSummary && envelopeSummary.envelope_type !== "other" && (
  <span className="account-envelope-badge">{envelopeSummary.label}</span>
)}
{envelopeSummary?.near_limit && (
  <span className="account-envelope-warn">Plafond à {envelopeSummary.pct.toFixed(0)}%</span>
)}
```

After the existing `.account-bar` div (the target gauge — untouched, it stays
the hero):

```tsx
{envelopeSummary?.plafond != null && (
  <div className="account-plafond">
    <div className="account-plafond-label">
      Plafond légal — {money(envelopeSummary.plafond, currency)}
    </div>
    <div className="account-plafond-bar">
      <div className="account-plafond-fill" style={{ width: `${envelopeSummary.pct}%` }} />
    </div>
    <div className="account-plafond-rest">
      Reste {money(envelopeSummary.remaining, currency)}
    </div>
  </div>
)}
```

- [ ] **Step 4: Add the CSS** (`AccountCard.css`, theme variables only — validated
mockup: thin cyan 3px bar, violet badge pill, amber warn pill)

```css
.account-envelope-badge {
  font-size: 9px;
  letter-spacing: 1px;
  text-transform: uppercase;
  color: var(--violet);
  border: 1px solid var(--violet-soft-border);
  background: var(--violet-soft-bg);
  border-radius: 4px;
  padding: 2px 6px;
  flex-shrink: 0;
}

.account-envelope-warn {
  font-size: 9px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  color: var(--amber);
  border: 1px solid var(--amber);
  border-radius: 4px;
  padding: 2px 6px;
  flex-shrink: 0;
}

.account-plafond-label,
.account-plafond-rest {
  font-size: 9px;
  letter-spacing: 1px;
  text-transform: uppercase;
  color: var(--text-tertiary);
  margin-top: 6px;
}

.account-plafond-bar {
  height: 3px;
  background: var(--border);
  border-radius: 2px;
  margin-top: 4px;
  overflow: hidden;
}

.account-plafond-fill {
  height: 100%;
  background: var(--cyan);
  opacity: 0.7;
  border-radius: 2px;
}
```

- [ ] **Step 5: Wire the prop from the pages**

`grep -rn "<AccountCard" src/pages src/` — for each call site (DashboardPage,
ComptesPage, WebApp…), pass
`envelopeSummary={data.envelope_summaries.find((s) => s.account_id === account.id)}`
where `data` is the loaded `DashboardData` (pages already hold it via
`get_all_data` / `getAllData`). If a page loads accounts without DashboardData,
fetch summaries with `invoke("get_envelope_summaries")` alongside its existing
invokes.

- [ ] **Step 6: Run the TS suite**

Run: `pnpm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/AccountCard.tsx src/components/AccountCard.css src/components/__tests__/AccountCard.test.tsx src/pages
git commit -m "feat: envelope badge and plafond gauge on account card"
```

---

### Task 10: Envelope edit modal + "comptes à typer" banner

**Files:**
- Create: `src/components/EnvelopeEditModal.tsx`
- Create: `src/components/EnvelopeEditModal.css`
- Create: `src/components/EnvelopeTypingBanner.tsx`
- Create: `src/components/EnvelopeTypingBanner.css`
- Modify: `src/pages/DashboardPage.tsx` (mount the banner)
- Test: `src/components/__tests__/EnvelopeEditModal.test.tsx`

There is no existing account-edit form in Scrat (accounts come from
`default_data()`; only the target is editable inline) — this modal is the V1
affordance for typing an account. Follow the modal pattern of
`EntryFormModal.tsx` (same overlay/dialog structure and CSS conventions).

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EnvelopeEditModal } from "../EnvelopeEditModal";

const account = {
  id: "a1", label: "Compte mystère", envelope_type: "other", needs_typing: true,
} as unknown as Account;

describe("EnvelopeEditModal", () => {
  it("shows the 8 envelope options", () => {
    render(<EnvelopeEditModal account={account} onClose={() => {}} onSaved={() => {}} />);
    const select = screen.getByLabelText(/Type d'enveloppe/);
    expect(select.querySelectorAll("option")).toHaveLength(8);
  });

  it("shows the opening date field only for dated envelopes", () => {
    render(<EnvelopeEditModal account={account} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByLabelText(/Date d'ouverture/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Type d'enveloppe/), { target: { value: "pea" } });
    expect(screen.getByLabelText(/Date d'ouverture/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test -- EnvelopeEditModal`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the modal**

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import "./EnvelopeEditModal.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee"];

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
}

export function EnvelopeEditModal({ account, onClose, onSaved }: Props) {
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");

  const dated = DATED_TYPES.includes(envelopeType);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog envelope-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Enveloppe — {account.label}</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await invoke("set_account_envelope", {
              accountId: account.id,
              envelopeType,
              openingDate: dated && openingDate ? openingDate : null,
            });
            onSaved();
            onClose();
          }}
        >
          <label>
            Type d'enveloppe
            <select value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
              {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((t) => (
                <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>
              ))}
            </select>
          </label>
          {dated && (
            <label>
              Date d'ouverture (optionnelle)
              <input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
            </label>
          )}
          <div className="envelope-modal-actions">
            <button type="submit" className="inline-edit-ok">Enregistrer</button>
            <button type="button" className="inline-edit-cancel" onClick={onClose}>Annuler</button>
          </div>
        </form>
      </div>
    </div>
  );
}
```

(Match the actual overlay class names used by `EntryFormModal.tsx` — read it
first and reuse its CSS classes rather than inventing new ones; only add
`.envelope-modal` specifics in the new CSS file.)

- [ ] **Step 4: Implement the banner** (pattern: `CollapsedAccountsBanner.tsx`)

```tsx
import { useState } from "react";
import type { Account } from "../types";
import { EnvelopeEditModal } from "./EnvelopeEditModal";
import "./EnvelopeTypingBanner.css";

interface Props {
  accounts: Account[];
  onChanged: () => void;
}

export function EnvelopeTypingBanner({ accounts, onChanged }: Props) {
  const [editing, setEditing] = useState<Account | null>(null);
  const untyped = accounts.filter((a) => a.needs_typing);
  if (untyped.length === 0) return null;

  return (
    <div className="envelope-banner">
      <span>
        {untyped.length} compte{untyped.length > 1 ? "s" : ""} à typer (enveloppe fiscale)
      </span>
      {untyped.map((a) => (
        <button key={a.id} className="envelope-banner-btn" onClick={() => setEditing(a)}>
          {a.label}
        </button>
      ))}
      {editing && (
        <EnvelopeEditModal account={editing} onClose={() => setEditing(null)} onSaved={onChanged} />
      )}
    </div>
  );
}
```

- [ ] **Step 5: Mount the banner in `DashboardPage.tsx`** (above the account
cards grid) and add an "✎ enveloppe" affordance opening the modal from
`ComptesDetailPage.tsx` (small button next to the existing target edit).

- [ ] **Step 6: Run the TS suite + typecheck**

Run: `pnpm test && pnpm exec tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 7: Commit**

```bash
git add src/components src/pages
git commit -m "feat: envelope edit modal and typing banner"
```

---

### Task 11: Manual migration check on real data + final verification

- [ ] **Step 1: Dry-run the migration on copies of the real files**

```bash
TMP=$(mktemp -d)
cp -r "$HOME/Library/Mobile Documents/com~apple~CloudDocs/scrat/." "$TMP/"
SCRAT_DATA_DIR="$TMP" cargo run --manifest-path src-tauri/Cargo.toml &
```

Open the app: check that (1) every account got a sensible type or appears in
the banner, (2) `$TMP/regis/data.pre-envelope.bak` and `$TMP/eva/data.pre-envelope.bak`
exist, (3) plafond gauges show plausible numbers, (4) typing a flagged account
via the banner clears it. Then kill the app. **Never point this step at the
real data dir.**

- [ ] **Step 2: Full suites one last time**

```bash
cd src-tauri && cargo test && cd .. && pnpm test && pnpm exec tsc --noEmit
```

Expected: all PASS.

- [ ] **Step 3: Verify the iOS dashboard output**

In the dry-run dir, open `$TMP/regis/dashboard.html` (regenerated by the app)
and check the `"<label> · plafond : reste <X> €"` line appears under capped
accounts.

- [ ] **Step 4: Final commit if anything was adjusted**

```bash
git add -A && git commit -m "chore: envelope typing V1 polish after manual verification"
```

---

## Self-review notes

- Spec coverage: enum+fields (T1), migration heuristic/fallback/flag (T2),
  backup+idempotence (T3), rules JSON (T4), summaries+edge cases (T5),
  commands+DashboardData (T6), iOS parity (T7), TS types+category derivation
  (T8), card UI per validated mockup (T9), banner+modal incl. flag clearing via
  `set_account_envelope` (T10), manual real-data check (T11). Web-app parity
  comes free through `DashboardData.envelope_summaries` (T6) consumed by
  `getAllData` (T9 step 5).
- Out of scope, per spec: no web POST endpoint for typing (desktop-only
  affordance in V1), no PEA/PEA-PME coupling, no fiscal math.
