# Mode confidentialité (toggle œil) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Masquer tous les montants en € de l'app via un toggle œil (état persisté), pour consulter Scrat au travail sans révéler le capital.

**Architecture:** Un `PrivacyContext` (booléen `hidden`, persisté dans localStorage) alimente un hook `useMoney()` qui renvoie un formateur `money(n, currency)` : valeur formatée si visible, masque `•••• €` si masqué. Comme tous les montants passent par ce hook, basculer le contexte re-render et masque tout d'un coup (cartes, pages, axes et tooltips de charts). Un `PrivacyToggle` (œil) vit dans le pied de la sidebar.

**Tech Stack:** React 18 + TypeScript, react-router-dom, vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-06-05-privacy-mode-design.md`

**Conventions repo :** travail directement sur `main` (pas de worktree/branche). Tests : `npm test`. Type-check : `npx tsc --noEmit`. Build : `npm run build`.

### Refinement vs spec (deliberate)

La spec décrivait `money(x)` lisant `currency` depuis `useAppData()`. On utilise plutôt **`money(n, currency)`** dépendant **uniquement** de `usePrivacy()` (avec une valeur de contexte par défaut `hidden:false`). Raisons : (1) la migration devient un simple remplacement de token `formatCurrency` → `money` (mêmes arguments), (2) les composants gardent leur prop `currency` (pas de re-câblage des parents), (3) **les tests unitaires existants des composants passent sans modification** car sans provider, `hidden` vaut `false` et `money(n,currency) === formatCurrency(n,currency)`. On ne supprime donc PAS les props `currency` (contrairement à la note "nettoyage" de la spec) — gain de risque/diff.

---

### Task 1: PrivacyContext (état persisté) + montage dans App

**Files:**
- Create: `src/PrivacyContext.tsx`
- Modify: `src/App.tsx`
- Test: `src/__tests__/PrivacyContext.test.tsx`

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `src/__tests__/PrivacyContext.test.tsx` :

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PrivacyProvider, usePrivacy, PRIVACY_KEY } from "../PrivacyContext";

function Probe() {
  const { hidden, toggle } = usePrivacy();
  return (
    <div>
      <span data-testid="state">{hidden ? "hidden" : "visible"}</span>
      <button onClick={toggle}>flip</button>
    </div>
  );
}

describe("PrivacyContext", () => {
  beforeEach(() => { localStorage.clear(); });

  it("defaults to visible when nothing stored", () => {
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    expect(screen.getByTestId("state").textContent).toBe("visible");
  });

  it("reads the stored hidden state on mount", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    expect(screen.getByTestId("state").textContent).toBe("hidden");
  });

  it("toggle flips the state and persists it", () => {
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    fireEvent.click(screen.getByText("flip"));
    expect(screen.getByTestId("state").textContent).toBe("hidden");
    expect(localStorage.getItem(PRIVACY_KEY)).toBe("hidden");
    fireEvent.click(screen.getByText("flip"));
    expect(screen.getByTestId("state").textContent).toBe("visible");
    expect(localStorage.getItem(PRIVACY_KEY)).toBe("visible");
  });

  it("usePrivacy without a provider defaults to visible (no throw)", () => {
    render(<Probe />);
    expect(screen.getByTestId("state").textContent).toBe("visible");
  });
});
```

- [ ] **Step 2: Vérifier l'échec**

Run: `npm test -- PrivacyContext`
Expected: FAIL — « Failed to resolve import "../PrivacyContext" ».

- [ ] **Step 3: Implémenter le contexte**

Créer `src/PrivacyContext.tsx` :

