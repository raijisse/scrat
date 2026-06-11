# Fiscal V2c — Maturity Clocks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `assurance_vie` envelope and a fiscal-maturity clock (PEA/PEA-PME 5 years → IR exemption; AV 8 years → abattement) shown only on the account detail page.

**Architecture:** Extends the V1 envelope catalog + V2 fiscal stack. `EnvelopeType` gains `AssuranceVie`; the versioned `envelope_rules` gains `maturity_years` per type. A pure `envelopes.rs` function computes per-account `MaturityStatus` from `opening_date + maturity_years` against `today`; it rides in `DashboardData`. `ComptesDetailPage` renders a single maturity line (couple-aware for AV via the household), composed frontend-side from the structured status.

**Tech Stack:** Rust (Tauri 2, serde, chrono), React 19 + TypeScript, vitest + cargo test.

**Spec:** `docs/superpowers/specs/2026-06-11-fiscal-v2c-maturity-clocks-design.md`

**Conventions:** commits in English. Rust: `cd src-tauri && cargo test`. TS: `npx vitest run` + `node_modules/.bin/tsc --noEmit` from root (use the binaries directly; `pnpm`/`npm` may hit `ERR_PNPM_IGNORED_BUILDS`). Account fields: `opening_date: Option<NaiveDate>` (Rust) / `opening_date?: string | null` (TS).

---

### Task 1: `AssuranceVie` envelope + `maturity_years` rule

**Files:**
- Modify: `src-tauri/src/storage.rs` (EnvelopeType enum, `category()`, `envelope_type_from_label`, tests)
- Modify: `src-tauri/src/envelope_rules_2026.json`
- Modify: `src-tauri/src/envelopes.rs` (EnvelopeRule struct + tests)

- [ ] **Step 1: Add `maturity_years` to the rules file** `src-tauri/src/envelope_rules_2026.json` — add the new `assurance_vie` entry and `maturity_years` on pea/pea_pme/assurance_vie (leave others unchanged):

```json
{
  "year": 2026,
  "pass": 47100,
  "parts_per_child": [0.5, 0.5, 1.0],
  "envelopes": {
    "livret_a":      { "label": "Livret A", "plafond": 22950,  "basis": "balance"  },
    "ldds":          { "label": "LDDS",     "plafond": 12000,  "basis": "balance"  },
    "lep":           { "label": "LEP",      "plafond": 10000,  "basis": "balance"  },
    "pea":           { "label": "PEA",      "plafond": 150000, "basis": "deposits", "maturity_years": 5 },
    "pea_pme":       { "label": "PEA-PME",  "plafond": 225000, "basis": "deposits", "maturity_years": 5 },
    "assurance_vie": { "label": "Assurance-vie", "plafond": null, "basis": null, "maturity_years": 8 },
    "per":           { "label": "PER",      "plafond": null },
    "pee":           { "label": "PEE",      "plafond": null },
    "other":         { "label": "Autre",    "plafond": null }
  }
}
```

> Read the current `envelope_rules_2026.json` first to preserve its exact existing shape (it may already carry `pass`/`parts_per_child`/`brackets` from V2a/V2b at the top level — keep them; only the `envelopes` map is edited here). If `brackets`/`pass` live in `tax_brackets_2026.json` instead, leave those alone and edit only this file's `envelopes`.

- [ ] **Step 2: Write the failing tests.** In `storage.rs` tests:

```rust
#[test]
fn test_assurance_vie_snake_case() {
    assert_eq!(serde_json::to_string(&EnvelopeType::AssuranceVie).unwrap(), "\"assurance_vie\"");
    let t: EnvelopeType = serde_json::from_str("\"assurance_vie\"").unwrap();
    assert_eq!(t, EnvelopeType::AssuranceVie);
}

#[test]
fn test_assurance_vie_category_is_market() {
    assert_eq!(EnvelopeType::AssuranceVie.category(), "market");
}

#[test]
fn test_migration_label_assurance_vie() {
    assert_eq!(envelope_type_from_label("Mon Assurance Vie Linxea"), Some(EnvelopeType::AssuranceVie));
    assert_eq!(envelope_type_from_label("assurance-vie"), Some(EnvelopeType::AssuranceVie));
}
```

