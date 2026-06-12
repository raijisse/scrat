# Topbar mobile-only + palette "aller à" (⌘K) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Supprimer la topbar sur desktop (le contenu commence en haut, façon app native), déplacer le bouton refresh dans la sidebar, et remplacer la fausse recherche par une vraie palette de navigation ⌘K.

**Architecture:** Changement CSS pur pour la topbar (masquée ≥600px, le composant reste monté). La sidebar gagne 3 props (`onRefresh`, `loading`, `onSearchClick`). Nouveau composant `SearchPalette` (overlay centré) qui filtre en mémoire comptes/positions/biens/pages depuis `useAppData()` et navigue via `useNavigate()`. État d'ouverture + raccourci ⌘K dans `AppShell`.

**Tech Stack:** React 18 + TypeScript, react-router-dom, vitest + @testing-library/react (jsdom), CSS vanilla avec tokens (`var(--…)`, thèmes Halo/Geek).

**Spec:** `docs/superpowers/specs/2026-06-03-topbar-removal-search-palette-design.md`

**Conventions repo:** travail directement sur `main` (pas de worktree/branche). Tests: `npm test` (vitest run). Type-check: `npx tsc --noEmit`.

---

### Task 1: Topbar masquée sur desktop (CSS pur)

**Files:**
- Modify: `src/components/Topbar.css`

