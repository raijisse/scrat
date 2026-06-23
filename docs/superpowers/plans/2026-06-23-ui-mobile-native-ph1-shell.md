# UI mobile-native iOS — Phase 1 (châssis statique) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner à l'app iOS un châssis mobile-native **statique** (barre d'onglets en bas + top bar), branché par `isIOS`, **sans rien changer au desktop** ni au contenu des pages.

**Architecture:** Nouveau dossier isolé `src/components/mobile/`. `App.tsx` choisit l'élément de layout des routes : `isIOS ? <MobileShell/> : <AppShell/>`. Les pages enfants et le data-flow (`useAppData`/`invoke`) sont inchangés. Pas encore d'animations (Ph2) ni de bottom-sheets (Ph3) ; le menu profil est un menu simple.

**Tech Stack:** React 19 + TS, react-router-dom v7, Vitest + @testing-library/react (jsdom). Spec : `docs/superpowers/specs/2026-06-23-ui-mobile-native-ios-design.md`.

**Commandes :** `npx vitest run <path>` / `npm test` / `npm run build` / `npx tsc --noEmit`.

---

## File Structure
- **Create** `src/components/mobile/nav.ts` — `MOBILE_TABS` (5 onglets) + `titleForPath(pathname)`.
- **Create** `src/components/mobile/MobileTabBar.tsx` (+ `.css`) — barre d'onglets bas.
- **Create** `src/components/mobile/MobileTopBar.tsx` (+ `.css`) — titre + ⌕/👁/⚙/avatar + menu profil.
- **Create** `src/components/mobile/MobileShell.tsx` (+ `.css`) — layout iOS (top bar + `<Outlet>` + tab bar + pull-to-refresh + SearchPalette).
- **Modify** `src/App.tsx` — brancher `isIOS ? <MobileShell/> : <AppShell/>`.

Dépendances réutilisées (inchangées) : `usePrivacy` (`{hidden, toggle}`), `useAppData` (`{profiles, currentProfile, switchProfile, reload}`), `SearchPalette` (`{open, onClose}`), `OfflineBanner`, `isIOS` (`src/platform.ts`).

---

## Task 1 : nav.ts (onglets + titre)

**Files:** Create `src/components/mobile/nav.ts` ; Test `src/components/mobile/__tests__/nav.test.ts`.

- [ ] **Step 1 : Test rouge**
```ts
import { describe, it, expect } from "vitest";
import { MOBILE_TABS, titleForPath } from "../nav";

describe("mobile nav", () => {
  it("expose 5 onglets dans l'ordre", () => {
    expect(MOBILE_TABS.map((t) => t.to)).toEqual(["/", "/investissements", "/livrets", "/immobilier", "/objectifs"]);
  });
  it("titre par route", () => {
    expect(titleForPath("/")).toBe("Accueil");
    expect(titleForPath("/investissements")).toBe("Actions & Fonds");
    expect(titleForPath("/settings")).toBe("Réglages");
    expect(titleForPath("/comptes/per")).toBe("Compte");
    expect(titleForPath("/inconnu")).toBe("Scrat");
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/nav.test.ts` → FAIL (module absent).

- [ ] **Step 3 : Implémenter** `src/components/mobile/nav.ts`
```ts
export interface MobileTab {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

/** Onglets de la barre du bas (iOS). 5 destinations ; Réglages est dans la top bar. */
export const MOBILE_TABS: MobileTab[] = [
  { to: "/", label: "Accueil", icon: "◆", end: true },
  { to: "/investissements", label: "Invest", icon: "≡" },
  { to: "/livrets", label: "Livrets", icon: "▣" },
  { to: "/immobilier", label: "Immo", icon: "⌂" },
  { to: "/objectifs", label: "Objectifs", icon: "◎" },
];

const TITLES: Record<string, string> = {
  "/": "Accueil",
  "/investissements": "Actions & Fonds",
  "/livrets": "Livrets",
  "/immobilier": "Immobilier",
  "/objectifs": "Objectifs",
  "/settings": "Réglages",
};

/** Titre de la top bar mobile dérivé de la route active. */
export function titleForPath(pathname: string): string {
  if (TITLES[pathname]) return TITLES[pathname];
  if (pathname.startsWith("/comptes/")) return "Compte";
  return "Scrat";
}
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/nav.test.ts` → PASS.