In `envelopes.rs` tests:

```rust
#[test]
fn test_maturity_years_in_rules() {
    assert_eq!(rule_for(EnvelopeType::Pea).maturity_years, Some(5));
    assert_eq!(rule_for(EnvelopeType::PeaPme).maturity_years, Some(5));
    assert_eq!(rule_for(EnvelopeType::AssuranceVie).maturity_years, Some(8));
    assert_eq!(rule_for(EnvelopeType::LivretA).maturity_years, None);
}
```

(Confirm `rule_for(EnvelopeType) -> &EnvelopeRule` exists in envelopes.rs — it does, used by V1. If the accessor is named differently, adapt.)

- [ ] **Step 3: Run to verify fail**

Run: `cd src-tauri && cargo test assurance maturity_years` — Expected: FAIL.

- [ ] **Step 4: Implement.** In `storage.rs`, add `AssuranceVie` to `EnvelopeType` (before `#[default] #[serde(other)] Other`):

```rust
    Pee,
    AssuranceVie,
    #[default]
    #[serde(other)]
    Other,
```

Add the `category()` arm:

```rust
            EnvelopeType::Pea | EnvelopeType::PeaPme | EnvelopeType::AssuranceVie => "market",
```

(Merge into the existing `Pea | PeaPme => "market"` arm so it reads `Pea | PeaPme | AssuranceVie => "market"`.)

In `envelope_type_from_label`, add the AV branch near the top (before the pea/per/pee checks; uses the existing `has_word` helper for the `"av"` token):

```rust
    if n.contains("assurance vie") || n.contains("assurance-vie") || has_word(&n, "av") {
        return Some(EnvelopeType::AssuranceVie);
    }
```

In `envelopes.rs`, add `maturity_years` to `EnvelopeRule`:

```rust
pub struct EnvelopeRule {
    pub label: String,
    pub plafond: Option<f64>,
    pub basis: Option<Basis>,
    #[serde(default)]
    pub maturity_years: Option<u32>,
}
```

Run `cargo build`; fix any `EnvelopeRule { ... }` literal the compiler flags (there may be none — the rules come from JSON). Fix any non-exhaustive `match EnvelopeType` the compiler flags from the new variant (e.g. in dashboard.rs or elsewhere) by adding an `AssuranceVie` arm consistent with its neighbours.

- [ ] **Step 5: Run to verify pass**

Run: `cd src-tauri && cargo test` — Expected: full PASS (new + existing). The V1 `test_rules_json_has_exactly_expected_keys`-style test (if present) may need the new `assurance_vie` key added to its expected set — update it if it fails.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/envelopes.rs src-tauri/src/envelope_rules_2026.json
git commit -m "feat: assurance_vie envelope + maturity_years rule"
```

---

### Task 2: `compute_maturities` (pure date math)

**Files:**
- Modify: `src-tauri/src/envelopes.rs` (struct + function + tests; add chrono import)

- [ ] **Step 1: Write the failing tests** (envelopes.rs tests; reuse the test module's account/data helpers — read them first, the module has helpers building `AppData`/`Account`):

```rust
use chrono::NaiveDate;

fn dated_account(id: &str, env: EnvelopeType, opened: Option<NaiveDate>) -> Account {
    Account {
        id: id.into(), label: "X".into(), initial_balance: 0.0, target: 0.0,
        color: "#fff".into(), target_history: std::collections::HashMap::new(),
        total_deposits: None, envelope_type: env, opening_date: opened,
        needs_typing: false, legacy_category: None,
        ceiling_mode: crate::storage::CeilingMode::Disabled, ceiling_amount: None,
    }
}

