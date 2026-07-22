# Projections v2 — rythme dé-bruité + intérêts composés optionnels

**Date :** 2026-07-21
**Statut :** design validé, prêt pour plan d'implémentation

## Contexte & problème

Scrat projette deux choses dans le temps, sur un **même moteur** (`src-tauri/src/projection.rs`, source de vérité ; jumeau TS `src/utils/projections.ts` ; 3ᵉ clone dans `src-tauri/src/dashboard.rs`) :

- **Court terme** : progression vers le `target` annuel de chaque compte.
- **Long terme** ("Objectif long terme") : progression vers l'`UltimateTarget` (montant + date optionnelle), avec checkpoints année par année.

Le modèle actuel est une **extrapolation linéaire** : `monthly_growth` = moyenne glissante sur **3 mois complets** des versements (+ plus-values, forcées à 0 pour les comptes titres), puis `mois_restants = restant / monthly_growth`, empilé année après année sans capitalisation.

Deux limites motivent ce chantier :

1. **Bruit de saisonnalité.** La prime annuelle (reçue en mai) tombe dans la fenêtre de 3 mois et **sur-pondère** le rythme (~×4), rendant l'estimation « survitaminée » / trop optimiste.
2. **Aucune notion de rendement.** Le modèle ne sait pas superposer une hypothèse d'intérêts composés — utile pour un objectif patrimonial long terme, mais qui doit rester **optionnel** et ne pas polluer la projection factuelle par défaut.

## Objectifs