Pas de test unitaire (changement CSS pur, jsdom n'applique pas les media queries). Vérification visuelle en Task 5.

- [ ] **Step 1: Masquer `.topbar` par défaut, la ré-afficher sous 600px**

Dans `src/components/Topbar.css`, modifier la règle de base `.topbar` (ajouter `display: none`, supprimer `display: flex` qui remonte dans le media query) :

```css
.topbar {
  display: none;
  justify-content: space-between;
  align-items: center;
  padding: 14px 24px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-primary);
  flex-shrink: 0;
}
```

Et dans le media query existant en fin de fichier, ré-afficher la barre :

```css
@media (max-width: 599px) {
  .topbar-burger { display: inline-flex; align-items: center; justify-content: center; }
  .topbar-search { display: none; }
  .topbar { display: flex; padding: 10px 14px; }
}
```

- [ ] **Step 2: Vérifier qu'aucun test ne casse**

Run: `npm test`
Expected: tous les tests existants PASS (aucun ne dépend du CSS).

- [ ] **Step 3: Commit**

```bash
git add src/components/Topbar.css
git commit -m "feat(shell): hide topbar on desktop, keep it mobile-only"
```

---

### Task 2: Bouton refresh ↻ dans le pied de la sidebar

**Files:**
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/Sidebar.css`
- Modify: `src/components/AppShell.tsx`
- Test: `src/components/__tests__/Sidebar.test.tsx`

- [ ] **Step 1: Écrire les tests qui échouent**

Dans `src/components/__tests__/Sidebar.test.tsx`, remplacer le helper `renderAt` pour accepter des props optionnelles, et ajouter un bloc de tests. Fichier complet après modification :

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "../Sidebar";
import type { ComponentProps } from "react";

function renderAt(path: string, extra?: Partial<ComponentProps<typeof Sidebar>>) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar onAddClick={() => {}} profiles={[]} currentProfile="" onProfileSwitch={() => {}} {...extra} />
    </MemoryRouter>,
  );
}

describe("Sidebar", () => {
  it("renders all five nav items", () => {
    renderAt("/");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Comptes")).toBeInTheDocument();
    expect(screen.getByText("Portfolio")).toBeInTheDocument();
    expect(screen.getByText("Patrimoine")).toBeInTheDocument();
    expect(screen.getByText("Badges")).toBeInTheDocument();
  });

  it("marks the Dashboard item as active on /", () => {
    renderAt("/");
    const link = screen.getByText("Dashboard").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Portfolio item as active on /portfolio", () => {
    renderAt("/portfolio");
    const link = screen.getByText("Portfolio").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("exposes an Add button", () => {
    renderAt("/");
    expect(screen.getByRole("button", { name: /Ajouter/i })).toBeInTheDocument();
  });

  describe("refresh button", () => {
    it("is absent when onRefresh is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /rafraîchir/i })).not.toBeInTheDocument();
    });

    it("calls onRefresh on click", () => {
      const onRefresh = vi.fn();
      renderAt("/", { onRefresh });
      fireEvent.click(screen.getByRole("button", { name: /rafraîchir/i }));
      expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it("is disabled while loading", () => {
      renderAt("/", { onRefresh: () => {}, loading: true });
      expect(screen.getByRole("button", { name: /rafraîchir/i })).toBeDisabled();
    });
  });
});
```

- [ ] **Step 2: Vérifier que les nouveaux tests échouent**

Run: `npm test -- Sidebar`
Expected: les 3 tests `refresh button` FAIL (« Unable to find role button /rafraîchir/ » pour les deux derniers ; le premier passe peut-être déjà — c'est normal, c'est un garde-fou).

- [ ] **Step 3: Implémenter le bouton dans `Sidebar.tsx`**

Dans `src/components/Sidebar.tsx`, étendre `Props` :

```tsx
interface Props {
  onAddClick: () => void;
  profiles: Profile[];
  currentProfile: string;
  onProfileSwitch: (id: string) => void;
  accountsCount?: number;
  onRefresh?: () => void;
  loading?: boolean;
}
```

Mettre à jour la signature :

```tsx
export function Sidebar({ onAddClick, profiles, currentProfile, onProfileSwitch, accountsCount, onRefresh, loading }: Props) {
```

Et remplacer le bloc `sidebar-foot` (lignes ~70-76) par :

```tsx
      <div className="sidebar-foot">
        <button className="sidebar-add" onClick={onAddClick}>
          <span className="sidebar-icon">+</span>
          <span>Ajouter</span>
        </button>
        <div className="sidebar-foot-row">
          <ThemeToggle />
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
      </div>
```

- [ ] **Step 4: Styles dans `Sidebar.css`**

Ajouter à la fin de la section foot (après `.sidebar-add:hover`) :

```css
.sidebar-foot-row {
  display: flex;
  gap: 6px;
}

.sidebar-foot-row .theme-toggle {
  flex: 1;
}

.sidebar-refresh {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  width: 32px;
  height: 32px;
  border-radius: 6px;
  cursor: pointer;
  font-family: var(--font-family);
  font-size: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all 0.15s;
}

.sidebar-refresh:hover {
  color: var(--violet);
  border-color: var(--violet-soft-border);
  background: var(--violet-soft-bg);
}

.sidebar-refresh:disabled {
  cursor: default;
  opacity: 0.6;
}

.sidebar-refresh-spinning {
  animation: sidebar-spin 0.8s linear infinite;
  pointer-events: none;
}

@keyframes sidebar-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
```

Puis dans le media query `@media (max-width: 899px)` existant, empiler verticalement (la sidebar fait 56px en mode tablette) — ajouter dans le bloc :

```css
  .sidebar-foot-row { flex-direction: column; }
```

Et dans `@media (max-width: 599px)` existant, revenir en ligne et masquer le ↻ (doublon avec celui de la topbar dans le drawer) — ajouter dans le bloc :

```css
  .sidebar-foot-row { flex-direction: row; }
  .sidebar-refresh { display: none; }
```

- [ ] **Step 5: Câbler dans `AppShell.tsx`**

Dans `src/components/AppShell.tsx`, passer les props à `<Sidebar>` (lignes ~59-65) :

```tsx
        <Sidebar
          onAddClick={() => { onAddClick(); setSidebarOpen(false); }}
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          accountsCount={accounts.length}
          onRefresh={() => reload()}
          loading={loading}
        />
```

- [ ] **Step 6: Vérifier que les tests passent**

Run: `npm test -- Sidebar`
Expected: tous PASS.

Run: `npx tsc --noEmit`
Expected: aucune erreur.

- [ ] **Step 7: Commit**

```bash
git add src/components/Sidebar.tsx src/components/Sidebar.css src/components/AppShell.tsx src/components/__tests__/Sidebar.test.tsx
git commit -m "feat(sidebar): refresh button in sidebar foot next to theme toggle"
```

---

### Task 3: Loupe ⌕ dans le brand de la sidebar

**Files:**
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/Sidebar.css`
- Test: `src/components/__tests__/Sidebar.test.tsx`

- [ ] **Step 1: Écrire le test qui échoue**

Ajouter dans le `describe("Sidebar")` de `src/components/__tests__/Sidebar.test.tsx` :

```tsx
  describe("search button", () => {
    it("is absent when onSearchClick is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /rechercher/i })).not.toBeInTheDocument();
    });

    it("calls onSearchClick on click", () => {
      const onSearchClick = vi.fn();
      renderAt("/", { onSearchClick });
      fireEvent.click(screen.getByRole("button", { name: /rechercher/i }));
      expect(onSearchClick).toHaveBeenCalledTimes(1);
    });
  });