- [ ] **Step 5 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add src/components/mobile/nav.ts src/components/mobile/__tests__/nav.test.ts
git commit -m "feat(ios-ui): onglets mobile + titre par route (nav.ts)"
```

---

## Task 2 : MobileTabBar

**Files:** Create `src/components/mobile/MobileTabBar.tsx`, `src/components/mobile/MobileTabBar.css` ; Test `src/components/mobile/__tests__/MobileTabBar.test.tsx`.

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MobileTabBar } from "../MobileTabBar";

describe("MobileTabBar", () => {
  it("rend 5 onglets, l'actif marqué selon la route", () => {
    render(<MemoryRouter initialEntries={["/investissements"]}><MobileTabBar /></MemoryRouter>);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(5);
    expect(screen.getByText("Invest").closest("a")).toHaveClass("mobile-tab-active");
    expect(screen.getByText("Accueil").closest("a")).not.toHaveClass("mobile-tab-active");
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/MobileTabBar.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/MobileTabBar.tsx`
```tsx
import { NavLink } from "react-router-dom";
import { MOBILE_TABS } from "./nav";
import "./MobileTabBar.css";

/** Barre d'onglets fixe en bas (iOS). Onglet actif en accent violet. */
export function MobileTabBar() {
  return (
    <nav className="mobile-tabbar" aria-label="Navigation principale">
      {MOBILE_TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) => `mobile-tab${isActive ? " mobile-tab-active" : ""}`}
        >
          <span className="mobile-tab-icon" aria-hidden="true">{t.icon}</span>
          <span className="mobile-tab-label">{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/MobileTabBar.css`
```css
.mobile-tabbar {
  display: flex;
  align-items: stretch;
  justify-content: space-around;
  background: var(--bg-card, #0b0b12);
  border-top: 1px solid var(--border, #1c1c28);
  padding-bottom: max(8px, env(safe-area-inset-bottom));
}
.mobile-tab {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 8px 0 6px;
  text-decoration: none;
  color: var(--text-secondary, #6b6b82);
  font-size: 10px;
}
.mobile-tab-icon { font-size: 20px; line-height: 1; }
.mobile-tab-active { color: var(--amber, #a78bfa); }
.mobile-tab-active .mobile-tab-icon { text-shadow: 0 0 12px rgba(167, 139, 250, 0.5); }
```
> Note : `--amber` est repris comme accent (cf. OfflineBanner). Si le projet a un token d'accent violet dédié (ex. `--accent`/`--violet`), l'utiliser à la place ; sinon le fallback `#a78bfa` (violet de marque) s'applique.

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/MobileTabBar.test.tsx` → PASS. `npx tsc --noEmit` → clean.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/MobileTabBar.tsx src/components/mobile/MobileTabBar.css src/components/mobile/__tests__/MobileTabBar.test.tsx
git commit -m "feat(ios-ui): barre d'onglets mobile (MobileTabBar)"
```

---

## Task 3 : MobileTopBar

**Files:** Create `src/components/mobile/MobileTopBar.tsx`, `src/components/mobile/MobileTopBar.css` ; Test `src/components/mobile/__tests__/MobileTopBar.test.tsx`.

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const toggle = vi.fn();
const switchProfile = vi.fn();
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle }) }));
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile,
}) }));

import { MobileTopBar } from "../MobileTopBar";

beforeEach(() => { toggle.mockClear(); switchProfile.mockClear(); });

