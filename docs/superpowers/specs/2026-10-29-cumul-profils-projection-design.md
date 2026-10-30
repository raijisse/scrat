# Cumul de profils + projection du patrimoine — design

Date : 2026-10-29 · Branche : `feat/cumul-projection` · Statut : à valider

Deux features livrées ensemble parce qu'elles se composent : la projection doit
fonctionner sur une sélection cumulée (ex. Régis + Eva).

---

## 1. Cumul de profils

### Intention

Pouvoir regarder le patrimoine de plusieurs profils additionnés (typiquement le
couple) sans jongler entre profils et sans calcul mental. C'est une **vue de
consultation** : on regarde, on ne saisit pas.

### Comportement voulu (décidé avec Régis)

- **Portée** : l'accueil ET les pages de section (Actions & Fonds, Livrets,
  Immobilier, Crypto).
- **Agrégation par type d'enveloppe, sans les noms** : dans une section, une ligne
  « PEA » = somme des PEA de tous les profils cochés, une ligne « Assurance vie » =
  somme des AV, etc. Le total et la répartition de la section suivent.
- **Pas de descente** : pas de fiche de compte, pas de vue titre par titre en
  cumul. Les lignes agrégées ne sont pas cliquables.
- **Lecture seule** : aucune saisie / édition tant que plus d'un profil est coché.
- **Toute combinaison** de profils, pas seulement un couple.
- **Immobilier** : chaque profil saisit le bien avec sa quote-part (`share`),
  l'equity est déjà au prorata → la somme est juste, sans double comptage. En
  cumul, un bien de **même libellé** (normalisé : trim, minuscules, sans accents)
  présent dans plusieurs profils est fusionné en une ligne : quote-part et equity
  additionnées. Les valeurs à 100 % (`estimated_value`, `crd`, `purchase_price`)
  sont saisies séparément par chaque profil et peuvent diverger : on affiche celles
  de la **mise à jour la plus récente** parmi les profils (choix Claude). Un bien
  présent dans un seul profil apparaît seul avec sa quote-part.
- **Comptes financiers** : hypothèse validée — chaque compte appartient à un seul
  profil (pas de compte joint saisi en double). Aucune déduplication.

### Interface (décidé)

- **Barre latérale (desktop)** : un **clic** sur un profil le sélectionne **seul**
  (comportement actuel inchangé). Une **case à cocher** apparaît au survol de chaque
  profil (et ⌘-clic fait la même chose) pour l'ajouter / le retirer du cumul.
  Les profils cumulés sont visuellement marqués comme sélectionnés.
- **iOS** (`ProfileSheet`) : mêmes cases à cocher dans la feuille de profils ; un
  tap sur le nom = sélection seule.
