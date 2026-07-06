# Valeur nette de sortie — titres (v1) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Estimer l'impôt de sortie latent sur les comptes-titres (CTO/PEA) côté Rust et offrir un toggle Brut/Net honnête sur le Hero du Dashboard.

**Architecture:** Une fonction Rust pure `exit_tax::latent_exit_tax(accounts, gain_by_account, matured_pea)` calcule l'impôt latent ; `NetWorth` gagne un champ `latent_exit_tax` (serde default, rétro-compatible avec le cache offline), rempli par les DEUX assembleurs de `DashboardData` (commande Tauri `get_all_data` ET route web `/api/all`). Le front ajoute un toggle Brut/Net\* sur le Hero (persisté localStorage), qui affiche `total − latent_exit_tax` avec une note d'honnêteté.

**Tech Stack:** Rust (Tauri 2), React 19 + TypeScript, Vitest. Spec : `docs/superpowers/specs/2026-07-04-valeur-nette-sortie-titres-design.md`.

## Global Constraints

- **v1 = titres seuls.** Règles : `cto` → `max(0,gain) × 0.30` (PFU) ; `pea`/`pea_pme` mûr (`matured`) → `× 0.172` (PS seuls) ; `pea`/`pea_pme` non mûr → `× 0.30` ; gain ≤ 0 → 0 ; toute autre enveloppe → 0.
- Gain agrégé **par compte** (`Portfolio.total_gain`), jamais par ligne ; `max(0, gain)` par compte.
- **Fisca en Rust uniquement** — le front ne calcule aucun impôt, il soustrait `latent_exit_tax` du total.
- Le champ `latent_exit_tax` porte `#[serde(default)]` (le cache offline iOS contient des `NetWorth` sans ce champ — la désérialisation ne doit pas casser).
- Les **deux** assembleurs de `DashboardData` remplissent le champ : `src-tauri/src/commands/mod.rs` (get_all_data) ET `src-tauri/src/web_server.rs` (route `/api/all`). Les autres appels à `compute_net_worth` (ex. `commands/properties.rs:55`, `web_server.rs:232`, sans portefeuilles) laissent le défaut 0.0.
- Toggle : clé localStorage `scrat.networth.net`, défaut **Brut** ; **masqué si `latent_exit_tax <= 0`** ; en mode Net, label du bouton « Net\* » + note « \* net de fiscalité de sortie estimée sur les titres (CTO/PEA) ; livrets, immo et AV au brut. » Le graphe reste au brut.
- Montants via `useMoney` (déjà le cas dans Hero).
- Tests : Rust `cargo test exit_tax` (depuis `src-tauri/`) ; front `npx vitest run src/components/__tests__/Hero.test.tsx` ; suites complètes `cargo test` + `npm test` + `npx tsc --noEmit` avant commit final.

---

## File Structure

- **Create** `src-tauri/src/exit_tax.rs` — constantes de taux + `latent_exit_tax` (pur) + tests unitaires.
- **Modify** `src-tauri/src/lib.rs:1-12` — `pub mod exit_tax;`.
- **Modify** `src-tauri/src/net_worth.rs` — champ `latent_exit_tax` sur `NetWorth` + init `0.0` dans `compute_net_worth`.
- **Modify** `src-tauri/src/commands/mod.rs:185-205` — brancher le calcul dans `get_all_data`.
- **Modify** `src-tauri/src/web_server.rs:400-420` — brancher le calcul dans la route `/api/all`.
- **Modify** `src/types.ts` — `NetWorth` += `latent_exit_tax: number`.
- **Modify** `src/components/Hero.tsx` + `src/components/Hero.css` — toggle Brut/Net\*.
- **Modify** `src/pages/DashboardPage.tsx` — passe `latentExitTax` au Hero.
- **Test** `src/components/__tests__/Hero.test.tsx` — 4 cas ajoutés.

---

### Task 1: `exit_tax` Rust + câblage des deux assembleurs

**Files:**
- Create: `src-tauri/src/exit_tax.rs`
- Modify: `src-tauri/src/lib.rs:1-12` (déclaration de module)
- Modify: `src-tauri/src/net_worth.rs:16-22` (struct) et `:68-73` (constructeur)
- Modify: `src-tauri/src/commands/mod.rs:185-205`
- Modify: `src-tauri/src/web_server.rs:400-420`