describe("MobileTopBar", () => {
  it("titre + actions ; recherche + confidentialité + profil câblés", () => {
    const onSearch = vi.fn();
    render(<MemoryRouter initialEntries={["/investissements"]}><MobileTopBar onSearch={onSearch} /></MemoryRouter>);
    expect(screen.getByRole("heading")).toHaveTextContent("Actions & Fonds");
    fireEvent.click(screen.getByRole("button", { name: /rechercher/i }));
    expect(onSearch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /masquer les montants/i }));
    expect(toggle).toHaveBeenCalled();
    // ouvrir le menu profil et basculer
    fireEvent.click(screen.getByRole("button", { name: /changer de profil/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/MobileTopBar.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/MobileTopBar.tsx`
```tsx
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePrivacy } from "../../PrivacyContext";
import { useAppData } from "../../AppDataContext";
import { titleForPath } from "./nav";
import "./MobileTopBar.css";

interface Props {
  onSearch: () => void;
}

/** Top bar mobile : titre dérivé de la route + recherche, confidentialité,
 *  Réglages, et avatar profil (menu simple en Ph1 ; bottom-sheet en Ph3). */
export function MobileTopBar({ onSearch }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { hidden, toggle } = usePrivacy();
  const { profiles, currentProfile, switchProfile } = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const me = profiles.find((p) => p.id === currentProfile);
  const initial = me?.name?.[0]?.toUpperCase() ?? "?";

  return (
    <header className="mobile-topbar">
      <h1 className="mobile-topbar-title">{titleForPath(pathname)}</h1>
      <div className="mobile-topbar-actions">
        <button type="button" className="mobile-topbar-btn" aria-label="Rechercher" onClick={onSearch}>⌕</button>
        <button
          type="button"
          className="mobile-topbar-btn"
          aria-label={hidden ? "Afficher les montants" : "Masquer les montants"}
          aria-pressed={hidden}
          onClick={toggle}
        >
          {hidden ? "🙈" : "👁"}
        </button>
        <button type="button" className="mobile-topbar-btn" aria-label="Réglages" onClick={() => navigate("/settings")}>⚙︎</button>
        {profiles.length > 1 ? (
          <button
            type="button"
            className="mobile-topbar-avatar"
            aria-label="Changer de profil"
            style={{ background: me?.color }}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {initial}
          </button>
        ) : (
          <span className="mobile-topbar-avatar" aria-hidden="true" style={{ background: me?.color }}>{initial}</span>
        )}
        {menuOpen && profiles.length > 1 && (
          <div className="mobile-profile-menu" role="menu">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                className={`mobile-profile-item${p.id === currentProfile ? " mobile-profile-item-active" : ""}`}
                onClick={() => { switchProfile(p.id); setMenuOpen(false); }}
              >
                <span className="mobile-profile-dot" style={{ background: p.color }}>{p.name[0]?.toUpperCase() ?? "?"}</span>
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/MobileTopBar.css`
```css
.mobile-topbar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  padding-top: max(10px, env(safe-area-inset-top));
  background: var(--bg-card, #0b0b12);
  border-bottom: 1px solid var(--border, #1c1c28);
}
.mobile-topbar-title { margin: 0; font-size: 18px; font-weight: 800; color: var(--text-primary, #f0f0f7); }
.mobile-topbar-actions { display: flex; align-items: center; gap: 8px; }
.mobile-topbar-btn {
  width: 30px; height: 30px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg-input, #15151f); border: 1px solid var(--border, #22222e);
  color: var(--text-secondary, #9aa); font-size: 14px; cursor: pointer;
}
.mobile-topbar-avatar {
  width: 30px; height: 30px; border-radius: 50%; border: none;
  display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: 13px; font-weight: 700; cursor: pointer;
}
.mobile-profile-menu {
  position: absolute; top: calc(100% + 6px); right: 12px; z-index: 30;
  background: var(--bg-card, #14141c); border: 1px solid var(--border, #22222e);
  border-radius: 12px; padding: 6px; min-width: 160px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
}
.mobile-profile-item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 9px 10px; border: none; background: transparent; border-radius: 8px;
  color: var(--text-primary, #e6e6f0); font-size: 13px; cursor: pointer; text-align: left;
}
.mobile-profile-item-active { background: var(--bg-input, #1a1a26); }
.mobile-profile-dot {
  width: 24px; height: 24px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: 11px; font-weight: 700;
}
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/MobileTopBar.test.tsx` → PASS. `npx tsc --noEmit` → clean.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/MobileTopBar.tsx src/components/mobile/MobileTopBar.css src/components/mobile/__tests__/MobileTopBar.test.tsx
git commit -m "feat(ios-ui): top bar mobile (recherche, confidentialité, réglages, profil)"
```

---

## Task 4 : MobileShell

**Files:** Create `src/components/mobile/MobileShell.tsx`, `src/components/mobile/MobileShell.css` ; Test `src/components/mobile/__tests__/MobileShell.test.tsx`.

> Le pull-to-refresh est **répliqué** de l'`AppShell` (logique courte et autonome) pour garder l'`AppShell` desktop **strictement intact**. Le partage/extraction d'un hook commun est explicitement reporté (hors périmètre).

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }], currentProfile: "regis", switchProfile: vi.fn(), reload: vi.fn(),
}) }));
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
// SearchPalette et OfflineBanner mockés pour isoler le shell
vi.mock("../../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../../OfflineBanner", () => ({ OfflineBanner: () => null }));

import { MobileShell } from "../MobileShell";

describe("MobileShell", () => {
  it("rend top bar + contenu (Outlet) + barre d'onglets", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route index element={<div>CONTENU_ACCUEIL</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: /accueil/i })).toBeInTheDocument(); // top bar
    expect(screen.getByText("CONTENU_ACCUEIL")).toBeInTheDocument();              // outlet
    expect(screen.getByLabelText("Navigation principale")).toBeInTheDocument();   // tab bar
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/MobileShell.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/MobileShell.tsx`
```tsx
import { useCallback, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { SearchPalette } from "../SearchPalette";
import { OfflineBanner } from "../OfflineBanner";
import { MobileTopBar } from "./MobileTopBar";
import { MobileTabBar } from "./MobileTabBar";
import "./MobileShell.css";

const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

/** Châssis mobile-native (iOS) : top bar + contenu défilant (pull-to-refresh)
 *  + barre d'onglets. Remplace l'AppShell desktop quand isIOS (cf. App.tsx). */
export function MobileShell() {
  const { reload } = useAppData();
  const [searchOpen, setSearchOpen] = useState(false);

  // Pull-to-refresh — répliqué de l'AppShell pour ne pas toucher au desktop.
  const contentRef = useRef<HTMLElement>(null);
  const startY = useRef(0);
  const pulling = useRef(false);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    if (el && el.scrollTop <= 0) { startY.current = e.touches[0].clientY; pulling.current = true; }
  }, []);
  const onMove = useCallback((e: React.TouchEvent) => {
    if (!pulling.current) return;
    const d = e.touches[0].clientY - startY.current;
    if (d > 0) setPull(Math.min(d * 0.4, 80));
  }, []);
  const onEnd = useCallback(async () => {
    if (!pulling.current) return;
    pulling.current = false;
    if (pull > 50) { setRefreshing(true); setPull(40); await reload(); setRefreshing(false); }
    setPull(0);
  }, [pull, reload]);

  return (
    <div className="mobile-shell">
      <MobileTopBar onSearch={() => setSearchOpen(true)} />
      <main
        className="mobile-content"
        ref={contentRef}
        onTouchStart={isTouch ? onStart : undefined}
        onTouchMove={isTouch ? onMove : undefined}
        onTouchEnd={isTouch ? onEnd : undefined}
      >
        {pull > 0 && (
          <div className="mobile-pull" style={{ height: pull }}>
            <span className={`mobile-pull-icon${refreshing ? " mobile-pull-spin" : ""}`}>↻</span>
          </div>
        )}
        <OfflineBanner />
        <Outlet />
      </main>
      <MobileTabBar />
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/MobileShell.css`
```css
.mobile-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg, #0a0a0f);
}
.mobile-content {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px 16px;
}
.mobile-pull { display: flex; align-items: flex-end; justify-content: center; overflow: hidden; }
.mobile-pull-icon { color: var(--text-secondary, #9090a8); font-size: 18px; }
.mobile-pull-spin { animation: mobile-pull-spin 0.8s linear infinite; }
@keyframes mobile-pull-spin { to { transform: rotate(360deg); } }
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/MobileShell.test.tsx` → PASS. `npx tsc --noEmit` → clean. `npm test` → tout vert.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/MobileShell.tsx src/components/mobile/MobileShell.css src/components/mobile/__tests__/MobileShell.test.tsx
git commit -m "feat(ios-ui): châssis mobile (MobileShell : top bar + outlet + tab bar + PTR)"
```

---

## Task 5 : brancher isIOS dans App.tsx

**Files:** Modify `src/App.tsx`.

> `App.tsx` boot tout l'arbre (providers, routeur) → non unit-testé directement (comme `main.tsx`). Vérification = `npm run build` (tsc) + `npm test` (non-régression) + relecture. Les composants mobiles sont testés en isolation (Tasks 1-4).

- [ ] **Step 1 : Imports** — dans `src/App.tsx`, ajouter après l'import de `AppShell` :
```ts
import { MobileShell } from "./components/mobile/MobileShell";
import { isIOS } from "./platform";
```

- [ ] **Step 2 : Brancher le layout** — dans `AppShellRoutes`, remplacer `<Route element={<AppShell />}>` par :
```tsx
      <Route element={isIOS ? <MobileShell /> : <AppShell />}>
```
Ne rien changer d'autre (routes enfants, redirections identiques).

- [ ] **Step 3 : Vérifier** : `npm run build` → OK (tsc + vite). `npm test` → tout vert (desktop inchangé : `isIOS` faux en jsdom → `AppShell` rendu, tests existants intacts). Relire le diff : seule la ligne de layout change + 2 imports.

- [ ] **Step 4 : Commit**
```bash
git add src/App.tsx
git commit -m "feat(ios-ui): brancher le châssis mobile sur iOS (isIOS ? MobileShell : AppShell)"
```

---

## Vérification finale Phase 1
- [ ] `npm test` vert (anciens + nouveaux), `npm run build` OK, `npx tsc --noEmit` clean.
- [ ] Relecture : desktop **inchangé** (`AppShell`/`Sidebar`/`Topbar` non modifiés ; `isIOS` faux → AppShell). Tout le neuf dans `src/components/mobile/`.
- [ ] Smoke iOS (manuel, après rebuild) : barre d'onglets en bas (Accueil/Invest/Livrets/Immo/Objectifs), top bar (⌕/👁/⚙/avatar), navigation entre onglets, recherche (⌕), masquer-montants (👁), Réglages (⚙), bascule profil (avatar), pull-to-refresh. Pas encore d'animations (Ph2) ni de bottom-sheets (Ph3).

**Sortie Ph1 = l'app iOS a un vrai châssis mobile-native statique.** Ph2 (transitions framer-motion + swipe-back) et Ph3 (bottom-sheets + conversion des modales) suivront, contre ce châssis.