fn data_with_account(acc: Account) -> AppData {
    let mut d = AppData::default_data();
    d.accounts = vec![acc];
    d.entries = vec![];
    d
}

#[test]
fn test_maturity_matured_pea() {
    let data = data_with_account(dated_account("p", EnvelopeType::Pea,
        NaiveDate::from_ymd_opt(2018, 3, 1)));
    let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    let m = &compute_maturities(&data, today)[0];
    assert!(m.matured);
    assert_eq!(m.maturity_date.as_deref(), Some("2023-03-01"));
    assert_eq!(m.opening_year, Some(2018));
    assert_eq!(m.months_remaining, None);
    assert!(!m.needs_opening_date);
}

#[test]
fn test_maturity_pending_av() {
    let data = data_with_account(dated_account("a", EnvelopeType::AssuranceVie,
        NaiveDate::from_ymd_opt(2024, 1, 1)));
    let today = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
    let m = &compute_maturities(&data, today)[0];
    assert!(!m.matured);
    assert_eq!(m.maturity_date.as_deref(), Some("2032-01-01")); // 2024 + 8
    assert_eq!(m.months_remaining, Some(72)); // 6 years
    assert_eq!(m.maturity_years, 8);
}

#[test]
fn test_maturity_exact_on_date_is_matured() {
    let data = data_with_account(dated_account("p", EnvelopeType::Pea,
        NaiveDate::from_ymd_opt(2021, 6, 1)));
    let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(); // exactly +5y
    let m = &compute_maturities(&data, today)[0];
    assert!(m.matured);
}

#[test]
fn test_maturity_needs_opening_date() {
    let data = data_with_account(dated_account("p", EnvelopeType::Pea, None));
    let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    let m = &compute_maturities(&data, today)[0];
    assert!(m.needs_opening_date);
    assert!(!m.matured);
    assert!(m.maturity_date.is_none());
}

#[test]
fn test_maturity_absent_for_non_dated_envelope() {
    let data = data_with_account(dated_account("l", EnvelopeType::LivretA,
        NaiveDate::from_ymd_opt(2020, 1, 1)));
    let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    assert!(compute_maturities(&data, today).is_empty());
}
```

- [ ] **Step 2: Run to verify fail**

Run: `cd src-tauri && cargo test maturity` — Expected: FAIL (`compute_maturities`/`MaturityStatus` missing).

- [ ] **Step 3: Implement.** Add `use chrono::{Datelike, Months, NaiveDate};` to envelopes.rs top imports (merge with existing). Add:

```rust
#[derive(Debug, Clone, Serialize)]
pub struct MaturityStatus {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub maturity_years: u32,
    pub matured: bool,
    pub maturity_date: Option<String>,
    pub months_remaining: Option<i64>,
    pub opening_year: Option<i32>,
    pub needs_opening_date: bool,
}

/// Whole months from `from` up to `to` (>= 0), counting a partial final month
/// only once the day-of-month is reached.
fn months_between(from: NaiveDate, to: NaiveDate) -> i64 {
    let mut months = (to.year() - from.year()) as i64 * 12 + (to.month() as i64 - from.month() as i64);
    if to.day() < from.day() {
        months -= 1;
    }
    months.max(0)
}

