# Rendement XIRR — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Afficher un rendement money-weighted (XIRR) annualisé, global et par compte, avec un toggle Annualisé/Cumulé — sans benchmark ni TWR.

**Architecture:** Backend Rust calcule le XIRR par fenêtre (réutilise les flux déjà assemblés par `window_perf` : V_début, versements, V_fin) via un solveur pur, et dérive AUSSI le cumulé `(1+xirr)^T−1`. Exposé dans `PerfStat` (global) + une map par compte, via `build_dashboard_data`. Le front choisit annualisé vs cumulé selon un toggle façon Brut/Net*.

**Tech Stack:** Rust (chrono), React+TS (Vite), vitest, cargo test.

## Global Constraints

- Métrique = **XIRR money-weighted annualisé**. Flux par fenêtre : `(w_start, −V_début)` + `(date, −contribution)` pour chaque `Entry` de compte d'investissement (`envelope_type.is_investment()`) dans `]w_start, today]` + `(today, +V_fin)`. Mêmes entrées que `window_perf` (`history.rs`).
- **Cumulé dérivé côté back** : `cumulative = (1+xirr)^(span_days/365) − 1`, `span_days = (today − w_start)`. Une seule source (le XIRR).
- Solveur = **bisection** sur `r ∈ [−0.999, 10]`, tol 1e-7 ; `None` si pas de changement de signe (jamais un chiffre inventé).
- Périodes = onglets existants **1M / 3M / 1A / Tout** (clés `PeriodPerf` : m1/m3/y1/all). Le YTD reste sa ligne « Cette année » séparée, inchangée.
- Toggle **Annualisé / Cumulé** : pastille clonée de `.hero-netmode`, persistée en `localStorage` (clé `scrat.return.mode`). Termes « Annualisé »/« Cumulé » (jamais « Total »).
- Annualisé + période courte (1M/3M) → caveat auto « extrapolé sur un an à partir d'une courte période — volatile ». On n'interdit pas.
- Périmètre : XIRR **global** (Hero) + **par compte d'investissement** (ComptesDetailPage). Pas de par-classe-d'actif.
- Montants/`%` via les utilitaires d'affichage existants (privacy `useMoney`).

---

### Task 1: Solveur XIRR pur (Rust)

**Files:**
- Modify: `src-tauri/src/history.rs` (fn privée `xirr` + tests dans le `mod tests` existant)

**Interfaces:**
- Produces : `fn xirr(cashflows: &[(NaiveDate, f64)]) -> Option<f64>` — taux annualisé, `None` si non résoluble.

- [ ] **Step 1: Écrire les tests d'échec** (dans `mod tests` de `history.rs`) :

```rust
    #[test]
    fn xirr_simple_one_year_ten_percent() {
        // -1000 à t0, +1100 un an plus tard → ~10 %/an
        let cfs = vec![(d("2025-01-01"), -1000.0), (d("2026-01-01"), 1100.0)];
        let r = xirr(&cfs).unwrap();
        assert!((r - 0.10).abs() < 1e-4, "attendu ~0.10, obtenu {r}");
    }

    #[test]
    fn xirr_multiple_contributions() {
        // apport initial + un versement à mi-année + valeur finale
        let cfs = vec![
            (d("2025-01-01"), -1000.0),
            (d("2025-07-01"), -500.0),
            (d("2026-01-01"), 1650.0),
        ];
        let r = xirr(&cfs).unwrap();
        assert!(r > 0.0 && r < 0.5, "taux hors bande plausible: {r}");
    }

    #[test]
    fn xirr_no_sign_change_is_none() {
        // que des sorties → pas de racine → None
        assert!(xirr(&[(d("2025-01-01"), -1000.0), (d("2026-01-01"), -50.0)]).is_none());
    }

    #[test]
    fn xirr_empty_is_none() {
        assert!(xirr(&[]).is_none());
    }
```

- [ ] **Step 2: RED** — `cd src-tauri && cargo test --lib history::tests::xirr` → échec compilation (`xirr` absent).

- [ ] **Step 3: Implémenter** (dans `history.rs`, fn privée) :

```rust
/// XIRR : taux annualisé `r` tel que Σ cf_i / (1+r)^(jours_i/365) = 0, résolu
/// par bisection. `None` si < 2 flux, pas de flux non nul, ou aucun changement
/// de signe de la VAN sur [−0.999, 10] (flux dégénérés).
fn xirr(cashflows: &[(NaiveDate, f64)]) -> Option<f64> {
    if cashflows.len() < 2 { return None; }
    let t0 = cashflows.iter().map(|(dte, _)| *dte).min()?;
    let npv = |r: f64| -> f64 {
        cashflows.iter().map(|(dte, cf)| {
            let years = (*dte - t0).num_days() as f64 / 365.0;
            cf / (1.0 + r).powf(years)
        }).sum()
    };
    let (mut lo, mut hi) = (-0.999_f64, 10.0_f64);
    let (mut f_lo, f_hi) = (npv(lo), npv(hi));
    if f_lo == 0.0 { return Some(lo); }
    if f_lo * f_hi > 0.0 { return None; } // pas de racine dans la bande
    for _ in 0..200 {
        let mid = (lo + hi) / 2.0;
        let f_mid = npv(mid);
        if f_mid.abs() < 1e-7 || (hi - lo) < 1e-9 { return Some(mid); }
        if f_lo * f_mid < 0.0 { hi = mid; } else { lo = mid; f_lo = f_mid; }
    }
    Some((lo + hi) / 2.0)
}
```