```tsx
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

export const PRIVACY_KEY = "scrat_privacy";

interface PrivacyState {
  hidden: boolean;
  toggle: () => void;
}

// Valeur par défaut : visible. Permet à usePrivacy()/useMoney() de fonctionner
// hors provider (ex. tests unitaires de composants rendus isolément).
const PrivacyCtx = createContext<PrivacyState>({ hidden: false, toggle: () => {} });

function readStored(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(PRIVACY_KEY) === "hidden";
}

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<boolean>(() => readStored());

  const toggle = useCallback(() => {
    setHidden((h) => {
      const next = !h;
      localStorage.setItem(PRIVACY_KEY, next ? "hidden" : "visible");
      return next;
    });
  }, []);

  return <PrivacyCtx.Provider value={{ hidden, toggle }}>{children}</PrivacyCtx.Provider>;
}

export function usePrivacy(): PrivacyState {
  return useContext(PrivacyCtx);
}
```

- [ ] **Step 4: Monter le provider dans `App.tsx`**

Dans `src/App.tsx`, ajouter l'import :
```tsx
import { PrivacyProvider } from "./PrivacyContext";
```
Puis envelopper le contenu À L'INTÉRIEUR de `AppDataProvider` (pour que tous les consommateurs de montants soient sous les deux providers). Remplacer le corps du `return` de `App` :

```tsx
  return (
    <BrowserRouter>
      <AppDataProvider
        onMilestone={(msg) => setMilestoneMsg(msg)}
        onCoinCelebrate={() => setCoinTrigger((n) => n + 1)}
      >
        <PrivacyProvider>
          <CoinCelebration trigger={coinTrigger} />
          {milestoneMsg && (
            <MilestoneToast message={milestoneMsg} onDone={() => setMilestoneMsg(null)} />
          )}
          <AppOverlays />
          <AppShellRoutes />
        </PrivacyProvider>
      </AppDataProvider>
    </BrowserRouter>
  );
```

- [ ] **Step 5: Vérifier que tout passe**

Run: `npm test -- PrivacyContext` → 4 PASS.
Run: `npx tsc --noEmit` → clean.
Run: `npm test` → suite complète verte (90 + 4).

- [ ] **Step 6: Commit**

```bash
git add src/PrivacyContext.tsx src/App.tsx src/__tests__/PrivacyContext.test.tsx
git commit -m "feat(privacy): persisted PrivacyContext (hidden state)"
```

Note : ne PAS ajouter les fichiers non suivis sous `docs/superpowers/`.

---

### Task 2: hook `useMoney()`

**Files:**
- Create: `src/utils/money.ts`
- Test: `src/utils/__tests__/money.test.tsx`

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `src/utils/__tests__/money.test.tsx` :

```tsx
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { useMoney, MASK } from "../money";

function wrapper({ children }: { children: ReactNode }) {
  return <PrivacyProvider>{children}</PrivacyProvider>;
}

describe("useMoney", () => {
  it("formats the amount when visible", () => {
    localStorage.clear();
    const { result } = renderHook(() => useMoney(), { wrapper });
    // fr-FR currency formatting uses a narrow no-break space before €
    expect(result.current(1234, "EUR")).toContain("234");
    expect(result.current(1234, "EUR")).toContain("€");
  });

  it("returns the fixed mask when hidden", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(1234, "EUR")).toBe(MASK);
    expect(result.current(9_000_000, "USD")).toBe(MASK);
  });

  it("defaults currency to EUR", () => {
    localStorage.clear();
    const { result } = renderHook(() => useMoney(), { wrapper });
    expect(result.current(10)).toContain("€");
  });
});
```

- [ ] **Step 2: Vérifier l'échec**

Run: `npm test -- money`
Expected: FAIL — « Failed to resolve import "../money" ».

- [ ] **Step 3: Implémenter le hook**

Créer `src/utils/money.ts` :

```ts
import { useCallback } from "react";
import { formatCurrency } from "../utils";
import { usePrivacy } from "../PrivacyContext";

/** Masque de longueur fixe — aucun indice de grandeur. */
export const MASK = "•••• €";

/**
 * Renvoie un formateur de montant qui respecte le mode confidentialité :
 * la valeur formatée quand visible, MASK quand masqué.
 */
export function useMoney(): (n: number, currency?: string) => string {
  const { hidden } = usePrivacy();
  return useCallback(
    (n: number, currency: string = "EUR") => (hidden ? MASK : formatCurrency(n, currency)),
    [hidden],
  );
}
```

