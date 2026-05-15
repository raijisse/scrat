# Scrat — Redesign visuel & architectural

**Date :** 2026-05-15
**Branche :** `worktree-redesign-app`
**Statut :** Design validé, prêt pour planification

---

## 1. Contexte

Scrat (tracker d'épargne perso, Tauri 2 + React 19) a aujourd'hui une UI fonctionnelle mais à la facture "amateur" : tout est empilé sur une page qui scrolle, header minimaliste, cards avec border-left arc-en-ciel (une couleur par compte), 5 thèmes inégaux. Le but du redesign est de **monter en gamme côté produit** tout en gardant 100 % des features et le côté geek (mono font, ASCII discret, esprit terminal).

Note future : à terme (plusieurs mois), l'app tournera potentiellement sur un Raspberry Pi 5. Aucune contrainte forte dès maintenant, mais on évite les dépendances frontend lourdes.

## 2. Goals

- Layout **Cockpit** : sidebar de navigation persistante + topbar + main avec grille de cards
- Deux thèmes **délibérés** au lieu de cinq inégaux : `geek` (charcoal sublimé, dark) et `halo` (white SaaS + violet, light)
- Single accent dominant par thème (au lieu d'arc-en-ciel par compte) — l'identité du compte est exprimée par un petit point coloré
- Multi-pages via React Router (5 pages) au lieu d'une seule longue page scrollable
- Comptes triés par % de complétion ascendant (les plus loin de l'objectif en premier)
- Comptes à 100% pliés dans un banner condensé, dépliable
- Hero éditorial : net worth en gros chiffres (28-30px)
- Formulaire de saisie dans une **modal globale** déclenchée depuis la sidebar (`+ Ajouter`), au lieu d'un footer collant
- Mobile : sidebar en drawer, formulaire en bottom-sheet

## 3. Non-goals (explicite)

- **Iso-features** : aucune feature retirée, ajoutée, ou modifiée fonctionnellement. Tout ce qui existait existe encore (multi-profils, portfolio par compte, milestones, badges, properties, ultimate target, new year banner, pull-to-refresh, refresh 60s, smart scroll, coin celebration, etc.).
- **Aucun changement backend** (`src-tauri/`). API iso, types iso.
- **Pas de nouvelle feature** : la search palette `⌘K` est mentionnée visuellement (input dans la topbar) mais reste **désactivée** dans cette itération. Sera câblée plus tard si besoin.
- **Pas de lazy-loading des routes** : l'app fait <200 Ko bundle, code-splitting inutile.

## 4. Design visuel

### 4.1 Typographie

JetBrains Mono partout — c'est la signature de Scrat, conservée dans les deux thèmes. C'est ce qui permet d'avoir un thème dark et un thème light sans schizophrénie de marque.

Hiérarchie (px) :
- Hero number : 28-30 / weight 700 / letter-spacing -1
- Card balance : 22 / 700 / -0.5
- KPI value : 14-18 / 700
- Body : 11 / 400
- Card name (label) : 10 / 600 / uppercase / letter-spacing 1.2
- Section label : 9 / 600 / uppercase / letter-spacing 1.8
- Caption / meta : 9 / 400

### 4.2 Thème `halo` (validé en priorité)

Palette :
```
--bg-primary:        #fafafb   (off-white très neutre)
--bg-card:           #ffffff   (blanc pur)
--bg-elevated:       #ffffff
--border:            #e5e7eb   (cool gray light)
--border-strong:     #d4d4d8
--text-primary:      #111827
--text-secondary:    #6b7280
--text-tertiary:     #9ca3af

--violet:            #7c3aed   (primary — sidebar active, %, bar, brand mark)
--violet-deep:       #6d28d9   (hover/active)
--violet-soft-bg:    #faf5ff   (collapsed banner bg)
--violet-soft-border:#e9d5ff

--green:             #10b981   (success, gain, delta+)
--amber:             #f59e0b   (warn, % bas)
--red:               #ef4444   (perte, delta-)
--gold:              #7c3aed   (objectif aussi en violet ici)

/* Dots d'identification de compte */
--acct-1: #f59e0b  /* amber */
--acct-2: #06b6d4  /* cyan */
--acct-3: #f43f5e  /* rose */
--acct-4: #6366f1  /* indigo */
--acct-5: #10b981  /* emerald */
```

Caractéristiques :
- Cards blanc pur avec border `#e5e7eb` 1px, radius 10px, shadow `0 1px 3px rgba(17,24,39,0.04)`
- Hover card : border `#d4b8ff` + shadow violet pâle
- Sidebar item active : fond plein `#7c3aed`, texte blanc, shadow violette subtile
- Barre de progression : solid violet `#7c3aed` (pas de gradient — plus Doctolib)
- Hero block dans card blanche unique avec séparateur vertical entre blocs
- Chart 12M : bars en dégradé `#ddd6fe` → `#7c3aed`, dernière barre highlighted

### 4.3 Thème `geek` (charcoal sublimé)

Palette :
```
--bg-primary:        #1a1a24
--bg-card:           #22222e
--bg-elevated:       #2a2a36
--border:            #2e2e3e
--border-strong:     #3e3e52
--text-primary:      #b8b8c8
--text-secondary:    #9090a8
--text-tertiary:     #5a5a70
--text-bright:       #dcdcea

--violet:            #a78bfa   (primary thème geek)
--violet-deep:       #8b5cf6
--violet-soft-bg:    rgba(167,139,250,0.08)
--violet-soft-border:rgba(167,139,250,0.25)

--green:             #4ade80
--amber:             #fbbf24
--red:               #f87171
--gold:              #d4a843

/* Dots */
--acct-1: #fbbf24
--acct-2: #22d3ee
--acct-3: #f87171
--acct-4: #a78bfa
--acct-5: #4ade80
```

Mêmes règles structurelles que `halo`, transposées en dark. Les ASCII separators (`────`, `▸`, `◆`) restent visibles dans les deux thèmes mais sont plus marqués en geek.

## 5. Architecture

### 5.1 Routing

`react-router-dom@7` (compatible React 19, ~14 Ko gzipped). Routes :

```
/             → DashboardPage
/comptes      → ComptesPage
/portfolio    → PortfolioPage
/patrimoine   → PatrimoinePage
/badges       → BadgesPage
```

Pas de lazy loading. Pas de route 404 dédiée (redirect `/`).

### 5.2 Layout shell

```
<AppShell>
  ├── <Sidebar />              (fixed/drawer selon viewport)
  ├── <main>
  │   ├── <Topbar />           (breadcrumb + search stub)
  │   └── <Outlet />           (page courante)
  └── <GlobalOverlays>
      ├── <CoinCelebration />
      ├── <MilestoneToast />
      ├── <NewYearBanner />
      └── <EntryFormModal />   (contrôlée par sidebar)
</AppShell>
```

### 5.3 Sidebar — structure

```
SCRAT (logo + brand mark)
─────────────────────────
◆ Dashboard
▣ Comptes        [count]
≡ Portfolio
⌂ Patrimoine
★ Badges
─────────────────────────
PROFILS
● Régis (active)
○ Eva
─────────────────────────
+ Ajouter           (ouvre modal form)
⚙ Réglages          (placeholder, ouvre menu thème pour l'instant)
◐ Halo / Geek       (theme toggle binaire)
```

### 5.4 Responsive

- **>= 900px** : sidebar fixe 168px
- **600-899px** : sidebar fixe 56px (icons only, label en tooltip hover)
- **< 600px** : sidebar en drawer overlay, bouton burger dans topbar, modal form devient bottom-sheet

## 6. Composants

### 6.1 Nouveaux

| Composant | Rôle |
|---|---|
| `AppShell.tsx` | Layout root, gère le viewport et l'état de la modal form |
| `Sidebar.tsx` | Navigation, profile selector, `+ Ajouter`, theme toggle |
| `Topbar.tsx` | Breadcrumb actuel + search stub (input visible, désactivé) |
| `Hero.tsx` | Bloc net worth + KPI annuel + objectif (page Dashboard uniquement) |
| `CompactBarChart.tsx` | Chart 12 mois bars violet gradient (Dashboard) |
| `CollapsedAccountsBanner.tsx` | Banner "N ✓ atteints" pliable |
| `EntryFormModal.tsx` | Wrapper modal/bottom-sheet du `TabbedForm` existant |
| `pages/DashboardPage.tsx` | Hero + top-N attention accounts + mini chart + teasers (objectif, badge) |
| `pages/ComptesPage.tsx` | Grille complète AccountCards triée + banner pliés + chart mensuel détaillé |
| `pages/PortfolioPage.tsx` | Vue agrégée toutes positions cross-account |
| `pages/PatrimoinePage.tsx` | UltimateTargetCard édition + PropertyCards + NetWorthCard |
| `pages/BadgesPage.tsx` | BadgesSection plein écran |

### 6.2 Refondus

| Composant | Changements |
|---|---|
| `AccountCard.tsx` | Border-left arc-en-ciel supprimé. Layout : dot + name + % à droite / balance 22px / bar 6px solid violet (halo) ou couleur thème (geek) / meta "+versé · à faire". Portfolio section conservée (toggleable). |
| `MonthlyChart.tsx` | Visual restylé Halo/Geek (couleurs violet/charcoal), comportement iso (click → détails). |
| `ThemeToggle.tsx` | Devient binaire `☀ Halo` ↔ `▲ Geek`. Lecture/migration de l'ancien `localStorage["scrat-theme"]`. |
| `styles.css` | Suppression des 5 anciens thèmes, ajout `geek` + `halo`. Variables CSS conservent les mêmes noms pour minimiser le diff (`--bg-primary`, `--green`, etc.). |

### 6.3 Conservés sans changement de comportement

- `Sparkline.tsx` (utilisé dans AccountCard)
- `BadgesSection.tsx` (logique inchangée, juste contexte page changé)
- `PropertyCard.tsx` (CSS retouché pour cohérence Halo, comportement iso)
- `PropertyForm.tsx`, `EntryForm.tsx`, `PositionForm.tsx`, `TabbedForm.tsx` (utilisés dans la modal)
- `UltimateTargetCard.tsx` (CSS retouché)
- `NetWorthCard.tsx` (CSS retouché)
- `TotalCard.tsx` (déplacé en haut de `/comptes` — contient countdown, simulator, monthly delta : ces features sont conservées telles quelles. Le `Hero.tsx` du Dashboard est plus simple et ne le remplace pas.)
- `CoinCelebration.tsx`, `MilestoneToast.tsx`, `NewYearBanner.tsx` (overlays globaux)

### 6.4 Supprimés

- L'ancien header inline dans `App.tsx` (remplacé par Sidebar + Topbar)
- Le footer form collant (remplacé par EntryFormModal)
- Les CSS de `App.css` liés à `app-header`, `app-header-top`, `profile-selector`, `form-card`, `form-toggle`

## 7. Comportements

### 7.1 Tri et pli des comptes

- Par défaut sur `/comptes` : tri par `progressPct ASC` (les plus loin d'abord)
- Calcul `progressPct = totalBalance / account.target * 100`
- Si `progressPct >= 100` : le compte sort de la grille principale, va dans `CollapsedAccountsBanner`
- Banner affiche : badge `N ✓`, liste des noms, lien `▸ déplier`
- État `expanded` local au composant page (pas persisté). Default = collapsed.
- Quand déplié : les comptes 100% rejoignent la grille à la fin, après les autres
- Pas de toggle pour changer le tri dans cette itération (YAGNI)

### 7.2 Theme switching

- Toggle binaire `halo` ↔ `geek`
- Stockage : `localStorage["scrat-theme"]` (clé conservée pour migration silencieuse)
- Migration au boot :
  - `midnight | charcoal | glacier` → `geek`
  - `ink | tundra` → `halo`
  - valeur absente → `halo` (default change : avant `glacier`, maintenant `halo`)
- Réécriture immédiate dans localStorage après migration
- Application : `document.documentElement.setAttribute("data-theme", theme)`

### 7.3 Form modal

- Bouton `+ Ajouter` dans la sidebar (fixed en bas) ouvre `EntryFormModal`
- Contenu = `TabbedForm` existant inchangé
- Fermeture : submit succès, bouton ✕, escape, clic outside
- Mobile : devient bottom-sheet (slide-up depuis le bas, max-height 85vh, scrollable)
- Le smart-scroll + card highlight après ajout d'entrée s'applique uniquement quand la modal a été fermée depuis `/comptes`

### 7.4 Comportements globaux conservés

- Auto-refresh toutes les 60s si portfolios présents (déplacé dans `AppShell`)
- Pull-to-refresh : conservé, attaché au scrollable du `<main>`
- Milestone detection après ajout d'entrée (déplacé dans `AppShell`)
- Coin celebration + milestone toast : overlays globaux
- New Year banner : overlay global, affiché en haut du `<main>` sur toutes les pages tant que non complété

## 8. Page-par-page

### 8.1 `/` Dashboard

```
┌─ Hero ────────────────────────────────────────┐
│ NET WORTH    │ ANNUEL │ OBJECTIF             │
│ 142 380€    │ +68%   │ 2031                 │
│ +12 480€ ce mois (delta vert)                │
└───────────────────────────────────────────────┘

┌─ Comptes · attention ─────────────── % asc ──┐
│ [Card PEA 34%]      [Card Livret A 58%]      │
│ [Card PER 72%]      [+ N autres comptes ▸]   │  ← lien vers /comptes
└───────────────────────────────────────────────┘

┌─ Évolution · 12 mois ────────────── +34 200€ ┐
│ CompactBarChart                              │
└───────────────────────────────────────────────┘

┌─ Objectif long-terme · 38% ──────────────────┐
│ Mini summary UltimateTarget                  │
└───────────────────────────────────────────────┘
```

Le Dashboard est **sélectif** — il affiche jusqu'à 3 cards de comptes (ceux avec le % de complétion le plus bas, après exclusion des 100%). Si moins de 3 comptes non-atteints, on affiche tous ceux qui restent. Lien vers `/comptes` pour la liste complète. Pas de portfolio détaillé, pas de properties, pas de badges sur Dashboard.

### 8.2 `/comptes`

`TotalCard` en haut (avec countdown, simulator, monthly delta — restylé Halo/Geek). En dessous : grille complète des comptes triée % asc, banner collapsed à 100% en fin de grille (default = collapsed, lien `▸ déplier` pour les afficher en queue de grille). Puis `MonthlyChart` détaillé (stacked area + click-to-details, restylé Halo/Geek).

### 8.3 `/portfolio`

Vue **agrégée** : table de toutes les positions cross-account (currently lines.map à l'intérieur de chaque AccountCard, ici flat). Colonnes : ticker · compte · parts · valeur · gain · day%. Edit/delete inline (réutilise les commands existantes). Au-dessus : KPI total valeur portfolio + total gain + chart valeur dans le temps si dispo.

### 8.4 `/patrimoine`

UltimateTargetCard en haut (édition complète), puis grille PropertyCards (1 ou 2 col), puis NetWorthCard récap.

### 8.5 `/badges`

`BadgesSection` plein écran (pas de Grid wrapper, juste le composant existant centré).

## 9. Migration & déprécation

### 9.1 Fichiers supprimés

Aucun fichier supprimé (préservation historique pour réf). Composants non utilisés (ancien header, etc.) deviennent dead-code et sont retirés via Edit (pas de Write/delete sur les `.tsx`).

### 9.2 Fichiers modifiés

- `src/App.tsx` → devient un router shell minimal (`<BrowserRouter>` + `<AppShell>` + `<Routes>`)
- `src/styles.css` → 2 thèmes au lieu de 5
- `src/App.css` → nettoyé des styles morts (header, form-card, etc.)
- `src/components/AccountCard.tsx` + `.css` → refondu visuellement
- `src/components/AccountCard.css` → idem
- `src/components/MonthlyChart.tsx` → restyle visuel (couleurs)
- `src/components/ThemeToggle.tsx` → binaire + migration
- `src/components/ThemeToggle.css` → restyle

### 9.3 Fichiers nouveaux

- `src/components/AppShell.tsx` + `.css`
- `src/components/Sidebar.tsx` + `.css`
- `src/components/Topbar.tsx` + `.css`
- `src/components/Hero.tsx` + `.css`
- `src/components/CompactBarChart.tsx` + `.css`
- `src/components/CollapsedAccountsBanner.tsx` + `.css`
- `src/components/EntryFormModal.tsx` + `.css`
- `src/pages/DashboardPage.tsx`
- `src/pages/ComptesPage.tsx`
- `src/pages/PortfolioPage.tsx`
- `src/pages/PatrimoinePage.tsx`
- `src/pages/BadgesPage.tsx`

### 9.4 Dépendances

Ajout :
```json
"react-router-dom": "^7"
```

Pas d'autre dépendance. Modal et bottom-sheet sont implémentés en custom (~50 lignes chacun) pour éviter une lib lourde.

### 9.5 Migration utilisateur

- Aucun écran de "what's new" — la migration est silencieuse
- Anciens thèmes mappés automatiquement (cf. 7.2)
- État sidebar (drawer ouvert/fermé sur mobile, profile actif) géré en runtime sans persistance new-key

## 10. Contraintes

- **Iso backend** — `src-tauri/` non touché.
- **Iso fonctionnel** — aucune feature retirée, aucune feature ajoutée (search palette = stub désactivé).
- **Bundle size** — l'app actuelle fait ~180 Ko gzipped. Cible après redesign : reste < 220 Ko (marge pour react-router).
- **Pi-friendly** — éviter Tailwind (déjà non utilisé, on continue en CSS variables). Pas de runtime CSS-in-JS. Pas de lib UI lourde.
- **Mode web embarqué** — `vite.config.web.ts` et `dist-web/` doivent continuer de fonctionner (servi par `web_server.rs` sur :3001). Le router doit fonctionner en mode "history" et "hash" (Tauri = HTML statique → hash router conseillé, à vérifier).
- **iOS dashboard HTML statique** — le fichier `templates/dashboard-template.html` est un export statique séparé, non concerné par le redesign React. Il garde son style actuel.

## 11. Risques & questions ouvertes

- **History vs hash router** — Tauri 2 sert l'index.html sur tous les paths via `tauri.conf.json`, mais le serveur web embarqué (Axum) sert `ServeDir` avec fallback `ServeFile::new(&index)` (cf. `web_server.rs:560`). À vérifier : si on utilise BrowserRouter et qu'on rafraîchit sur `/portfolio`, le serveur renvoie bien `index.html` ? Si non, on bascule sur HashRouter (`/#/portfolio`). À résoudre dans la phase d'implémentation.
- **`TotalCard` vs `Hero`** — décidé en review : TotalCard conservé en haut de `/comptes` (countdown + simulator + monthly delta = features à part entière, non couvertes par le Hero du Dashboard). Hero reste simple sur le Dashboard.
- **Tri par % en présence du portfolio** — un compte avec portfolio peut avoir `progressPct >> 100` (sur-performance). Cas géré : `>= 100` toujours = banner. Confirmer en review.

---

**Signé brainstorming :** Validé par l'utilisateur sur les 4 sections (Architecture, Composants, Comportements, Migration). Prêt pour `writing-plans`.
