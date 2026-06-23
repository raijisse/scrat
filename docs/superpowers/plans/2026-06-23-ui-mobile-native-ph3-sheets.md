# UI mobile-native iOS — Phase 3 (bottom-sheets) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`).

**Goal:** Ajouter une **primitive bottom-sheet native** (poignée + swipe-down-to-dismiss, framer-motion), l'utiliser pour la **bascule de profil** (ProfileSheet, remplace le menu déroulant de Ph1), et donner une **poignée** aux modales existantes (déjà stylées en sheet sur mobile). Desktop intact.

**Architecture:** `BottomSheet` = overlay framer-motion (`AnimatePresence` + `drag="y"` → `onClose` au-delà d'un seuil), réutilisable. `ProfileSheet` l'utilise et lit `useAppData`. `MobileTopBar` ouvre la `ProfileSheet` via l'avatar (on retire le menu déroulant Ph1). Les modales existantes (`.modal-panel`) sont **déjà** des bottom-sheets sur `≤599px` (cf. `EntryFormModal.css`) ; on ajoute juste une **poignée** via un CSS **scopé `.mobile-shell`** (fichiers modales desktop intacts). `prefers-reduced-motion` respecté.

**Tech Stack:** React 19, framer-motion, react-router-dom, Vitest + RTL. Spec : `docs/superpowers/specs/2026-06-23-ui-mobile-native-ios-design.md` (§3, §4, §7-Ph3).

**Hors périmètre (reporté) :** swipe-down-to-dismiss sur *chaque* modale existante (elles se ferment déjà via fond/✕ et sont déjà en forme de sheet). La primitive `BottomSheet` porte le swipe-dismiss pour les *nouvelles* feuilles.

**Commandes :** `npx vitest run <path>` / `npm test` / `npm run build` / `npx tsc --noEmit`.

---

## File Structure
- **Create** `src/components/mobile/BottomSheet.tsx` (+ `.css`) — primitive.
- **Create** `src/components/mobile/ProfileSheet.tsx` (+ `.css`) — feuille bascule profil.
- **Modify** `src/components/mobile/MobileTopBar.tsx` — ouvrir `ProfileSheet` (retirer le menu déroulant Ph1).
- **Modify** `src/components/mobile/__tests__/MobileTopBar.test.tsx` — adapter l'assertion profil au sheet.
- **Create** `src/components/mobile/mobile-modals.css` — poignée sur `.mobile-shell .modal-panel` ; **Modify** `MobileShell.tsx` pour l'importer.

---

## Task 1 : primitive BottomSheet

**Files:** Create `src/components/mobile/BottomSheet.tsx`, `src/components/mobile/BottomSheet.css` ; Test `src/components/mobile/__tests__/BottomSheet.test.tsx`.

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BottomSheet } from "../BottomSheet";

describe("BottomSheet", () => {
  it("ne rend rien quand fermé", () => {
    render(<BottomSheet open={false} onClose={vi.fn()} label="L"><div>CONTENU</div></BottomSheet>);
    expect(screen.queryByText("CONTENU")).toBeNull();
  });
  it("rend le contenu quand ouvert + ferme au clic sur le fond", () => {
    const onClose = vi.fn();
    render(<BottomSheet open onClose={onClose} label="Choisir"><div>CONTENU</div></BottomSheet>);
    expect(screen.getByRole("dialog", { name: "Choisir" })).toBeInTheDocument();
    expect(screen.getByText("CONTENU")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sheet-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/BottomSheet.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/BottomSheet.tsx`
```tsx
import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import "./BottomSheet.css";

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label?: string;
}

/** Feuille montant du bas (iOS) : fond assombri (tap = fermer), poignée,
 *  et glissé vers le bas (drag) au-delà d'un seuil = fermer. framer-motion. */
export function BottomSheet({ open, onClose, children, label }: Props) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="sheet-backdrop"
            data-testid="sheet-backdrop"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
          <motion.div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            initial={reduce ? false : { y: "100%" }}
            animate={{ y: 0 }}
            exit={reduce ? {} : { y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            drag={reduce ? false : "y"}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_e, info) => { if (info.offset.y > 100) onClose(); }}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <div className="sheet-content">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/BottomSheet.css`
```css
.sheet-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 300; }
.sheet-panel {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 301;
  background: var(--bg-card, #14141c);
  border-radius: 18px 18px 0 0;
  padding: 8px 16px max(16px, env(safe-area-inset-bottom));
  max-height: 85vh; overflow-y: auto;
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.4);
}
.sheet-handle {
  width: 38px; height: 4px; border-radius: 3px;
  background: var(--border, #3a3a4a); margin: 4px auto 12px;
}
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/BottomSheet.test.tsx` → PASS. `npx tsc --noEmit` → clean.

- [ ] **Step 5 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add src/components/mobile/BottomSheet.tsx src/components/mobile/BottomSheet.css src/components/mobile/__tests__/BottomSheet.test.tsx
git commit -m "feat(ios-ui): primitive BottomSheet (poignée + swipe-down to dismiss)"
```

---

## Task 2 : ProfileSheet

**Files:** Create `src/components/mobile/ProfileSheet.tsx`, `src/components/mobile/ProfileSheet.css` ; Test `src/components/mobile/__tests__/ProfileSheet.test.tsx`.

- [ ] **Step 1 : Test rouge**
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const switchProfile = vi.fn();
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile,
}) }));