**Interfaces:**
- Consumes: `storage::{Account, EnvelopeType}`, `Portfolio.total_gain` (commands/portfolio.rs), `MaturityStatus { account_id, matured }` (envelopes.rs).
- Produces: `exit_tax::{PFU_RATE, SOCIAL_RATE, latent_exit_tax(&[Account], &HashMap<String,f64>, &HashSet<String>) -> f64}` ; `NetWorth.latent_exit_tax: f64` (serde default) — consommé par la Task 2 côté front.

- [ ] **Step 1: Write the failing tests (with the module skeleton)**

Create `src-tauri/src/exit_tax.rs`:

```rust
//! Impôt de sortie latent estimé sur les comptes-titres (v1 : CTO/PEA/PEA-PME).
//! Estimation assumée : PFU plat, pas de CSG déductible ni d'abattements de durée.
//! Spec : docs/superpowers/specs/2026-07-04-valeur-nette-sortie-titres-design.md

use crate::storage::{Account, EnvelopeType};
use std::collections::{HashMap, HashSet};

/// PFU (« flat tax ») : 12,8 % IR + 17,2 % prélèvements sociaux.
pub const PFU_RATE: f64 = 0.30;
/// Prélèvements sociaux seuls (PEA mûr : exonéré d'IR, PS dus sur le gain).
pub const SOCIAL_RATE: f64 = 0.172;

/// Impôt de sortie latent estimé (titres uniquement), sommé sur les comptes.
/// `gain_by_account` : plus-value latente agrégée par compte (market_value − coût) ;
/// un compte absent de la map compte pour 0. `matured_pea` : ids des comptes
/// PEA/PEA-PME arrivés à maturité (≥ 5 ans, cf. envelopes::compute_maturities).
/// Les moins-values sont bornées à 0 par compte (pas d'impôt négatif).
pub fn latent_exit_tax(
    accounts: &[Account],
    gain_by_account: &HashMap<String, f64>,
    matured_pea: &HashSet<String>,
) -> f64 {
    accounts
        .iter()
        .map(|a| {
            let gain = gain_by_account.get(&a.id).copied().unwrap_or(0.0).max(0.0);
            match a.envelope_type {
                EnvelopeType::Cto => gain * PFU_RATE,
                EnvelopeType::Pea | EnvelopeType::PeaPme => {
                    gain * if matured_pea.contains(&a.id) { SOCIAL_RATE } else { PFU_RATE }
                }
                _ => 0.0,
            }
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn acc(id: &str, envelope_type: EnvelopeType) -> Account {
        Account {
            id: id.into(),
            label: id.into(),
            initial_balance: 0.0,
            target: 0.0,
            color: "#000".into(),
            target_history: HashMap::new(),
            total_deposits: None,
            envelope_type,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    fn gains(pairs: &[(&str, f64)]) -> HashMap<String, f64> {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    #[test]
    fn cto_pays_pfu_on_gain() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &gains(&[("cto", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_000.0).abs() < 1e-9);
    }

    #[test]
    fn matured_pea_pays_social_only() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &matured);
        assert!((tax - 1_720.0).abs() < 1e-9);
    }

    #[test]
    fn young_pea_pays_pfu() {
        let accounts = vec![acc("pea", EnvelopeType::Pea)];
        let tax = latent_exit_tax(&accounts, &gains(&[("pea", 10_000.0)]), &HashSet::new());
        assert!((tax - 3_000.0).abs() < 1e-9);
    }

    #[test]
    fn losses_produce_no_tax() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &gains(&[("cto", -5_000.0)]), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn non_title_envelopes_are_ignored() {
        let accounts = vec![acc("la", EnvelopeType::LivretA), acc("av", EnvelopeType::AssuranceVie)];
        let tax = latent_exit_tax(&accounts, &gains(&[("la", 1_000.0), ("av", 9_999.0)]), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn account_missing_from_gain_map_counts_zero() {
        let accounts = vec![acc("cto", EnvelopeType::Cto)];
        let tax = latent_exit_tax(&accounts, &HashMap::new(), &HashSet::new());
        assert_eq!(tax, 0.0);
    }

    #[test]
    fn sums_across_accounts() {
        let accounts = vec![
            acc("cto", EnvelopeType::Cto),      // 1000 × 0.30 = 300
            acc("pea", EnvelopeType::Pea),      // 2000 × 0.172 = 344 (mûr)
            acc("la", EnvelopeType::LivretA),   // ignoré
        ];
        let matured: HashSet<String> = ["pea".to_string()].into_iter().collect();
        let tax = latent_exit_tax(
            &accounts,
            &gains(&[("cto", 1_000.0), ("pea", 2_000.0), ("la", 500.0)]),
            &matured,
        );
        assert!((tax - 644.0).abs() < 1e-9);
    }
}
```

