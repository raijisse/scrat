# UI mobile-native iOS — Phase 2 (transitions + gestes) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Ajouter des **transitions natives** au châssis mobile (cross-fade entre onglets, slide push/pop pour les détails) + un **swipe-back depuis le bord gauche**, via **framer-motion**, en respectant `prefers-reduced-motion`. Desktop intact.

**Architecture:** `framer-motion` ajouté en dépendance. Un composant `PageTransition` enveloppe la sortie de route (`useOutlet()` + `AnimatePresence`) avec deux variantes (fade pour les onglets, slide horizontal pour les pages détail `/comptes/:id`). Le geste de retour est une **détection tactile bord-gauche → `navigate(-1)`** (fonction pure testable `isBackSwipe`), branchée dans `MobileShell`. Tout vit dans `src/components/mobile/`.

**Tech Stack:** React 19, framer-motion, react-router-dom v7, Vitest + RTL (jsdom). Spec : `docs/superpowers/specs/2026-06-23-ui-mobile-native-ios-design.md` (§3, §4, §7-Ph2).

**Commandes :** `npx vitest run <path>` / `npm test` / `npm run build` / `npx tsc --noEmit`.

---

## File Structure
- **Modify** `package.json` (+ `package-lock.json`) — ajouter `framer-motion`.
- **Modify** `src/test-setup.ts` — mock `window.matchMedia` (requis par `useReducedMotion`).
- **Create** `src/components/mobile/gestures.ts` — `isBackSwipe()` (détection pure du swipe-back).
- **Create** `src/components/mobile/__tests__/gestures.test.ts`.
- **Create** `src/components/mobile/PageTransition.tsx` (+ `.css`) — transitions de page.
- **Create** `src/components/mobile/__tests__/PageTransition.test.tsx`.
- **Modify** `src/components/mobile/MobileShell.tsx` — utiliser `PageTransition` au lieu de `<Outlet/>` + handlers de swipe-back.

---

## Task 1 : dépendance framer-motion + mock matchMedia

**Files:** Modify `package.json`, `src/test-setup.ts`.

- [ ] **Step 1 : Installer framer-motion**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
npm install framer-motion
```
Vérifier : `node -e "console.log(require('./package.json').dependencies['framer-motion'])"` → affiche une version (non `undefined`).

- [ ] **Step 2 : Mock `matchMedia` pour les tests** — `useReducedMotion` de framer-motion lit `window.matchMedia`, absent sous jsdom. Lire `src/test-setup.ts`, puis y ajouter (à la fin, s'il n'existe pas déjà) :
```ts
// framer-motion useReducedMotion lit matchMedia, absent sous jsdom.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;
}
```

- [ ] **Step 3 : Vérifier** : `npm test` → tout vert (le mock n'altère rien d'existant ; aucun test ne dépendait de matchMedia). `npx tsc --noEmit` → clean.

- [ ] **Step 4 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add package.json package-lock.json src/test-setup.ts
git commit -m "build(ios-ui): ajouter framer-motion + mock matchMedia (tests)"
```

---

## Task 2 : détection du swipe-back (fonction pure)

**Files:** Create `src/components/mobile/gestures.ts`, `src/components/mobile/__tests__/gestures.test.ts`.

- [ ] **Step 1 : Test rouge**
```ts
import { describe, it, expect } from "vitest";
import { isBackSwipe, EDGE_PX, BACK_THRESHOLD_PX } from "../gestures";

describe("isBackSwipe", () => {
  it("vrai : départ près du bord gauche + glissé vers la droite au-delà du seuil", () => {
    expect(isBackSwipe(10, 90)).toBe(true);
  });
  it("faux : départ trop loin du bord", () => {
    expect(isBackSwipe(120, 200)).toBe(false);
  });
  it("faux : glissé insuffisant", () => {
    expect(isBackSwipe(8, 20)).toBe(false);
  });
  it("faux : glissé vers la gauche", () => {
    expect(isBackSwipe(8, -120)).toBe(false);
  });
  it("constantes exportées plausibles", () => {
    expect(EDGE_PX).toBeGreaterThan(0);
    expect(BACK_THRESHOLD_PX).toBeGreaterThan(EDGE_PX);
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/gestures.test.ts` → FAIL.