- [ ] **Step 4: Vérifier que tout passe**

Run: `npm test -- money` → 3 PASS.
Run: `npx tsc --noEmit` → clean.

- [ ] **Step 5: Commit**

```bash
git add src/utils/money.ts src/utils/__tests__/money.test.tsx
git commit -m "feat(privacy): useMoney() hook — mask amounts when hidden"
```

---

### Task 3: composant `PrivacyToggle` (œil) dans le pied de la sidebar

**Files:**
- Create: `src/components/PrivacyToggle.tsx`
- Create: `src/components/PrivacyToggle.css`
- Modify: `src/components/Sidebar.tsx`
- Test: `src/components/__tests__/PrivacyToggle.test.tsx`

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `src/components/__tests__/PrivacyToggle.test.tsx` :

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PrivacyProvider } from "../../PrivacyContext";
import { PrivacyToggle } from "../PrivacyToggle";

function renderToggle() {
  return render(<PrivacyProvider><PrivacyToggle /></PrivacyProvider>);
}

describe("PrivacyToggle", () => {
  beforeEach(() => { localStorage.clear(); });

  it("starts in 'masquer' state (amounts visible)", () => {
    renderToggle();
    expect(screen.getByRole("button", { name: /masquer les montants/i })).toBeInTheDocument();
  });

  it("flips the accessible label after a click", () => {
    renderToggle();
    fireEvent.click(screen.getByRole("button", { name: /masquer les montants/i }));
    expect(screen.getByRole("button", { name: /afficher les montants/i })).toBeInTheDocument();
  });

  it("reflects aria-pressed", () => {
    renderToggle();
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });
});
```

- [ ] **Step 2: Vérifier l'échec**

Run: `npm test -- PrivacyToggle`
Expected: FAIL — « Failed to resolve import "../PrivacyToggle" ».

- [ ] **Step 3: Implémenter le composant**

Créer `src/components/PrivacyToggle.tsx` (deux SVG œil / œil barré, style Feather) :

```tsx
import { usePrivacy } from "../PrivacyContext";
import "./PrivacyToggle.css";

