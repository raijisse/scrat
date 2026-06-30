# Rituel de saisie mensuelle — « Faire le point » (slice 1)

> Design figé le 2026-06-30. Issu de l'évaluation produit 6-personas : la rétention est
> le risque n°1 d'un tracker à saisie 100 % manuelle (rien ne ramène l'utilisateur saisir).
> Ce slice arme la **boucle de retour** côté front, sans nouvelle dépendance ni backend.

## Objectif

Donner à l'utilisateur un **rappel honnête** quand sa donnée commence à dater, et un **flux de
mise à jour sans friction** où il ne touche que ce qu'il veut — jamais un parcours imposé de
tous les comptes.

## Périmètre

**Dans le slice 1 :**
- Affichage de la **récence par compte** (« dernière MAJ il y a X »), profil actif.
- Un **nudge global** « tu n'as pas fait le point depuis X » sur le Dashboard.
- Une vue **« Faire le point »** qui liste les comptes triés du plus ancien au plus récent et
  ouvre, pour le compte choisi, son moyen de mise à jour **existant** (pré-rempli).

**Hors slice 1 (slices/itérations ultérieures) :**
- Notifications **OS** (plugin Tauri `notification`, gestion Mac vs iOS) → slice 2.
- Agrégation **multi-profil / foyer** (le slice 1 est limité au profil actif).
- **Cadence configurable** par compte, seuils réglables en UI.
- Split **fonds € / UC** en AV/PER (item roadmap distinct, CGP).

## Décisions de conception (et pourquoi)

Ces choix ont été tranchés en cadrage ; ils sont consignés ici car ils sont contre-intuitifs.

1. **Pas de jugement « en retard » par compte.** Scrat n'a **aucun lien bancaire** : il ne peut
   pas savoir si un compte a *réellement* bougé, seulement **mesurer le temps depuis la dernière
   saisie**. Définir « en retard » par compte (ex. « pas de saisie ce mois ») produit des **faux
   positifs** (un Livret A dormant serait « en retard » chaque mois) — c'est précisément ce qui
   fabriquait la corvée. On affiche donc une **récence neutre**, sans badge ni compteur menteur.

2. **Le nudge est global, pas par compte.** L'unité du rappel passe de « ce compte est en retard »
   (indécidable) à **« tu n'as pas fait ta revue »** (certain : Scrat sait exactement quand tu as
   saisi pour la dernière fois, toutes lignes confondues). Zéro faux positif ; le nudge garde son
   pouvoir de rappel sans culpabiliser un compte calme.