- [ ] **Step 4: GREEN** — `cargo test --lib history::tests::xirr` → 4 tests passent.
- [ ] **Step 5: Commit** — `git add src-tauri/src/history.rs && git commit -m "feat(history): pure XIRR solver (bisection)"`

---

### Task 2: XIRR global par fenêtre + exposition dans PerfStat

**Files:**
- Modify: `src-tauri/src/history.rs` (`PerfStat` + `window_perf` assemble les flux et calcule annualisé/cumulé)
- Modify: `src/types.ts` (champs `PerfStat`)

**Interfaces:**
- Consumes : `xirr` (Task 1), `invest_by_date`, versements (déjà dans `compute_history`).
- Produces : `PerfStat { …, return_annualized: Option<f64>, return_cumulative: Option<f64> }` (en % — ex. 8.0 = +8 %/an).

- [ ] **Step 1: Écrire le test** — étendre un test `period_perf_*` existant (ou en ajouter un) avec une fixture d'investissement à rendement connu, asserter `perf.y1.return_annualized` ≈ attendu et `return_cumulative` = `(1+annualized)^T − 1`. (Réutiliser les helpers de fixture `invest_data()`/entries.)

- [ ] **Step 2: RED** — `cargo test --lib history::` → échec (champs absents).

- [ ] **Step 3: Implémenter**
  - `PerfStat` (history.rs) : ajouter
    ```rust
        #[serde(default)] pub return_annualized: Option<f64>,
        #[serde(default)] pub return_cumulative: Option<f64>,
    ```
  - Dans `window_perf` (history.rs:~435-467) : en plus du `gain_eur`/`gain_pct` déjà calculés, **assembler les flux** de la fenêtre et calculer le rendement :
    ```rust
    // Flux money-weighted de la fenêtre (mêmes bornes/filtre que le gain ci-dessus).
    let mut cfs: Vec<(NaiveDate, f64)> = Vec::new();
    cfs.push((w_start, -v_start));
    for (i, ctx) in contexts.iter().enumerate() {
        if !ctx.account.envelope_type.is_investment() { continue; }
        let entered = ctx.grounded.filter(|g| *g > w_start && *g <= today);
        if entered.is_some() { cfs.push((ctx.grounded.unwrap(), -value_at_grounded[i])); }
        let floor = entered.unwrap_or(w_start);
        for e in data.entries.iter().filter(|e| e.account_id == ctx.account.id && e.date > floor && e.date <= today) {
            cfs.push((e.date, -e.contribution));
        }
    }
    cfs.push((today, v_end));
    let return_annualized = xirr(&cfs);
    let span_years = (today - w_start).num_days() as f64 / 365.0;
    let return_cumulative = return_annualized.map(|r| ((1.0 + r).powf(span_years) - 1.0) * 100.0);
    let return_annualized = return_annualized.map(|r| r * 100.0);
    ```
    et ajouter ces deux champs au `PerfStat { … }` retourné. (Le `gain_eur`/`gain_pct` existants restent inchangés.)
  - `lifetime_only_perf` (le fallback « all ») : assembler les mêmes flux sur toute la vie (t0 = grounded, `v_start`=0 ou première valeur) et remplir les deux champs ; `None` si non résoluble.
  - Mettre à jour tous les littéraux `PerfStat { … }` (le compilateur les listera).
- `src/types.ts` : `interface PerfStat` → ajouter `return_annualized?: number | null; return_cumulative?: number | null;`.

- [ ] **Step 4: GREEN + build** — `cargo test --lib history:: -- --test-threads=1` + `cargo build`. Puis `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(history): money-weighted return (XIRR annualisé + cumulé) par fenêtre`

---

### Task 3: XIRR par compte d'investissement

**Files:**
- Modify: `src-tauri/src/history.rs` (calcul par compte) ou `commands/mod.rs` `build_dashboard_data`
- Modify: `src-tauri/src/commands/mod.rs` (`DashboardData` : `account_returns`)
- Modify: `src/types.ts` (`DashboardData.account_returns`)

**Interfaces:**
- Produces : `DashboardData.account_returns: HashMap<String, PerfStat>` — le rendement « Tout » par compte d'investissement (annualisé + cumulé), calculé sur la série `account_history[account]` + les entries du compte.