export function PrivacyToggle() {
  const { hidden, toggle } = usePrivacy();
  return (
    <button
      type="button"
      className="privacy-toggle"
      onClick={toggle}
      aria-pressed={hidden}
      aria-label={hidden ? "Afficher les montants" : "Masquer les montants"}
      title={hidden ? "Afficher les montants" : "Masquer les montants"}
    >
      {hidden ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
          <line x1="1" y1="1" x2="23" y2="23" />
        </svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
    </button>
  );
}
```

- [ ] **Step 4: Styles**

Créer `src/components/PrivacyToggle.css` (calqué sur `.sidebar-refresh`, carré 32px) :

```css
.privacy-toggle {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  width: 32px;
  height: 32px;
  border-radius: 6px;
  cursor: pointer;
  font-family: var(--font-family);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all 0.15s;
}

.privacy-toggle:hover {
  color: var(--violet);
  border-color: var(--violet-soft-border);
  background: var(--violet-soft-bg);
}

.privacy-toggle:focus-visible {
  outline: 2px solid var(--violet);
  outline-offset: 2px;
}
```

- [ ] **Step 5: Insérer dans le pied de la sidebar**

Dans `src/components/Sidebar.tsx`, ajouter l'import en tête :
```tsx
import { PrivacyToggle } from "./PrivacyToggle";
```
Puis dans le `sidebar-foot-row`, insérer `<PrivacyToggle />` entre `<ThemeToggle />` et le bouton refresh. Le bloc devient :

```tsx
        <div className="sidebar-foot-row">
          <ThemeToggle />
          <PrivacyToggle />
          {onRefresh && (
            <button
              type="button"
              className={`sidebar-refresh${loading ? " sidebar-refresh-spinning" : ""}`}
              onClick={onRefresh}
              disabled={loading}
              aria-label="Rafraîchir les données"
              title="Rafraîchir les données"
            >
              ↻
            </button>
          )}
        </div>
```

- [ ] **Step 6: Vérifier que tout passe**

Run: `npm test -- PrivacyToggle` → 3 PASS.
Run: `npm test -- Sidebar` → toujours vert (PrivacyToggle utilise la valeur de contexte par défaut, rendu OK sans provider).
Run: `npx tsc --noEmit` → clean.

- [ ] **Step 7: Commit**

```bash
git add src/components/PrivacyToggle.tsx src/components/PrivacyToggle.css src/components/Sidebar.tsx src/components/__tests__/PrivacyToggle.test.tsx
git commit -m "feat(privacy): eye toggle in sidebar foot"
```

---

### Task 4: migrer les composants vers `money()`

**But :** dans chaque composant qui affiche des montants, router `formatCurrency` via le hook. Transformation **mécanique et iso-comportement** (sans provider masqué, sortie identique) :

1. Ajouter l'import : `import { useMoney } from "../utils/money";`
2. Si `formatCurrency` n'est plus utilisé directement, le retirer de l'import `from "../utils"` (garder les autres : `themeColor`, `startOfYearBalance`, `computeStreak`…). S'il reste utilisé hors hook (aucun cas connu ici), le garder.
3. En tête du corps du composant : `const money = useMoney();`
4. Remplacer chaque `formatCurrency(ARGS)` par `money(ARGS)` (mêmes arguments : `money(n, currency)`).

**Files (composants) :**
- Modify: `src/components/Hero.tsx`
- Modify: `src/components/AccountCard.tsx`
- Modify: `src/components/TotalCard.tsx`
- Modify: `src/components/NetWorthCard.tsx`
- Modify: `src/components/PropertyCard.tsx`
- Modify: `src/components/UltimateTargetCard.tsx`
- Modify: `src/components/MonthlyChart.tsx`
- Modify: `src/components/CompactBarChart.tsx`
- Modify: `src/components/GeoDonut.tsx`
- Modify: `src/components/YearlyCheckpoints.tsx`
- Modify: `src/components/NewYearBanner.tsx`

**Cas particuliers à respecter :**

- **`MonthlyChart.tsx`** : le composant principal `MonthlyChart` appelle `useMoney()` en tête et utilise `money(...)` dans ses formatters recharts (`tickFormatter`, `formatter={(value)=>[money(Number(value ?? 0), currency), "Total"]}`, et `label: \`Target ${money(totalTarget, currency)}\``). Le sous-composant **`ChartTooltip`** est lui aussi un composant React : y ajouter `const money = useMoney();` en tête et remplacer ses `formatCurrency(...)` par `money(...)`.
- **`CompactBarChart.tsx`** : signature `currency = "EUR"` conservée ; `const money = useMoney();` en tête, puis `money(active.value, currency)`, `money(diff, currency)`, `money(d.value, currency)`.
- Les autres composants : un seul `const money = useMoney();` en tête suffit (un seul composant exporté par fichier).

- [ ] **Step 1: Appliquer la transformation aux 11 fichiers**

Pour chaque fichier listé, appliquer les 4 étapes ci-dessus (+ cas particuliers). Ne PAS retirer les props `currency` des interfaces ni des parents — `money(n, currency)` les consomme toujours.

- [ ] **Step 2: Vérifier qu'aucun `formatCurrency` ne subsiste dans ces composants**

Run :
```bash
grep -rn "formatCurrency(" src/components/Hero.tsx src/components/AccountCard.tsx src/components/TotalCard.tsx src/components/NetWorthCard.tsx src/components/PropertyCard.tsx src/components/UltimateTargetCard.tsx src/components/MonthlyChart.tsx src/components/CompactBarChart.tsx src/components/GeoDonut.tsx src/components/YearlyCheckpoints.tsx src/components/NewYearBanner.tsx
```
Expected: aucune sortie (0 occurrence).

