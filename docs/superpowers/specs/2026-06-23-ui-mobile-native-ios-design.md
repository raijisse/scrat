# Spec — UI mobile-native pour l'app iOS (Scrat)

- **Date** : 2026-06-23
- **Statut** : design validé en brainstorming (avec maquettes), prêt pour le plan d'implémentation
- **Contexte** : l'app iOS (Tauri, client léger du Mac) réutilise aujourd'hui le même `AppShell` que le desktop (sidebar dans un tiroir derrière un burger). On veut une **vraie UI mobile-native** (barre d'onglets en bas, top bar, transitions et gestes iOS) **sans rien changer à l'app desktop**, que l'utilisateur adore.

## 1. Objectif & décision

Donner à l'app iOS un **châssis mobile-native** : navigation par **barre d'onglets en bas** (au pouce), **top bar** compacte, et **patterns natifs** (push/pop avec swipe-back, bottom-sheets, cross-fade d'onglet). Le **desktop reste strictement inchangé** (sidebar `AppShell` actuelle). Les **pages** (Dashboard, Investissements, Livrets, Immobilier, Objectifs, Réglages) sont **partagées** : seul le châssis qui les entoure change selon la plateforme.

**Portée validée : « full natif »** (shell + transitions/gestes + bottom-sheets), à livrer en **3 phases** (cf. §7). Animations via **framer-motion**.

## 2. Architecture

- **Branchement plateforme** : `src/platform.ts` expose déjà `isIOS`. Dans `src/App.tsx`, l'élément de layout des routes devient conditionnel :
  `<Route element={isIOS ? <MobileShell/> : <AppShell/>}>`. Le reste de l'arbre de routes (les pages enfants) est **identique**. `AppShell` et `Sidebar` ne sont **pas modifiés**.
- **Pages partagées** : `DashboardPage`, `InvestissementsPage`, `LivretsPage`, `ImmobilierPage`, `ObjectifsPage`, `SettingsPage`, `ComptesDetailPage` sont rendues telles quelles dans l'`<Outlet>` du shell actif. **Aucune duplication de contenu.**
- **Données inchangées** : même `useAppData` / `invoke` (client léger). Le shell ne touche ni au data-flow ni au backend.
- **Tout le neuf est isolé** dans `src/components/mobile/` (+ CSS dédiés), pour que le desktop ne puisse pas régresser.

## 3. Composants (tous dans `src/components/mobile/`)

- **`MobileShell.tsx`** — layout iOS : `MobileTopBar` + zone de contenu animée (`<Outlet>` enveloppé d'une transition de page) + `MobileTabBar`. Réutilise le **pull-to-refresh** existant (logique extraite de l'`AppShell` ou partagée). Gère les **safe-area** (encoche haut, barre gestuelle bas).
- **`MobileTabBar.tsx`** — 5 onglets via `NavLink` : Accueil (`/`, ◆), Invest (`/investissements`, ≡), Livrets (`/livrets`, ▣), Immo (`/immobilier`, ⌂), Objectifs (`/objectifs`, ◎). Onglet actif en **violet** (accent thème). `padding-bottom: max(…, env(safe-area-inset-bottom))`.
- **`MobileTopBar.tsx`** — titre dérivé de la route active + actions : **⌕ recherche** (ouvre la `SearchPalette` existante), **👁 confidentialité** (toggle `usePrivacy`), **⚙ Réglages** (route `/settings`), **avatar profil** (ouvre `ProfileSheet`). Le **thème** n'est PAS dans la top bar (il vit dans Réglages).
- **`ProfileSheet.tsx`** — bottom-sheet déclenchée par l'avatar : bascule de profil (Régis / Eva via `switchProfile`). Affichée seulement si >1 profil.
- **`BottomSheet.tsx`** — **primitive réutilisable** : feuille montant du bas, poignée de préhension, fond assombri, **swipe-vers-le-bas pour fermer** + tap sur le fond. Basée sur framer-motion (`drag="y"`, ressort). Sert à `ProfileSheet` et aux modales (Phase 3).
- **`PageTransition.tsx`** — enveloppe l'`<Outlet>` : **cross-fade** au changement d'onglet, **slide push/pop** au drill-down (entrée depuis la droite), piloté par framer-motion (`AnimatePresence`) en fonction de la route.
- **Geste retour** : **swipe depuis le bord gauche** = `navigate(-1)` (retour), via un handler de drag au niveau du `MobileShell` (framer-motion). Pas de swipe entre onglets (non-iOS-natif + conflit avec le scroll horizontal des graphes recharts).

## 4. Comportements natifs (résumé)

| Pattern | Comportement |
|---|---|
| Changement d'onglet | bascule quasi-instantanée + léger **cross-fade** |
| Drill-down (ex. carte → `/comptes/:id`) | **slide depuis la droite** ; **swipe bord gauche = retour** |
| Modales (ajout/édition) | **bottom-sheet** (poignée, fond assombri, **swipe-down to dismiss**) — Phase 3 |
| Bascule profil | bottom-sheet via l'avatar |
| Rafraîchir | **pull-to-refresh** existant, réutilisé |

## 5. Erreurs & cas limites

- **Desktop / web** : `isIOS` faux → `AppShell` rendu, **zéro changement**. framer-motion n'est monté que dans l'arbre mobile (les composants `mobile/` ne sont importés que par la branche iOS).
- **Réduction de mouvement** : respecter `prefers-reduced-motion` → transitions/gestes dégradés en fondu simple/instantané.
- **Modales en bottom-sheet** : conversion **gated par `isIOS`** au niveau d'une présentation partagée ; sur desktop, les modales restent **centrées, inchangées**.
- **Mode offline / read-only** (client léger) : le `OfflineBanner` reste affiché sous la top bar ; les actions d'édition restent désactivées comme aujourd'hui.

## 6. Tests

- **Unitaires (Vitest + RTL)** : `MobileTabBar` rend 5 onglets + état actif selon la route ; `MobileTopBar` rend les 4 actions + titre par route + câblage (recherche/privacy/réglages/profil) ; `App` branche `MobileShell` quand `isIOS` (mocké) et `AppShell` sinon ; `BottomSheet` ouvre/ferme + callback de dismiss ; `ProfileSheet` liste les profils + `switchProfile` au tap.
- **Non-régression desktop** : les tests existants de `AppShell`/pages restent verts (le branchement `isIOS=false` les laisse intacts).
- **Animations/gestes** : non testés image par image (framer-motion) ; on teste la **structure** et les **callbacks** (ex. le dismiss appelle `onClose`), pas les frames.
- **Vérif visuelle** (optionnelle) : harnais headless existant ([[visual-verification-harness]]) pour screenshot du shell mobile (invoke mocké, `isIOS` forcé).

## 7. Phasage (pour le plan)

1. **Ph1 — châssis statique** : `MobileShell` + `MobileTabBar` + `MobileTopBar` + branchement `isIOS` dans `App.tsx`. Pages rendues dans le shell, **sans animation**. Recherche/privacy/réglages/profil câblés (profil en menu simple d'abord). Livrable : l'app iOS *ressemble* déjà mobile-native. Desktop intact.
2. **Ph2 — transitions framer-motion** : ajout de la dépendance ; `PageTransition` (cross-fade onglets + slide push/pop drill-down) + **swipe-back** bord gauche ; `prefers-reduced-motion`.
3. **Ph3 — bottom-sheets** : primitive `BottomSheet` (swipe-to-dismiss) ; `ProfileSheet` ; conversion des modales en feuilles **sur iOS uniquement** (présentation partagée gated `isIOS`, desktop centré inchangé).

## 8. Hors périmètre

- Toute modification du **desktop** (sidebar, AppShell) — interdit.
- **Swipe entre onglets** (non iOS-natif, conflit scroll graphes).
- Refonte du **contenu** des pages (on réutilise tel quel ; un éventuel ajustement d'espacement mobile se fera au cas par cas, pas dans cette spec).
- Notifications, haptique native, deep-links — éventuels chantiers futurs.