- [ ] **Step 3 : Implémenter** `src/components/mobile/gestures.ts`
```ts
/** Zone (px depuis le bord gauche) où un swipe-back peut démarrer. */
export const EDGE_PX = 28;
/** Distance horizontale minimale (px) pour valider un retour. */
export const BACK_THRESHOLD_PX = 70;

/** Vrai si un toucher démarré près du bord gauche (`startX <= EDGE_PX`) a
 *  glissé vers la droite d'au moins `BACK_THRESHOLD_PX` (`deltaX`). Pur/testable. */
export function isBackSwipe(startX: number, deltaX: number): boolean {
  return startX <= EDGE_PX && deltaX >= BACK_THRESHOLD_PX;
}
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/gestures.test.ts` → PASS.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/gestures.ts src/components/mobile/__tests__/gestures.test.ts
git commit -m "feat(ios-ui): détection pure du swipe-back (isBackSwipe)"
```

---

## Task 3 : PageTransition (fade onglets / slide détail)

**Files:** Create `src/components/mobile/PageTransition.tsx`, `src/components/mobile/PageTransition.css` ; Test `src/components/mobile/__tests__/PageTransition.test.tsx`.

> Détail crucial : on enveloppe **`useOutlet()`** (pas `<Outlet/>`) pour qu'`AnimatePresence` garde le contenu sortant pendant l'exit (sinon l'élément sortant afficherait déjà la nouvelle route).

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { PageTransition } from "../PageTransition";

describe("PageTransition", () => {
  it("rend le contenu de la route (Outlet) à travers la transition", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<PageTransition />}>
            <Route index element={<div>PAGE_X</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("PAGE_X")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/PageTransition.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/PageTransition.tsx`
```tsx
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useLocation, useOutlet } from "react-router-dom";
import "./PageTransition.css";

/** Transitions de page mobiles : cross-fade entre onglets, slide horizontal
 *  pour les pages détail (/comptes/:id). Respecte prefers-reduced-motion.
 *  Enveloppe useOutlet() pour qu'AnimatePresence anime correctement l'exit. */
export function PageTransition() {
  const location = useLocation();
  const outlet = useOutlet();
  const reduce = useReducedMotion();
  const isDetail = location.pathname.startsWith("/comptes/");

  // Réduction de mouvement : pas d'animation, rendu direct.
  if (reduce) {
    return <div className="mobile-page">{outlet}</div>;
  }

  const variants = isDetail
    ? { initial: { x: "100%" }, animate: { x: 0 }, exit: { x: "100%" } }
    : { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        className="mobile-page"
        initial={variants.initial}
        animate={variants.animate}
        exit={variants.exit}
        transition={{ type: "spring", stiffness: 380, damping: 34 }}
      >
        {outlet}
      </motion.div>
    </AnimatePresence>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/PageTransition.css`
```css
.mobile-page {
  /* La page occupe la zone de contenu ; le slide horizontal ne déborde pas. */
  min-height: 100%;
  will-change: transform, opacity;
}
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/PageTransition.test.tsx` → PASS. `npx tsc --noEmit` → clean.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/PageTransition.tsx src/components/mobile/PageTransition.css src/components/mobile/__tests__/PageTransition.test.tsx
git commit -m "feat(ios-ui): transitions de page (fade onglets / slide détail) framer-motion"
```

---

## Task 4 : intégrer transitions + swipe-back dans MobileShell

**Files:** Modify `src/components/mobile/MobileShell.tsx` ; Test `src/components/mobile/__tests__/MobileShell.test.tsx` (mettre à jour) + `src/components/mobile/__tests__/MobileShellBack.test.tsx` (créer).

> `MobileShell` actuel rend `<Outlet/>` directement et a déjà des handlers tactiles (pull-to-refresh). On remplace `<Outlet/>` par `<PageTransition/>` et on **ajoute** la détection de swipe-back aux handlers tactiles existants (sans casser le pull-to-refresh : le pull se déclenche sur un glissé vertical depuis le haut, le back sur un glissé horizontal depuis le bord gauche).

- [ ] **Step 1 : Mettre à jour le test existant** `MobileShell.test.tsx` — il importe `../../SearchPalette`/`../../OfflineBanner` mockés ; `PageTransition` utilise framer-motion (OK avec le mock matchMedia de la Task 1). Le test vérifie déjà `CONTENU_ACCUEIL` via l'Outlet ; comme `MobileShell` montera `PageTransition` (qui rend `useOutlet()`), le contenu reste rendu. Aucune modif nécessaire si le test passe ; sinon, garder l'assertion sur `CONTENU_ACCUEIL`. Lancer pour vérifier après l'implémentation (Step 4).

- [ ] **Step 2 : Test rouge du swipe-back** — créer `src/components/mobile/__tests__/MobileShellBack.test.tsx` :
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

const navigate = vi.fn();
vi.mock("react-router-dom", async (orig) => {
  const actual = await orig<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }], currentProfile: "regis", switchProfile: vi.fn(), reload: vi.fn(),
}) }));
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../../OfflineBanner", () => ({ OfflineBanner: () => null }));

import { MobileShell } from "../MobileShell";

function touch(x: number, y = 300) { return { touches: [{ clientX: x, clientY: y }] }; }

describe("MobileShell swipe-back", () => {
  it("un swipe bord-gauche → droite déclenche navigate(-1)", () => {
    render(
      <MemoryRouter initialEntries={["/comptes/per"]}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/comptes/:id" element={<div>DETAIL</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const content = screen.getByText("DETAIL").closest("main")!;
    fireEvent.touchStart(content, touch(10));
    fireEvent.touchMove(content, touch(110));
    fireEvent.touchEnd(content);
    expect(navigate).toHaveBeenCalledWith(-1);
  });
});
```