/// One MaturityStatus per account whose envelope has a `maturity_years`.
/// `today` is passed in (testable; the command supplies Local::now()).
pub fn compute_maturities(data: &AppData, today: NaiveDate) -> Vec<MaturityStatus> {
    data.accounts.iter().filter_map(|account| {
        let years = rule_for(account.envelope_type).maturity_years?;
        Some(match account.opening_date {
            None => MaturityStatus {
                account_id: account.id.clone(),
                envelope_type: account.envelope_type,
                maturity_years: years,
                matured: false,
                maturity_date: None,
                months_remaining: None,
                opening_year: None,
                needs_opening_date: true,
            },
            Some(opened) => {
                let maturity = opened
                    .checked_add_months(Months::new(years * 12))
                    .unwrap_or(opened);
                let matured = today >= maturity;
                MaturityStatus {
                    account_id: account.id.clone(),
                    envelope_type: account.envelope_type,
                    maturity_years: years,
                    matured,
                    maturity_date: Some(maturity.format("%Y-%m-%d").to_string()),
                    months_remaining: if matured { None } else { Some(months_between(today, maturity)) },
                    opening_year: Some(opened.year()),
                    needs_opening_date: false,
                }
            }
        })
    }).collect()
}
```

(`rule_for` returns `&EnvelopeRule`; `maturity_years?` short-circuits `filter_map` to skip non-dated envelopes. `account.envelope_type` is `Copy`.)

- [ ] **Step 4: Run to verify pass**

Run: `cd src-tauri && cargo test` — Expected: full PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/envelopes.rs
git commit -m "feat: compute_maturities (PEA/AV maturity clocks)"
```

---

### Task 3: `DashboardData.maturities` + command

**Files:**
- Modify: `src-tauri/src/commands/mod.rs` (DashboardData + get_all_data)
- Modify: `src-tauri/src/web_server.rs` (DashboardData site)
- Modify: `src-tauri/src/commands/accounts.rs` (or wherever envelope commands live — add `get_maturities`)
- Modify: `src-tauri/src/lib.rs` (register)

- [ ] **Step 1: Add a maturities helper + command.** In `src-tauri/src/commands/accounts.rs` (where `get_envelope_summaries` lives — confirm by grep), add:

```rust
use crate::envelopes::{compute_maturities, MaturityStatus};
use chrono::Local;

#[tauri::command]
pub fn get_maturities(state: State<'_, AppState>) -> Result<Vec<MaturityStatus>, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let data = storage::load_data(&profile).map_err(se)?;
    Ok(compute_maturities(&data, Local::now().date_naive()))
}
```

(Match the exact pattern of the existing `get_envelope_summaries` command in that file — same `State`/`profile`/`se` usage.)

- [ ] **Step 2: Register** `commands::accounts::get_maturities` in `lib.rs` generate_handler! (next to `get_envelope_summaries`).

- [ ] **Step 3: Add `maturities` to `DashboardData`** (commands/mod.rs, next to `envelope_summaries`):

```rust
pub maturities: Vec<crate::envelopes::MaturityStatus>,
```

Run `cargo build`; populate at BOTH sites (commands/mod.rs `get_all_data` ~line 165, web_server.rs ~line 307 — both currently set `envelope_summaries`). Use the same `data` local var and today:

```rust
maturities: crate::envelopes::compute_maturities(&data, chrono::Local::now().date_naive()),
```