- [ ] **Step 1: Test** — fixture 1 compte PEA investi, asserter `account_returns["pea"].return_annualized` cohérent (réutiliser `account_history`).
- [ ] **Step 2: RED.**
- [ ] **Step 3: Implémenter** — pour chaque compte d'investissement : flux = `(premier_jour, −valeur_initiale)` + `(date, −contribution)` des entries du compte + `(today, +valeur_finale)` (valeurs depuis `account_history[account]`), `xirr(...)` + cumulé sur le span du compte. Assembler la map, la renvoyer via `compute_history` (nouveau membre du tuple, ou une fn dédiée) et la brancher dans `build_dashboard_data` → `DashboardData.account_returns`. Ajouter le champ `account_returns` à `DashboardData` + tous les littéraux + `src/types.ts`.
- [ ] **Step 4: GREEN** — cargo test --lib + tsc.
- [ ] **Step 5: Commit** — `feat(history): XIRR par compte d'investissement`

---

### Task 4: Toggle Annualisé/Cumulé + affichage global (Hero)

**Files:**
- Modify: `src/utils/chartSeries.ts` (helper de format rendement)
- Modify: `src/components/Hero.tsx` + `src/components/Hero.css` (pastille + affichage + caveat)
- Modify: le composant qui rend `Hero` (DashboardPage) — passe la période courante pour le caveat
- Test: `src/components/__tests__/Hero.*.test.tsx`

**Interfaces:**
- Consumes : `PerfStat.return_annualized`/`return_cumulative` (Task 2).

- [ ] **Step 1: Écrire les tests** — (a) `chartSeries` : un `formatReturn(stat, mode, period)` renvoie `+8,0 %/an` en Annualisé, `+26 %` en Cumulé, et `undefined`/fallback si null ; (b) Hero : la pastille bascule le mode + persiste (`scrat.return.mode`), le caveat apparaît en Annualisé+1M/3M. Modèle : `Hero.privacy.test.tsx` + le pattern netmode.
- [ ] **Step 2: RED.**
- [ ] **Step 3: Implémenter**
  - `chartSeries.ts` : `export type ReturnMode = "annualise" | "cumule";` + `export function formatReturn(stat, mode, period, ...)` : Annualisé → `return_annualized` suffixe ` %/an` ; Cumulé → `return_cumulative` suffixe ` %` ; fallback sur `gain_pct` si le XIRR est null. Un helper `isShortPeriod(period)` = period ∈ {"1M","3M"}.
  - `Hero.tsx` : état `returnMode` initialisé de `localStorage["scrat.return.mode"]` (défaut `"annualise"`) ; pastille clonée de `.hero-netmode` (deux boutons « Annualisé »/« Cumulé », `aria-pressed`, `setReturnMode` + persistance) placée dans `.hero-primary`, sous le bloc perf. Le `%` du bloc `.hero-sub` (ligne 74) devient `formatReturn(perf, returnMode, period)`. Caveat conditionnel (réutilise `.hero-net-note`) si `returnMode==="annualise" && isShortPeriod(period)`. Note explicative « Annualisé = rendement moyen par an. Cumulé = gain total sur la période affichée. ». `perfLabel` (« sur 1 an ») : masqué/raccourci quand on affiche « %/an » (évite « +8 %/an sur 1 an »).
  - Passer la `period` courante en prop au `Hero` (elle vit déjà dans le parent qui gère les onglets — `DashboardPage`).
  - CSS : la pastille Annualisé/Cumulé + veiller (mobile ~375px) à un gap si Net\* est aussi présent.
- [ ] **Step 4: GREEN** — `npx vitest run` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(hero): rendement XIRR + toggle Annualisé/Cumulé`

---

### Task 5: XIRR par compte sur la page détail

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx` (+ CSS si besoin)
- Modify: `src/AppDataContext.tsx` (exposer `accountReturns`)

**Interfaces:**
- Consumes : `DashboardData.account_returns` (Task 3), `formatReturn` (Task 4).

- [ ] **Step 1: Test** — un test de rendu asserte que la page d'un compte d'investissement affiche son rendement (mode annualisé par défaut).
- [ ] **Step 2: RED.**
- [ ] **Step 3: Implémenter** — `AppDataContext` porte `accountReturns` (depuis `data.account_returns`) ; `ComptesDetailPage` affiche, pour un compte d'investissement, `formatReturn(accountReturns[account.id], returnMode, "Tout")` dans le bloc résumé. (Réutilise le même `returnMode` persisté que le Hero.)
- [ ] **Step 4: GREEN** — vitest + tsc.
- [ ] **Step 5: Commit** — `feat(comptes): rendement XIRR par compte sur la page détail`

---

## Vérification finale
- Rust : `cargo test --lib -- --test-threads=1` vert.
- Front : `npx vitest run` + `npx tsc --noEmit` verts ; `npm run build` OK.
- Vérif manuelle (skill `verify`) : Hero affiche un rendement plausible, le toggle Annualisé/Cumulé bascule + persiste, caveat en 1M/3M annualisé, XIRR par compte sur la page détail. (Convention tests Rust : `--lib`, `--test-threads=1` ; ne pas lancer `cargo test` complet — débris `sync_*` déjà nettoyés mais garder `--lib`.)

## Notes de périmètre
- Pas de benchmark, pas de TWR, pas de XIRR par classe d'actif (v1).
- Le YTD (« Cette année ») reste tel quel (gain %), non annualisé.
- Décision confirmée : Cumulé dérivé du XIRR côté back (`(1+r)^T−1`).
