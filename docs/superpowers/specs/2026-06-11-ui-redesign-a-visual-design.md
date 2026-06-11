# Refonte UI Scrat — Sous-projet A : refonte visuelle

**Date** : 2026-06-11
**Statut** : validé

## Contexte & découpage

La refonte UI est découpée en sous-projets indépendants :
- **A (cette spec)** — refonte visuelle façon Finary : font, agencement
  dashboard/comptes, graphe en aire. Frontend pur, zéro impact backend.
- **B (plus tard)** — suivi quotidien de la performance (valorisation
  quotidienne + interpolation des soldes → séries fines). Data/backend.
- **Settings (plus tard)** — page de réglages (thème, font, futurs params).

A garde le **thème couleurs actuel intact** (Régis l'aime). Tout le reste de
l'UI change.

## Objectif

Moderniser l'app dans l'esprit Finary : typographie nette, dashboard épuré
mené par un graphe en aire, comptes présentés en lignes compactes plutôt qu'en
grosses cartes — sans toucher aux couleurs ni au backend.

## Décisions validées (maquettes)

1. **Font** : Space Grotesk (remplace JetBrains Mono). Figée en A, pas de
   picker (le sélecteur viendra avec la page Settings).
2. **Dashboard** : héros graphe d'aire + onglets de période ; comptes en
   lignes groupées par catégorie avec sous-totaux ; toggle Progression/Perf ;
   barre de répartition.
3. **Page détail** : conserve une carte riche (la grille de cartes n'est pas
   perdue, elle se replie sur la page détail).
4. **Sections secondaires** (foyer/économie d'impôt, objectif long-terme,
   jalons annuels) : migrent vers la page Patrimoine ; dashboard focalisé.

## Font

- `src/styles.css` : remplacer l'`@import` Google Fonts JetBrains Mono par
  Space Grotesk (`wght@400;500;600;700`) et la variable `--font-family` (dans
  `:root` ET les blocs de thème) par `'Space Grotesk', sans-serif`.
- Aucune autre variable de thème (couleurs, ombres) touchée.
- Audit rapide : retirer les usages mono-spécifiques résiduels (letter-spacing
  excessif, tabular figures supposées) qui dépareraient en sans-serif ; ajuster
  au besoin tailles/graisses sur les chiffres héros.

## Dashboard (`DashboardPage`)

Nouvel agencement, de haut en bas :

1. **Héros patrimoine** : libellé + total + delta du mois, puis un
   **graphe en aire lissée** `NetWorthAreaChart` (recharts) montrant la
   trajectoire de la série mensuelle existante (épargne + portefeuille), avec
   un sélecteur **`PeriodTabs`** : 1M / 3M / 1A / Tout (filtre la plage de la
   série). Remplace `CompactBarChart`.
   - Honnêteté : avec les données mensuelles, 1M/3M sont clairsemés ; ça
     s'enrichit avec B. Le composant doit rendre proprement même avec peu de
     points (≥ 1).
2. **Bannière « comptes à typer »** (`EnvelopeTypingBanner`, conservée).
3. **Comptes en lignes** : `AccountRowGroup` par catégorie (`safe`→Sécurisé,
   `market`→Marché, `retirement`→Retraite) avec **sous-total** par groupe ;
   chaque `AccountRow` : pastille couleur + nom + propriétaire (profil) +
   valeur + métrique de droite. Clic → page détail du compte.
4. **Toggle Progression | Perf** (`MetricToggle`) au-dessus des groupes,
   préférence en `localStorage` (`scrat.dashboard.metric`), défaut
   `progression` :
   - **progression** : mini-jauge + `progress_pct` (objectif annuel, déjà
     calculé via `AccountProjection`).
   - **perf** : sparkline + plus-value % du compte (gain lifetime ≈
     `(solde − versés) / versés`, déjà calculable comme dans `AccountCard`).
     Grossière en A ; B la rend sensible à la période.
5. **Répartition** : barre horizontale segmentée par catégorie (safe/market/
   retirement), couleurs du thème.

## Pages Comptes & détail

- **`ComptesPage`** (liste complète) : adopte les mêmes `AccountRowGroup` /
  `AccountRow` que le dashboard (cohérence). Le toggle Progression/Perf y est
  partagé (même préférence localStorage).
- **`ComptesDetailPage`** : conserve sa **carte riche** existante (objectif,
  jauges plafond/maturité V1/V2, graphe du compte). C'est le refuge des cartes
  détaillées. Re-stylée à la marge pour la nouvelle font, pas re-architecturée.

## Page Patrimoine (`PatrimoinePage`)

Accueille les sections sorties du dashboard :
- **Foyer fiscal / économie d'impôt** : les `FoyerPanel` (un par foyer) +
  l'affordance d'édition `isTauri` (déplacés depuis le dashboard).
- **Objectif long-terme** (ultimate target) + son édition.
- **Jalons annuels** (`YearlyCheckpoints`).
Re-agencée pour intégrer ces blocs proprement sous le contenu patrimoine
existant.

## Composants

- **Créer** : `AccountRow` + `AccountRowGroup` (lignes groupées + sous-total),
  `NetWorthAreaChart` (aire recharts), `PeriodTabs` (1M/3M/1A/Tout),
  `MetricToggle` (Progression/Perf, localStorage).
- **Conserver** : `AccountCard` (page détail uniquement désormais), `Hero`
  (réutilisé/adapté pour le bloc héros), `FoyerPanel`/`YearlyCheckpoints`
  (déplacés vers Patrimoine), `Sparkline`.
- **Retirer de l'usage dashboard** : `CompactBarChart` (remplacé par
  `NetWorthAreaChart` ; le supprimer s'il n'est plus utilisé ailleurs).