```

- [ ] **Step 2: Vérifier qu'il échoue**

Run: `npm test -- Sidebar`
Expected: `calls onSearchClick on click` FAIL (« Unable to find role button /rechercher/ »).

- [ ] **Step 3: Implémenter la loupe**

Dans `src/components/Sidebar.tsx`, ajouter la prop :

```tsx
interface Props {
  onAddClick: () => void;
  profiles: Profile[];
  currentProfile: string;
  onProfileSwitch: (id: string) => void;
  accountsCount?: number;
  onRefresh?: () => void;
  loading?: boolean;
  onSearchClick?: () => void;
}
```

Signature :

```tsx
export function Sidebar({ onAddClick, profiles, currentProfile, onProfileSwitch, accountsCount, onRefresh, loading, onSearchClick }: Props) {
```

Remplacer le bloc brand (lignes ~25-28) par :

```tsx
      <div className="sidebar-brand">
        <div className="sidebar-mark">▲</div>
        <span className="sidebar-brandname">SCRAT</span>
        {onSearchClick && (
          <button
            type="button"
            className="sidebar-loupe"
            onClick={onSearchClick}
            aria-label="Rechercher"
            title="Aller à… (⌘K)"
          >
            ⌕
          </button>
        )}
      </div>
```

- [ ] **Step 4: Styles**

Dans `src/components/Sidebar.css`, modifier `.sidebar-brandname` pour pousser la loupe à droite :

```css
.sidebar-brandname {
  font-weight: 700;
  letter-spacing: 2px;
  color: var(--text-primary);
  font-size: 12px;
  flex: 1;
}
```

Ajouter après :

```css
.sidebar-loupe {
  background: transparent;
  border: none;
  color: var(--text-tertiary);
  font-size: 15px;
  cursor: pointer;
  padding: 2px 4px;
  font-family: var(--font-family);
  line-height: 1;
}

.sidebar-loupe:hover {
  color: var(--violet);
}
```

(En mode tablette 56px, `.sidebar-brandname` est déjà masqué par le media query existant — la loupe reste visible sous le mark, c'est voulu.)

- [ ] **Step 5: Vérifier que les tests passent**

Run: `npm test -- Sidebar`
Expected: tous PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/Sidebar.tsx src/components/Sidebar.css src/components/__tests__/Sidebar.test.tsx
git commit -m "feat(sidebar): search loupe button in brand row"
```

---

### Task 4: Composant `SearchPalette`

**Files:**
- Create: `src/components/SearchPalette.tsx`
- Create: `src/components/SearchPalette.css`
- Test: `src/components/__tests__/SearchPalette.test.tsx`

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `src/components/__tests__/SearchPalette.test.tsx` :

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [
      { id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
      { id: "el", label: "Épargne logement", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
    ],
    allPositions: [
      { id: "p1", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 10, avg_cost: 400 },
    ],
    properties: [
      { id: "b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
    ],
  }),
}));

import { SearchPalette } from "../SearchPalette";

function renderPalette(open = true, onClose = () => {}) {
  return render(
    <MemoryRouter>
      <SearchPalette open={open} onClose={onClose} />
    </MemoryRouter>,
  );
}