3. **On réutilise les éditeurs existants, on n'invente pas de champs adaptatifs.** Mettre à jour un
   compte passe par `CashEditor` (Versement / Retrait / Dividende / Corriger) et, pour les comptes à
   positions, le flux de détail existant (Acheter / Vendre via `PositionEditor`). Ça gère
   nativement les cas durs : allocation d'un versement à une **ligne précise** (PEA/CTO) et **PER
   mixte** (correction du solde de la poche fonds € *et* achat/vente d'UC).

4. **Jamais de parcours imposé.** La vue ne « valide » aucun compte intouché. L'utilisateur clique
   uniquement ce qu'il décide de mettre à jour.

5. **Comptes à positions live = valeur fraîche par construction.** Leur valo se met à jour via Yahoo ;
   ils sont affichés étiquetés « auto », sans pression de saisie.

## Architecture — unités (3 nouvelles, 0 backend)

| Unité | Type | Rôle | Dépend de |
|---|---|---|---|
| `accountRecency` | fonction pure (`src/utils/accountRecency.ts`) | `accounts` + `entries` + `allPositions` + `now` → récence par compte + récence globale | rien (données déjà en mémoire) |
| `FaireLePointPage` | page / route `/point` | Liste triée des comptes du profil actif ; ouvre l'éditeur du compte choisi | `useAppData`, `accountRecency`, `CashEditor`, navigation détail |
| `MonthlyReviewNudge` | composant (Dashboard) | Bannière « tu n'as pas fait le point depuis X » + CTA → `/point` | `accountRecency`, `useReadOnly` |

**Réutilisé tel quel :** `add_entry` / `update_position` (Rust), `CashEditor`, `PositionEditor`,
`ComptesDetailPage`, `useReadOnly()`, `useMoney()`.

**Modification ciblée (1 seule) :** `CashEditor` accepte une prop optionnelle
`initialCorrectBalance?: number`. En mode « Corriger », le champ « Nouveau solde » est **pré-rempli**
avec cette valeur (le « report du dernier solde » demandé) au lieu de partir vide. Aucun changement
de comportement quand la prop est absente (les usages actuels ne la passent pas).

## `accountRecency` — le modèle de récence

```ts
export interface AccountRecency {
  accountId: string;
  lastEntryDate: string | null;   // YYYY-MM-DD de la dernière Entry, null si aucune
  daysSince: number | null;       // jours écoulés vs `now`, null si aucune entry
  hasLivePositions: boolean;      // au moins une Position rattachée
  currentBalance: number;         // pour le pré-remplissage + affichage
}

export interface ReviewState {
  perAccount: AccountRecency[];   // ordre : comptes MANUELS d'abord (le plus ancien d'abord,
                                  // jamais-saisi en tête), PUIS comptes à positions live
                                  // (étiquetés « auto », rangés après, sans pression de tri)
  lastReviewDaysSince: number | null; // min(daysSince) sur tous les comptes = entry la + récente
  staleForNudge: boolean;         // lastReviewDaysSince >= REVIEW_THRESHOLD_DAYS
}
```

**Règle de tri (dans la fonction, donc testée) :** on partitionne d'abord par `hasLivePositions`.
Les comptes **manuels** (sans positions) sont triés `daysSince` décroissant (le plus ancien d'abord,
`null`/jamais-saisi en tête) — c'est là que « ce qui a drivé remonte ». Les comptes **à positions
live** sont regroupés **après** (valeur fraîche par construction) ; leur ordre interne est secondaire
(alphabétique). Ainsi un compte-titres dont l'écriture cash est vieille ne *remonte jamais* à tort.

- `REVIEW_THRESHOLD_DAYS = 30` (constante slice 1, non configurable).
- Fonction **pure et déterministe** : `now` est injecté (pas de `Date.now()` interne) pour la testabilité.
- `lastEntryDate` / `currentBalance` dérivés des `entries` déjà chargées (dernière entry par compte ;
  `currentBalance` = `projection.per_account[].current_balance`, sinon `lastCash`, sinon `initial_balance`).
- Aucune entry sur tout le profil → `lastReviewDaysSince = null` → `staleForNudge = false` (un profil
  vierge est géré par l'onboarding, pas par le nudge).

## La vue « Faire le point » (`/point`)

Liste les comptes du profil actif, **triés du plus ancien au plus récent** (`perAccount`). Chaque
ligne affiche :

- **Label** + **valeur actuelle** (via `useMoney`, respecte le mode privacy).
- **Récence** :
  - Comptes **manuels** → « dernière MAJ il y a X » avec une **teinte qui pâlit** avec l'ancienneté
    (frais < 30 j → tiède 30–90 j → pâli > 90 j). Purement informatif, aucun mot « en retard ».
  - Comptes **à positions live** → pas de pâlissement (ce serait trompeur) ; étiquette **« auto —
    valeur en temps réel »** (rafraîchie via cotations). Le versement cash reste possible via le détail.
- **Action de mise à jour**, selon le type de compte :
  - **Compte sans positions** (livrets, poches opaques) → bouton **« Mettre à jour »** qui **déplie
    `CashEditor` en place**, `initialCorrectBalance` = solde courant. Chemin rapide (un seul nombre).
  - **Compte avec positions** (PEA/CTO, PER mixte…) → lien **« Ouvrir le détail → »** vers
    `ComptesDetailPage` du compte, où vivent déjà toutes les actions (Versement/Retrait/Dividende +
    Acheter/Vendre/Corriger). On ne ré-implémente pas le flux de position.

Après une écriture (via `CashEditor` inline ou retour du détail), `reload()` met à jour la récence et
la ligne remonte/descend dans le tri.

**Point d'entrée :** la vue est atteinte (1) depuis le CTA du nudge Dashboard et (2) depuis une entrée
de navigation persistante (Sidebar desktop + tab/aff mobile) afin d'y accéder hors nudge.

## `MonthlyReviewNudge` (Dashboard)

- Affiché **uniquement si** `staleForNudge === true` **et** non « snoozé » **et** non read-only.
- Texte : « Tu n'as pas fait le point depuis **{X} semaines** ». CTA **« Faire le point »** → `/point`.
- **Snooze léger** : un bouton « plus tard » écrit `scrat-review-snooze=<YYYY-MM-DD>` en `localStorage` ;
  le nudge reste masqué jusqu'au lendemain. (Pas de réglage, pas de back-end.)
- **Auto-reset** : l'état est dérivé des `entries`. Dès qu'une écriture est ajoutée (n'importe quel
  compte), `lastReviewDaysSince` retombe à 0 → le nudge disparaît sans logique de dismiss explicite.

## Flux de données

```
useAppData() ──> accounts, entries, allPositions, projection
       │
       ├─ accountRecency(accounts, entries, allPositions, now) ──> ReviewState
       │        │
       │        ├─> MonthlyReviewNudge   (lit staleForNudge + lastReviewDaysSince)
       │        └─> FaireLePointPage     (lit perAccount trié)
       │
       └─ écriture (CashEditor inline → add_entry  |  détail → add_entry/update_position)
                  └─> reload() ──> ReviewState recalculé ──> UI à jour
```

Aucun nouvel appel backend : `accountRecency` ne consomme que des données déjà présentes dans
`DashboardData`.

## Cas limites & erreurs

- **Read-only** (offline iOS, ou consultation via token de partage) : nudge masqué, actions de mise à
  jour désactivées ; la **liste de récence reste consultable** (lecture seule).
- **Compte sans aucune entry** : `daysSince = null`, trié **en tête** (le plus « à voir »), récence
  affichée « jamais saisi » ; pré-remplissage = `initial_balance`.
- **Échec d'une écriture** : on s'appuie sur la gestion d'erreur **déjà présente** dans `CashEditor` /
  `PositionEditor` (chaque action est indépendante et auto-enregistrée ; pas de batch à orchestrer,
  donc pas d'état partiel global à gérer).
- **Profil vierge** : pas de nudge (cf. `accountRecency`).
- **Changement de profil** : `reload()` recalcule tout pour le profil actif (le slice ne touche qu'un
  profil à la fois).

## Tests

**Unitaires — `accountRecency` (fonction pure, `now` injecté) :**
- tri du plus ancien au plus récent ; comptes sans entry en tête.
- `daysSince` correct (frontières de jour) ; `lastReviewDaysSince` = min sur tous les comptes.
- `staleForNudge` vrai/faux autour de `REVIEW_THRESHOLD_DAYS`.
- `hasLivePositions` selon présence de positions ; profil vierge → `lastReviewDaysSince = null`.

**Composant — `FaireLePointPage` :**
- ordre des lignes = tri récence ; étiquette « auto » sur les comptes à positions.
- compte sans positions → `CashEditor` se déplie avec « Nouveau solde » pré-rempli (`initialCorrectBalance`).
- compte avec positions → lien vers le détail (pas d'éditeur inline).
- read-only → actions désactivées, liste visible.

**Composant — `MonthlyReviewNudge` :**
- visible au-delà du seuil, masqué en deçà ; masqué si snoozé (localStorage) ou read-only.
- CTA navigue vers `/point`.

**Régression — `CashEditor` :** sans `initialCorrectBalance`, comportement inchangé (champ « Corriger » vide).

## Ce que ce slice ne fait PAS (rappel)

Pas de notification OS, pas de foyer multi-profil, pas de cadence configurable, pas de split fonds €/UC,
pas de modification du flux d'achat/vente de positions (réutilisé via le détail). Ces points sont des
slices/features ultérieurs.