- **Données** : la série du graphe = total (épargne + portefeuille) par mois,
  dérivée des `MonthlySnapshot` + `portfolio_snapshots` déjà dans
  `DashboardData` (pas de nouvelle commande backend). Si une série
  « net worth dans le temps » n'est pas directement disponible, la composer
  côté frontend depuis les snapshots existants ; l'équité immobilière dans le
  temps est hors A (intégrée plus tard avec B).

## Gestion d'erreurs / cas limites

- Série de perf vide ou à 1 point → le graphe rend une ligne plate / un état
  « pas encore d'historique », pas de crash.
- Compte sans entrée → valeur = `initial_balance`, métrique progression depuis
  `initial_balance` (comme aujourd'hui).
- Mode perf sur un compte sans versés (`versés = 0`) → afficher « — » plutôt
  qu'une division par zéro.
- localStorage indisponible (web/edge) → défaut `progression`, pas de crash
  (suivre le garde existant de `PrivacyContext`).
- Privacy mode : tous les montants (lignes, sous-totaux, héros, graphe tooltip)
  passent par `useMoney()` pour rester masquables.

## Tests

- **TS (vitest)** :
  - `AccountRow` : rend nom/valeur/métrique ; mode progression (jauge+%) vs
    perf (sparkline+%) ; perf avec versés=0 → « — ».
  - `AccountRowGroup` : groupe par catégorie, sous-total = somme des comptes.
  - `MetricToggle` : bascule + persistance localStorage, défaut progression.
  - `NetWorthAreaChart`/`PeriodTabs` : filtre de période (nb de points selon
    l'onglet) ; rendu à 1 point sans crash.
  - `DashboardPage` : ordre des sections (héros → comptes → répartition),
    absence des blocs migrés (foyer/objectif/jalons).
  - `PatrimoinePage` : présence des blocs migrés (foyer, objectif, jalons).
- **Typecheck** `tsc --noEmit` propre.
- **Manuel avant merge** : parcours visuel desktop (dashboard, comptes, détail,
  patrimoine) sur les vraies données + rendu iPhone web ; vérifier la font, le
  toggle, le graphe, la migration des sections.

## Hors périmètre (→ B / Settings / backlog)

- Suivi quotidien & perf sensible à la période (sous-projet B).
- Sélecteur de font / page Settings (sous-projet séparé).
- Équité immobilière dans la série temporelle du graphe.
- Refonte de l'onboarding (backlog).