Note : si `EnvelopeType::LivretA` / `AssuranceVie` ne sont pas les noms exacts des variantes, ouvre `src-tauri/src/storage.rs:56-70` et utilise les noms réels (l'enum contient livret A et assurance-vie).

- [ ] **Step 2: Declare the module and run the tests to verify they fail to compile then pass**

In `src-tauri/src/lib.rs`, add after `pub mod envelopes;`:

```rust
pub mod envelopes;
pub mod exit_tax;
```

Run: `cd src-tauri && cargo test exit_tax`
Expected: **7 tests pass** (le module et les tests sont écrits ensemble — la « phase rouge » ici est l'échec de compilation si le module n'était pas déclaré ; vérifie que les 7 tests listés s'exécutent bien).

- [ ] **Step 3: Add the field to `NetWorth`**

In `src-tauri/src/net_worth.rs`, extend the struct:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetWorth {
    pub total_savings: f64,
    pub total_equity: f64,
    pub total: f64,
    /// Impôt de sortie latent estimé sur les titres (CTO/PEA) — 0.0 quand les
    /// portefeuilles ne sont pas fournis. `default` : rétro-compat cache offline.
    #[serde(default)]
    pub latent_exit_tax: f64,
    pub properties: Vec<PropertySummary>,
}
```

And in `compute_net_worth`'s constructor:

```rust
    NetWorth {
        total_savings,
        total_equity,
        total: total_savings + total_equity,
        latent_exit_tax: 0.0,
        properties,
    }
```

- [ ] **Step 4: Wire the Tauri assembler**

In `src-tauri/src/commands/mod.rs`, in `get_all_data`, replace the `Ok(DashboardData { ... })` block's two inline computations. Before the literal, add:

```rust
    let maturities = crate::envelopes::compute_maturities(&data, today);
    let gain_by_account: HashMap<String, f64> =
        portfolios.iter().map(|(id, p)| (id.clone(), p.total_gain)).collect();
    let matured: std::collections::HashSet<String> =
        maturities.iter().filter(|m| m.matured).map(|m| m.account_id.clone()).collect();
    let mut net_worth = compute_net_worth(&data, &portfolio_values);
    net_worth.latent_exit_tax = crate::exit_tax::latent_exit_tax(&data.accounts, &gain_by_account, &matured);
```

Then in the literal, replace `net_worth: compute_net_worth(&data, &portfolio_values),` by `net_worth,` and `maturities: crate::envelopes::compute_maturities(&data, today),` by `maturities,`.

- [ ] **Step 5: Wire the web assembler**

In `src-tauri/src/web_server.rs`, in the `get_all_data` route handler (around line 400), apply the same pattern. Before `let result = crate::commands::DashboardData {`, add:

```rust
    let maturities = crate::envelopes::compute_maturities(&data, today);
    let gain_by_account: std::collections::HashMap<String, f64> =
        portfolios.iter().map(|(id, p)| (id.clone(), p.total_gain)).collect();
    let matured: std::collections::HashSet<String> =
        maturities.iter().filter(|m| m.matured).map(|m| m.account_id.clone()).collect();
    let mut nw = net_worth::compute_net_worth(&data, &portfolio_values);
    nw.latent_exit_tax = crate::exit_tax::latent_exit_tax(&data.accounts, &gain_by_account, &matured);
```

Then in the literal, replace `net_worth: net_worth::compute_net_worth(&data, &portfolio_values),` by `net_worth: nw,` and `maturities: crate::envelopes::compute_maturities(&data, today),` by `maturities,`.

- [ ] **Step 6: Run the full Rust suite**

Run: `cd src-tauri && cargo test`
Expected: all tests pass (including net_worth tests — the new field is set by the constructor, existing assertions untouched). Then `cd ..`.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/exit_tax.rs src-tauri/src/lib.rs src-tauri/src/net_worth.rs src-tauri/src/commands/mod.rs src-tauri/src/web_server.rs
git commit -m "feat(vns): impôt de sortie latent sur les titres (exit_tax + NetWorth)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: Toggle Brut/Net\* sur le Hero

**Files:**
- Modify: `src/types.ts:109-114` (interface NetWorth)
- Modify: `src/components/Hero.tsx`
- Modify: `src/components/Hero.css`
- Modify: `src/pages/DashboardPage.tsx:128-139` (props du Hero)
- Test: `src/components/__tests__/Hero.test.tsx`

**Interfaces:**
- Consumes: `NetWorth.latent_exit_tax: f64` produit par la Task 1 (arrive via `DashboardData.net_worth`).
- Produces: prop `latentExitTax?: number` sur `Hero` ; clé localStorage `scrat.networth.net`.

- [ ] **Step 1: Write the failing tests**

Append inside the `describe("Hero", …)` block of `src/components/__tests__/Hero.test.tsx` (add `fireEvent` to the existing `@testing-library/react` import):

```tsx
  it("hides the brut/net toggle when there is no latent exit tax", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" />,
    );
    expect(container.querySelector(".hero-netmode")).toBeNull();
  });

  it("defaults to brut and shows the toggle when latent tax exists", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    expect(container.querySelector(".hero-netmode")).toBeTruthy();
    expect(screen.getByText(/1\s*000/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")).toBeNull();
  });

  it("switches to net (total − tax) with the honesty note, and back", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Net\*/i }));
    expect(screen.getByText(/700/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")?.textContent).toMatch(/estimée sur les titres/);
    expect(localStorage.getItem("scrat.networth.net")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Brut$/i }));
    expect(screen.getByText(/1\s*000/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")).toBeNull();
  });

  it("restores the persisted net mode from localStorage", () => {
    localStorage.clear();
    localStorage.setItem("scrat.networth.net", "true");
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    expect(screen.getByText(/700/)).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/components/__tests__/Hero.test.tsx`
Expected: FAIL — les 4 nouveaux cas échouent (`latentExitTax` n'existe pas encore ; `.hero-netmode` absent). Les 5 cas existants restent verts.

- [ ] **Step 3: Add the field to the TS type**

In `src/types.ts`, extend `NetWorth`:

```ts
export interface NetWorth {
  total_savings: number;
  total_equity: number;
  total: number;
  /** Impôt de sortie latent estimé sur les titres (CTO/PEA). 0 si aucun. */
  latent_exit_tax: number;
  properties: PropertySummary[];
}
```

- [ ] **Step 4: Implement the toggle in Hero**

In `src/components/Hero.tsx`:

(a) Imports — add `useState`:

```tsx
import { useState, type ReactNode } from "react";
```

(b) Props — add after `netWorth: number;`:

```tsx
  netWorth: number;
  /** Impôt de sortie latent estimé (titres). > 0 → affiche le toggle Brut/Net*. */
  latentExitTax?: number;
```

(c) Destructure `latentExitTax` in the component signature (after `netWorth`).

(d) At the top of the component body, before `return`:

```tsx
  const money = useMoney();
  const NET_KEY = "scrat.networth.net";
  const tax = latentExitTax ?? 0;
  const [showNet, setShowNet] = useState(() => localStorage.getItem(NET_KEY) === "true");
  const netMode = showNet && tax > 0;
  const displayed = netMode ? netWorth - tax : netWorth;
  const setMode = (net: boolean) => {
    setShowNet(net);
    localStorage.setItem(NET_KEY, String(net));
  };
```

(e) Replace the net-worth figure `<div className="hero-num">{money(netWorth, currency)}</div>` by:

```tsx
          <div className="hero-num">{money(displayed, currency)}</div>
          {tax > 0 && (
            <div className="hero-netmode" role="group" aria-label="Patrimoine brut ou net de fiscalité de sortie">
              <button type="button" className={netMode ? "" : "hero-netmode-active"} onClick={() => setMode(false)}>Brut</button>
              <button type="button" className={netMode ? "hero-netmode-active" : ""} onClick={() => setMode(true)}>Net*</button>
            </div>
          )}
          {netMode && (
            <div className="hero-net-note">
              * net de fiscalité de sortie estimée sur les titres (CTO/PEA) ; livrets, immo et AV au brut.
            </div>
          )}
```

- [ ] **Step 5: Style the toggle**

Append to `src/components/Hero.css`:

```css
.hero-netmode {
  display: inline-flex;
  gap: 2px;
  margin-top: 6px;
  background: var(--bg-soft, rgba(255, 255, 255, 0.06));
  border-radius: 8px;
  padding: 2px;
}
.hero-netmode button {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.hero-netmode button.hero-netmode-active {
  background: var(--violet);
  color: #fff;
}
.hero-netmode button:focus-visible {
  outline: 2px solid var(--violet);
  outline-offset: 1px;
}
.hero-net-note {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-tertiary);
  max-width: 42ch;
}
```

- [ ] **Step 6: Pass the prop from the Dashboard**

In `src/pages/DashboardPage.tsx`, in the `<Hero … />` JSX, add after `netWorth={netWorthValue}`:

```tsx
        netWorth={netWorthValue}
        latentExitTax={netWorth?.latent_exit_tax ?? 0}
```

(`netWorth` est déjà destructuré depuis `useAppData()` dans ce fichier ; le `?? 0` protège les caches offline antérieurs au champ.)

- [ ] **Step 7: Run the focused tests, the full suite and the typecheck**

Run: `npx vitest run src/components/__tests__/Hero.test.tsx`
Expected: PASS (9 cas : 5 existants + 4 nouveaux).

Run: `npm test`
Expected: full suite green (Hero.privacy.test.tsx inchangé — le toggle n'apparaît pas sans `latentExitTax`).

Run: `npx tsc --noEmit`
Expected: clean. (Si un fixture TS instancie `NetWorth` sans le nouveau champ — ex. tests de pages —, ajoute `latent_exit_tax: 0` au fixture concerné.)

- [ ] **Step 8: Commit**

```bash
git add src/types.ts src/components/Hero.tsx src/components/Hero.css src/pages/DashboardPage.tsx src/components/__tests__/Hero.test.tsx
git commit -m "feat(vns): toggle Brut/Net* sur le Hero (fiscalité de sortie titres)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

## Self-Review (rempli après rédaction)

**1. Spec coverage :**
- Règles fiscales (CTO 30 % / PEA mûr 17,2 % / PEA jeune 30 % / gain ≤ 0 → 0 / hors-titres → 0, agrégé par compte) → Task 1 (`latent_exit_tax` + 7 tests). ✓
- Champ `NetWorth.latent_exit_tax` + serde default (cache offline) → Task 1 Step 3. ✓
- Branché dans les 2 assembleurs (Tauri + web `/api/all`) ; autres appels laissés à 0 → Task 1 Steps 4-5 + Global Constraints. ✓
- `gain_by_account` depuis `Portfolio.total_gain` ; `matured` depuis `MaturityStatus.matured` → Task 1 Steps 4-5. ✓
- Toggle Hero : défaut Brut, persisté `scrat.networth.net`, masqué si tax ≤ 0, note d'honnêteté, graphe intact, `useMoney` → Task 2 Steps 4-6 + tests. ✓
- Compte sans cotation → exclu du gain (comportement de `Portfolio.total_gain`, rien à faire). ✓

**2. Placeholder scan :** aucun TBD/TODO ; chaque step montre code + commande + résultat attendu. Un garde-fou explicite (noms de variantes d'enum à vérifier dans storage.rs) plutôt qu'une supposition silencieuse. ✓

**3. Type consistency :** `latent_exit_tax(&[Account], &HashMap<String,f64>, &HashSet<String>) -> f64` identique entre définition (T1 S1) et appels (T1 S4-5) ; `latent_exit_tax: f64` (Rust) ↔ `latent_exit_tax: number` (TS) ↔ prop `latentExitTax?: number` consommée `?? 0`. Clé localStorage identique dans code et tests. ✓
