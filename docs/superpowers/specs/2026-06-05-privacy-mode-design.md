# Mode confidentialité (toggle œil) — design

**Date** : 2026-06-05
**Statut** : validé

## Objectif

Permettre de masquer tous les montants en € de l'app d'un seul geste (toggle
œil), pour consulter Scrat au travail sans révéler le capital global. Les
pourcentages, dates et libellés restent visibles.

## Périmètre

**Masqué** : tous les montants monétaires de l'app — dashboard (hero
"Patrimoine", "+X ce mois", cartes de comptes, graphe 12 mois, ligne objectif)
ET pages Comptes / ComptesDetail / Portfolio / Patrimoine, cartes (NetWorth,
Total, Property, Ultimate), charts (Monthly, CompactBar, GeoDonut), checkpoints
annuels, bandeau nouvelle année.

**Non masqué** : pourcentages de progression, dates, années d'objectif, noms de
comptes/positions/biens, formes des graphes (seules les valeurs chiffrées des
axes/tooltips deviennent `••`).

## Décisions validées

- **Apparence** : masque de longueur fixe `•••• €` (constant quel que soit le
  montant — aucun indice de grandeur ; la vraie valeur n'est pas dans le DOM).
- **Persistance** : l'état est mémorisé (localStorage `scrat_privacy`), comme le
  thème. Réouverture dans le dernier état choisi.
- **Couverture** : migration complète des 75 sites d'affichage dès maintenant.

## Architecture

Tous les montants passent par `formatCurrency(n, currency)` (`src/utils.ts`),
exclusivement en affichage (aucun appel en calcul), tous dans des `.tsx`.
Plusieurs sont dans des formatters de charts recharts qui renvoient des strings
→ un composant JSX `<Amount>` ne conviendrait pas. On centralise donc sur un
**hook réactif** `useMoney()`.

### Nouveaux fichiers

1. **`src/PrivacyContext.tsx`** — `PrivacyProvider` + `usePrivacy()` renvoyant
   `{ hidden: boolean, toggle: () => void }`. État initial lu depuis
   `localStorage["scrat_privacy"]` (défaut : visible), persisté à chaque toggle.
   Mirroir de `src/utils/theme.ts`. Provider monté dans `App.tsx` au-dessus du
   shell (à l'intérieur ou autour de `AppDataProvider`, mais englobant tout ce
   qui affiche des montants).

2. **`src/utils/money.ts`** — `const MASK = "•••• €";` et le hook
   `useMoney()` : lit `hidden` via `usePrivacy()` et `currency` via
   `useAppData()`, renvoie `(n: number) => hidden ? MASK : formatCurrency(n, currency)`.
   Renvoyé mémoïsé (`useCallback`) pour rester stable tant que `hidden`/`currency`
   ne changent pas.

3. **`src/components/PrivacyToggle.tsx`** (+ `.css` ou réutilise le style
   commun) — bouton œil (`◉` visible / `◎` masqué), `aria-label` reflétant
   l'état ("Masquer les montants" / "Afficher les montants"), façon
   `ThemeToggle`. Placé dans la `sidebar-foot-row` du pied de la sidebar, à côté
   du thème et du refresh.

### Migration des sites d'affichage

Remplacer `formatCurrency(x, currency)` par `money(x)` (avec
`const money = useMoney();` en tête de composant) dans les 14 fichiers :

- Composants : Hero, AccountCard, TotalCard, NetWorthCard, PropertyCard,
  UltimateTargetCard, MonthlyChart, CompactBarChart, GeoDonut,
  YearlyCheckpoints, NewYearBanner.
- Pages : DashboardPage, PortfolioPage, ComptesDetailPage.

Les composants qui ne recevaient le prop `currency` que pour `formatCurrency`
le perdent (et leurs parents cessent de le passer) — nettoyage du threading au
passage. Pour les charts, `money` est passé au `tickFormatter` / contenu de
tooltip à la place de `formatCurrency`.

## Tests

- **`money.test.ts`** : `useMoney` rend la valeur formatée quand visible, `MASK`
  quand masqué (rendu via un wrapper `PrivacyProvider` + mock `useAppData`).
- **`PrivacyContext.test.tsx`** : valeur initiale lue depuis localStorage ;
  `toggle` inverse l'état et persiste dans localStorage.
- **`PrivacyToggle.test.tsx`** : rendu, clic → `toggle`, `aria-label` reflète
  l'état.
- **Intégration (Hero ou DashboardPage)** : un montant est visible, puis devient
  `•••• €` après activation du mode.

## Hors scope

- Backend Rust : aucun changement (état purement front, local au navigateur).
- Masquage des formes de graphes (seules les valeurs chiffrées sont masquées).
- Verrouillage par mot de passe / biométrie (c'est un masque visuel, pas un
  contrôle d'accès).
