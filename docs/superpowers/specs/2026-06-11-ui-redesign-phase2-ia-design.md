# Refonte UI Scrat — Phase 2 : restructuration IA (façon Finary)

**Date** : 2026-06-11
**Statut** : validé

## Contexte

Après la refonte visuelle A (font + dashboard en lignes), Régis trouve le
résultat trop léger vs Finary et veut une **vraie restructuration de
l'information** : séparer les comptes par nature dans la sidebar, ajouter un
indicateur de performance, et remettre la fiscalité PER au bon endroit
(la carte du compte, pas une rubrique Patrimoine random). Frontend pur + petite
extension du catalogue d'enveloppes (Rust : 2 nouveaux types). Thème couleurs
et font (Space Grotesk) inchangés.

## Objectifs (points Régis)

1. Indicateur de **performance globale** au dashboard (en plus de la
   progression annuelle d'épargne, conservée).
2. Rename **« Patrimoine » → « Patrimoine net »** (héros dashboard).
3. **Sidebar par nature** : Dashboard · Actions & Fonds · Livrets · Immobilier
   · Badges.
4. Dans les comptes **Actions & Fonds**, saisir + suivre la **performance**.
5. **Perf fine = variation des comptes Actions & Fonds uniquement** ; aucun
   forecast sur les livrets.
6. **Fiscalité PER** dans la **carte du compte PER** (page détail), plus sur
   Patrimoine.

## Décision d'architecture : dashboard = vue d'ensemble

Pour dé-mélanger (plainte centrale), le dashboard **ne liste plus les comptes
individuels**. Il devient une vue d'ensemble ; les **listes détaillées migrent
dans les sections** Actions & Fonds / Livrets. Le dashboard garde ce qui plaît :
patrimoine net, progression annuelle, et gagne la perf + objectif/jalons.

## Navigation

Sidebar (`Sidebar.tsx` NAV_ITEMS) :
- **Dashboard** `/`
- **Actions & Fonds** `/investissements`
- **Livrets** `/livrets`
- **Immobilier** `/immobilier` (renomme `/patrimoine`)
- **Badges** `/badges`

Routes (`App.tsx`) :
- Conserver `/`, `/comptes/:accountId` (page détail, atteinte depuis toute
  section), `/badges`.
- Ajouter `/investissements`, `/livrets`. Renommer `/patrimoine` → `/immobilier`.
- **Supprimer** `/comptes` (liste générique) et `/portfolio` (positions) — leurs
  rôles sont absorbés par les sections + la page détail. Rediriger d'éventuels
  liens internes vers la section idoine.

### Mapping enveloppe → section

Nouveau helper `sidebarSection(envelopeType) -> "investissements" | "livrets"`
dans `src/utils.ts` :
- **investissements** : `pea, pea_pme, cto, per, pee, assurance_vie`
- **livrets** : `livret_a, ldds, lep, pel, other`

(Distinct de `categoryOf` qui reste le 3-way safe/market/retirement pour la
répartition.) L'immobilier n'est pas une enveloppe (biens), il a sa page.

## Nouveaux types d'enveloppe (Rust + TS)

Ajouter au catalogue :
- **`cto`** (Compte-titres ordinaire) : `EnvelopeType::Cto`, label « CTO »,
  `plafond: null`, `basis: null`, `maturity_years: null`. `category()` →
  `"market"`. Section investissements.
- **`pel`** (Plan épargne logement) : `EnvelopeType::Pel`, label « PEL »,
  `plafond: 61200`, `basis: "balance"`, `maturity_years: null`. `category()` →
  `"safe"`. Section livrets.

À répercuter : `EnvelopeType` enum + `category()` + `envelope_rules_2026.json` +
heuristique label (`"cto"`/`"compte-titres"` → Cto ; `"pel"` → Pel) ; TS
`EnvelopeType` union + `ENVELOPE_LABELS` + `categoryOf` + `DATED_TYPES`
inchangé (ni cto ni pel n'ont d'horloge). Tests serde + label + category.

## Indicateur de performance + unité globale % ⇄ €

- **Perf globale** = plus-value des comptes Actions & Fonds :
  `Σ(currentBalance − lifetimeVersed)` sur les comptes dont
  `sidebarSection === "investissements"`, et le % = `gain / Σ lifetimeVersed`.
  Lifetime (sensible à la période = sous-projet B).
- **Unité togglable globalement** : nouveau `PerfUnitProvider` (contexte
  persistant, miroir de `PrivacyContext`) exposant `unit: "pct" | "eur"` +
  `toggleUnit()`, persisté en `localStorage` (`scrat.perf.unit`, défaut `pct`).
  Cliquer **n'importe quelle valeur de perf** (KPI héros ou perf d'une ligne)
  appelle `toggleUnit()` → toutes les perf de l'app basculent d'un coup.
- Affichage : `pct` → `+6,4 %` ; `eur` → `+1 240 €` (via `useMoney`, masquable).
  Helper `formatPerf(gain, versed, unit, money, currency)`.

## Dashboard (`DashboardPage`) — vue d'ensemble