- **Bandeau** en haut du contenu quand ≥ 2 profils sont cochés :
  « Régis + Eva · vue cumulée, lecture seule » + bouton « Revenir à <profil
  courant> ». Le profil courant (celui qu'on édite) reste celui sur lequel on a
  cliqué en dernier.
- Décocher jusqu'à n'avoir plus qu'un profil = retour au mode normal.
- **Le profil courant fait toujours partie du cumul** (choix Claude) : la
  sélection = profil courant + profils cochés en plus. La case du profil courant
  est cochée et non décochable ; cliquer sur un autre nom en fait le profil courant
  seul (cumul vidé). Le bouton du bandeau « Revenir à <profil courant> » vide donc
  simplement les cases supplémentaires. Modèle d'état :
  `extraProfiles: string[]` (sans le courant), `isCumul = extraProfiles.length > 0`.

### Ce qui est masqué / désactivé en cumul (choix de l'implémenteur — Claude)

- Accueil : `UltimateTargetCard`, `EnvelopeTypingBanner`, `MonthlyReviewNudge`
  masqués (propres à une personne ou appellent une saisie). L'objectif annuel
  reste affiché = somme des objectifs des profils (demande de Régis, 2026-10-30).
- Pages Objectifs, Faire le point, Réglages, fiche de compte (`/comptes/:id`) :
  un état vide « Vue cumulée — sélectionne un seul profil pour accéder à cette
  page » avec le bouton de retour. Les entrées de nav restent visibles.
- Tous les boutons d'ajout / édition : désactivés via le mécanisme existant
  `useReadOnly()` (aujourd'hui = offline). Comme c'est un store module-level
  (`utils/offline.ts`) sans accès au contexte React, le cumul publie son flag dans
  un store du même genre (ou `useReadOnly` lit le contexte) → « offline OU cumul ».
- Les lignes de `AccountRowGroup` sont aujourd'hui des liens vers `/comptes/:id` :
  en cumul, les lignes agrégées ne rendent **pas** de lien (et la route
  `/comptes/:id` affiche l'état vide si on y arrive quand même).
- Panneau Foyer / PER (économie d'impôt) : masqué en cumul.

### Persistance (choix Claude)

La sélection cumulée est mémorisée **par appareil** (localStorage, avec
try/catch), comme les autres préférences UI locales. Au démarrage, les ids
inconnus (profil supprimé) sont ignorés ; s'il reste < 2 profils, mode normal.

### Architecture (choix Claude)

- **Pas de changement backend / serveur.** Tous les clients (Mac, iOS,
  navigateur) passent par l'API HTTP où `/api/:profile/all` est déjà adressable
  par profil (`web-api.ts` → `getAllData(profile)`). En cumul, le front récupère
  le `DashboardData` de chaque profil de la sélection **en parallèle** et les
  fusionne côté client dans un module pur et testé (`src/utils/mergeProfiles.ts`).
- **Câblage front nécessaire** : `get_all_data` gagne un argument optionnel
  `profileId` (défaut = profil courant) dans `command-map.ts`, `web-invoke.ts`
  et `ios-invoke.ts`. Sur iOS, la clé de cache est celle du `profileId` demandé,
  pour que chaque fetch de cumul **écrive aussi le cache** du profil concerné.
  Ne pas appeler `web-api` en direct (on perdrait cache + flag offline).
- Rafraîchissement : même cadence et mêmes déclencheurs que le `reload()`
  actuel, appliqués à tous les profils de la sélection.
- Exposition : `AppDataContext` gagne `selectedProfiles: string[]`,
  `isCumul: boolean`, `toggleProfileInCumul(id)`. Quand `isCumul`, les champs
  exposés aux pages sont ceux du `DashboardData` fusionné ; les pages lisent les
  mêmes champs qu'aujourd'hui autant que possible.
- **Cache offline iOS** : chaque `get_all_data` par profil est déjà mis en cache
  par scope de profil ; le cumul offline fusionne les caches disponibles. Si un
  profil n'a pas de cache (cas fréquent : un profil n'est en cache que s'il a été
  chargé en ligne sur cet appareil, courant ou via un cumul), le bandeau le
  signale (« données d'Eva indisponibles hors ligne ») et le total exclut ce
  profil — jamais de total silencieusement faux.

### Règles de fusion (module pur `mergeProfiles`)

**Collision d'ids** : les ids de comptes ne sont pas uniques entre profils
(`default_data()` sème `livret-a`, `per`, `pee`, `pea` dans chaque profil). Avant
toute fusion, tout ce qui est indexé par id de compte / de bien
(`accounts`, `projection.per_account`, `snapshots[].account_id`,
`account_history`, `account_returns`, `envelope_summaries`, `properties`,
`property_updates`, `positions`, `portfolios`, `portfolio_snapshots`,
`maturities`) est **préfixé par l'id du profil** (`<profil>:<id>`).

| Champ | Fusion |
|---|---|
| `history` (DailyPoint) | Union des dates ; pour chaque date, somme des valeurs de chaque profil en **step-hold** (dernière valeur connue ≤ date ; 0 avant le premier point du profil). Cohérent avec le modèle de valorisation des courbes. |
| comptes par section | Les pages construisent leurs lignes depuis `accounts` + `projection.per_account` + `snapshots` : la fusion **concatène** ces listes (ids préfixés), puis une étape d'agrégation de lignes (dans `accountRows.ts`, pas dans le merge) regroupe les `AccountRowData` : **clé = `envelope_type`**, sauf `other` et la section Crypto où **clé = libellé normalisé** (trim, minuscules, sans accents) — ainsi « Compte courant » de Régis + d'Eva fusionnent, mais un Livret Jeune reste à part ; « Binance » + « Binance » fusionnent. Ligne synthétique : libellé = nom du type (ou libellé d'origine pour les clés par libellé), sous-libellé « N comptes » si N > 1, solde / gain / versé = sommes, perf % = gain / versé, sparkline = somme step-hold des `account_history` du groupe. Groupes « Sécurisé / Marché / Retraite » conservés. Objectif = somme des objectifs du groupe, progression = solde / objectif (demande de Régis, 2026-10-30). |
| `entries`, `snapshots`, `positions`, `portfolios`, `portfolio_snapshots`, `property_updates`, `envelope_summaries`, `maturities`, `ceiling_status` | Concaténés (ids préfixés). Utilisés en cumul seulement par ce qui reste affiché (ex. épargne de l'année sur l'accueil = somme des `entries`) ; objectif annuel de l'accueil = `computeAnnualProgress` sur les données fusionnées (soldes de début d'année additifs). |
| `ultimate_target`, `households`, `tax_savings`, `badges`, réglages de projection | Non fusionnés (pris du profil courant) et non affichés en cumul. |
| `net_worth` | Sommes de `total_savings`, `total_equity`, `total`, `latent_exit_tax` ; `properties` fusionnées par libellé (cf. immo). |
| `allocation` | Somme des `amount` par `asset_class`, `pct` recalculé sur le total fusionné ; `unclassified` concaténé. |
| `period_perf` | Pour chaque période : `gain_eur` = somme. `gain_pct` = Σgain / Σbase, où base_i = gain_i / pct_i pour chaque profil ayant un pct non nul ; si aucun profil exploitable, `null`. Annualisé / cumulé : `null` en cumul (non additifs). |
| `currency` | Si tous les profils de la sélection ont la même devise de base → celle-ci. **Sinon le cumul est refusé après le fetch** (choix Claude : la devise n'est pas connue avant, `Profile` = `{id,name,color}`) : la case se décoche, message « Cumul impossible : Eva est en USD ». Pas de conversion FX en v1. |
| `dividends_received` | Concaténés. |

### Non-objectifs

- Pas d'édition / saisie multi-profils.
- Pas de fiche de compte ni de positions en cumul.
- Pas de conversion entre devises de base différentes.
- Pas de notion de compte joint.

---

## 2. Projection du patrimoine

### Intention

Répondre à « combien vaudra mon patrimoine dans N ans au rythme actuel ». Volontairement
**générique** (Régis envisage d'ouvrir le code) : pas de logique spécifique à un
projet immobilier dans ce lot.

### Comportement voulu (décidé)

- Sur le **graphe de l'accueil** (`Hero` + `NetWorthAreaChart`).
- Un sélecteur d'horizon **Projection : Off · +1a · +2a · +3a · +5a · +10a**,
  indépendant des onglets de période passée existants (`PeriodTabs`).
- Passé en trait plein (inchangé) ; futur **prolongé à droite en pointillé**, avec
  un repère vertical « aujourd'hui » à la jonction.
- Fonctionne en vue cumulée (s'appuie sur l'`history` fusionné).

### Calcul (choix Claude, validé dans l'esprit par Régis : « rythme moyen des derniers mois »)

- **Rythme** = pente (régression linéaire des moindres carrés) de `history` sur
  les **12 derniers mois**, exprimée en €/mois. Ce rythme inclut versements +
  performance + remboursement du crédit, donc **aucun taux de rendement n'est
  ajouté** par-dessus quand le toggle « intérêts composés » est coupé.
- **Toggle « intérêts composés » activé** (réglage de l'objectif long terme,
  `projection_interest_enabled/rate`, demande de Régis 2026-10-30) : même modèle
  que la date d'atteinte — capital financier (dernier point − équity immo)
  capitalisé au taux mensuel équivalent + **versements moyens seuls** (pas les
  gains passés, qui feraient double emploi avec le taux) ; immo = + CRD
  remboursé, sans taux. La carte objectif long terme applique la même règle
  (versements seuls quand le taux est actif).
- Projection **linéaire** : valeur(t) = valeur aujourd'hui + rythme × mois écoulés.
  Point de départ = dernière valeur de `history` (pas la valeur de la droite de
  régression) pour que la courbe ne fasse pas de saut.
- Historique < 12 mois : utiliser ce qui existe si ≥ 3 mois ; < 3 mois → sélecteur
  désactivé avec infobulle « pas assez d'historique ».
- Rythme négatif : on projette quand même (la courbe descend) ; plancher à 0.
- Un point par mois dans la partie projetée (10 ans = 120 points, léger).
- Fonction pure dans `src/utils/projections.ts` (ou voisin), testée.

### Affichage

- Le titre du Hero garde la valeur actuelle. Quand une projection est active, une
  ligne secondaire indique « ≈ <montant> en <mois année> · rythme <±X €/mois> ».
- L'axe X s'étend jusqu'à l'horizon ; l'échelle Y englobe passé + futur.
  **Attention** : `NetWorthAreaChart` utilise aujourd'hui `dataKey="label"`
  (chaînes de dates, axe catégoriel) → 120 points mensuels futurs seraient aussi
  larges que 4 mois de points journaliers passés. Passer à un **axe temporel
  numérique** (timestamp, `type="number"`, `scale="time"`), en adaptant
  `downsample`, les ticks et l'infobulle. La largeur relative passé / futur doit
  donc refléter le temps réel (ex. onglet « 1a » + « +5a » = le futur occupe ~5/6).
- Infobulle sur la partie pointillée : date + valeur projetée, marquée « projeté ».
- Le choix d'horizon est mémorisé localement (localStorage, try/catch) ; défaut
  **Off** pour ne pas changer l'accueil d'un utilisateur existant.
- Respect du mode confidentialité : montants via `useMoney()` (cf. mémoire
  « useMoney amount chokepoint »).
- Mobile : le sélecteur doit tenir à 375 px de large (même traitement que
  `PeriodTabs`).

### Non-objectifs (reportés à un lot suivant, à garder en tête)

- **« Disponible pour un projet »** : projeter seulement ce qui est mobilisable,
  pour répondre à « quand aurons-nous l'apport ». Règles déjà exprimées par Régis :
  tout est mobilisable **sauf** le PER, les PEA avant échéance (maturités déjà
  connues : `MaturityStatus`) et un **montant de sécurité à garder** quel que soit
  le support ; l'immo actuel exclu (supposition). Se poserait comme un « objectif
  projet » (montant + date) par-dessus la projection.
- Pas de bande d'incertitude / scénarios.
- Pas de projection sur les pages de section ni les fiches de compte.

---

## Laissé à l'implémenteur

- Le détail visuel (taille des cases, styles du bandeau, rendu du pointillé)
  dans la charte Scrat existante (tokens CSS du projet, violet = signal, Space
  Grotesk ; aucun DS externe) et les tokens motion existants.
- Le découpage exact de `AppDataContext` (état fusionné à part ou remplaçant).
- La forme des lignes agrégées dans `AccountRowGroup` (réutiliser au maximum).

## Vérification attendue

- Tests unitaires : `mergeProfiles` (step-hold, immo fusionné par libellé,
  perf, devises différentes), projection (pente, < 3 mois, rythme négatif,
  plancher 0).
- Tests composants : sidebar (clic seul vs case / ⌘-clic), pages en lecture seule
  en cumul, état vide des pages mono-profil.
- Vérification visuelle headless (cf. mémoire « visual verification harness ») du
  graphe avec projection, desktop + 375 px, thèmes clair et sombre.
- Suites existantes vertes (front + Rust).