- Rendre le **rythme par défaut** robuste aux mois exceptionnels, sans nouvelle UI de saisie et sans toucher aux soldes / à l'historique.
- Ajouter une **surcouche optionnelle** d'intérêts composés sur la projection long terme (toggle off par défaut + slider de taux).
- Au passage : **dé-dupliquer** le calcul de rythme (aujourd'hui en 3 exemplaires) en faisant du backend la seule source.

## Non-objectifs (YAGNI)

- Rendement **par classe d'actif** — un seul taux global assumé par l'utilisateur.
- Intérêts composés sur la projection **court terme** (négligeable sur < 12 mois, ajouterait du bruit visuel).
- Toucher à la **deadline hardcodée `2026-12-31`** (`storage.rs:305` et ~5 autres endroits) — hors périmètre.
- Inflation / euros réels, scénarios optimiste/médian/pessimiste multiples.
- **Sélecteur manuel complet** pour exclure un mois que l'auto-détection n'a *pas* flaggé (voir « Question ouverte »).

---

## Comportement

### 1. Rythme dé-bruité (par défaut, factuel)

- **Fenêtre élargie** : 3 → **12 derniers mois complets** (le mois courant, partiel, reste exclu comme aujourd'hui).
- **Détection robuste d'outliers** sur les contributions mensuelles de la fenêtre, **par compte** :
  - Calcul de la **médiane** et du **MAD** (median absolute deviation).
  - Un mois est « exceptionnel » si sa contribution dépasse `médiane + K · 1.4826 · MAD` (score robuste ; `K = 3.5` par défaut).
  - **Pics uniquement** : on n'exclut *que* les mois anormalement hauts. Un mois anormalement bas ne doit pas gonfler artificiellement le rythme.
- Le `monthly_growth` = moyenne des contributions des mois **retenus** (non exclus) de la fenêtre.
- **Chip réversible** dans la carte de projection :
  `↳ hors 1 mois exceptionnel · mai +3 200 € [rétablir]`
  Le tap `[rétablir]` ré-inclut le mois (override utilisateur) ; le choix est **mémorisé** et gagne sur l'auto-détection.

### 2. Intérêts composés (surcouche optionnelle, long terme uniquement)

- **Toggle** discret dans la carte « Objectif long terme », **off par défaut**.
- Activé → un **slider** apparaît : **0 → 8 %/an, pas de 0,5 %, défaut 3 %**.
- **Un seul taux global** que l'utilisateur choisit (rendement moyen anticipé de ses placements financiers).
- **Capitalisation composée sur le SEUL capital financier** (livrets/PEA/CTO/PER/PEE/AV = `netWorth.total_savings`) : chaque mois ce capital gagne le taux mensuel `rm = (1+r)^(1/12) − 1`, *puis* on ajoute le versement mensuel dé-bruité. L'**équity immobilière** (`total_equity`) est projetée séparément et croît **uniquement** via la réduction du CRD (aucun taux, aucune appréciation modélisée) — l'immo ne « rend » pas au taux financier. Projeté total = flux financier + flux immo. (Correctif post-Task 8, voir Task 9 du plan.)
- Recalcule les checkpoints année→montant, la date d'atteinte de l'objectif, et le « au rythme actuel ».
- Toggle + taux **mémorisés**.

---

## Architecture

### Backend `projection.rs` = seule source du rythme dé-bruité

- `compute_projection` (`projection.rs:43`) calcule le `monthly_growth` avec la nouvelle logique (fenêtre 12 mois + exclusion outliers + application des overrides utilisateur).
- **Nouvelle métadonnée exposée** dans `AccountProjection` (`projection.rs:8`) et agrégée dans `Projection` (`:19`) : pour la fenêtre de rythme, la liste des mois `PaceMonth { month: String, contribution: f64, excluded: bool, auto: bool }` où :
  - `excluded` = état effectif (auto-détection combinée à l'override),
  - `auto` = ce que l'auto-détection *seule* aurait décidé (permet à l'UI de distinguer « exclu par l'algo » vs « ré-inclus par toi »).
- **Consommateurs alignés** : `dashboard.rs` (dashboard HTML serveur) et le front **consomment** cette métadonnée au lieu de recalculer. On supprime les réimplémentations divergentes :
  - `dashboard.rs` : `compute_yearly_checkpoints` (`:1136`), `compute_monthly_crd_delta` (`:1115`) et le bloc rythme (`:604+`) s'appuient sur le résultat de `projection.rs`.
  - TS `computeUltimateMonthlyGrowth` (`src/utils/projections.ts:50`) part du `monthly_growth` dé-bruité fourni par le backend (via `Projection`), au lieu de re-moyenner les snapshots bruts.

### Frontend = rendu + surcouche intérêts

- **Chip `[rétablir]`** : rendu depuis la métadonnée `PaceMonth`. Le tap appelle une nouvelle commande (persiste l'override) puis refetch les données. Cartes concernées : `TotalCard.tsx` (rythme total) et `UltimateTargetCard.tsx` (long terme).
- **Slider d'intérêts** : recalcul **côté client** pour rester fluide au drag (pas d'aller-retour serveur par pixel). Il part du `monthly_growth` dé-bruité (backend) + du net worth courant, et applique la capitalisation composée. Nouvelle fonction dans `src/utils/projections.ts`, ex. `computeYearlyCheckpoints(currentNetWorth, monthlyAvg, target, { annualRate })` étendue avec un paramètre de taux optionnel (taux 0 ⇒ comportement linéaire actuel, rétro-compatible).
- Toggle + slider vivent uniquement dans `UltimateTargetCard.tsx` / `YearlyCheckpoints.tsx`.

### Données (persistance dans `AppData`, `src-tauri/src/storage.rs`)

- `pace_overrides` — uniquement les **déviations** de l'utilisateur vs l'auto-détection, indexées par `(account_id, month)` (ex. `Vec<PaceOverride { account_id: String, month: String, included: bool }>`). L'auto reste déterministe ; l'override gagne. Absence d'override ⇒ décision auto.
- `projection_interest_enabled: bool` — défaut `false`.
- `projection_interest_rate: f64` — défaut `0.03`, appliqué seulement si `enabled`.

Nouvelles commandes Tauri (miroir HTTP côté `web_server.rs`) :
- `set_pace_override(account_id, month, included)` / suppression d'override quand l'utilisateur revient à l'état auto.
- `set_projection_interest(enabled, rate)`.

## Flux de données

1. Backend agrège les snapshots mensuels → `compute_projection` calcule le rythme dé-bruité + la métadonnée `PaceMonth`, en appliquant `pace_overrides`.
2. `Projection` (avec métadonnée) remonte via `get_all_data` / endpoints HTTP.
3. Front rend le rythme + le chip. `[rétablir]` → `set_pace_override` → refetch.
4. Sur la carte long terme, si `projection_interest_enabled`, le front recalcule la courbe composée avec `projection_interest_rate` (slider live) ; sinon courbe linéaire.

## Cas limites & gestion d'erreurs

- **< 4 mois complets d'historique** : échantillon insuffisant pour définir un « normal » → fallback sur la moyenne simple des mois disponibles, **pas** de détection d'outlier, **pas** de chip. (Seuil `MIN_PACE_SAMPLE = 4`.)
- **Tous les mois de la fenêtre exclus** (improbable, pics partout) : garde-fou — si l'exclusion vide la fenêtre, on n'exclut rien (retour à la moyenne complète) pour éviter une division par zéro / rythme nul.
- **MAD = 0** (contributions identiques) : aucun outlier détecté (score infini évité), rythme = moyenne.
- **Taux d'intérêt à 0 %** : la formule composée dégénère exactement vers le linéaire actuel (rétro-compatibilité de test).
- **`monthly_growth` ≤ 0** après dé-bruitage : comportement inchangé (pas d'estimation de date, comme aujourd'hui `projection.rs:94`).
- **Caps existants** (`>120 mois → None` pour le compte ; checkpoints `currentYear + 20`) : conservés. La surcouche intérêts avance les dates, donc ces caps mordent rarement.

## Tests

**Rust (`projection.rs`)**
- Fixture 12 mois avec un mois « prime » (ex. mai = 5× les autres) → le mois est `excluded=true, auto=true` ; `monthly_growth` retombe au niveau des mois normaux.
- Override `included=true` sur ce mois → il rentre dans le calcul, rythme remonte ; `excluded=false, auto=true`.
- Fallback < 4 mois → pas d'exclusion, moyenne simple, métadonnée sans flag.
- MAD = 0 → aucun outlier.
- Garde-fou « tous exclus » → moyenne complète.

**Front (`projections.ts` + composants)**
- `computeYearlyCheckpoints` avec `annualRate = 0` ⇒ identique au linéaire actuel (non-régression).
- Avec `annualRate = 0.04` ⇒ courbe strictement au-dessus du linéaire, date d'objectif avancée.
- Toggle off ⇒ projection inchangée ; on ⇒ recalcul ; persistance toggle/taux (relance).
- Chip `[rétablir]` ⇒ appelle `set_pace_override` et re-render.

## Décision de périmètre : pas de sélecteur manuel en v1

Approche 1 ne propose que le `[rétablir]` (annuler une exclusion **auto**) ; il n'y a pas de moyen d'exclure manuellement un mois que l'algo n'a *pas* flaggé. La prime de mai étant un outlier net, elle sera attrapée par la détection — le picker complet (« Approche 2 ») reste donc **hors v1** (décision validée au design).

Extension possible plus tard si un cas réel échappe à l'auto-détection : ajouter, derrière une disclosure « ajuster », une liste des mois de la fenêtre avec cases à cocher, réutilisant la métadonnée `PaceMonth` déjà exposée et le même mécanisme `pace_overrides` (donc coût marginal faible, pas de refonte).
