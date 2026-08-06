# Rendement — lisibilité v2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rendre l'affichage du rendement money-weighted lisible et honnête : cumulé par défaut partout, annualisé (« ≈ X %/an ») en ligne secondaire uniquement sur un span > 1 an, span réel toujours visible, onglets clampés marqués, caveat déclenché par le span, suppression du toggle.

**Architecture :** Le calcul XIRR (`history.rs`) est inchangé — on ajoute seulement `return_span_days` à `PerfStat`. Toute la logique de présentation vit côté front (`chartSeries.ts` helpers → `Hero.tsx` / `PeriodTabs.tsx` / `DashboardPage.tsx` / `ComptesDetailPage.tsx`).

**Tech Stack :** Rust (Axum/Tauri), React/TS, vitest, cargo.

## Global Constraints
- **Seuil = 365 jours.** Annualisé affiché **uniquement si** `return_span_days > 365` ; jamais sinon.
- **Cumulé = titre partout** : `return_cumulative` (repli `gain_pct` si null), **1 décimale**, virgule FR, « +X,X % ».
- **Annualisé = ligne secondaire**, `return_annualized` **arrondi entier**, préfixe « ≈ », « ≈ +X %/an ».
- **Span réel toujours affiché** près du rendement (via `perfLabel` conservé + caveat).
- **Onglet clampé** (1M/3M/1A) ⟺ `perf[p].return_span_days === perf.all.return_span_days` (la fenêtre s'est ramenée au début des données). « Tout » n'est jamais marqué.
- **Caveat** calme (réutilise `.hero-net-note`) si `return_span_days < 365`.
- **« Cette année »** : garder « +€ épargnés », **couper la perf % YTD**.
- **Supprimer** : le toggle Annualisé/Cumulé, `localStorage["scrat.return.mode"]`, le type `ReturnMode`, `formatReturn(stat, mode)`, `isShortPeriod`, le CSS `.hero-returnmode`.
- Le **calcul XIRR n'est pas modifié**.
- Tests : Rust `cargo test --lib -- --test-threads=1` ; front `npx vitest run` + `npx tsc --noEmit`.

---

### Task 1: `return_span_days` exposé sur `PerfStat` (Rust)

**Files:**
- Modify: `src-tauri/src/history.rs` (struct `PerfStat` + closure `window_perf` + `account_returns` + un test)
- Modify: `src/types.ts` (`interface PerfStat`)

**Interfaces:**
- Produces : `PerfStat.return_span_days: Option<i64>` — jours entre le début de fenêtre effectif (`w_start` / `grounded`) et `today`, quand un rendement est calculé.

- [ ] **Step 1: Test** (dans `mod tests` de `history.rs`) — sur la fixture `period_perf_all_cumulative_compounds_over_multiple_years` (2 ans) et `period_perf_exposes_money_weighted_return` (1 an), asserter le span :

```rust
    #[test]
    fn perf_exposes_span_days() {
        // 1000 € il y a 2 ans, 1210 € aujourd'hui.
        let mut data = invest_data();
        data.entries.push(Entry {
            id: "e0".into(), account_id: "pea".into(), date: d("2024-06-11"),
            contribution: 0.0, balance: 1000.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        });
        data.entries.push(Entry {
            id: "e1".into(), account_id: "pea".into(), date: d("2026-06-11"),
            contribution: 0.0, balance: 1210.0, deductible: false,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        });
        let today = d("2026-06-11");
        let (_, perf, _) = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today);
        assert_eq!(perf.all.unwrap().return_span_days, Some(730)); // 2 ans
        let account_history = compute_history(&data, &PriceHistory::default(), &HashMap::new(), today).2;
        let returns = account_returns(&data, &account_history, today);
        assert_eq!(returns.get("pea").unwrap().return_span_days, Some(730));
    }
```

- [ ] **Step 2: RED** — `cd src-tauri && cargo test --lib history::tests::perf_exposes_span_days` → échec (champ absent).

- [ ] **Step 3: Implémenter**
  - `PerfStat` : ajouter `#[serde(default)] pub return_span_days: Option<i64>,`.
  - Dans `window_perf` : `let span_days = (today - w_start).num_days();` et dans le `PerfStat { … }` retourné : `return_span_days: Some(span_days)`. (Réutiliser pour `span_years = span_days as f64 / 365.0`.)
  - Dans `account_returns` : `let span_days = (today - grounded).num_days();` → `return_span_days: Some(span_days)` (réutiliser pour `span_years`).
  - `lifetime_only_perf` : `return_span_days: None` dans son littéral (rempli par la greffe `all` via `window_perf(start)`).
  - Mettre à jour tout autre littéral `PerfStat { … }` signalé par le compilateur.
  - `src/types.ts` : `interface PerfStat` → `return_span_days?: number | null;`.

- [ ] **Step 4: GREEN + build** — `cargo test --lib history:: -- --test-threads=1` (dont le nouveau test + tous les `period_perf_*`/`account_returns_*` inchangés) + `cargo build` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `git add src-tauri/src/history.rs src/types.ts && git commit -m "feat(history): expose return_span_days sur PerfStat"`

---

### Task 2: Helpers de présentation (chartSeries.ts)

**Files:**
- Modify: `src/utils/chartSeries.ts`
- Modify: `src/utils/__tests__/chartSeries.test.ts`

**Interfaces:**
- Consumes : `PerfStat.return_span_days`, `return_cumulative`, `return_annualized`, `gain_pct`.
- Produces : `isShortSpan(stat)`, `showAnnualized(stat)`, `returnSpanLabel(stat)`, `formatCumulative(stat)`, `formatAnnualized(stat)`, `clampedPeriods(periodPerf)`.
- Removes : `ReturnMode`, `formatReturn(stat, mode)`, `isShortPeriod`.

- [ ] **Step 1: Tests** (`chartSeries.test.ts`) :

```ts
  const s = (o: Partial<PerfStat>): PerfStat => ({ gain_eur: 0, gain_pct: null, ...o });
  it("isShortSpan / showAnnualized au seuil 365", () => {
    expect(isShortSpan(s({ return_span_days: 364 }))).toBe(true);
    expect(isShortSpan(s({ return_span_days: 365 }))).toBe(false);
    expect(showAnnualized(s({ return_span_days: 365, return_annualized: 8 }))).toBe(false);
    expect(showAnnualized(s({ return_span_days: 366, return_annualized: 8 }))).toBe(true);
    expect(showAnnualized(s({ return_span_days: 800, return_annualized: null }))).toBe(false);
  });
  it("formatCumulative (1 déc) / formatAnnualized (entier, ≈)", () => {
    expect(formatCumulative(s({ return_cumulative: 5.83 }))).toBe("+5,8 %");
    expect(formatCumulative(s({ return_cumulative: null, gain_pct: 9 }))).toBe("+9,0 %"); // repli
    expect(formatCumulative(s({ return_cumulative: null, gain_pct: null }))).toBeUndefined();
    expect(formatAnnualized(s({ return_annualized: 8.4 }))).toBe("≈ +8 %/an");
  });
  it("returnSpanLabel", () => {
    expect(returnSpanLabel(s({ return_span_days: 62 }))).toBe("2 mois");
    expect(returnSpanLabel(s({ return_span_days: 730 }))).toBe("2 ans");
    expect(returnSpanLabel(s({ return_span_days: null }))).toBeUndefined();
  });
  it("clampedPeriods marque 1M/3M/1A ramenés au span de Tout", () => {
    const pp = { m1: s({ return_span_days: 62 }), m3: s({ return_span_days: 62 }),
                 y1: s({ return_span_days: 62 }), ytd: null, all: s({ return_span_days: 62 }) };
    const c = clampedPeriods(pp as any);
    expect(c.has("1M")).toBe(true); expect(c.has("1A")).toBe(true);
  });
```

- [ ] **Step 2: RED** — `npx vitest run src/utils/__tests__/chartSeries.test.ts` → échec (symboles absents / anciens).

- [ ] **Step 3: Implémenter** — retirer `ReturnMode`, `formatReturn`, `isShortPeriod` ; ajouter :

```ts
export function isShortSpan(stat: PerfStat | null | undefined): boolean {
  return stat?.return_span_days != null && stat.return_span_days < 365;
}
export function showAnnualized(stat: PerfStat | null | undefined): boolean {
  return stat?.return_span_days != null && stat.return_span_days > 365 && stat.return_annualized != null;
}
export function returnSpanLabel(stat: PerfStat | null | undefined): string | undefined {
  const dd = stat?.return_span_days;
  if (dd == null) return undefined;
  if (dd < 365) return `${Math.max(1, Math.round(dd / 30))} mois`;
  const y = Math.round(dd / 365);
  return y <= 1 ? "1 an" : `${y} ans`;
}
export function formatCumulative(stat: PerfStat | null | undefined): string | undefined {
  const v = stat?.return_cumulative ?? stat?.gain_pct;
  if (v == null) return undefined;
  return `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")} %`;
}
export function formatAnnualized(stat: PerfStat | null | undefined): string | undefined {
  const r = stat?.return_annualized;
  if (r == null) return undefined;
  return `≈ ${r >= 0 ? "+" : ""}${Math.round(r)} %/an`;
}
export function clampedPeriods(pp: PeriodPerf | null | undefined): Set<Period> {
  const out = new Set<Period>();
  const all = pp?.all?.return_span_days;
  if (pp == null || all == null) return out;
  (["1M", "3M", "1A"] as Period[]).forEach((p) => {
    const dd = pp[periodKey(p)]?.return_span_days;
    if (dd != null && dd === all) out.add(p);
  });
  return out;
}
```

- [ ] **Step 4: GREEN** — `npx vitest run src/utils/__tests__/chartSeries.test.ts` + `npx tsc --noEmit` (⚠️ tsc va casser sur Hero/ComptesDetailPage qui importent les symboles retirés — c'est attendu, Tasks 3 & 5 corrigent ; ne PAS re-câbler ici. Vérifier seulement que `chartSeries.ts` + son test compilent isolément via vitest).
- [ ] **Step 5: Commit** — `git add src/utils/chartSeries.ts src/utils/__tests__/chartSeries.test.ts && git commit -m "feat(chartSeries): helpers rendement span-aware (cumulé/annualisé/clamp)"`

---

### Task 3: Hero — titre cumulé + span + annualisé secondaire + caveat (suppression toggle)

**Files:**
- Modify: `src/components/Hero.tsx`, `src/components/Hero.css`
- Modify: `src/components/__tests__/Hero.test.tsx`

**Interfaces:**
- Consumes : les helpers de Task 2 ; `perf: PerfStat`, `period?: Period`, `perfLabel?: string`.

- [ ] **Step 1: Tests** (`Hero.test.tsx` — remplacer les tests toggle/perfLabel-suppression de X4) :

```tsx
  const longPerf = { gain_eur: 8240, gain_pct: 5.8, return_cumulative: 26, return_annualized: 8, return_span_days: 730 };
  const shortPerf = { gain_eur: 8240, gain_pct: 5.8, return_cumulative: 5.8, return_annualized: 35, return_span_days: 62 };

  it("titre cumulé + span court : pas de %/an, caveat présent", () => {
    render(<Hero netWorth={1000} currency="EUR" annualPctText="—" perf={shortPerf} perfLabel="depuis le 28 mai" period="1A" />);
    expect(screen.getByText(/\+5,8 %/)).toBeInTheDocument();
    expect(screen.queryByText(/%\/an/)).not.toBeInTheDocument();       // annualisé masqué < 1 an
    expect(screen.getByText(/recul/i)).toBeInTheDocument();            // caveat span-aware
    expect(screen.queryByText("Annualisé")).not.toBeInTheDocument();   // toggle supprimé
    expect(screen.getByText(/depuis le 28 mai/)).toBeInTheDocument();  // perfLabel toujours visible
  });
  it("span pluriannuel : cumulé en titre + ligne secondaire ≈ %/an, pas de caveat", () => {
    render(<Hero netWorth={1000} currency="EUR" annualPctText="—" perf={longPerf} perfLabel="depuis l'origine" period="Tout" />);
    expect(screen.getByText(/\+26,0 %/)).toBeInTheDocument();
    expect(screen.getByText(/≈ \+8 %\/an/)).toBeInTheDocument();
    expect(screen.queryByText(/recul/i)).not.toBeInTheDocument();
  });