import { ProfileSheet } from "../ProfileSheet";

beforeEach(() => switchProfile.mockClear());

describe("ProfileSheet", () => {
  it("liste les profils et bascule au clic", () => {
    const onClose = vi.fn();
    render(<ProfileSheet open onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /profil/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
    expect(onClose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/mobile/__tests__/ProfileSheet.test.tsx` → FAIL.

- [ ] **Step 3a : Implémenter** `src/components/mobile/ProfileSheet.tsx`
```tsx
import { useAppData } from "../../AppDataContext";
import { BottomSheet } from "./BottomSheet";
import "./ProfileSheet.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Feuille de bascule de profil (remplace le menu déroulant Ph1). */
export function ProfileSheet({ open, onClose }: Props) {
  const { profiles, currentProfile, switchProfile } = useAppData();
  return (
    <BottomSheet open={open} onClose={onClose} label="Profil">
      <h2 className="profile-sheet-title">Profil</h2>
      {profiles.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`profile-row${p.id === currentProfile ? " profile-row-active" : ""}`}
          onClick={() => { switchProfile(p.id); onClose(); }}
        >
          <span className="profile-row-avatar" style={{ background: p.color }}>{p.name[0]?.toUpperCase() ?? "?"}</span>
          <span className="profile-row-name">{p.name}</span>
          {p.id === currentProfile && <span className="profile-row-check" aria-hidden="true">✓</span>}
        </button>
      ))}
    </BottomSheet>
  );
}
```

- [ ] **Step 3b : CSS** `src/components/mobile/ProfileSheet.css`
```css
.profile-sheet-title { margin: 0 0 10px; font-size: 13px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; color: var(--text-secondary, #9090a8); }
.profile-row {
  display: flex; align-items: center; gap: 12px; width: 100%;
  padding: 12px 10px; border: none; background: transparent; border-radius: 10px;
  color: var(--text-primary, #e6e6f0); font-size: 15px; cursor: pointer; text-align: left;
}
.profile-row-active { background: var(--bg-input, #1a1a26); }
.profile-row-avatar { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; font-size: 13px; }
.profile-row-name { flex: 1; }
.profile-row-check { color: var(--violet, #a78bfa); font-weight: 700; }
```

- [ ] **Step 4 : Vert** : `npx vitest run src/components/mobile/__tests__/ProfileSheet.test.tsx` → PASS. `npx tsc --noEmit` → clean.

- [ ] **Step 5 : Commit**
```bash
git add src/components/mobile/ProfileSheet.tsx src/components/mobile/ProfileSheet.css src/components/mobile/__tests__/ProfileSheet.test.tsx
git commit -m "feat(ios-ui): ProfileSheet (bascule de profil en bottom-sheet)"
```

---

## Task 3 : brancher ProfileSheet dans MobileTopBar (retirer le menu Ph1)

**Files:** Modify `src/components/mobile/MobileTopBar.tsx`, `src/components/mobile/__tests__/MobileTopBar.test.tsx`.

> Le `MobileTopBar` de Ph1 a un `menuOpen` + un `<div className="mobile-profile-menu" role="menu">` déroulant. On remplace ce déroulant par `<ProfileSheet open={menuOpen} onClose={...} />`. L'avatar continue de toggler `menuOpen`. On peut retirer les styles `.mobile-profile-*` du CSS (devenus inutiles) — optionnel, sans impact.

- [ ] **Step 1 : Adapter le test** `MobileTopBar.test.tsx` — la bascule de profil passe maintenant par un bouton dans la feuille (rôle `button`, plus `menuitem`). Remplacer la fin du test (`fireEvent.click(... menuitem eva ...)`) par :
```tsx
    fireEvent.click(screen.getByRole("button", { name: /changer de profil/i }));
    // la feuille profil s'ouvre ; on choisit Eva (bouton, pas menuitem)
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
```
(le reste du test inchangé). Lancer → le test ÉCHOUE encore (le menu Ph1 utilise `menuitem`/le sheet n'existe pas) jusqu'à l'implémentation.

- [ ] **Step 2 : Implémenter** — dans `src/components/mobile/MobileTopBar.tsx` :
  - ajouter l'import : `import { ProfileSheet } from "./ProfileSheet";`
  - remplacer le bloc déroulant :
```tsx
        {menuOpen && profiles.length > 1 && (
          <div className="mobile-profile-menu" role="menu">
            {profiles.map((p) => ( /* ... */ ))}
          </div>
        )}
```
  par :
```tsx
        {profiles.length > 1 && (
          <ProfileSheet open={menuOpen} onClose={() => setMenuOpen(false)} />
        )}
```
  Conserver l'avatar (`onClick={() => setMenuOpen((o) => !o)}`) et le reste.

- [ ] **Step 3 : Vert** : `npx vitest run src/components/mobile/__tests__/MobileTopBar.test.tsx` → PASS. `npx tsc --noEmit` → clean. `npm test` → tout vert.

- [ ] **Step 4 : Commit**
```bash
git add src/components/mobile/MobileTopBar.tsx src/components/mobile/__tests__/MobileTopBar.test.tsx
git commit -m "feat(ios-ui): avatar → ProfileSheet (remplace le menu déroulant Ph1)"
```

---

## Task 4 : poignée sur les modales mobiles (CSS isolé)

**Files:** Create `src/components/mobile/mobile-modals.css` ; Modify `src/components/mobile/MobileShell.tsx` (import).

> Les modales sont déjà des bottom-sheets sur `≤599px` (`EntryFormModal.css`). On ajoute juste une **poignée** visuelle, scopée `.mobile-shell` (les modales rendent dans l'arbre du shell iOS), pour ne **pas** toucher les CSS modales partagées avec le desktop.

- [ ] **Step 1 : Créer** `src/components/mobile/mobile-modals.css`
```css
/* Poignée de préhension sur les modales (déjà en bottom-sheet sur mobile),
   scopée au shell iOS pour ne pas affecter le desktop. */
.mobile-shell .modal-panel::before {
  content: "";
  display: block;
  width: 38px;
  height: 4px;
  border-radius: 3px;
  background: var(--border, #3a3a4a);
  margin: 8px auto 0;
}
```

- [ ] **Step 2 : Importer dans MobileShell** — dans `src/components/mobile/MobileShell.tsx`, ajouter en tête (avec les autres imports CSS) :
```ts
import "./mobile-modals.css";
```

- [ ] **Step 3 : Vérifier** : `npm test` → tout vert (CSS pur, aucun test cassé). `npm run build` → OK. `npx tsc --noEmit` → clean.

- [ ] **Step 4 : Commit**
```bash
git add src/components/mobile/mobile-modals.css src/components/mobile/MobileShell.tsx
git commit -m "feat(ios-ui): poignée sur les modales mobiles (CSS scopé .mobile-shell)"
```

---

## Vérification finale Phase 3
- [ ] `npm test` vert, `npm run build` OK, `npx tsc --noEmit` clean.
- [ ] Relecture : `BottomSheet`/`ProfileSheet` isolés dans `mobile/` ; CSS modales desktop **non modifiés** (poignée scopée `.mobile-shell`) ; `prefers-reduced-motion` respecté (pas de drag/anim).
- [ ] Smoke iOS (manuel, après rebuild) : tap avatar → feuille profil monte du bas, swipe-down la ferme, bascule Régis/Eva OK ; les modales (ajout compte/opération) montent du bas avec une poignée.

**Sortie Ph3 = bottom-sheets natives (profil + primitive réutilisable) + poignée sur les modales.** Fin du chantier UI mobile-native ; reste le petit fix du bandeau hors-ligne (épaisseur) puis le test global + merge.
