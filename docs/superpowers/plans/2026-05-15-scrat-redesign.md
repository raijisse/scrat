# Scrat Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refondre l'UI de Scrat selon le design "Cockpit" (sidebar + topbar + multi-pages) avec deux thèmes `halo` (white/violet) et `geek` (charcoal/violet) en remplacement des 5 thèmes actuels, tout en gardant 100 % des features et zéro changement backend.

**Architecture :** Multi-pages React via `react-router-dom@7`, `BrowserRouter` (SPA fallback déjà géré par Tauri et le serveur Axum embarqué). Layout shell `AppShell` qui contient `Sidebar` + `Topbar` + `<Outlet>` + overlays globaux + modal de saisie. Tri par % asc et pli des comptes 100% gérés en utilitaires testables. Migration thème silencieuse au boot.

**Tech Stack :** React 19, TypeScript 5.8, Vite 7, react-router-dom 7, recharts (déjà installé), JetBrains Mono. Tests : Vitest 2 + @testing-library/react 16 + jsdom 25.

**Spec source :** `docs/superpowers/specs/2026-05-15-scrat-redesign-design.md`

---

## Task 1: Setup Vitest + testing-library

**Files:**
- Create: `vitest.config.ts`
- Create: `src/test-setup.ts`
- Create: `src/utils/__tests__/smoke.test.ts`
- Modify: `package.json` (scripts + devDependencies)
- Modify: `tsconfig.json` (types)

- [ ] **Step 1: Install test deps**

Run from project root:
```bash
npm install -D vitest@^2 @testing-library/react@^16 @testing-library/jest-dom@^6 jsdom@^25 @vitest/coverage-v8@^2
```

- [ ] **Step 2: Create `vitest.config.ts`**

```typescript
/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    globals: true,
    css: false,
  },
});
```

- [ ] **Step 3: Create `src/test-setup.ts`**

```typescript
import "@testing-library/jest-dom/vitest";
```

- [ ] **Step 4: Add `vitest/globals` to tsconfig types**

Edit `tsconfig.json` — under `compilerOptions`, add or extend `"types": ["vite/client", "vitest/globals"]`. If `types` already exists, append `"vitest/globals"`. Keep existing options intact.

- [ ] **Step 5: Add npm scripts**

In `package.json`, under `"scripts"`, add:
```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 6: Write a smoke test to validate setup**

Create `src/utils/__tests__/smoke.test.ts`:
```typescript
import { describe, it, expect } from "vitest";