1. **Héros « Patrimoine net »** : total net worth + delta du mois + deux KPIs :
   **progression annuelle d'épargne** (conservée) et **perf globale** (nouveau,
   unité togglable).
2. **Graphe d'aire** + onglets de période (inchangé de A).
3. **Objectif long-terme + jalons annuels** (rapatriés depuis l'ex-Patrimoine —
   ce sont des objectifs de patrimoine net).
4. **Répartition par section** : Actions & Fonds / Livrets / Immobilier avec
   sous-totaux, **cliquable** → navigue vers la section. Remplace la liste de
   comptes (qui part dans les sections).
5. Bannière « comptes à typer » conservée.

## Pages section

- **`InvestissementsPage`** (`/investissements`, « Actions & Fonds ») : liste les
  comptes dont `sidebarSection === "investissements"` en lignes (réutilise
  `AccountRow`/`AccountRowGroup` ou une liste à plat + sous-total), avec le toggle
  Progression/Perf, **emphase perf** (la perf vient des positions/cours déjà en
  place via `quotes.rs`/portfolios). Clic ligne → page détail.
- **`LivretsPage`** (`/livrets`) : idem pour `sidebarSection === "livrets"` ;
  solde + progression (pas d'emphase perf).
- Les deux réutilisent `buildAccountRows` + `MetricToggle` (préférence partagée)
  et l'unité de perf globale.

## Page Immobilier (`ImmobilierPage`, ex-PatrimoinePage)

- Renommée ; route `/immobilier`. Garde : biens, CRD, équité, `NetWorthCard`.
- **Retire** : le bloc fiscalité PER (`FoyerPanel`) et l'objectif long-terme +
  jalons (partis au dashboard).

## Fiscalité PER → page détail du compte (`ComptesDetailPage`)

- Quand le compte affiché est un **PER**, la page détail rend le `FoyerPanel`
  (économie d'impôt) du foyer du propriétaire du compte (résolu via `households`
  + `currentProfile`, comme avant), avec le simulateur. C'est le seul endroit où
  vit désormais l'éco. d'impôt PER.
- Pour les autres types, pas de bloc fiscal sur la page détail (le plafond
  épargne retraite V2b et l'horloge V2c restent affichés selon le type, comme
  aujourd'hui).

## Composants

- **Créer** : `InvestissementsPage`, `LivretsPage` (+ CSS) ;
  `PerfUnitProvider`/`usePerfUnit` (`src/PerfUnitContext.tsx`) ; helpers
  `sidebarSection` + `formatPerf` (utils).
- **Renommer** : `PatrimoinePage` → `ImmobilierPage` (+ route + sidebar).
- **Modifier** : `Sidebar` (NAV_ITEMS), `App.tsx` (routes), `DashboardPage`
  (perf KPI + objectif/jalons + répartition par section, retrait liste comptes),
  `ComptesDetailPage` (FoyerPanel pour les PER), `Hero` (KPI perf), `AccountRow`
  (perf via unité globale), `storage.rs`/`envelopes.rs`/`envelope_rules` (cto/pel),
  `types.ts`/`utils.ts`.
- **Supprimer** : `ComptesPage`, `PortfolioPage` (+ CSS + tests) si plus
  référencées après le re-routage (prouver par grep avant suppression).

## Gestion d'erreurs / cas limites

- Section vide (aucun compte) → état « aucun compte ici » + CTA d'ajout, pas de
  crash.
- Perf globale sans compte investissement (Σ versed = 0) → afficher « — » (pas
  de division par zéro).
- `PerfUnitProvider` : localStorage indisponible → défaut `pct`, pas de crash
  (garde comme `PrivacyContext`).
- Privacy mode : la perf en € passe par `useMoney` (masquable) ; la perf en %
  reste affichée (un % ne révèle pas le capital) — cohérent avec la philosophie
  privacy actuelle.
- PER sans foyer renseigné sur la page détail → le `FoyerPanel` affiche son état
  « à compléter » existant.

## Tests

- **Rust** : `Cto`/`Pel` serde + `category()` (cto→market, pel→safe) + label
  heuristique + `envelope_rules` (pel plafond 61200, ni l'un ni l'autre n'a de
  maturity_years).
- **TS** : `sidebarSection` (chaque type → bonne section) ; `formatPerf`
  (pct vs eur, versed=0 → « — ») ; `usePerfUnit` (toggle + persistance) ;
  `InvestissementsPage`/`LivretsPage` (liste les bons comptes, exclut les autres) ;
  `DashboardPage` (KPI perf présent, objectif/jalons présents, **liste de comptes
  individuels absente**, répartition par section cliquable) ; `ImmobilierPage`
  (biens présents, FoyerPanel/objectif absents) ; `ComptesDetailPage` (FoyerPanel
  présent pour un PER, absent pour un livret) ; Sidebar (nouvelles entrées).
- **Manuel avant merge** : parcours sidebar complet sur vraies données ; toggle
  unité perf qui bascule partout ; fiscalité PER sur la carte PER ; Immobilier
  épuré.

## Hors périmètre (→ B / Settings / backlog)

- Perf sensible à la période (sous-projet B — ici lifetime).
- Page Settings (thème/font/params).
- Onboarding.