(If `data` isn't in scope at a site, use whatever local holds the loaded `AppData` there — read the surrounding lines.)

- [ ] **Step 4: Run full suite**

Run: `cd src-tauri && cargo build && cargo test` — Expected: clean build, full PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src
git commit -m "feat: maturities command + DashboardData field"
```

---

### Task 4: TS types + ENVELOPE_LABELS + modal dated type + context

**Files:**
- Modify: `src/types.ts` (EnvelopeType, MaturityStatus, DashboardData)
- Modify: `src/utils.ts` (ENVELOPE_LABELS)
- Modify: `src/components/EnvelopeEditModal.tsx` (DATED_TYPES)
- Modify: `src/AppDataContext.tsx` (surface maturities)
- Test: `src/__tests__/tax-types.test.ts` (extend) + an ENVELOPE_LABELS assertion

- [ ] **Step 1: Write the failing test** (extend `src/__tests__/tax-types.test.ts`):

```ts
import { ENVELOPE_LABELS } from "../utils";
import type { MaturityStatus } from "../types";

it("has the assurance_vie label and a MaturityStatus shape", () => {
  expect(ENVELOPE_LABELS.assurance_vie).toBe("Assurance-vie");
  const m: MaturityStatus = {
    account_id: "a", envelope_type: "assurance_vie", maturity_years: 8,
    matured: false, maturity_date: "2032-01-01", months_remaining: 72,
    opening_year: 2024, needs_opening_date: false,
  };
  expect(m.maturity_years).toBe(8);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run tax-types` — Expected: FAIL (label/type missing).

- [ ] **Step 3: Implement types + label.** In `src/types.ts`:
- Add `"assurance_vie"` to the `EnvelopeType` union.
- Add:

```ts
export interface MaturityStatus {
  account_id: string;
  envelope_type: EnvelopeType;
  maturity_years: number;
  matured: boolean;
  maturity_date: string | null;
  months_remaining: number | null;
  opening_year: number | null;
  needs_opening_date: boolean;
}
```
- Add `maturities: MaturityStatus[];` to `DashboardData`.

In `src/utils.ts` `ENVELOPE_LABELS`, add `assurance_vie: "Assurance-vie",`. (`ENVELOPE_LABELS` is `Record<EnvelopeType, string>`, so tsc will REQUIRE the new key — good.)

In `src/components/EnvelopeEditModal.tsx`, add `"assurance_vie"` to `DATED_TYPES`:

```ts
const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
```

In `src/AppDataContext.tsx`, surface `maturities: MaturityStatus[]` (state default `[]`, populate in `reload()` from `data.maturities ?? []`, expose in interface + value — mirror `envelopeSummaries`/`ceilingStatus`).

- [ ] **Step 4: Run to verify pass + typecheck**

Run: `npx vitest run && node_modules/.bin/tsc --noEmit` — Expected: PASS, no errors. (If `categoryOf` or any `EnvelopeType` exhaustive switch in TS now errors on the new member, add an `assurance_vie` case → "market", mirroring the Rust `category()`.)

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/utils.ts src/components/EnvelopeEditModal.tsx src/AppDataContext.tsx src/__tests__/tax-types.test.ts
git commit -m "feat: assurance_vie + MaturityStatus TS types, modal dated type, context"
```

---

### Task 5: Maturity line on ComptesDetailPage (couple-aware AV)

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx` (+ CSS if needed)
- Test: `src/pages/__tests__/ComptesDetailPage.test.tsx` (create or extend)

- [ ] **Step 1: Write the failing tests.** Read the existing ComptesDetailPage test (if any) for the render/mock pattern first. The component reads `useAppData()`, so the test must mock the context (mirror how other page tests mock it). Tests:

```tsx
// PEA matured -> "exonéré" line
it("shows a matured PEA exemption line", () => {
  // render ComptesDetailPage for a PEA account whose maturities entry has matured:true, opening_year:2018
  expect(screen.getByText(/exonéré/i)).toBeInTheDocument();
});

// AV pending, couple -> 9 200 €
it("shows the AV abattement with the couple amount when in a 2-declarant household", () => {
  // maturities: AV matured:false months_remaining 72; household with 2 declarants incl. currentProfile
  expect(screen.getByText(/9\s?200/)).toBeInTheDocument();
});

// needs opening date
it("prompts to set the opening date when missing", () => {
  // maturities entry needs_opening_date:true
  expect(screen.getByText(/Date d'ouverture/i)).toBeInTheDocument();
});
```

(Match the actual context-mock approach used by the repo's page tests — if ComptesDetailPage has no existing test, follow the mock pattern from another page test that uses `useAppData`. The route param `accountId` must be provided via `MemoryRouter`/`Routes` as the existing tests do.)

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run ComptesDetailPage` — Expected: FAIL.

- [ ] **Step 3: Implement.** In `ComptesDetailPage.tsx`, extend the `useAppData()` destructure to include `maturities`, `households`, `currentProfile`. Compute the maturity + couple flag and render a line after the `<header className="compte-detail-head">` block:

```tsx
const maturity = maturities.find((m) => m.account_id === account.id);
const inCouple = households.some(
  (h) => h.declarants.length >= 2 && h.declarants.some((d) => d.profile_id === currentProfile)
);

function maturityLine(m: MaturityStatus): string {
  const label = m.envelope_type === "assurance_vie" ? "Assurance-vie" : "PEA";
  if (m.needs_opening_date) return "Date d'ouverture à renseigner";
  if (m.matured) {
    return m.envelope_type === "assurance_vie"
      ? `Abattement actif ✓${m.opening_year ? ` (depuis ${m.opening_year})` : ""}`
      : `Exonéré d'IR ✓${m.opening_year ? ` depuis ${m.opening_year}` : ""}`;
  }
  const total = m.months_remaining ?? 0;
  const y = Math.floor(total / 12);
  const mo = total % 12;
  const when = `${y > 0 ? `${y} an${y > 1 ? "s" : ""}` : ""}${y > 0 && mo > 0 ? " " : ""}${mo > 0 ? `${mo} mois` : ""}` || "moins d'un mois";
  if (m.envelope_type === "assurance_vie") {
    const ab = inCouple ? "9 200 € (couple)" : "4 600 €";
    return `Abattement ${ab} dans ${when}`;
  }
  return `Exonération d'IR dans ${when}`;
}
```

Render (only when a maturity exists):

```tsx
{maturity && (
  <div className="compte-detail-maturity">
    {maturity.needs_opening_date && isTauri ? (
      <button className="edit-btn" onClick={() => setEnvelopeEditing(true)}>
        {maturityLine(maturity)}
      </button>
    ) : (
      <span>{maturityLine(maturity)}</span>
    )}
  </div>
)}
```

Add `.compte-detail-maturity` CSS (read ComptesDetailPage.css for conventions — secondary text, e.g. `var(--text-secondary)`, small margin). Import `MaturityStatus` type. `isTauri` is already imported in this file (V1).

- [ ] **Step 4: Run to verify pass + typecheck**

Run: `npx vitest run && node_modules/.bin/tsc --noEmit` — Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/ComptesDetailPage.tsx src/pages/ComptesDetailPage.css src/pages/__tests__/ComptesDetailPage.test.tsx
git commit -m "feat: maturity line on account detail page (couple-aware AV)"
```

---

### Task 6: Manual verification + final suites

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

Open a PEA's detail page → confirm the maturity line (set its `opening_date` via the envelope modal if missing, then re-check "exonéré ✓" or "dans X ans"). Type an account as `assurance_vie`, set an opening date, confirm the AV abattement line shows the couple amount (9 200 €) since Régis+Eva are a 2-declarant household. Confirm a Livret detail page shows NO maturity line. Kill the app, `rm -rf $TMP`.

- [ ] **Step 3: Commit any polish.**

```bash
git add -A && git commit -m "chore: fiscal V2c polish after manual verification"
```

---

## Self-review notes

- **Spec coverage:** assurance_vie variant + category + label heuristic (T1), maturity_years versioned rule (T1), compute_maturities pure date math incl. needs_opening_date + non-dated absent (T2), DashboardData.maturities both sites + command (T3), TS types + ENVELOPE_LABELS + DATED_TYPES + context (T4), ComptesDetailPage couple-aware line + needs-date affordance (T5), manual real-data check (T6). Display is detail-page-only (no AccountCard change) per the revised UI decision — confirmed: T5 touches only ComptesDetailPage.
- **Type consistency:** `MaturityStatus` field names identical Rust (T2) ↔ TS (T4); `compute_maturities` signature `(data, today)` used in T2/T3; `maturities` context key consistent T4/T5; `assurance_vie` spelled identically across enum/JSON/labels/DATED_TYPES.
- **Out of scope (per spec):** chiffrage des gains/impôt évité, PER/PEE locks, prélèvements sociaux, year-rollover banner (backlog). `maturity_years` values 5/5/8 to keep aligned with law.
- **Web:** maturities reach web via `/api/all` (T3); ComptesDetailPage renders read-only there; the needs-opening-date button is `isTauri`-gated so web shows the text without the edit affordance.