describe("SearchPalette", () => {
  beforeEach(() => { navigate.mockClear(); });

  it("renders nothing when closed", () => {
    const { container } = renderPalette(false);
    expect(container.firstChild).toBeNull();
  });

  it("shows the five pages when the query is empty", () => {
    renderPalette();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Comptes")).toBeInTheDocument();
    expect(screen.getByText("Portfolio")).toBeInTheDocument();
    expect(screen.getByText("Patrimoine")).toBeInTheDocument();
    expect(screen.getByText("Badges")).toBeInTheDocument();
  });

  it("filters accounts by label", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "pea" } });
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.queryByText("Appartement")).not.toBeInTheDocument();
  });

  it("matches accent-insensitively", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "epargne" } });
    expect(screen.getByText("Épargne logement")).toBeInTheDocument();
  });

  it("matches positions by ticker", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cw8" } });
    expect(screen.getByText(/CW8\.PA/)).toBeInTheDocument();
  });

  it("shows an empty state when nothing matches", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzzz" } });
    expect(screen.getByText(/aucun résultat/i)).toBeInTheDocument();
  });

  it("navigates to the account detail page on Enter and closes", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "pea" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/comptes/pea");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves the selection with ArrowDown before Enter", () => {
    renderPalette();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/comptes");
  });

  it("navigates on result click", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.click(screen.getByText("Portfolio"));
    expect(navigate).toHaveBeenCalledWith("/portfolio");
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on backdrop click", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.click(screen.getByTestId("palette-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Vérifier qu'ils échouent**

Run: `npm test -- SearchPalette`
Expected: FAIL — « Failed to resolve import "../SearchPalette" ».

- [ ] **Step 3: Implémenter le composant**

Créer `src/components/SearchPalette.tsx` :

```tsx
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import "./SearchPalette.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface PaletteItem {
  id: string;
  icon: string;
  label: string;
  kind: "page" | "compte" | "position" | "bien";
  to: string;
}

const PAGE_ITEMS: PaletteItem[] = [
  { id: "page-dashboard", icon: "◆", label: "Dashboard", kind: "page", to: "/" },
  { id: "page-comptes", icon: "▣", label: "Comptes", kind: "page", to: "/comptes" },
  { id: "page-portfolio", icon: "≡", label: "Portfolio", kind: "page", to: "/portfolio" },
  { id: "page-patrimoine", icon: "⌂", label: "Patrimoine", kind: "page", to: "/patrimoine" },
  { id: "page-badges", icon: "★", label: "Badges", kind: "page", to: "/badges" },
];

const MAX_RESULTS = 8;

/** Minuscules + suppression des accents : « Épargne » → « epargne ». */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function SearchPalette({ open, onClose }: Props) {
  const { accounts, allPositions, properties } = useAppData();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const items = useMemo<PaletteItem[]>(() => {
    const q = fold(query.trim());
    if (!q) return PAGE_ITEMS;
    const all: PaletteItem[] = [
      ...accounts.map((a): PaletteItem => ({
        id: `compte-${a.id}`, icon: "▣", label: a.label, kind: "compte", to: `/comptes/${a.id}`,
      })),
      ...allPositions.map((p): PaletteItem => ({
        id: `position-${p.id}`, icon: "≡", label: `${p.ticker} — ${p.label}`, kind: "position", to: "/portfolio",
      })),
      ...properties.map((p): PaletteItem => ({
        id: `bien-${p.id}`, icon: "⌂", label: p.label, kind: "bien", to: "/patrimoine",
      })),
      ...PAGE_ITEMS,
    ];
    return all.filter((item) => fold(item.label).includes(q)).slice(0, MAX_RESULTS);
  }, [query, accounts, allPositions, properties]);

  // Réinitialise la saisie à chaque ouverture.
  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
    }
  }, [open]);

  // La sélection repart en haut quand la requête change.
  useEffect(() => { setSelected(0); }, [query]);

  if (!open) return null;

  const go = (item: PaletteItem) => {
    navigate(item.to);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[selected]) go(items[selected]);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  return (
    <div className="palette-backdrop" data-testid="palette-backdrop" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-label="Aller à"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palette-input-row">
          <span className="palette-loupe">⌕</span>
          <input
            className="palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={items[selected]?.id}
            placeholder="Compte, position, bien, page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-results" id="palette-results" role="listbox">
          {items.length === 0 && <div className="palette-empty">Aucun résultat</div>}
          {items.map((item, i) => (
            <button
              key={item.id}
              id={item.id}
              type="button"
              role="option"
              aria-selected={i === selected}
              className={`palette-result${i === selected ? " palette-result-active" : ""}`}
              onClick={() => go(item)}
              onMouseEnter={() => setSelected(i)}
            >
              <span className="palette-icon">{item.icon}</span>
              <span className="palette-label">{item.label}</span>
              <span className="palette-kind">{item.kind}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Styles**

Créer `src/components/SearchPalette.css` :

```css
.palette-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 200;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 48px;
}