- [ ] **Step 3: Type-check + suite complète**

Run: `npx tsc --noEmit` → clean (vérifie notamment qu'aucun import `formatCurrency` orphelin ne reste — sinon le retirer).
Run: `npm test` → tous verts. Les tests unitaires existants (Hero, AccountCard, NetWorthCard, TotalCard, GeoDonut…) passent inchangés car sans provider `hidden=false` ⇒ `money(n,c) === formatCurrency(n,c)`.

- [ ] **Step 4: Commit**

```bash
git add src/components/Hero.tsx src/components/AccountCard.tsx src/components/TotalCard.tsx src/components/NetWorthCard.tsx src/components/PropertyCard.tsx src/components/UltimateTargetCard.tsx src/components/MonthlyChart.tsx src/components/CompactBarChart.tsx src/components/GeoDonut.tsx src/components/YearlyCheckpoints.tsx src/components/NewYearBanner.tsx
git commit -m "refactor(privacy): route component amounts through useMoney()"
```

---

### Task 5: migrer les pages + test d'intégration + vérif finale

**Files:**
- Modify: `src/pages/DashboardPage.tsx`
- Modify: `src/pages/PortfolioPage.tsx`
- Modify: `src/pages/ComptesDetailPage.tsx`
- Test: `src/components/__tests__/Hero.privacy.test.tsx` (nouveau)

- [ ] **Step 1: Appliquer la même transformation aux 3 pages**

Même recette que Task 4 (import `useMoney`, `const money = useMoney();` en tête du composant de page, `formatCurrency(x, currency)` → `money(x, currency)`, retirer `formatCurrency` de l'import `../utils` s'il devient inutilisé). Les pages obtiennent déjà `currency` via `useAppData()`.

- [ ] **Step 2: Vérifier qu'aucun `formatCurrency` ne subsiste dans tout le `src` (hors définition + hook)**

Run :
```bash
grep -rn "formatCurrency(" src --include="*.tsx"
```
Expected: aucune sortie.
Run :
```bash
grep -rn "formatCurrency" src --include="*.ts" --include="*.tsx" | grep -v "utils.ts:" | grep -v "money.ts"
```
Expected: aucune sortie (plus aucune référence hors la définition dans `utils.ts` et l'usage interne de `money.ts`).

- [ ] **Step 3: Test d'intégration — un montant se masque**

Créer `src/components/__tests__/Hero.privacy.test.tsx` :

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { Hero } from "../Hero";
import { MASK } from "../../utils/money";

function renderHero() {
  return render(
    <PrivacyProvider>
      <Hero netWorth={142350} currency="EUR" annualPctText="67%" objectiveLabel="2031" />
    </PrivacyProvider>,
  );
}

describe("Hero privacy", () => {
  beforeEach(() => { localStorage.clear(); });

  it("shows the real amount when visible", () => {
    renderHero();
    expect(screen.getByText(/142/)).toBeInTheDocument();
    expect(screen.queryByText(MASK)).not.toBeInTheDocument();
  });

  it("shows the mask when privacy is enabled", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHero();
    expect(screen.getByText(MASK)).toBeInTheDocument();
    expect(screen.queryByText(/142/)).not.toBeInTheDocument();
  });

  it("keeps non-monetary values visible when hidden", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHero();
    expect(screen.getByText("67%")).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
  });
});
```

- [ ] **Step 4: Vérifier que tout passe**

Run: `npm test -- Hero.privacy` → 3 PASS.
Run: `npx tsc --noEmit` → clean.
Run: `npm test` → suite complète verte.
Run: `npm run build` → succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/pages/DashboardPage.tsx src/pages/PortfolioPage.tsx src/pages/ComptesDetailPage.tsx src/components/__tests__/Hero.privacy.test.tsx
git commit -m "refactor(privacy): route page amounts through useMoney() + integration test"
```