```

- [ ] **Step 2: RED** — `npx vitest run src/components/__tests__/Hero.test.tsx`.

- [ ] **Step 3: Implémenter**
  - Retirer : import `formatReturn, isShortPeriod, ReturnMode` → importer `formatCumulative, formatAnnualized, isShortSpan, showAnnualized, returnSpanLabel` ; supprimer `RETURN_KEY`, l'état `returnMode`, `setMode2`, la pastille `.hero-netmode hero-returnmode`, l'ancien caveat `isShortPeriod`.
  - Bloc perf (`.hero-sub`) :
    ```tsx
    {perf && (
      <div className="hero-sub">
        <b className={perf.gain_eur >= 0 ? "positive" : "negative"}>
          {perf.gain_eur >= 0 ? "+" : ""}{money(perf.gain_eur, currency)}
          {cumulativeText ? ` · ${cumulativeText}` : ""}
        </b>{perfLabel ? ` ${perfLabel}` : ""}
      </div>
    )}
    {perf && showAnnualized(perf) && (
      <div className="hero-return-annual">{formatAnnualized(perf)} · rythme annuel</div>
    )}
    {perf && isShortSpan(perf) && (
      <div className="hero-net-note">Basé sur ~{returnSpanLabel(perf)} de recul — le rythme annuel s'affichera à partir d'un an de suivi.</div>
    )}
    ```
    avec `const cumulativeText = formatCumulative(perf);`. **Le `perfLabel` n'est plus jamais masqué.**
  - Bloc « Cette année » : retirer la partie `ytdPerf` (garder `ytdSavings`). (Le prop `ytdPerf` peut rester dans l'interface, non utilisé — Task 4 arrête de le passer.)
  - `Hero.css` : supprimer `.hero-returnmode` ; ajouter `.hero-return-annual { font-size: 12px; color: var(--ink-3, #8b87a3); margin-top: 2px; }` (ton discret, cohérent charte).
- [ ] **Step 4: GREEN** — `npx vitest run src/components/__tests__/Hero.test.tsx` + `npx tsc --noEmit` (Hero doit compiler ; ComptesDetailPage encore cassé → Task 5).
- [ ] **Step 5: Commit** — `git add src/components/Hero.tsx src/components/Hero.css src/components/__tests__/Hero.test.tsx && git commit -m "feat(hero): rendement cumulé par défaut + annualisé secondaire + caveat span-aware (retire le toggle)"`

---

### Task 4: Onglets clampés marqués + coupe perf % YTD (PeriodTabs + DashboardPage)

**Files:**
- Modify: `src/components/PeriodTabs.tsx`, `src/components/__tests__/PeriodTabs.test.tsx`
- Modify: `src/pages/DashboardPage.tsx`

**Interfaces:**
- Consumes : `clampedPeriods` (Task 2).
- `PeriodTabs` gagne une prop optionnelle `clamped?: Set<Period>` (rétro-compatible).

- [ ] **Step 1: Test** (`PeriodTabs.test.tsx`) :

```tsx
  it("marque les onglets clampés", () => {
    const { container } = render(
      <PeriodTabs value="1A" onChange={() => {}} clamped={new Set(["1A"]) as Set<Period>} />,
    );
    const btn = screen.getByRole("button", { name: /1A/ });
    expect(btn.className).toMatch(/clamp/);
  });
```

- [ ] **Step 2: RED** — `npx vitest run src/components/__tests__/PeriodTabs.test.tsx`.

- [ ] **Step 3: Implémenter**
  - `PeriodTabs.tsx` : accepter `clamped?: Set<Period>` ; pour chaque onglet `p`, si `clamped?.has(p)`, ajouter la classe `period-tab-clamp` + un marqueur `·` (aria-label « fenêtre ramenée au début des données ») et `title`. (Ne rien changer sans la prop.)
  - `PeriodTabs.css` (ou inline) : `.period-tab-clamp { opacity: .7; }` + le point en `color: var(--warn, #b7791f)`.
  - `DashboardPage.tsx` : `import { clampedPeriods } from "../utils/chartSeries";` ; `const clamped = clampedPeriods(periodPerf);` ; `periodTabs={<PeriodTabs value={period} onChange={setPeriod} clamped={clamped} />}` ; **retirer `ytdPerf={…}`** du `<Hero>` (le bloc perf % YTD est supprimé).
- [ ] **Step 4: GREEN** — `npx vitest run` (suite entière) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `git add src/components/PeriodTabs.tsx src/components/PeriodTabs.css src/components/__tests__/PeriodTabs.test.tsx src/pages/DashboardPage.tsx && git commit -m "feat(dashboard): onglets clampés marqués + coupe la perf % YTD"`

---

### Task 5: Rendement par compte (ComptesDetailPage)

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx`
- Modify: `src/pages/__tests__/ComptesDetailPage.test.tsx`

**Interfaces:**
- Consumes : `accountReturns` (déjà câblé), helpers Task 2.

- [ ] **Step 1: Test** (`ComptesDetailPage.test.tsx`) — mettre à jour l'assertion X5 : compte investi avec `{ return_cumulative: 12.5, return_annualized: 8, return_span_days: 800, gain_eur: 1000, gain_pct: 12.5 }` → la page affiche `+12,5 %` (cumulé) ET `≈ +8 %/an` (span > 1 an). Un compte avec `return_span_days: 60` → cumulé seul, pas de `%/an`.

- [ ] **Step 2: RED** — `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx`.

- [ ] **Step 3: Implémenter** — retirer la lecture `localStorage["scrat.return.mode"]` et l'appel `formatReturn(stat, mode)`. À la place :
  ```tsx
  const accStat = isInvestmentAccount ? accountReturns[account.id] : undefined;
  const accCumul = formatCumulative(accStat);
  const accAnnual = showAnnualized(accStat) ? formatAnnualized(accStat) : undefined;
  const accSpan = returnSpanLabel(accStat);
  ```
  Rendu (seulement si `accCumul`) : un bloc libellé « Rendement » avec `{accCumul}{accSpan ? ` · ${accSpan}` : ""}` + si `accAnnual`, une petite ligne `{accAnnual} · rythme annuel`. Garder le `title` explicatif (money-weighted depuis l'ouverture).
- [ ] **Step 4: GREEN** — `npx vitest run` (suite entière) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `git add src/pages/ComptesDetailPage.tsx src/pages/__tests__/ComptesDetailPage.test.tsx && git commit -m "feat(comptes): rendement par compte cumulé + span + annualisé si >1 an"`

---

## Vérification finale
- Rust : `cargo test --lib -- --test-threads=1` vert.
- Front : `npx vitest run` + `npx tsc --noEmit` verts.
- Recherche de résidus : plus aucune occurrence de `scrat.return.mode`, `ReturnMode`, `formatReturn`, `isShortPeriod`, `.hero-returnmode`, `hero-netmode hero-returnmode`.
- Vérif visuelle (utilisateur, après rebuild Mac) : titre cumulé + span partout ; onglets 1A/Tout/3M identiques mais marqués « clampés » ; caveat calme sur historique court ; « ≈ %/an » seulement sur Tout pluriannuel ; « Cette année » = épargnés seuls.