- [ ] **Step 3 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/MobileShellBack.test.tsx` → FAIL (pas de swipe-back).

- [ ] **Step 4 : Implémenter** — éditer `src/components/mobile/MobileShell.tsx` :
  - Imports : ajouter `import { useNavigate } from "react-router-dom";`, `import { PageTransition } from "./PageTransition";`, `import { isBackSwipe } from "./gestures";`. Retirer `Outlet` de l'import `react-router-dom` (remplacé par PageTransition).
  - Dans le composant : `const navigate = useNavigate();`, et deux refs pour le X (départ + dernier) : `const startX = useRef(0);` et `const lastX = useRef(0);`.
  - Adapter les handlers tactiles pour gérer **pull-to-refresh (vertical)** ET **swipe-back (horizontal bord-gauche)**. On suit le dernier X dans `lastX` (plus fiable que `changedTouches`). Remplacer les handlers existants par :
```tsx
  const onStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    startX.current = e.touches[0].clientX;
    lastX.current = e.touches[0].clientX;
    if (el && el.scrollTop <= 0) { startY.current = e.touches[0].clientY; pulling.current = true; }
  }, []);
  const onMove = useCallback((e: React.TouchEvent) => {
    lastX.current = e.touches[0].clientX;
    if (!pulling.current) return;
    const dy = e.touches[0].clientY - startY.current;
    const dx = e.touches[0].clientX - startX.current;
    // Geste horizontal depuis le bord gauche → ce n'est pas un pull.
    if (Math.abs(dx) > Math.abs(dy)) { setPull(0); return; }
    if (dy > 0) setPull(Math.min(dy * 0.4, 80));
  }, []);
  const onEnd = useCallback(async () => {
    // Swipe-back : départ bord gauche + glissé droite suffisant (via lastX).
    if (isBackSwipe(startX.current, lastX.current - startX.current)) {
      pulling.current = false; setPull(0);
      navigate(-1);
      return;
    }
    if (!pulling.current) return;
    pulling.current = false;
    if (pull > 50) { setRefreshing(true); setPull(40); await reload(); setRefreshing(false); }
    setPull(0);
  }, [pull, reload, navigate]);
```
  - Remplacer `<Outlet />` par `<PageTransition />` dans le JSX.

- [ ] **Step 5 : Vert + non-régression** : `npx vitest run src/components/mobile/__tests__/MobileShellBack.test.tsx` → PASS. `npx vitest run src/components/mobile/__tests__/MobileShell.test.tsx` → PASS (contenu toujours rendu via PageTransition). `npm test` → tout vert. `npm run build` → OK. `npx tsc --noEmit` → clean.

- [ ] **Step 6 : Commit**
```bash
git add src/components/mobile/MobileShell.tsx src/components/mobile/__tests__/MobileShellBack.test.tsx src/components/mobile/__tests__/MobileShell.test.tsx
git commit -m "feat(ios-ui): brancher transitions + swipe-back dans MobileShell"
```

---

## Vérification finale Phase 2
- [ ] `npm test` vert, `npm run build` OK, `npx tsc --noEmit` clean.
- [ ] Relecture : framer-motion isolé à `src/components/mobile/` ; desktop intact ; `prefers-reduced-motion` → rendu direct.
- [ ] Smoke iOS (manuel, après rebuild) : changement d'onglet = cross-fade ; ouvrir un compte = slide depuis la droite ; **swipe depuis le bord gauche = retour** ; pull-to-refresh inchangé.

**Sortie Ph2 = navigation animée + geste retour natifs.** Ph3 (bottom-sheets + conversion des modales) suit.