.palette {
  width: min(480px, calc(100vw - 32px));
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  overflow: hidden;
}

.palette-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
}

.palette-loupe {
  color: var(--text-tertiary);
  font-size: 14px;
}

.palette-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-family: var(--font-family);
  font-size: 13px;
}

.palette-input::placeholder {
  color: var(--text-tertiary);
}

.palette-input-row kbd {
  background: var(--bg-soft);
  border: 1px solid var(--border);
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 9px;
  color: var(--text-tertiary);
  font-family: var(--font-family);
}

.palette-results {
  padding: 6px;
  max-height: 320px;
  overflow-y: auto;
}

.palette-result {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-family: var(--font-family);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.palette-result-active {
  background: var(--bg-soft);
  color: var(--text-primary);
}

.palette-icon {
  width: 14px;
  text-align: center;
  opacity: 0.75;
}

.palette-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-kind {
  font-size: 8px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  color: var(--text-tertiary);
}

.palette-empty {
  padding: 14px;
  font-size: 11px;
  color: var(--text-tertiary);
  text-align: center;
}
```

(`z-index: 200` : au-dessus du drawer sidebar mobile qui est à `z-index: 100`.)

- [ ] **Step 5: Vérifier que les tests passent**

Run: `npm test -- SearchPalette`
Expected: les 11 tests PASS.

Run: `npx tsc --noEmit`
Expected: aucune erreur.

- [ ] **Step 6: Commit**

```bash
git add src/components/SearchPalette.tsx src/components/SearchPalette.css src/components/__tests__/SearchPalette.test.tsx
git commit -m "feat(search): SearchPalette component — filter accounts/positions/properties/pages"
```

---

### Task 5: Intégration dans `AppShell` (⌘K + loupe) et vérification visuelle

**Files:**
- Modify: `src/components/AppShell.tsx`

- [ ] **Step 1: Monter la palette et le raccourci ⌘K**

Dans `src/components/AppShell.tsx` :

Imports — ajouter `useEffect` et le composant :

```tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { SearchPalette } from "./SearchPalette";
import { useAppData } from "../AppDataContext";
import "./AppShell.css";
```

Dans le corps du composant, après `const [refreshing, setRefreshing] = useState(false);` :

```tsx
  const [searchOpen, setSearchOpen] = useState(false);

  // ⌘K / Ctrl+K ouvre/ferme la palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
```

Câbler la loupe sur `<Sidebar>` (ouvrir la palette ferme le drawer mobile) :

```tsx
        <Sidebar
          onAddClick={() => { onAddClick(); setSidebarOpen(false); }}
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          accountsCount={accounts.length}
          onRefresh={() => reload()}
          loading={loading}
          onSearchClick={() => { setSearchOpen(true); setSidebarOpen(false); }}
        />
```

Monter la palette juste avant la fermeture du `<div className="appshell">` (après `</div>` de `appshell-main`) :

```tsx
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
```

- [ ] **Step 2: Suite complète + type-check**

Run: `npm test`
Expected: tous PASS.

Run: `npx tsc --noEmit`
Expected: aucune erreur.

- [ ] **Step 3: Vérification visuelle**

Run: `npm run dev` puis ouvrir l'URL vite (desktop + simuler mobile via responsive mode) :

- Desktop : pas de topbar, contenu en haut, ↻ à côté du toggle de thème dans la sidebar, loupe ⌕ à droite de SCRAT.
- `⌘K` → palette centrée, champ vide → 5 pages, taper « pe » → compte filtré, Enter → page détail, Esc → ferme.
- Largeur 600–899px : sidebar 56px, toggle et ↻ empilés, loupe visible.
- Largeur <600px : topbar présente (burger + titre + ↻), ↻ absent du drawer, loupe dans le drawer ouvre la palette et ferme le drawer.
- Basculer thème Halo ⇄ Geek : la palette suit les tokens.

- [ ] **Step 4: Commit**

```bash
git add src/components/AppShell.tsx
git commit -m "feat(shell): wire SearchPalette — ⌘K shortcut and sidebar loupe"
```
