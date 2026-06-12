# Suppression de la topbar desktop + palette "aller à" (⌘K)

**Date** : 2026-06-03
**Statut** : validé (mockups visuels validés via brainstorming companion)

## Objectif

Rapprocher Scrat d'une vraie app native : supprimer la barre horizontale du haut
sur desktop (le contenu commence directement en haut), et remplacer la fausse
recherche décorative par une vraie palette de navigation type ⌘K.

## Contexte

- La `Topbar` actuelle porte : burger ☰ (mobile), fil d'ariane, bouton refresh ↻,
  fausse recherche désactivée (desktop).
- Sur mobile (<600px), le burger est le seul accès à la sidebar (drawer) — la
  topbar doit y rester.
- Breakpoints existants : <600px mobile (sidebar en drawer), 600–899px tablette
  (sidebar 56px icônes seules), ≥900px desktop (sidebar 168px).

## Partie 1 — Topbar mobile-only

### Comportement

- **Desktop (≥600px)** : topbar masquée. Le contenu commence en haut de l'écran.
- **Mobile (<600px)** : topbar inchangée (burger + titre + ↻).

### Implémentation

- `Topbar.css` : `.topbar { display: none }` en règle de base ; ré-affichée en
  `display: flex` dans le media query `@media (max-width: 599px)` existant.
  Aucun changement JS — le composant reste monté (pas de hook `matchMedia`,
  une seule source de vérité pour le breakpoint).
- **Refresh desktop** : bouton ↻ ajouté au pied de la sidebar (`.sidebar-foot`),
  sur la même ligne que le toggle de thème : `[ ▲ Geek ][ ↻ ]` (toggle en
  `flex: 1`, ↻ carré 32px). Même style/spin que l'actuel `.topbar-refresh`
  (nouvelle classe `.sidebar-refresh` dans `Sidebar.css`). Masqué sous 600px
  (doublon avec le ↻ de la topbar dans le drawer).
- `Sidebar` reçoit deux nouvelles props : `onRefresh?: () => void` et
  `loading?: boolean`. `AppShell` les câble sur `reload()` / `loading`.

### Disparaît sans remplacement (desktop)

- Fil d'ariane "▸ DASHBOARD" (la sidebar indique déjà la page active).
- Point de chargement violet (le spin du ↻ sidebar sert d'indicateur).
- Fausse recherche ⌘K désactivée (remplacée par la Partie 2).

## Partie 2 — Palette "aller à" (⌘K)

### Comportement

- **Ouverture** : clic sur une loupe ⌕ ajoutée à droite de "SCRAT" dans le brand
  de la sidebar, ou raccourci `⌘K` / `Ctrl+K` (listener global). Sur mobile,
  ouvrir la palette ferme le drawer.
- **UI** : overlay sombre semi-transparent au-dessus du contenu, panneau centré
  en haut (~48px du haut, largeur ~480px max), champ de saisie avec ⌕ et hint
  `esc`, résultats en dessous. Tokens existants (`--bg-elevated`,
  `--border-strong`, etc.) — compatible thèmes Halo et Geek.
- **Clavier** : `↑`/`↓` sélection, `Enter` navigue, `Esc` ferme. Clic backdrop
  ferme. Focus auto sur l'input à l'ouverture.
- **Résultats** : libellé + icône + badge de type à droite (compte / position /
  bien / page). Max 8 affichés. Sélection au survol aussi.

### Sources et cibles de navigation

Toutes les données viennent de `useAppData()` — aucun appel réseau.

| Source | Champ cherché | Navigation |
|---|---|---|
| Comptes (`accounts`) | `label` | `/comptes/:accountId` (page détail) |
| Positions (`allPositions`) | `ticker` | `/portfolio` |
| Biens (`properties`) | `label` | `/patrimoine` |
| Pages (5 items de nav) | libellé | route correspondante |

### Filtrage

`includes` insensible à la casse et aux accents
(`normalize("NFD").replace(/\p{Diacritic}/gu, "")`). Pas de lib fuzzy —
~20 items au total. Champ vide → liste des 5 pages (état par défaut).

### Implémentation

- Nouveau composant `src/components/SearchPalette.tsx` + `SearchPalette.css`.
- État `searchOpen` dans `AppShell` ; `Sidebar` reçoit `onSearchClick`.
- A11y : `role="dialog"`, `aria-label`, `aria-activedescendant` sur l'input.

## Tests

- `SearchPalette.test.tsx` (nouveau) : filtrage (casse/accents), navigation
  clavier ↑↓ + Enter → `navigate()`, Esc → fermeture, champ vide → pages.
- `Sidebar.test.tsx` (existant) : bouton ↻ (rendu, clic → `onRefresh`,
  disabled pendant `loading`), bouton loupe (clic → `onSearchClick`).

## Hors scope

- Recherche dans les opérations (`Entry` n'a aucun champ textuel).
- Backend Rust : aucun changement.
- Fuzzy matching / scoring de pertinence.