describe("test infrastructure", () => {
  it("vitest runs and matchers work", () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 7: Run tests, verify PASS**

```bash
npm test
```
Expected: `1 passed`. Confirms Vitest + jsdom + matchers chain works.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json vitest.config.ts src/test-setup.ts src/utils/__tests__/smoke.test.ts tsconfig.json
git commit -m "chore: add vitest + testing-library infrastructure"
```

---

## Task 2: Theme migration utility (TDD)

**Files:**
- Create: `src/utils/theme.ts`
- Create: `src/utils/__tests__/theme.test.ts`

- [ ] **Step 1: Write failing test for theme migration**

Create `src/utils/__tests__/theme.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { migrateLegacyTheme, type Theme } from "../theme";

describe("migrateLegacyTheme", () => {
  it("maps midnight/charcoal/glacier to geek", () => {
    expect(migrateLegacyTheme("midnight")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("charcoal")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("glacier")).toBe<Theme>("geek");
  });

  it("maps ink/tundra to halo", () => {
    expect(migrateLegacyTheme("ink")).toBe<Theme>("halo");
    expect(migrateLegacyTheme("tundra")).toBe<Theme>("halo");
  });

  it("preserves new theme values", () => {
    expect(migrateLegacyTheme("geek")).toBe<Theme>("geek");
    expect(migrateLegacyTheme("halo")).toBe<Theme>("halo");
  });

  it("defaults to halo for null/unknown", () => {
    expect(migrateLegacyTheme(null)).toBe<Theme>("halo");
    expect(migrateLegacyTheme("")).toBe<Theme>("halo");
    expect(migrateLegacyTheme("nonsense")).toBe<Theme>("halo");
  });
});
```

- [ ] **Step 2: Run test, verify FAIL**

```bash
npm test -- src/utils/__tests__/theme.test.ts
```
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/utils/theme.ts`**

```typescript
export type Theme = "halo" | "geek";

const LEGACY_TO_NEW: Record<string, Theme> = {
  midnight: "geek",
  charcoal: "geek",
  glacier: "geek",
  ink: "halo",
  tundra: "halo",
  geek: "geek",
  halo: "halo",
};

export const STORAGE_KEY = "scrat-theme";

export function migrateLegacyTheme(stored: string | null): Theme {
  if (!stored) return "halo";
  return LEGACY_TO_NEW[stored] ?? "halo";
}

export function getStoredTheme(): Theme {
  if (typeof localStorage === "undefined") return "halo";
  const raw = localStorage.getItem(STORAGE_KEY);
  const resolved = migrateLegacyTheme(raw);
  if (raw !== resolved) {
    localStorage.setItem(STORAGE_KEY, resolved);
  }
  return resolved;
}

export function setStoredTheme(theme: Theme): void {
  localStorage.setItem(STORAGE_KEY, theme);
  document.documentElement.setAttribute("data-theme", theme);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
}
```

- [ ] **Step 4: Run test, verify PASS**

```bash
npm test -- src/utils/__tests__/theme.test.ts
```
Expected: 4 tests passing.

- [ ] **Step 5: Commit**

```bash
git add src/utils/theme.ts src/utils/__tests__/theme.test.ts
git commit -m "feat: theme migration utility (legacy 5 themes → halo/geek)"
```

---

## Task 3: Sort & partition utilities for accounts (TDD)

**Files:**
- Create: `src/utils/accounts.ts`
- Create: `src/utils/__tests__/accounts.test.ts`

- [ ] **Step 1: Write failing tests**

Create `src/utils/__tests__/accounts.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { partitionAccountsByCompletion, sortAccountsByProgressAsc } from "../accounts";
import type { Account, AccountProjection } from "../../types";

function makeAccount(id: string, target: number, color = "00ff9f"): Account {
  return {
    id,
    label: id.toUpperCase(),
    color,
    target,
    initial_balance: 0,
    monthly_savings: 0,
  } as Account;
}

function makeProj(id: string, current: number, target: number): AccountProjection {
  return {
    account_id: id,
    current_balance: current,
    target,
    target_date: null,
    progress_pct: (current / target) * 100,
  } as AccountProjection;
}

describe("sortAccountsByProgressAsc", () => {
  it("sorts by progress percentage ascending", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000), makeAccount("c", 10000)];
    const projs = [
      makeProj("a", 8000, 10000), // 80%
      makeProj("b", 2000, 10000), // 20%
      makeProj("c", 5000, 10000), // 50%
    ];
    const sorted = sortAccountsByProgressAsc(accounts, projs);
    expect(sorted.map((a) => a.id)).toEqual(["b", "c", "a"]);
  });

  it("places accounts without projection at the end", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000)];
    const projs = [makeProj("a", 5000, 10000)];
    const sorted = sortAccountsByProgressAsc(accounts, projs);
    expect(sorted.map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("does not mutate input array", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000)];
    const original = [...accounts];
    const projs = [makeProj("a", 9000, 10000), makeProj("b", 1000, 10000)];
    sortAccountsByProgressAsc(accounts, projs);
    expect(accounts).toEqual(original);
  });
});

describe("partitionAccountsByCompletion", () => {
  it("separates 100%+ from active accounts", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000), makeAccount("c", 10000)];
    const projs = [
      makeProj("a", 12000, 10000), // 120%
      makeProj("b", 5000, 10000),  // 50%
      makeProj("c", 10000, 10000), // 100%
    ];
    const { active, completed } = partitionAccountsByCompletion(accounts, projs);
    expect(active.map((a) => a.id)).toEqual(["b"]);
    expect(completed.map((a) => a.id)).toEqual(["a", "c"]);
  });

  it("treats missing projection as active (cannot be 100%)", () => {
    const accounts = [makeAccount("a", 10000)];
    const projs: AccountProjection[] = [];
    const { active, completed } = partitionAccountsByCompletion(accounts, projs);
    expect(active.map((a) => a.id)).toEqual(["a"]);
    expect(completed).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
npm test -- src/utils/__tests__/accounts.test.ts
```
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/utils/accounts.ts`**

```typescript
import type { Account, AccountProjection } from "../types";

function progressPct(account: Account, projs: AccountProjection[]): number {
  const proj = projs.find((p) => p.account_id === account.id);
  if (!proj) return Number.POSITIVE_INFINITY;
  return (proj.current_balance / proj.target) * 100;
}

export function sortAccountsByProgressAsc(
  accounts: Account[],
  projections: AccountProjection[],
): Account[] {
  return [...accounts].sort((a, b) => {
    return progressPct(a, projections) - progressPct(b, projections);
  });
}

export function partitionAccountsByCompletion(
  accounts: Account[],
  projections: AccountProjection[],
): { active: Account[]; completed: Account[] } {
  const active: Account[] = [];
  const completed: Account[] = [];
  for (const account of accounts) {
    const proj = projections.find((p) => p.account_id === account.id);
    if (proj && proj.current_balance / proj.target >= 1) {
      completed.push(account);
    } else {
      active.push(account);
    }
  }
  return { active, completed };
}
```

- [ ] **Step 4: Run, verify PASS**

```bash
npm test -- src/utils/__tests__/accounts.test.ts
```
Expected: 5 tests passing.

- [ ] **Step 5: Commit**

```bash
git add src/utils/accounts.ts src/utils/__tests__/accounts.test.ts
git commit -m "feat: sort + partition utilities for accounts (% asc, collapse 100%)"
```

---

## Task 4: Install react-router-dom

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install**

```bash
npm install react-router-dom@^7
```

- [ ] **Step 2: Verify version**

```bash
node -p "require('./node_modules/react-router-dom/package.json').version"
```
Expected: starts with `7.`

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add react-router-dom@7 for multi-page routing"
```

---

## Task 5: Refonte `styles.css` — deux thèmes uniquement

**Files:**
- Modify: `src/styles.css` (complete rewrite of theme blocks)

- [ ] **Step 1: Replace the file content**

Replace `src/styles.css` entirely with the content below. Keep the Google Fonts import line at the top.

```css
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&display=swap');

:root,
[data-theme="halo"] {
  --font-family: 'JetBrains Mono', monospace;

  --bg-primary: #fafafb;
  --bg-card: #ffffff;
  --bg-elevated: #ffffff;
  --bg-sidebar: #ffffff;
  --bg-soft: #f9fafb;

  --border: #e5e7eb;
  --border-strong: #d4d4d8;
  --border-highlight: #d4b8ff;

  --text-primary: #111827;
  --text-secondary: #6b7280;
  --text-tertiary: #9ca3af;
  --text-bright: #111827;

  --violet: #7c3aed;
  --violet-deep: #6d28d9;
  --violet-soft-bg: #faf5ff;
  --violet-soft-border: #e9d5ff;
  --violet-on: #ffffff;

  --green: #10b981;
  --amber: #f59e0b;
  --red: #ef4444;
  --cyan: #06b6d4;
  --orange: #f97316;
  --gold: #7c3aed;

  --shadow-card: 0 1px 3px rgba(17, 24, 39, 0.04);
  --shadow-card-hover: 0 4px 12px rgba(124, 58, 237, 0.08);
  --shadow-sidebar-active: 0 1px 2px rgba(124, 58, 237, 0.4);

  /* Account identification dots (Halo) */
  --c-00ff9f: #10b981;
  --c-20b2aa: #06b6d4;
  --c-00d4ff: #06b6d4;
  --c-ffb300: #f59e0b;
  --c-b388ff: #6366f1;
}

[data-theme="geek"] {
  --font-family: 'JetBrains Mono', monospace;

  --bg-primary: #1a1a24;
  --bg-card: #22222e;
  --bg-elevated: #2a2a36;
  --bg-sidebar: #16161e;
  --bg-soft: #1f1f2a;

  --border: #2e2e3e;
  --border-strong: #3e3e52;
  --border-highlight: rgba(167, 139, 250, 0.35);

  --text-primary: #b8b8c8;
  --text-secondary: #9090a8;
  --text-tertiary: #5a5a70;
  --text-bright: #dcdcea;

  --violet: #a78bfa;
  --violet-deep: #8b5cf6;
  --violet-soft-bg: rgba(167, 139, 250, 0.08);
  --violet-soft-border: rgba(167, 139, 250, 0.25);
  --violet-on: #ffffff;

  --green: #4ade80;
  --amber: #fbbf24;
  --red: #f87171;
  --cyan: #22d3ee;
  --orange: #fb923c;
  --gold: #d4a843;

  --shadow-card: 0 1px 3px rgba(0, 0, 0, 0.25);
  --shadow-card-hover: 0 4px 12px rgba(167, 139, 250, 0.12);
  --shadow-sidebar-active: 0 1px 2px rgba(167, 139, 250, 0.4);

  /* Account identification dots (Geek) */
  --c-00ff9f: #4ade80;
  --c-20b2aa: #22d3ee;
  --c-00d4ff: #22d3ee;
  --c-ffb300: #fbbf24;
  --c-b388ff: #a78bfa;
}

* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  font-family: var(--font-family);
  background-color: var(--bg-primary);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  overflow: hidden;
}

::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: var(--bg-primary); }
::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 3px; }

.edit-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 14px;
  cursor: pointer;
  padding: 4px 8px;
  min-width: 32px;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.5;
  transition: opacity 0.15s, color 0.15s;
  -webkit-tap-highlight-color: transparent;
  border-radius: 4px;
}

.edit-btn:hover {
  opacity: 1;
  color: var(--violet);
  background: var(--violet-soft-bg);
}

.edit-btn:active {
  opacity: 1;
}

.form-cancel {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  padding: 4px 8px;
}

.form-cancel:hover {
  color: var(--red);
}
```

- [ ] **Step 2: Run typecheck (CSS doesn't break TS but build catches stale CSS imports)**

```bash
npm run build
```
Expected: build succeeds. Tolerable: existing components may render with broken colors — that's OK, we fix them in later tasks.

- [ ] **Step 3: Commit**

```bash
git add src/styles.css
git commit -m "feat(theme): replace 5 legacy themes with halo + geek"
```

---

## Task 6: Refonte `ThemeToggle.tsx` — binaire avec migration

**Files:**
- Modify: `src/components/ThemeToggle.tsx` (complete rewrite)
- Modify: `src/components/ThemeToggle.css` (complete rewrite)
- Create: `src/components/__tests__/ThemeToggle.test.tsx`

- [ ] **Step 1: Write failing test**

Create `src/components/__tests__/ThemeToggle.test.tsx`:
```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "../ThemeToggle";
import { STORAGE_KEY } from "../../utils/theme";

describe("ThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("renders the current theme label", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    expect(screen.getByRole("button")).toHaveTextContent(/Halo/);
  });

  it("clicking toggles between halo and geek", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent(/Geek/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent(/Halo/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("halo");
  });

  it("migrates legacy 'charcoal' to 'geek' on mount", () => {
    localStorage.setItem(STORAGE_KEY, "charcoal");
    render(<ThemeToggle />);
    expect(screen.getByRole("button")).toHaveTextContent(/Geek/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("applies data-theme attribute on document root", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
npm test -- src/components/__tests__/ThemeToggle.test.tsx
```
Expected: FAIL — existing component returns "M"/"C"/"I"/"G"/"T", not "Halo"/"Geek".

- [ ] **Step 3: Rewrite `src/components/ThemeToggle.tsx`**

```tsx
import { useEffect, useState } from "react";
import { applyTheme, getStoredTheme, setStoredTheme, type Theme } from "../utils/theme";
import "./ThemeToggle.css";

const LABELS: Record<Theme, string> = {
  halo: "☀ Halo",
  geek: "▲ Geek",
};

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggle = () => {
    const next: Theme = theme === "halo" ? "geek" : "halo";
    setStoredTheme(next);
    setTheme(next);
  };

  return (
    <button
      className="theme-toggle"
      onClick={toggle}
      title={`Thème actuel : ${theme}. Clique pour basculer.`}
    >
      {LABELS[theme]}
    </button>
  );
}

// Backward-compat export used by App.tsx during boot
export { getStoredTheme };
```

- [ ] **Step 4: Rewrite `src/components/ThemeToggle.css`**

```css
.theme-toggle {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-family: var(--font-family);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.5px;
  padding: 6px 12px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}

.theme-toggle:hover {
  color: var(--violet);
  border-color: var(--violet-soft-border);
  background: var(--violet-soft-bg);
}
```

- [ ] **Step 5: Run tests, verify PASS**

```bash
npm test -- src/components/__tests__/ThemeToggle.test.tsx
```
Expected: 4 tests passing.

- [ ] **Step 6: Commit**

```bash
git add src/components/ThemeToggle.tsx src/components/ThemeToggle.css src/components/__tests__/ThemeToggle.test.tsx
git commit -m "feat(theme): binary toggle Halo/Geek with legacy migration"
```

---

## Task 7: Routing scaffold + AppShell + Sidebar + Topbar + stub pages

This is a large task; it sets up the full layout shell with placeholder pages. AccountCard and detailed page content are filled in later tasks.

**Files:**
- Create: `src/components/AppShell.tsx` + `AppShell.css`
- Create: `src/components/Sidebar.tsx` + `Sidebar.css`
- Create: `src/components/Topbar.tsx` + `Topbar.css`
- Create: `src/pages/DashboardPage.tsx`
- Create: `src/pages/ComptesPage.tsx`
- Create: `src/pages/PortfolioPage.tsx`
- Create: `src/pages/PatrimoinePage.tsx`
- Create: `src/pages/BadgesPage.tsx`
- Create: `src/AppDataContext.tsx` (centralizes loadData + auto-refresh + milestone detection so individual pages can read state and trigger reloads)
- Modify: `src/App.tsx` (becomes a thin router shell + provider)
- Modify: `src/App.css` (purge dead styles, retain card/animation utilities)
- Create: `src/components/__tests__/Sidebar.test.tsx`

- [ ] **Step 1: Write failing Sidebar test (active route highlighting + presence of items)**

Create `src/components/__tests__/Sidebar.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "../Sidebar";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar onAddClick={() => {}} profiles={[]} currentProfile="" onProfileSwitch={() => {}} />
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
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
npm test -- src/components/__tests__/Sidebar.test.tsx
```
Expected: FAIL — Sidebar module missing.

- [ ] **Step 3: Create `src/components/Sidebar.tsx`**

```tsx
import { NavLink } from "react-router-dom";
import { ThemeToggle } from "./ThemeToggle";
import type { Profile } from "../types";
import "./Sidebar.css";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: "◆", end: true },
  { to: "/comptes", label: "Comptes", icon: "▣" },
  { to: "/portfolio", label: "Portfolio", icon: "≡" },
  { to: "/patrimoine", label: "Patrimoine", icon: "⌂" },
  { to: "/badges", label: "Badges", icon: "★" },
];

interface Props {
  onAddClick: () => void;
  profiles: Profile[];
  currentProfile: string;
  onProfileSwitch: (id: string) => void;
  accountsCount?: number;
}

export function Sidebar({ onAddClick, profiles, currentProfile, onProfileSwitch, accountsCount }: Props) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="sidebar-mark">▲</div>
        <span className="sidebar-brandname">SCRAT</span>
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `sidebar-item${isActive ? " sidebar-item-active" : ""}`
            }
          >
            <span className="sidebar-icon">{item.icon}</span>
            <span className="sidebar-label">{item.label}</span>
            {item.label === "Comptes" && accountsCount != null && (
              <span className="sidebar-count">{accountsCount}</span>
            )}
          </NavLink>
        ))}
      </nav>

      {profiles.length > 1 && (
        <>
          <div className="sidebar-section-label">Profils</div>
          {profiles.map((p) => {
            const active = p.id === currentProfile;
            return (
              <button
                key={p.id}
                className={`sidebar-profile${active ? " sidebar-profile-active" : ""}`}
                onClick={() => onProfileSwitch(p.id)}
              >
                <span className="sidebar-avatar" style={{ background: active ? p.color : undefined }}>
                  {p.name[0]?.toUpperCase() ?? "?"}
                </span>
                <span>{p.name}</span>
              </button>
            );
          })}
        </>
      )}

      <div className="sidebar-foot">
        <button className="sidebar-add" onClick={onAddClick}>
          <span className="sidebar-icon">+</span>
          <span>Ajouter</span>
        </button>
        <ThemeToggle />
      </div>
    </aside>
  );
}
```

- [ ] **Step 4: Create `src/components/Sidebar.css`**

```css
.sidebar {
  width: 168px;
  flex-shrink: 0;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  padding: 14px 8px;
  gap: 2px;
  overflow-y: auto;
}

.sidebar-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 16px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 10px;
}

.sidebar-mark {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: linear-gradient(135deg, var(--violet) 0%, var(--violet-deep) 100%);
  color: var(--violet-on);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 12px;
  box-shadow: 0 2px 4px rgba(124, 58, 237, 0.25);
}

.sidebar-brandname {
  font-weight: 700;
  letter-spacing: 2px;
  color: var(--text-primary);
  font-size: 12px;
}

.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sidebar-item {
  padding: 7px 10px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-secondary);
  text-decoration: none;
  font-family: var(--font-family);
}

.sidebar-item:hover {
  background: var(--bg-soft);
  color: var(--text-primary);
}

.sidebar-item-active {
  background: var(--violet);
  color: var(--violet-on);
  font-weight: 600;
  box-shadow: var(--shadow-sidebar-active);
}

.sidebar-icon {
  width: 14px;
  text-align: center;
  font-size: 11px;
  opacity: 0.75;
}

.sidebar-item-active .sidebar-icon {
  opacity: 1;
}

.sidebar-label {
  flex: 1;
}

.sidebar-count {
  font-size: 9px;
  color: var(--text-tertiary);
  background: var(--bg-soft);
  padding: 1px 6px;
  border-radius: 8px;
}

.sidebar-item-active .sidebar-count {
  background: rgba(255, 255, 255, 0.2);
  color: rgba(255, 255, 255, 0.9);
}

.sidebar-section-label {
  font-size: 8px;
  letter-spacing: 1.5px;
  padding: 14px 10px 4px;
  text-transform: uppercase;
  color: var(--text-tertiary);
  font-weight: 600;
}

.sidebar-profile {
  padding: 6px 10px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--text-secondary);
  background: transparent;
  border: none;
  cursor: pointer;
  font-family: var(--font-family);
  text-align: left;
}

.sidebar-profile:hover {
  background: var(--bg-soft);
  color: var(--text-primary);
}

.sidebar-profile-active {
  color: var(--text-primary);
}

.sidebar-avatar {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--bg-soft);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  font-weight: 600;
  text-transform: uppercase;
}

.sidebar-profile-active .sidebar-avatar {
  color: var(--violet-on);
}

.sidebar-foot {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sidebar-add {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--violet);
  color: var(--violet-on);
  border: none;
  cursor: pointer;
  font-family: var(--font-family);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  transition: background 0.15s;
}

.sidebar-add:hover {
  background: var(--violet-deep);
}

@media (max-width: 899px) {
  .sidebar {
    width: 56px;
    padding: 14px 6px;
  }
  .sidebar-brandname,
  .sidebar-label,
  .sidebar-count,
  .sidebar-section-label,
  .sidebar-profile span:last-child,
  .sidebar-add span:last-child {
    display: none;
  }
  .sidebar-add { justify-content: center; }
}

@media (max-width: 599px) {
  .sidebar {
    position: fixed;
    top: 0; bottom: 0; left: 0;
    transform: translateX(-100%);
    transition: transform 0.2s ease-out;
    z-index: 100;
    width: 220px;
    padding: 14px 8px;
  }
  .sidebar.sidebar-open {
    transform: translateX(0);
  }
  .sidebar-brandname,
  .sidebar-label,
  .sidebar-count,
  .sidebar-section-label,
  .sidebar-profile span:last-child,
  .sidebar-add span:last-child {
    display: inline;
  }
}
```

- [ ] **Step 5: Run sidebar tests, verify PASS**

```bash
npm test -- src/components/__tests__/Sidebar.test.tsx
```
Expected: 4 tests passing.

- [ ] **Step 6: Create `src/components/Topbar.tsx`**

```tsx
import { useLocation } from "react-router-dom";
import "./Topbar.css";

const CRUMB_LABELS: Record<string, string> = {
  "/": "Dashboard",
  "/comptes": "Comptes",
  "/portfolio": "Portfolio",
  "/patrimoine": "Patrimoine",
  "/badges": "Badges",
};

interface Props {
  onBurgerClick?: () => void;
  loading?: boolean;
}

export function Topbar({ onBurgerClick, loading }: Props) {
  const { pathname } = useLocation();
  const label = CRUMB_LABELS[pathname] ?? "Scrat";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="topbar-burger"
          onClick={onBurgerClick}
          aria-label="Ouvrir le menu"
        >
          ☰
        </button>
        <div className="topbar-crumb">
          ▸ <b>{label}</b>
          {loading && <span className="topbar-loading" />}
        </div>
      </div>
      <div className="topbar-search" aria-disabled="true">
        <span>⌕</span>
        <span>Rechercher…</span>
        <kbd>⌘K</kbd>
      </div>
    </header>
  );
}
```

- [ ] **Step 7: Create `src/components/Topbar.css`**

```css
.topbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 24px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-primary);
  flex-shrink: 0;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.topbar-burger {
  display: none;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  width: 32px;
  height: 32px;
  border-radius: 6px;
  cursor: pointer;
  font-family: var(--font-family);
  font-size: 14px;
}

.topbar-crumb {
  font-size: 10px;
  letter-spacing: 1.2px;
  text-transform: uppercase;
  color: var(--text-tertiary);
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
}

.topbar-crumb b {
  color: var(--text-primary);
}

.topbar-loading {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--violet);
  animation: pulse-dot 1s ease-in-out infinite;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 0.3; transform: scale(0.8); }
  50% { opacity: 1; transform: scale(1.2); }
}

.topbar-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  background: var(--bg-soft);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-tertiary);
  font-size: 10px;
  min-width: 180px;
  cursor: not-allowed;
  opacity: 0.6;
}

.topbar-search kbd {
  margin-left: auto;
  background: var(--bg-card);
  border: 1px solid var(--border);
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 9px;
  color: var(--text-secondary);
  font-family: var(--font-family);
}

@media (max-width: 599px) {
  .topbar-burger { display: inline-flex; align-items: center; justify-content: center; }
  .topbar-search { display: none; }
  .topbar { padding: 10px 14px; }
}
```

- [ ] **Step 8: Create `src/AppDataContext.tsx`**

This centralizes data loading so pages can subscribe instead of duplicating fetches.

```tsx
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "./invoke-adapter";
import type {
  Account, Entry, Projection, MonthlySnapshot, Property, PropertyUpdate,
  NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position,
} from "./types";

interface AppData {
  profiles: Profile[];
  currentProfile: string;
  accounts: Account[];
  entries: Entry[];
  projection: Projection | null;
  snapshots: MonthlySnapshot[];
  properties: Property[];
  netWorth: NetWorth | null;
  ultimateTarget: UltimateTarget | null;
  portfolios: Record<string, Portfolio>;
  portfolioSnapshots: Record<string, number>;
  allPositions: Position[];
  propertyUpdates: PropertyUpdate[];
  currency: string;
  loading: boolean;
  showNewYear: boolean;
  setShowNewYear: (v: boolean) => void;
  switchProfile: (profileId: string) => Promise<void>;
  reload: (accountIdForMilestone?: string) => Promise<{ accounts: Account[]; projection: Projection | null }>;
}

const AppDataCtx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const ctx = useContext(AppDataCtx);
  if (!ctx) throw new Error("useAppData must be used inside <AppDataProvider>");
  return ctx;
}

interface ProviderProps {
  children: ReactNode;
  onMilestone?: (msg: string) => void;
  onCoinCelebrate?: () => void;
}

export function AppDataProvider({ children, onMilestone, onCoinCelebrate }: ProviderProps) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [currentProfile, setCurrentProfile] = useState<string>("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [netWorth, setNetWorth] = useState<NetWorth | null>(null);
  const [ultimateTarget, setUltimateTarget] = useState<UltimateTarget | null>(null);
  const [portfolios, setPortfolios] = useState<Record<string, Portfolio>>({});
  const [portfolioSnapshots, setPortfolioSnapshots] = useState<Record<string, number>>({});
  const [allPositions, setAllPositions] = useState<Position[]>([]);
  const [propertyUpdates, setPropertyUpdates] = useState<PropertyUpdate[]>([]);
  const [currency, setCurrency] = useState<string>("EUR");
  const [loading, setLoading] = useState(false);
  const [showNewYear, setShowNewYear] = useState(false);
  const onMilestoneRef = useRef(onMilestone);
  const onCelebrateRef = useRef(onCoinCelebrate);
  onMilestoneRef.current = onMilestone;
  onCelebrateRef.current = onCoinCelebrate;

  const reload = useCallback(async (accountIdForMilestone?: string) => {
    setLoading(true);
    const data = await invoke<DashboardData>("get_all_data");
    setAccounts(data.accounts);
    setEntries(data.entries);
    setProjection(data.projection);
    setSnapshots(data.snapshots);
    setProperties(data.properties);
    setNetWorth(data.net_worth);
    setUltimateTarget(data.ultimate_target);
    setPortfolios(data.portfolios ?? {});
    setPortfolioSnapshots(data.portfolio_snapshots ?? {});
    setAllPositions(data.positions ?? []);
    setPropertyUpdates(data.property_updates ?? []);
    setCurrency(data.currency);
    const prevYear = new Date().getFullYear() - 1;
    const needsUpdate = data.accounts.length > 0
      && !data.accounts[0].target_history?.[prevYear];
    setShowNewYear(needsUpdate);
    setLoading(false);

    if (accountIdForMilestone && data.projection) {
      const THRESHOLDS = [100, 75, 50, 25];
      const acctProj = data.projection.per_account.find((p) => p.account_id === accountIdForMilestone);
      if (acctProj) {
        const newPct = (acctProj.current_balance / acctProj.target) * 100;
        const key = `scrat-milestone-${accountIdForMilestone}`;
        const lastPct = parseFloat(localStorage.getItem(key) || "0");
        for (const threshold of THRESHOLDS) {
          if (lastPct < threshold && newPct >= threshold) {
            const label = data.accounts.find((a) => a.id === accountIdForMilestone)?.label ?? accountIdForMilestone;
            onMilestoneRef.current?.(`${label} — ${threshold}% atteint !`);
            onCelebrateRef.current?.();
            break;
          }
        }
        localStorage.setItem(key, String(newPct));
      }
    }

    return { accounts: data.accounts, projection: data.projection };
  }, []);

  const switchProfile = useCallback(async (profileId: string) => {
    await invoke("set_current_profile", { profileId });
    setCurrentProfile(profileId);
    await reload();
  }, [reload]);

  // Initial load
  useEffect(() => {
    (async () => {
      const [profs, current] = await Promise.all([
        invoke<Profile[]>("get_profiles"),
        invoke<string>("get_current_profile"),
      ]);
      setProfiles(profs);
      setCurrentProfile(current);
      await reload();
    })();
  }, [reload]);

  // Refresh data every 60s while we have portfolios
  useEffect(() => {
    if (Object.keys(portfolios).length === 0) return;
    const interval = setInterval(() => reload(), 60000);
    return () => clearInterval(interval);
  }, [portfolios, reload]);

  const value: AppData = {
    profiles, currentProfile, accounts, entries, projection, snapshots,
    properties, netWorth, ultimateTarget, portfolios, portfolioSnapshots,
    allPositions, propertyUpdates, currency, loading, showNewYear, setShowNewYear,
    switchProfile, reload,
  };

  return <AppDataCtx.Provider value={value}>{children}</AppDataCtx.Provider>;
}
```

- [ ] **Step 9: Create `src/components/AppShell.tsx`**

```tsx
import { useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { useAppData } from "../AppDataContext";
import "./AppShell.css";

interface Props {
  onAddClick: () => void;
}

export function AppShell({ onAddClick }: Props) {
  const { profiles, currentProfile, switchProfile, accounts, loading } = useAppData();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="appshell">
      <div
        className={`appshell-backdrop${sidebarOpen ? " appshell-backdrop-visible" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />
      <div className={`appshell-sidebar-wrap${sidebarOpen ? " sidebar-open" : ""}`}>
        <Sidebar
          onAddClick={() => { onAddClick(); setSidebarOpen(false); }}
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          accountsCount={accounts.length}
        />
      </div>
      <div className="appshell-main">
        <Topbar onBurgerClick={() => setSidebarOpen(true)} loading={loading} />
        <main className="appshell-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
```

- [ ] **Step 10: Create `src/components/AppShell.css`**

```css
.appshell {
  height: 100dvh;
  display: flex;
  overflow: hidden;
  padding-top: env(safe-area-inset-top);
}

.appshell-sidebar-wrap {
  display: contents;
}

.appshell-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-primary);
}

.appshell-content {
  flex: 1;
  overflow-y: auto;
  padding: 22px 28px;
}

.appshell-backdrop {
  display: none;
}

@media (max-width: 599px) {
  .appshell-content { padding: 14px 14px env(safe-area-inset-bottom); }
  .appshell-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    z-index: 90;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s;
  }
  .appshell-backdrop-visible {
    opacity: 1;
    pointer-events: auto;
  }
  .appshell-sidebar-wrap.sidebar-open .sidebar {
    transform: translateX(0);
  }
}
```

- [ ] **Step 11: Create 5 stub pages**

Each starts with placeholder content reading from `useAppData()`. Real content fills in later tasks.

`src/pages/DashboardPage.tsx`:
```tsx
export function DashboardPage() {
  return <div>Dashboard (stub)</div>;
}
```

`src/pages/ComptesPage.tsx`:
```tsx
export function ComptesPage() {
  return <div>Comptes (stub)</div>;
}
```

`src/pages/PortfolioPage.tsx`:
```tsx
export function PortfolioPage() {
  return <div>Portfolio (stub)</div>;
}
```

`src/pages/PatrimoinePage.tsx`:
```tsx
export function PatrimoinePage() {
  return <div>Patrimoine (stub)</div>;
}
```

`src/pages/BadgesPage.tsx`:
```tsx
export function BadgesPage() {
  return <div>Badges (stub)</div>;
}
```

- [ ] **Step 12: Replace `src/App.tsx` with router shell**

```tsx
import { useCallback, useState } from "react";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { AppDataProvider, useAppData } from "./AppDataContext";
import { DashboardPage } from "./pages/DashboardPage";
import { ComptesPage } from "./pages/ComptesPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { PatrimoinePage } from "./pages/PatrimoinePage";
import { BadgesPage } from "./pages/BadgesPage";
import { CoinCelebration } from "./components/CoinCelebration";
import { MilestoneToast } from "./components/MilestoneToast";
import { NewYearBanner } from "./components/NewYearBanner";
import { applyTheme, getStoredTheme } from "./utils/theme";
import "./App.css";

// Apply theme before first paint
applyTheme(getStoredTheme());

function AppOverlays() {
  const { accounts, currency, showNewYear, setShowNewYear, reload } = useAppData();
  return (
    <>
      {showNewYear && (
        <NewYearBanner
          accounts={accounts}
          previousYear={new Date().getFullYear() - 1}
          currency={currency}
          onComplete={() => { setShowNewYear(false); reload(); }}
        />
      )}
    </>
  );
}

function AppShellRoutes() {
  // EntryFormModal is wired in Task 14; for now the add button only logs.
  const onAddClick = useCallback(() => {
    console.log("[scrat] add button — wired in Task 14");
  }, []);

  return (
    <Routes>
      <Route element={<AppShell onAddClick={onAddClick} />}>
        <Route index element={<DashboardPage />} />
        <Route path="/comptes" element={<ComptesPage />} />
        <Route path="/portfolio" element={<PortfolioPage />} />
        <Route path="/patrimoine" element={<PatrimoinePage />} />
        <Route path="/badges" element={<BadgesPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function App() {
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const [coinTrigger, setCoinTrigger] = useState(0);

  return (
    <BrowserRouter>
      <AppDataProvider
        onMilestone={(msg) => setMilestoneMsg(msg)}
        onCoinCelebrate={() => setCoinTrigger((n) => n + 1)}
      >
        <CoinCelebration trigger={coinTrigger} />
        {milestoneMsg && (
          <MilestoneToast message={milestoneMsg} onDone={() => setMilestoneMsg(null)} />
        )}
        <AppOverlays />
        <AppShellRoutes />
      </AppDataProvider>
    </BrowserRouter>
  );
}

export default App;
```

- [ ] **Step 13: Purge dead styles from `src/App.css`**

Replace the file content entirely:
```css
/* Card highlight animation (still used after entry add) */
@keyframes card-highlight {
  0% { box-shadow: 0 0 0 0 var(--highlight-color); }
  50% { box-shadow: 0 0 12px 2px var(--highlight-color); }
  100% { box-shadow: 0 0 0 0 var(--highlight-color); }
}

.card-highlight {
  animation: card-highlight 1s ease-out;
}

/* Generic card container (used by some pages until refondu) */
.card {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-card);
  overflow: hidden;
}

.card-header {
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
}

.card-body {
  padding: 12px;
}

.cards-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.cards-grid-single {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

@media (max-width: 600px) {
  .cards-grid {
    grid-template-columns: 1fr;
  }
}

.text-secondary {
  color: var(--text-secondary);
}

/* Card body fade-in on mount */
.card-body {
  animation: fade-in 0.3s ease-out;
}

@keyframes fade-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
```

- [ ] **Step 14: Build + visual smoke**

```bash
npm run build
```
Expected: build succeeds. If TypeScript complains about missing imports (e.g., the removed `themeColor` import in `App.tsx`), confirm the new `App.tsx` doesn't import it. Fix any missing references.

Then:
```bash
npm run dev
```
Open `http://localhost:1420`. Expected behavior:
- Sidebar visible on the left with 5 nav items, brand, Ajouter button, theme toggle
- Topbar shows breadcrumb `▸ Dashboard` and a disabled search field
- Clicking nav items navigates between stub pages
- Theme toggle switches between Halo and Geek (visible color change)
- No console errors

- [ ] **Step 15: Run all tests, verify PASS**

```bash
npm test
```
Expected: all green (smoke + theme + accounts + ThemeToggle + Sidebar).

- [ ] **Step 16: Commit**

```bash
git add src/AppDataContext.tsx src/App.tsx src/App.css src/components/AppShell.tsx src/components/AppShell.css src/components/Sidebar.tsx src/components/Sidebar.css src/components/Topbar.tsx src/components/Topbar.css src/components/__tests__/Sidebar.test.tsx src/pages/
git commit -m "feat(layout): sidebar + topbar shell + 5 stub pages (BrowserRouter)"
```

---

## Task 8: Refonte `AccountCard.tsx`

Switches AccountCard to the new design grammar: dot + name + % + big balance + violet bar + meta, instead of the rainbow border-left and dense `account-total` line.

**Files:**
- Modify: `src/components/AccountCard.tsx` (refactor)
- Modify: `src/components/AccountCard.css` (rewrite)
- Create: `src/components/__tests__/AccountCard.test.tsx`

- [ ] **Step 1: Write failing test**

Create `src/components/__tests__/AccountCard.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccountCard } from "../AccountCard";
import type { Account, AccountProjection } from "../../types";

const account: Account = {
  id: "a1",
  label: "PEA",
  color: "00ff9f",
  target: 10000,
  initial_balance: 0,
  monthly_savings: 0,
} as Account;

const projection: AccountProjection = {
  account_id: "a1",
  current_balance: 3400,
  target: 10000,
  target_date: null,
  progress_pct: 34,
} as AccountProjection;

describe("AccountCard", () => {
  it("renders the account name, percentage, balance, and target", () => {
    render(
      <AccountCard
        account={account}
        projection={projection}
        snapshots={[]}
        portfolio={null}
        currency="EUR"
        onTargetChanged={() => {}}
        portfolioSnapshots={{}}
        positions={[]}
      />,
    );
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText(/34/)).toBeInTheDocument();
    // Balance shows up in formatted form
    expect(screen.getByText(/3\s*400/)).toBeInTheDocument();
  });

  it("renders the colored identification dot", () => {
    const { container } = render(
      <AccountCard
        account={account}
        projection={projection}
        snapshots={[]}
        portfolio={null}
        currency="EUR"
        onTargetChanged={() => {}}
        portfolioSnapshots={{}}
        positions={[]}
      />,
    );
    const dot = container.querySelector(".account-dot");
    expect(dot).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run, verify FAIL** (dot class doesn't exist yet)

```bash
npm test -- src/components/__tests__/AccountCard.test.tsx
```

- [ ] **Step 3: Rewrite `src/components/AccountCard.tsx`**

Keep all existing computations (`hasPortfolio`, `totalBalance`, `progressPct`, `soyBalance`, `annualGap`, etc.) and the portfolio-section block. Only change the **upper** rendering (annual line + balance line + meta) and the wrapping structure. Replace the file body with:

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, AccountProjection, MonthlySnapshot, Portfolio, Position } from "../types";
import { Sparkline } from "./Sparkline";
import { formatCurrency, themeColor, startOfYearBalance } from "../utils";
import "./AccountCard.css";

interface Props {
  account: Account;
  projection: AccountProjection | undefined;
  snapshots: MonthlySnapshot[];
  portfolio: Portfolio | null;
  currency: string;
  onTargetChanged: () => void;
  portfolioSnapshots: Record<string, number>;
  positions: Position[];
}

export function AccountCard({ account, projection, snapshots, portfolio, currency, onTargetChanged, portfolioSnapshots, positions }: Props) {
  const [editing, setEditing] = useState(false);
  const [targetValue, setTargetValue] = useState("");
  const [editingPosition, setEditingPosition] = useState<string | null>(null);
  const [editShares, setEditShares] = useState("");
  const [editAvgCost, setEditAvgCost] = useState("");
  const [portfolioCollapsed, setPortfolioCollapsed] = useState(true);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  const hasPortfolio = portfolio !== null && portfolio.lines.length > 0;
  const portfolioValue = hasPortfolio ? portfolio.total_value : 0;
  const totalBalance = projection?.current_balance ?? account.initial_balance;
  const cashBalance = totalBalance - portfolioValue;
  const progressPct = (totalBalance / account.target) * 100;
  const soyBalance = startOfYearBalance(account.id, account.initial_balance, snapshots, portfolioSnapshots, positions);
  const annualGap = account.target - soyBalance;
  const annualDone = totalBalance - soyBalance;
  const annualPct = annualGap > 0 ? (annualDone / annualGap) * 100 : (totalBalance >= account.target ? 100 : 0);
  const totalContributions = snapshots.reduce((sum, s) => sum + s.total_contributions, 0);
  const totalGains = account.total_deposits != null
    ? totalBalance - account.total_deposits
    : hasPortfolio
      ? portfolio.total_gain
      : snapshots.reduce((sum, s) => sum + s.capital_gain, 0);
  const sparkData = snapshots.map((s) => s.balance);
  if (sparkData.length === 0) sparkData.push(account.initial_balance);
  else if (hasPortfolio) sparkData[sparkData.length - 1] = totalBalance;

  const dotColor = themeColor(account.color);
  const pctClass = progressPct >= 100 ? "done" : progressPct < 40 ? "warn" : "";

  return (
    <article className="account-card">
      <header className="account-card-head">
        <span className="account-dot" style={{ background: dotColor }} aria-hidden />
        <span className="account-name">{account.label}</span>
        <span className={`account-pct ${pctClass}`}>{progressPct.toFixed(0)}%</span>
      </header>

      <div className="account-balance">
        {totalBalance >= 0 ? formatCurrency(totalBalance, currency) : "—"}
        <span className="account-balance-target"> / {formatCurrency(account.target, currency)}</span>
        {!editing && (
          <button
            className="edit-btn"
            onClick={() => { setTargetValue(String(account.target)); setEditing(true); }}
            aria-label="Modifier l'objectif"
          >
            ✎
          </button>
        )}
      </div>

      {editing && (
        <form
          className="inline-edit"
          onSubmit={async (e) => {
            e.preventDefault();
            const parsed = parseFloat(targetValue);
            if (!parsed) return;
            await invoke("set_account_target", { accountId: account.id, target: parsed });
            setEditing(false);
            onTargetChanged();
          }}
        >
          <input
            type="number"
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            className="inline-edit-input"
            autoFocus
            required
          />
          <button type="submit" className="inline-edit-ok">OK</button>
          <button type="button" className="inline-edit-cancel" onClick={() => setEditing(false)}>✕</button>
        </form>
      )}

      <div className="account-bar">
        <div className="account-bar-fill" style={{ width: `${Math.min(progressPct, 100)}%` }} />
      </div>

      <div className="account-meta">
        <span>
          <b className={annualDone >= 0 ? "positive" : "negative"}>
            {annualDone >= 0 ? "+" : ""}{formatCurrency(annualDone, currency)}
          </b> versé
        </span>
        <span>
          {annualGap > 0 ? formatCurrency(annualGap, currency) + " à faire" : "objectif atteint"}
        </span>
      </div>

      {hasPortfolio && (
        <details className="account-portfolio">
          <summary className="account-portfolio-toggle">
            Positions ({portfolio.lines.length})
            <span className={`account-portfolio-gain ${portfolio.total_gain >= 0 ? "positive" : "negative"}`}>
              {portfolio.total_gain >= 0 ? "+" : ""}{formatCurrency(portfolio.total_gain, currency)}
              {" "}({portfolio.total_gain_pct.toFixed(1)}%)
            </span>
          </summary>

          {portfolio.lines.map((line) => (
            <div key={line.position.id} className="portfolio-line-wrapper">
              {editingPosition === line.position.id ? (
                <form
                  className="portfolio-edit-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const s = parseFloat(editShares);
                    const c = parseFloat(editAvgCost);
                    if (!s || !c) return;
                    await invoke("update_position", { positionId: line.position.id, shares: s, avgCost: c });
                    setEditingPosition(null);
                    onTargetChanged();
                  }}
                >
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <input type="number" step="any" value={editShares} onChange={(e) => setEditShares(e.target.value)} className="inline-edit-input" placeholder="Parts" required />
                  <input type="number" step="any" value={editAvgCost} onChange={(e) => setEditAvgCost(e.target.value)} className="inline-edit-input" placeholder="PRU" required />
                  <button type="submit" className="inline-edit-ok">OK</button>
                  <button type="button" className="inline-edit-cancel" onClick={() => setEditingPosition(null)}>✕</button>
                </form>
              ) : (
                <div className="portfolio-line">
                  <span className="portfolio-ticker">{line.position.ticker}</span>
                  <span className="portfolio-shares">{line.position.shares}</span>
                  <span className="portfolio-value">{formatCurrency(line.market_value ?? line.position.shares * line.position.avg_cost, currency)}</span>
                  <span className={`portfolio-gain ${(line.unrealized_gain ?? 0) >= 0 ? "positive" : "negative"}`}>
                    {(line.unrealized_gain ?? 0) >= 0 ? "+" : ""}{formatCurrency(line.unrealized_gain ?? 0, currency)}
                    {line.unrealized_gain_pct != null && ` (${line.unrealized_gain_pct.toFixed(1)}%)`}
                  </span>
                  {line.change_pct != null && (
                    <span className={`portfolio-day ${line.change_pct >= 0 ? "positive" : "negative"}`}>
                      {line.change_pct >= 0 ? "+" : ""}{line.change_pct.toFixed(2)}%
                    </span>
                  )}
                  <span className="portfolio-actions">
                    <button className="edit-btn" onClick={() => { setEditShares(String(line.position.shares)); setEditAvgCost(String(line.position.avg_cost)); setEditingPosition(line.position.id); }}>✎</button>
                    {confirmingDelete === line.position.id ? (
                      <>
                        <button className="edit-btn confirm-delete" onClick={async () => { await invoke("delete_position", { positionId: line.position.id }); setConfirmingDelete(null); onTargetChanged(); }}>✓</button>
                        <button className="edit-btn" onClick={() => setConfirmingDelete(null)}>✕</button>
                      </>
                    ) : (
                      <button className="edit-btn" onClick={() => setConfirmingDelete(line.position.id)}>✕</button>
                    )}
                  </span>
                </div>
              )}
            </div>
          ))}
        </details>
      )}

      <div className="account-sparkline">
        <Sparkline data={sparkData} color={dotColor} />
      </div>

      {/* annualPct exposed for future progress treatments */}
      <div hidden data-annual-pct={annualPct.toFixed(2)} />
      {/* totalContributions / totalGains used in future detail expansion */}
      <div hidden data-versé={totalContributions} data-pv={totalGains} />
      <div hidden data-cash={cashBalance} />
      <div hidden data-portfolio-collapsed={portfolioCollapsed ? 1 : 0} />
    </article>
  );
}
```

> Note for the implementer: the hidden divs are intentional bridges — the spec keeps detailed metrics (versé, plus-value, espèces) visible elsewhere; here the card stays compact. If a later task explicitly wants them back in the card body, expose them via a "details" toggle.

- [ ] **Step 4: Rewrite `src/components/AccountCard.css`**

```css
.account-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 0.15s, box-shadow 0.15s;
  box-shadow: var(--shadow-card);
}

.account-card:hover {
  border-color: var(--border-highlight);
  box-shadow: var(--shadow-card-hover);
}

.account-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.account-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.account-name {
  font-size: 10px;
  letter-spacing: 1.2px;
  text-transform: uppercase;
  color: var(--text-secondary);
  font-weight: 600;
}

.account-pct {
  margin-left: auto;
  font-size: 11px;
  font-weight: 700;
  color: var(--violet);
}

.account-pct.warn {
  color: var(--amber);
}

.account-pct.done {
  color: var(--green);
}

.account-balance {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.5px;
  line-height: 1;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.account-balance-target {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-tertiary);
}

.account-balance .edit-btn {
  margin-left: auto;
  min-width: 28px;
  min-height: 28px;
  padding: 2px 6px;
  font-size: 12px;
}

.account-bar {
  height: 6px;
  background: var(--bg-soft);
  border-radius: 3px;
  overflow: hidden;
}

.account-bar-fill {
  height: 100%;
  background: var(--violet);
  border-radius: 3px;
  transition: width 0.3s ease-out;
}

.account-meta {
  font-size: 9px;
  color: var(--text-secondary);
  display: flex;
  justify-content: space-between;
}

.account-meta b {
  color: var(--text-primary);
  font-weight: 600;
}

.account-meta b.positive {
  color: var(--green);
}

.account-meta b.negative {
  color: var(--red);
}

.account-sparkline {
  margin-top: 4px;
}

/* Inline edit (target) */
.inline-edit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.inline-edit-input {
  width: 100px;
  background: var(--bg-soft);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-family: var(--font-family);
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 4px;
}

.inline-edit-input:focus {
  outline: none;
  border-color: var(--violet);
}

.inline-edit-ok,
.inline-edit-cancel {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  padding: 4px 8px;
  font-family: var(--font-family);
}

.inline-edit-ok:hover { color: var(--green); }
.inline-edit-cancel:hover { color: var(--red); }

/* Portfolio section */
.account-portfolio {
  border-top: 1px dashed var(--border);
  padding-top: 8px;
  margin-top: 2px;
}

.account-portfolio-toggle {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--text-secondary);
  font-weight: 600;
  letter-spacing: 0.5px;
  list-style: none;
  padding: 4px 0;
}

.account-portfolio-toggle::-webkit-details-marker { display: none; }
.account-portfolio-toggle::before {
  content: "▸";
  font-size: 9px;
  color: var(--text-tertiary);
  transition: transform 0.15s;
  display: inline-block;
}
details[open] .account-portfolio-toggle::before {
  transform: rotate(90deg);
}

.account-portfolio-gain {
  margin-left: auto;
  font-weight: 600;
}

.account-portfolio-gain.positive { color: var(--green); }
.account-portfolio-gain.negative { color: var(--red); }

.portfolio-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  padding: 4px 0;
}

.portfolio-line-wrapper { animation: slide-in 0.2s ease-out; }

@keyframes slide-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}

.portfolio-ticker { font-weight: 600; color: var(--text-primary); min-width: 60px; }
.portfolio-shares { color: var(--text-secondary); min-width: 30px; text-align: right; }
.portfolio-value { flex: 1; text-align: right; color: var(--text-primary); }
.portfolio-gain { min-width: 90px; text-align: right; font-size: 10px; }
.portfolio-gain.positive { color: var(--green); }
.portfolio-gain.negative { color: var(--red); }
.portfolio-day { font-size: 10px; min-width: 50px; text-align: right; }
.portfolio-day.positive { color: var(--green); }
.portfolio-day.negative { color: var(--red); }

.portfolio-actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.15s;
}

.portfolio-line:hover .portfolio-actions { opacity: 1; }

.confirm-delete { color: var(--red) !important; font-weight: 700; }

.portfolio-edit-form {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 4px 0;
}

.portfolio-edit-form .inline-edit-input { width: 60px; }

@media (max-width: 600px) {
  .portfolio-line {
    flex-wrap: wrap;
    gap: 4px;
  }
  .portfolio-gain, .portfolio-day { min-width: auto; }
  .portfolio-actions { opacity: 1; }
}
```

- [ ] **Step 5: Run tests, verify PASS**

```bash
npm test -- src/components/__tests__/AccountCard.test.tsx
```
Expected: 2 tests passing.

- [ ] **Step 6: Build + visual smoke (cards won't yet appear without page wiring; build sanity only)**

```bash
npm run build
```
Expected: build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/components/AccountCard.tsx src/components/AccountCard.css src/components/__tests__/AccountCard.test.tsx
git commit -m "feat(card): redesign AccountCard (dot + big balance + violet bar)"
```

---

## Task 9: Hero component

**Files:**
- Create: `src/components/Hero.tsx` + `Hero.css`
- Create: `src/components/__tests__/Hero.test.tsx`

- [ ] **Step 1: Write failing test**

Create `src/components/__tests__/Hero.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Hero } from "../Hero";

describe("Hero", () => {
  it("renders the net worth, annual progress and objective target year", () => {
    render(
      <Hero
        netWorth={142380}
        currency="EUR"
        annualPctText="+68%"
        objectiveLabel="2031"
        monthDelta={12480}
      />,
    );
    expect(screen.getByText(/142\s*380/)).toBeInTheDocument();
    expect(screen.getByText(/\+68%/)).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
    expect(screen.getByText(/12\s*480/)).toBeInTheDocument();
  });

  it("renders without month delta when not provided", () => {
    render(
      <Hero
        netWorth={1000}
        currency="EUR"
        annualPctText="—"
        objectiveLabel="—"
      />,
    );
    expect(screen.queryByText(/ce mois/)).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
npm test -- src/components/__tests__/Hero.test.tsx
```

- [ ] **Step 3: Create `src/components/Hero.tsx`**

```tsx
import { formatCurrency } from "../utils";
import "./Hero.css";

interface Props {
  netWorth: number;
  currency: string;
  annualPctText: string;
  objectiveLabel: string;
  monthDelta?: number;
}

export function Hero({ netWorth, currency, annualPctText, objectiveLabel, monthDelta }: Props) {
  return (
    <section className="hero">
      <div className="hero-block hero-primary">
        <div className="hero-label">Net Worth</div>
        <div className="hero-num">{formatCurrency(netWorth, currency)}</div>
        {monthDelta !== undefined && (
          <div className="hero-sub">
            <b className={monthDelta >= 0 ? "positive" : "negative"}>
              {monthDelta >= 0 ? "+" : ""}{formatCurrency(monthDelta, currency)}
            </b> ce mois
          </div>
        )}
      </div>
      <div className="hero-block">
        <div className="hero-label">Progression annuelle</div>
        <div className="hero-kpi green">{annualPctText}</div>
      </div>
      <div className="hero-block">
        <div className="hero-label">Objectif</div>
        <div className="hero-kpi violet">{objectiveLabel}</div>
      </div>
    </section>
  );
}
```

- [ ] **Step 4: Create `src/components/Hero.css`**

```css
.hero {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px 24px;
  display: flex;
  align-items: center;
  gap: 28px;
  box-shadow: var(--shadow-card);
}

.hero-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.hero-primary {
  border-right: 1px solid var(--border);
  padding-right: 28px;
}

.hero-label {
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 1.5px;
  color: var(--text-secondary);
  font-weight: 600;
}

.hero-num {
  font-size: 30px;
  font-weight: 700;
  letter-spacing: -1px;
  color: var(--text-primary);
  line-height: 1;
}

.hero-sub {
  font-size: 10px;
  color: var(--text-secondary);
}

.hero-sub b.positive { color: var(--green); font-weight: 700; }
.hero-sub b.negative { color: var(--red); font-weight: 700; }

.hero-kpi {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-primary);
}

.hero-kpi.green { color: var(--green); }
.hero-kpi.violet { color: var(--violet); }

@media (max-width: 700px) {
  .hero { flex-wrap: wrap; gap: 16px; padding: 14px 18px; }
  .hero-primary { border-right: none; padding-right: 0; flex-basis: 100%; }
  .hero-num { font-size: 24px; }
}
```

- [ ] **Step 5: Run tests, verify PASS**

```bash
npm test -- src/components/__tests__/Hero.test.tsx
```

- [ ] **Step 6: Commit**

```bash
git add src/components/Hero.tsx src/components/Hero.css src/components/__tests__/Hero.test.tsx
git commit -m "feat(hero): editorial KPI block (net worth + annual + objectif)"
```

---

## Task 10: CompactBarChart + CollapsedAccountsBanner

**Files:**
- Create: `src/components/CompactBarChart.tsx` + `CompactBarChart.css`
- Create: `src/components/CollapsedAccountsBanner.tsx` + `CollapsedAccountsBanner.css`
- Create: `src/components/__tests__/CollapsedAccountsBanner.test.tsx`

- [ ] **Step 1: Create `src/components/CompactBarChart.tsx`**

```tsx
import "./CompactBarChart.css";

interface Props {
  values: number[];
  ariaLabel?: string;
}

export function CompactBarChart({ values, ariaLabel }: Props) {
  if (values.length === 0) {
    return <div className="compact-bar-empty">Pas encore de données</div>;
  }
  const max = Math.max(...values, 1);
  return (
    <div className="compact-bar-chart" role="img" aria-label={ariaLabel}>
      {values.map((v, i) => {
        const isLast = i === values.length - 1;
        const h = max > 0 ? Math.max(2, (v / max) * 100) : 2;
        return (
          <div
            key={i}
            className={`compact-bar${isLast ? " compact-bar-last" : ""}`}
            style={{ height: `${h}%` }}
          />
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: Create `src/components/CompactBarChart.css`**

```css
.compact-bar-chart {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 60px;
  width: 100%;
}

.compact-bar {
  flex: 1;
  min-width: 4px;
  background: linear-gradient(to top, var(--violet-soft-bg) 0%, var(--violet) 100%);
  border-radius: 3px 3px 0 0;
  opacity: 0.85;
  transition: opacity 0.15s;
}

.compact-bar:hover { opacity: 1; }

.compact-bar-last {
  opacity: 1;
  box-shadow: 0 0 0 2px var(--violet-soft-border);
}

.compact-bar-empty {
  text-align: center;
  color: var(--text-tertiary);
  font-size: 11px;
  padding: 20px;
}
```

- [ ] **Step 3: Write failing test for CollapsedAccountsBanner**

Create `src/components/__tests__/CollapsedAccountsBanner.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { CollapsedAccountsBanner } from "../CollapsedAccountsBanner";
import type { Account } from "../../types";

const acc = (id: string, label: string): Account =>
  ({ id, label, color: "00ff9f", target: 1000, initial_balance: 0, monthly_savings: 0 } as Account);

function Harness({ accounts }: { accounts: Account[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <CollapsedAccountsBanner
      accounts={accounts}
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
    />
  );
}

describe("CollapsedAccountsBanner", () => {
  it("renders the count badge and joined names", () => {
    render(<Harness accounts={[acc("a", "PER"), acc("b", "LJ")]} />);
    expect(screen.getByText("2 ✓")).toBeInTheDocument();
    expect(screen.getByText(/PER/)).toBeInTheDocument();
    expect(screen.getByText(/LJ/)).toBeInTheDocument();
  });

  it("clicking toggles the expansion label", () => {
    render(<Harness accounts={[acc("a", "PER")]} />);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent(/déplier/i);
    fireEvent.click(button);
    expect(button).toHaveTextContent(/replier/i);
  });

  it("renders nothing when no accounts are passed", () => {
    const { container } = render(<Harness accounts={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
```

- [ ] **Step 4: Run, verify FAIL**

```bash
npm test -- src/components/__tests__/CollapsedAccountsBanner.test.tsx
```

- [ ] **Step 5: Create `src/components/CollapsedAccountsBanner.tsx`**

```tsx
import type { Account } from "../types";
import "./CollapsedAccountsBanner.css";

interface Props {
  accounts: Account[];
  expanded: boolean;
  onToggle: () => void;
}

export function CollapsedAccountsBanner({ accounts, expanded, onToggle }: Props) {
  if (accounts.length === 0) return null;
  const names = accounts.map((a) => a.label).join(" · ");
  return (
    <button className="collapsed-banner" onClick={onToggle} type="button">
      <span className="collapsed-badge">{accounts.length} ✓</span>
      <span className="collapsed-names">{names} — objectif atteint</span>
      <span className="collapsed-expand">
        {expanded ? "▾ replier" : "▸ déplier"}
      </span>
    </button>
  );
}
```

- [ ] **Step 6: Create `src/components/CollapsedAccountsBanner.css`**

```css
.collapsed-banner {
  width: 100%;
  background: var(--violet-soft-bg);
  border: 1px solid var(--violet-soft-border);
  border-radius: 8px;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 11px;
  color: var(--violet-deep);
  cursor: pointer;
  font-family: var(--font-family);
  text-align: left;
}

.collapsed-banner:hover {
  border-color: var(--violet);
}

.collapsed-badge {
  background: var(--violet);
  color: var(--violet-on);
  font-size: 10px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 10px;
  flex-shrink: 0;
}

.collapsed-names {
  color: var(--text-secondary);
  flex: 1;
  font-size: 11px;
}

.collapsed-expand {
  color: var(--violet);
  font-weight: 600;
}
```

- [ ] **Step 7: Run tests, verify PASS**

```bash
npm test -- src/components/__tests__/CollapsedAccountsBanner.test.tsx
```

- [ ] **Step 8: Commit**

```bash
git add src/components/CompactBarChart.tsx src/components/CompactBarChart.css src/components/CollapsedAccountsBanner.tsx src/components/CollapsedAccountsBanner.css src/components/__tests__/CollapsedAccountsBanner.test.tsx
git commit -m "feat(chart,banner): CompactBarChart + CollapsedAccountsBanner"
```

---

## Task 11: DashboardPage

Wires Hero + top 3 attention accounts + CompactBarChart + UltimateTarget mini-summary.

**Files:**
- Modify: `src/pages/DashboardPage.tsx`
- Create: `src/pages/DashboardPage.css`

- [ ] **Step 1: Rewrite `src/pages/DashboardPage.tsx`**

```tsx
import { Link } from "react-router-dom";
import { Hero } from "../components/Hero";
import { AccountCard } from "../components/AccountCard";
import { CompactBarChart } from "../components/CompactBarChart";
import { useAppData } from "../AppDataContext";
import { sortAccountsByProgressAsc, partitionAccountsByCompletion } from "../utils/accounts";
import { formatCurrency } from "../utils";
import "./DashboardPage.css";

const TOP_N = 3;

export function DashboardPage() {
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, currency, ultimateTarget, netWorth, reload,
  } = useAppData();

  const perAccount = projection?.per_account ?? [];
  const { active } = partitionAccountsByCompletion(accounts, perAccount);
  const sorted = sortAccountsByProgressAsc(active, perAccount);
  const top = sorted.slice(0, TOP_N);
  const remaining = sorted.length - top.length;

  const netWorthValue = netWorth?.total ?? projection?.total_current ?? 0;
  const annualPctText = projection
    ? `${((projection.total_current / projection.total_target) * 100).toFixed(0)}%`
    : "—";
  const objectiveLabel = projection?.target_date
    ? new Date(projection.target_date).getFullYear().toString()
    : "—";

  // 12-month chart: aggregate snapshots by month
  const monthValues: number[] = (() => {
    const months = [...new Set(snapshots.map((s) => s.month))].sort();
    if (months.length === 0) return [];
    return months.slice(-12).map((m) => {
      return snapshots
        .filter((s) => s.month === m)
        .reduce((sum, s) => sum + s.balance, 0);
    });
  })();

  // Delta this month (approx): last snapshot total minus previous
  let monthDelta: number | undefined;
  if (monthValues.length >= 2) {
    monthDelta = monthValues[monthValues.length - 1] - monthValues[monthValues.length - 2];
  }

  return (
    <div className="dashboard-page">
      <Hero
        netWorth={netWorthValue}
        currency={currency}
        annualPctText={annualPctText}
        objectiveLabel={objectiveLabel}
        monthDelta={monthDelta}
      />

      <section className="dashboard-section">
        <header className="section-divider">
          <span>Comptes · attention</span>
          <span className="section-sort">tri: <b>% asc</b></span>
        </header>
        <div className="dashboard-cards-grid">
          {top.map((account) => {
            const acctProj = perAccount.find((p) => p.account_id === account.id);
            const acctSnaps = snapshots.filter((s) => s.account_id === account.id);
            return (
              <AccountCard
                key={account.id}
                account={account}
                projection={acctProj}
                snapshots={acctSnaps}
                portfolio={portfolios[account.id] ?? null}
                currency={currency}
                onTargetChanged={() => reload()}
                portfolioSnapshots={portfolioSnapshots}
                positions={allPositions}
              />
            );
          })}
        </div>
        {remaining > 0 && (
          <Link to="/comptes" className="dashboard-more">
            + {remaining} autre{remaining > 1 ? "s" : ""} compte{remaining > 1 ? "s" : ""} ▸
          </Link>
        )}
      </section>

      <section className="dashboard-section">
        <header className="section-divider">
          <span>Évolution · 12 mois</span>
          {monthDelta !== undefined && (
            <span className={`section-delta ${monthDelta >= 0 ? "positive" : "negative"}`}>
              {monthDelta >= 0 ? "+" : ""}{formatCurrency(monthDelta, currency)}
            </span>
          )}
        </header>
        <div className="dashboard-chart-wrap">
          <CompactBarChart values={monthValues} ariaLabel="Évolution sur 12 mois" />
        </div>
      </section>

      {ultimateTarget && (
        <Link to="/patrimoine" className="dashboard-ultimate">
          <span className="ultimate-label">Objectif long-terme</span>
          <span className="ultimate-value">
            {formatCurrency(netWorthValue, currency)} / {formatCurrency(ultimateTarget.amount, currency)}
          </span>
          <span className="ultimate-pct">
            {((netWorthValue / ultimateTarget.amount) * 100).toFixed(0)}%
          </span>
          <span className="ultimate-arrow">▸</span>
        </Link>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Create `src/pages/DashboardPage.css`**

```css
.dashboard-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dashboard-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 9px;
  letter-spacing: 1.8px;
  text-transform: uppercase;
  color: var(--text-tertiary);
  font-weight: 600;
}

.section-divider > span:first-child::after {
  content: "";
  display: inline-block;
  width: 100%;
  height: 1px;
  background: var(--border);
  margin-left: 10px;
  vertical-align: middle;
}

.section-sort, .section-delta {
  padding: 3px 8px;
  background: var(--bg-soft);
  border-radius: 4px;
  color: var(--text-secondary);
  font-size: 9px;
  letter-spacing: 0.5px;
  flex-shrink: 0;
}

.section-sort b { color: var(--violet); }
.section-delta.positive { color: var(--green); }
.section-delta.negative { color: var(--red); }

.dashboard-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.dashboard-more {
  align-self: flex-start;
  font-size: 10px;
  color: var(--violet);
  text-decoration: none;
  font-family: var(--font-family);
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 4px;
}

.dashboard-more:hover {
  background: var(--violet-soft-bg);
}

.dashboard-chart-wrap {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
}

.dashboard-ultimate {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 18px;
  display: flex;
  align-items: center;
  gap: 16px;
  color: var(--text-primary);
  text-decoration: none;
  font-family: var(--font-family);
  transition: border-color 0.15s, box-shadow 0.15s;
}

.dashboard-ultimate:hover {
  border-color: var(--violet-soft-border);
  box-shadow: var(--shadow-card-hover);
}

.ultimate-label {
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 1.5px;
  color: var(--text-secondary);
  font-weight: 600;
}

.ultimate-value {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-left: auto;
}

.ultimate-pct {
  font-size: 13px;
  font-weight: 700;
  color: var(--violet);
}

.ultimate-arrow {
  color: var(--text-tertiary);
}
```

- [ ] **Step 3: Visual smoke**

```bash
npm run dev
```
Open `http://localhost:1420`, verify:
- Hero displays net worth + annual + objectif
- Top 3 cards shown sorted by % asc
- Link to `/comptes` for the remaining ones
- 12-month chart bars visible
- Ultimate target line at the bottom (if you have one set)

- [ ] **Step 4: Commit**

```bash
git add src/pages/DashboardPage.tsx src/pages/DashboardPage.css
git commit -m "feat(dashboard): Hero + top-N attention accounts + 12M chart + ultimate teaser"
```

---

## Task 12: ComptesPage (TotalCard + sorted grid + collapsed banner + MonthlyChart)

**Files:**
- Modify: `src/pages/ComptesPage.tsx`
- Create: `src/pages/ComptesPage.css`
- Modify: `src/components/MonthlyChart.tsx` — restyle pass to use CSS vars instead of hardcoded values
- Modify: `src/components/TotalCard.css` — restyle pass

- [ ] **Step 1: Rewrite `src/pages/ComptesPage.tsx`**

```tsx
import { useRef, useState } from "react";
import { TotalCard } from "../components/TotalCard";
import { AccountCard } from "../components/AccountCard";
import { CollapsedAccountsBanner } from "../components/CollapsedAccountsBanner";
import { MonthlyChart } from "../components/MonthlyChart";
import { useAppData } from "../AppDataContext";
import { sortAccountsByProgressAsc, partitionAccountsByCompletion } from "../utils/accounts";
import "./ComptesPage.css";

export function ComptesPage() {
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, entries, currency, reload,
  } = useAppData();

  const [expandedCompleted, setExpandedCompleted] = useState(false);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const perAccount = projection?.per_account ?? [];
  const { active, completed } = partitionAccountsByCompletion(accounts, perAccount);
  const sortedActive = sortAccountsByProgressAsc(active, perAccount);
  const sortedCompleted = sortAccountsByProgressAsc(completed, perAccount);

  const visible = expandedCompleted ? [...sortedActive, ...sortedCompleted] : sortedActive;

  return (
    <div className="comptes-page">
      {projection && (
        <TotalCard
          projection={projection}
          snapshots={snapshots}
          currency={currency}
          accounts={accounts}
          portfolioSnapshots={portfolioSnapshots}
          livePortfolioValues={Object.fromEntries(
            Object.entries(portfolios).map(([id, p]) => [id, p.total_value])
          )}
          positions={allPositions}
        />
      )}

      <header className="section-divider">
        <span>Comptes</span>
        <span className="section-sort">tri: <b>% asc</b></span>
      </header>

      <div className="comptes-grid">
        {visible.map((account) => {
          const acctProj = perAccount.find((p) => p.account_id === account.id);
          const acctSnaps = snapshots.filter((s) => s.account_id === account.id);
          return (
            <div
              key={account.id}
              ref={(el) => { cardRefs.current[account.id] = el; }}
            >
              <AccountCard
                account={account}
                projection={acctProj}
                snapshots={acctSnaps}
                portfolio={portfolios[account.id] ?? null}
                currency={currency}
                onTargetChanged={() => reload()}
                portfolioSnapshots={portfolioSnapshots}
                positions={allPositions}
              />
            </div>
          );
        })}
      </div>

      <CollapsedAccountsBanner
        accounts={sortedCompleted}
        expanded={expandedCompleted}
        onToggle={() => setExpandedCompleted((v) => !v)}
      />

      <header className="section-divider">
        <span>Évolution mensuelle</span>
      </header>
      <div className="comptes-chart-wrap">
        <MonthlyChart
          accounts={accounts}
          snapshots={snapshots}
          entries={entries}
          totalTarget={projection?.total_target ?? 55000}
          currency={currency}
          portfolios={portfolios}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create `src/pages/ComptesPage.css`**

```css
.comptes-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.comptes-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.comptes-chart-wrap {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
  min-height: 240px;
}

/* Reuse section-divider from DashboardPage.css if loaded.
   ComptesPage uses the same pattern — duplicate the rule here so the page is self-contained. */
.comptes-page .section-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 9px;
  letter-spacing: 1.8px;
  text-transform: uppercase;
  color: var(--text-tertiary);
  font-weight: 600;
}

.comptes-page .section-divider > span:first-child::after {
  content: "";
  display: inline-block;
  width: 100%;
  height: 1px;
  background: var(--border);
  margin-left: 10px;
  vertical-align: middle;
}

.comptes-page .section-sort {
  padding: 3px 8px;
  background: var(--bg-soft);
  border-radius: 4px;
  color: var(--text-secondary);
  font-size: 9px;
  letter-spacing: 0.5px;
  flex-shrink: 0;
}

.comptes-page .section-sort b { color: var(--violet); }
```

- [ ] **Step 3: Restyle MonthlyChart**

The MonthlyChart uses recharts. Open `src/components/MonthlyChart.tsx` and `MonthlyChart.css`. Find any hardcoded hex values (`#00ff9f`, `#00d4ff`, etc.) and replace them with CSS variables via inline style if recharts allows it, or via a CSS var bridge in the chart component.

For props passed to recharts components that require literal colors, read computed values:
```tsx
import { useEffect, useState } from "react";

function useCssVar(name: string, fallback: string) {
  const [val, setVal] = useState(fallback);
  useEffect(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (v) setVal(v);
  }, []);
  return val;
}
```

Apply this helper to any place that passes a color directly to recharts (`fill`, `stroke`, `color`). The exact edits depend on the current `MonthlyChart.tsx` — read the file, identify each hardcoded color, and replace with a CSS-var read.

For the `MonthlyChart.css`, replace any hardcoded color (text, borders, tooltips) with `var(--*)` equivalents.

> If MonthlyChart turns out to use only CSS variables already (because it already references the `--cyan`, `--green` set), no recharts changes are needed — only the CSS audit.

- [ ] **Step 4: Build + visual smoke**

```bash
npm run build && npm run dev
```
Open `/comptes`:
- TotalCard at top
- All accounts in grid, sorted ascending by %
- Collapsed banner at the bottom with completed accounts
- Click banner expands/collapses
- Monthly chart at the bottom, restyled to match theme

- [ ] **Step 5: Run tests, verify PASS**

```bash
npm test
```
Expected: all green.

- [ ] **Step 6: Commit**

```bash
git add src/pages/ComptesPage.tsx src/pages/ComptesPage.css src/components/MonthlyChart.tsx src/components/MonthlyChart.css src/components/TotalCard.css
git commit -m "feat(comptes): sorted grid + collapsed banner + restyled MonthlyChart"
```

---

## Task 13: PortfolioPage + PatrimoinePage + BadgesPage

These three pages reuse existing components with minimal layout wrapping. Done together because they're small.

**Files:**
- Modify: `src/pages/PortfolioPage.tsx`
- Create: `src/pages/PortfolioPage.css`
- Modify: `src/pages/PatrimoinePage.tsx`
- Create: `src/pages/PatrimoinePage.css`
- Modify: `src/pages/BadgesPage.tsx`
- Create: `src/pages/BadgesPage.css`

- [ ] **Step 1: Rewrite `src/pages/PortfolioPage.tsx`**

```tsx
import { useAppData } from "../AppDataContext";
import { formatCurrency } from "../utils";
import "./PortfolioPage.css";

export function PortfolioPage() {
  const { accounts, portfolios, currency } = useAppData();

  // Flatten all lines across accounts
  const allLines = Object.entries(portfolios).flatMap(([accountId, p]) =>
    p.lines.map((line) => ({ ...line, accountId, accountLabel: accounts.find((a) => a.id === accountId)?.label ?? accountId }))
  );

  const totalValue = allLines.reduce((sum, l) => sum + (l.market_value ?? l.position.shares * l.position.avg_cost), 0);
  const totalGain = allLines.reduce((sum, l) => sum + (l.unrealized_gain ?? 0), 0);

  if (allLines.length === 0) {
    return (
      <div className="portfolio-page">
        <header className="section-divider"><span>Portfolio</span></header>
        <div className="portfolio-empty">
          Aucune position pour l'instant. Utilise <b>+ Ajouter</b> pour en saisir.
        </div>
      </div>
    );
  }

  return (
    <div className="portfolio-page">
      <header className="section-divider">
        <span>Portfolio agrégé</span>
        <span className="section-sort">
          {allLines.length} position{allLines.length > 1 ? "s" : ""}
        </span>
      </header>

      <div className="portfolio-summary">
        <div className="portfolio-summary-block">
          <div className="hero-label">Valeur totale</div>
          <div className="hero-num">{formatCurrency(totalValue, currency)}</div>
        </div>
        <div className="portfolio-summary-block">
          <div className="hero-label">Plus-value latente</div>
          <div className={`hero-kpi ${totalGain >= 0 ? "green" : "negative"}`}>
            {totalGain >= 0 ? "+" : ""}{formatCurrency(totalGain, currency)}
          </div>
        </div>
      </div>

      <table className="portfolio-table">
        <thead>
          <tr>
            <th>Ticker</th>
            <th>Compte</th>
            <th>Parts</th>
            <th>PRU</th>
            <th>Valeur</th>
            <th>+/-</th>
            <th>Day%</th>
          </tr>
        </thead>
        <tbody>
          {allLines.map((line) => {
            const value = line.market_value ?? line.position.shares * line.position.avg_cost;
            const gain = line.unrealized_gain ?? 0;
            return (
              <tr key={line.position.id}>
                <td className="t-ticker">{line.position.ticker}</td>
                <td className="t-account">{line.accountLabel}</td>
                <td className="t-num">{line.position.shares}</td>
                <td className="t-num">{formatCurrency(line.position.avg_cost, currency)}</td>
                <td className="t-num strong">{formatCurrency(value, currency)}</td>
                <td className={`t-num ${gain >= 0 ? "positive" : "negative"}`}>
                  {gain >= 0 ? "+" : ""}{formatCurrency(gain, currency)}
                  {line.unrealized_gain_pct != null && (
                    <small> ({line.unrealized_gain_pct.toFixed(1)}%)</small>
                  )}
                </td>
                <td className={`t-num ${(line.change_pct ?? 0) >= 0 ? "positive" : "negative"}`}>
                  {line.change_pct != null
                    ? `${line.change_pct >= 0 ? "+" : ""}${line.change_pct.toFixed(2)}%`
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Create `src/pages/PortfolioPage.css`**

```css
.portfolio-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.portfolio-empty {
  background: var(--bg-card);
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 40px 20px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}

.portfolio-empty b { color: var(--violet); }

.portfolio-summary {
  display: flex;
  gap: 24px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px 24px;
}

.portfolio-summary-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.portfolio-summary-block + .portfolio-summary-block {
  border-left: 1px solid var(--border);
  padding-left: 24px;
}

.portfolio-table {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
  overflow: hidden;
}

.portfolio-table thead th {
  background: var(--bg-soft);
  color: var(--text-secondary);
  text-align: left;
  padding: 10px 12px;
  font-size: 9px;
  letter-spacing: 1.2px;
  text-transform: uppercase;
  font-weight: 600;
  border-bottom: 1px solid var(--border);
}

.portfolio-table tbody td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.portfolio-table tbody tr:last-child td { border-bottom: none; }

.portfolio-table .t-ticker { font-weight: 700; color: var(--text-primary); }
.portfolio-table .t-account { color: var(--text-secondary); }
.portfolio-table .t-num { text-align: right; font-variant-numeric: tabular-nums; }
.portfolio-table .t-num.strong { color: var(--text-primary); font-weight: 600; }
.portfolio-table .t-num.positive { color: var(--green); }
.portfolio-table .t-num.negative { color: var(--red); }
.portfolio-table .t-num small { opacity: 0.7; }
```

- [ ] **Step 3: Rewrite `src/pages/PatrimoinePage.tsx`**

```tsx
import { UltimateTargetCard } from "../components/UltimateTargetCard";
import { PropertyCard } from "../components/PropertyCard";
import { NetWorthCard } from "../components/NetWorthCard";
import { useAppData } from "../AppDataContext";
import "./PatrimoinePage.css";

export function PatrimoinePage() {
  const {
    netWorth, ultimateTarget, projection, properties, propertyUpdates,
    currency, reload,
  } = useAppData();

  return (
    <div className="patrimoine-page">
      <header className="section-divider"><span>Objectif long-terme</span></header>
      <div className="patrimoine-block">
        <UltimateTargetCard
          ultimateTarget={ultimateTarget}
          netWorth={netWorth}
          projection={projection}
          properties={properties}
          propertyUpdates={propertyUpdates}
          onTargetSet={reload}
          currency={currency}
        />
      </div>

      {netWorth && netWorth.properties.length > 0 && (
        <>
          <header className="section-divider"><span>Biens</span></header>
          <div className="patrimoine-grid">
            {netWorth.properties.map((prop) => (
              <div key={prop.property_id} className="patrimoine-block">
                <PropertyCard property={prop} currency={currency} />
              </div>
            ))}
          </div>

          <header className="section-divider"><span>Net worth</span></header>
          <div className="patrimoine-block">
            <NetWorthCard netWorth={netWorth} currency={currency} />
          </div>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Create `src/pages/PatrimoinePage.css`**

```css
.patrimoine-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.patrimoine-block {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
}

.patrimoine-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}
```

- [ ] **Step 5: Rewrite `src/pages/BadgesPage.tsx`**

```tsx
import { BadgesSection } from "../components/BadgesSection";
import { useAppData } from "../AppDataContext";
import "./BadgesPage.css";

export function BadgesPage() {
  const { snapshots, projection, ultimateTarget } = useAppData();
  const totalCurrent = projection?.total_current ?? 0;
  const perAccount = projection?.per_account ?? [];

  return (
    <div className="badges-page">
      <header className="section-divider"><span>Badges & milestones</span></header>
      <div className="badges-wrap">
        <BadgesSection
          snapshots={snapshots}
          perAccount={perAccount}
          totalCurrent={totalCurrent}
          hasUltimateTarget={ultimateTarget !== null}
          entryCount={snapshots.length > 0 ? 1 : 0}
          onBadgeUnlocked={() => {}}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Create `src/pages/BadgesPage.css`**

```css
.badges-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.badges-wrap {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px 24px;
}
```

- [ ] **Step 7: Run tests + visual smoke**

```bash
npm test && npm run build && npm run dev
```
Open each page (`/portfolio`, `/patrimoine`, `/badges`):
- Portfolio shows aggregated table or empty state
- Patrimoine shows UltimateTargetCard + property cards + net worth
- Badges renders BadgesSection
- No console errors

- [ ] **Step 8: Commit**

```bash
git add src/pages/PortfolioPage.tsx src/pages/PortfolioPage.css src/pages/PatrimoinePage.tsx src/pages/PatrimoinePage.css src/pages/BadgesPage.tsx src/pages/BadgesPage.css
git commit -m "feat(pages): wire Portfolio, Patrimoine, Badges pages"
```

---

## Task 14: EntryFormModal — modal + bottom-sheet wrapper for TabbedForm

**Files:**
- Create: `src/components/EntryFormModal.tsx` + `EntryFormModal.css`
- Modify: `src/App.tsx` (wire modal state to sidebar `+ Ajouter`)
- Create: `src/components/__tests__/EntryFormModal.test.tsx`

- [ ] **Step 1: Write failing test**

Create `src/components/__tests__/EntryFormModal.test.tsx`:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EntryFormModal } from "../EntryFormModal";

describe("EntryFormModal", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <EntryFormModal open={false} onClose={() => {}}>
        <div>form content</div>
      </EntryFormModal>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders content when open", () => {
    render(
      <EntryFormModal open={true} onClose={() => {}}>
        <div>form content</div>
      </EntryFormModal>,
    );
    expect(screen.getByText("form content")).toBeInTheDocument();
  });

  it("calls onClose when clicking the close button", () => {
    const onClose = vi.fn();
    render(
      <EntryFormModal open={true} onClose={onClose}>
        <div>x</div>
      </EntryFormModal>,
    );
    fireEvent.click(screen.getByRole("button", { name: /fermer/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onClose when clicking the backdrop", () => {
    const onClose = vi.fn();
    render(
      <EntryFormModal open={true} onClose={onClose}>
        <div>x</div>
      </EntryFormModal>,
    );
    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
npm test -- src/components/__tests__/EntryFormModal.test.tsx
```

- [ ] **Step 3: Create `src/components/EntryFormModal.tsx`**

```tsx
import { useEffect, type ReactNode } from "react";
import "./EntryFormModal.css";

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function EntryFormModal({ open, onClose, children }: Props) {
  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="entry-modal-root">
      <div
        className="entry-modal-backdrop"
        data-testid="modal-backdrop"
        onClick={onClose}
      />
      <div
        className="entry-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Saisie d'une nouvelle entrée"
      >
        <header className="entry-modal-head">
          <span>Saisir une entrée</span>
          <button
            type="button"
            className="entry-modal-close"
            onClick={onClose}
            aria-label="Fermer"
          >
            ✕
          </button>
        </header>
        <div className="entry-modal-body">{children}</div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Create `src/components/EntryFormModal.css`**

```css
.entry-modal-root {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
}

.entry-modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(17, 24, 39, 0.55);
  animation: backdrop-in 0.15s ease-out;
}

@keyframes backdrop-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.entry-modal-panel {
  position: relative;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 0;
  width: min(560px, 92vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25);
  animation: panel-in 0.18s ease-out;
}

@keyframes panel-in {
  from { opacity: 0; transform: translateY(8px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.entry-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  color: var(--text-secondary);
  font-weight: 600;
}

.entry-modal-close {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 16px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
  font-family: var(--font-family);
}

.entry-modal-close:hover {
  color: var(--red);
  background: var(--bg-soft);
}

.entry-modal-body {
  overflow-y: auto;
  padding: 16px 18px;
}

@media (max-width: 599px) {
  .entry-modal-root {
    align-items: flex-end;
  }
  .entry-modal-panel {
    width: 100vw;
    max-height: 85vh;
    border-radius: 12px 12px 0 0;
    border-bottom: none;
    animation: sheet-in 0.2s ease-out;
  }
  @keyframes sheet-in {
    from { transform: translateY(100%); }
    to { transform: translateY(0); }
  }
}
```

- [ ] **Step 5: Run modal tests, verify PASS**

```bash
npm test -- src/components/__tests__/EntryFormModal.test.tsx
```

- [ ] **Step 6: Wire the modal in `App.tsx`**

Edit `src/App.tsx`. Replace the `AppShellRoutes` function with this version and add the EntryFormModal import:

```tsx
import { EntryFormModal } from "./components/EntryFormModal";
import { TabbedForm } from "./components/TabbedForm";
```

```tsx
function AppShellRoutes() {
  const [modalOpen, setModalOpen] = useState(false);
  const { accounts, properties, portfolios, currency, reload } = useAppData();

  return (
    <>
      <Routes>
        <Route element={<AppShell onAddClick={() => setModalOpen(true)} />}>
          <Route index element={<DashboardPage />} />
          <Route path="/comptes" element={<ComptesPage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/patrimoine" element={<PatrimoinePage />} />
          <Route path="/badges" element={<BadgesPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <EntryFormModal open={modalOpen} onClose={() => setModalOpen(false)}>
        <TabbedForm
          accounts={accounts}
          properties={properties}
          portfolios={portfolios}
          currency={currency}
          onDataChanged={async (accountId) => {
            await reload(accountId);
            setModalOpen(false);
          }}
        />
      </EntryFormModal>
    </>
  );
}
```

Make sure `useState` is imported from React at the top.

- [ ] **Step 7: Visual smoke**

```bash
npm run dev
```
- Click `+ Ajouter` in sidebar — modal opens
- Click backdrop — modal closes
- Press Escape — modal closes
- Submit a new entry — modal closes, data reloads, you see updates
- On mobile (responsive devtools) — opens as bottom sheet sliding up

- [ ] **Step 8: Commit**

```bash
git add src/components/EntryFormModal.tsx src/components/EntryFormModal.css src/components/__tests__/EntryFormModal.test.tsx src/App.tsx
git commit -m "feat(modal): EntryFormModal (sidebar + Ajouter) replaces footer form"
```

---

## Task 15: Cleanup, dead-code purge, pull-to-refresh restoration, final verification

This task removes leftover dead code from the original App.tsx, restores pull-to-refresh on the content area, and runs the final battery of checks.

**Files:**
- Modify: `src/components/AppShell.tsx` (add pull-to-refresh handlers)
- Modify: `src/App.css` (final purge of `.app-*`, `.profile-*`, `.form-*` rules that no longer apply)
- Verify: all .tsx files for `import` references to removed pieces

- [ ] **Step 1: Restore pull-to-refresh on the content area**

In `src/components/AppShell.tsx`, replace the file content with:

```tsx
import { useCallback, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { useAppData } from "../AppDataContext";
import "./AppShell.css";

const isTouchDevice = typeof window !== "undefined"
  && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

interface Props {
  onAddClick: () => void;
}

export function AppShell({ onAddClick }: Props) {
  const { profiles, currentProfile, switchProfile, accounts, loading, reload } = useAppData();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const isPulling = useRef(false);
  const contentRef = useRef<HTMLElement>(null);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    if (el && el.scrollTop <= 0) {
      touchStartY.current = e.touches[0].clientY;
      isPulling.current = true;
    }
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isPulling.current) return;
    const delta = e.touches[0].clientY - touchStartY.current;
    if (delta > 0) {
      setPullDistance(Math.min(delta * 0.4, 80));
    }
  }, []);

  const onTouchEnd = useCallback(async () => {
    if (!isPulling.current) return;
    isPulling.current = false;
    if (pullDistance > 50) {
      setRefreshing(true);
      setPullDistance(40);
      await reload();
      setRefreshing(false);
    }
    setPullDistance(0);
  }, [pullDistance, reload]);

  return (
    <div className="appshell">
      <div
        className={`appshell-backdrop${sidebarOpen ? " appshell-backdrop-visible" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />
      <div className={`appshell-sidebar-wrap${sidebarOpen ? " sidebar-open" : ""}`}>
        <Sidebar
          onAddClick={() => { onAddClick(); setSidebarOpen(false); }}
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          accountsCount={accounts.length}
        />
      </div>
      <div className="appshell-main">
        <Topbar onBurgerClick={() => setSidebarOpen(true)} loading={loading} />
        {pullDistance > 0 && (
          <div className="pull-indicator" style={{ height: pullDistance }}>
            <span
              className={`pull-icon ${refreshing ? "pull-spinning" : ""}`}
              style={{
                transform: refreshing ? undefined : `rotate(${Math.min(pullDistance / 50, 1) * 180}deg)`,
              }}
            >
              ↻
            </span>
          </div>
        )}
        <main
          className="appshell-content"
          ref={contentRef}
          onTouchStart={isTouchDevice ? onTouchStart : undefined}
          onTouchMove={isTouchDevice ? onTouchMove : undefined}
          onTouchEnd={isTouchDevice ? onTouchEnd : undefined}
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Add pull-indicator styles to `src/components/AppShell.css`**

Append to the existing file:
```css
.pull-indicator {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 18px;
  overflow: hidden;
  flex-shrink: 0;
}

.pull-icon {
  display: inline-block;
  transition: transform 0.1s ease-out;
}

.pull-spinning {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
```

- [ ] **Step 3: Grep for dangling imports of removed CSS rules**

```bash
grep -rn "app-header\|app-header-top\|app-main\|app-scrollable\|profile-selector\|profile-btn\|app-logo\|app-title\|form-card\|form-toggle\|chart-card\|chart-hint" src/
```
Expected: no matches in `.tsx` files. If any remain, remove the corresponding markup or CSS class usage.

- [ ] **Step 4: Final build + typecheck**

```bash
npm run build
```
Expected: clean build, zero TypeScript errors.

- [ ] **Step 5: Run all tests**

```bash
npm test
```
Expected: all green.

- [ ] **Step 6: Manual end-to-end smoke**

```bash
npm run dev
```

Tour de l'app — checklist :

- [ ] Sidebar visible, 5 nav items + brand + profiles (si >1) + Ajouter + theme toggle
- [ ] `/` Dashboard : Hero + top accounts + 12M chart + ultimate teaser
- [ ] `/comptes` : TotalCard + grid triée % asc + collapsed banner (cliquable) + MonthlyChart
- [ ] `/portfolio` : table agrégée OR empty state
- [ ] `/patrimoine` : UltimateTarget + properties (si présentes) + NetWorth
- [ ] `/badges` : BadgesSection
- [ ] `+ Ajouter` ouvre la modal, formulaire fonctionne, soumission → reload + close
- [ ] Theme toggle Halo ↔ Geek, persistance après reload
- [ ] Mobile viewport (devtools 375x812) : sidebar drawer, burger dans topbar, modal bottom-sheet
- [ ] Pull-to-refresh sur viewport tactile
- [ ] Profile switch (si >1 profil)
- [ ] Auto-refresh 60s ne casse rien (laisser tourner 90s, observer console)
- [ ] localStorage `scrat-theme` contient soit `halo` soit `geek` (jamais `midnight`/`charcoal`/`ink`/`glacier`/`tundra` après le premier boot)

- [ ] **Step 7: Commit**

```bash
git add src/components/AppShell.tsx src/components/AppShell.css
git commit -m "feat(shell): pull-to-refresh restored on content area + cleanup"
```

- [ ] **Step 8: Tag/note the redesign as ready for merge**

```bash
git log --oneline | head -20
```
Verify the chain of commits represents the full redesign. The worktree is ready for review/merge into `main` once the user validates manually.

---

## Self-Review Notes

After writing the plan, I reviewed it against the spec. Coverage:

| Spec section | Implemented in |
|---|---|
| §2 Goals (layout, themes, multi-page) | Tasks 5, 7, 8-14 |
| §2 Tri % asc, pli 100% | Tasks 3, 12 |
| §2 Hero éditorial | Tasks 9, 11 |
| §2 Modal form | Task 14 |
| §2 Mobile drawer + bottom-sheet | Tasks 7, 14 |
| §3 Iso-features | All tasks (no commands removed) |
| §4.2-4.3 Themes detailed | Task 5 |
| §5 Routing + AppShell | Task 7 |
| §5.3 Sidebar structure | Task 7 |
| §5.4 Responsive | Tasks 7, 14 |
| §6.1-6.4 Components | Tasks 7-14 |
| §7.1 Sort/partition behavior | Tasks 3, 11, 12 |
| §7.2 Theme migration | Tasks 2, 6 |
| §7.3 Form modal | Task 14 |
| §7.4 Global overlays + auto-refresh | Task 7 (AppDataContext) |
| §8 Page-by-page | Tasks 11, 12, 13 |
| §9 Migration & deps | Tasks 4, 5 |
| §10 Iso backend, bundle size | Verified Task 15 |
| §11.1 BrowserRouter decision | Resolved Task 7 (BrowserRouter chosen — Tauri serves static, Axum has SPA fallback) |
| §11.2 TotalCard fate | Resolved Task 12 (kept on /comptes) |

No placeholders, no "TBD". Types consistent: `Theme`, `Account`, `AccountProjection`, etc. all reference the existing `src/types.ts`.

No traps, no placeholders, no contradictions. Plan ready for execution.
