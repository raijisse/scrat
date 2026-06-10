# Spike woob — agrégation bancaire locale (rail hors-DSP2)

**Date** : 2026-06-11
**Statut** : validé

## Objectif

Valider empiriquement que woob peut récupérer **liste de comptes + soldes**
pour les établissements réels du foyer, en local, sans backend. C'est le
spike du rail "hors-DSP2" de la piste agrégation Scrat (l'autre rail,
DSP2/Enable Banking, couvrira Revolut et sera spiké séparément).

Un module cassé est un **résultat valide** du spike, pas un échec : on
achète de l'information, pas une feature.

## Périmètre

**Modules testés** (vérifiés présents dans le repo woob, fraîcheur notée) :

| Module | Établissement | Détenteur | Dernier fix réel |
|---|---|---|---|
| `boursorama` | Boursorama | Régis | 2026-02 (actif) |
| `bp` | La Banque Postale | Régis | 2025-02 (risqué) |
| `spirica` | Linxea Spirit (assureur Spirica) | Régis | 2025-02 |
| `humanis` | Malakoff Humanis (ép. salariale) | Eva | 2025-02 |

**Trous documentés d'avance** :
- **Natixis Interépargne** (PEE Régis) : aucun module woob (la famille S2E
  — esalia/capeasi/bnppere — couvre d'autres teneurs de compte). À
  consigner au rapport comme limite du rail woob.
- **Revolut** : pas de module, mais banque DSP2 avec API officielle →
  rail Enable Banking, hors périmètre ici.

**Hors périmètre** : intégration Scrat, scheduling/refresh, historique des
transactions, positions des contrats, question produit/agrément AIS.

## Critère de succès

Au moins un établissement retourne sa liste de comptes avec soldes à jour
via woob. Le rapport qualifie chaque module : OK / KO (cassé) / bloqué 2FA.

## Workspace & environnement

- Workspace : `~/Documents/perso/woob-spike/` (hors repo Scrat)
- Install : `uv tool install --python 3.12 woob` — Python épinglé 3.12
  (woob 3.7 est antérieur à Python 3.14 ; on ne veut pas qu'une
  incompatibilité d'interpréteur pollue le verdict des modules)

## Sécurité des credentials (contrainte dure)

- Les mots de passe vont dans le **Keychain macOS**, saisis par Régis
  (`security add-generic-password -s woob-<module> -a <login> -w`).
  Claude ne voit jamais les mots de passe.
- `~/.config/woob/backends` (chmod 600) référence le Keychain par la
  syntaxe backticks de woob :
  `password = \`security find-generic-password -s woob-<module> -w\``
- Jamais de secret en clair sur disque ni dans le rapport.
- Les logs debug (`-d`) peuvent contenir des tokens de session → purgés
  après diagnostic, jamais commités.
- Les soldes réels ne figurent pas dans le rapport (plausibilité validée
  oralement par Régis).

## Phase 1 — validation CLI

Pour chaque module, dans l'ordre `boursorama` → `spirica` → `humanis` →
`bp` (du plus probable au plus risqué) :

1. Backend configuré dans `~/.config/woob/backends` (login + lecture
   Keychain)
2. `woob bank ls -b <module>` (relance avec `-d` en cas d'échec, pour
   qualifier : module cassé / 2FA non gérée / credentials)
3. Grille d'observation remplie :

| Module | Statut | Nb comptes | Soldes plausibles | 2FA déclenchée (type, fréquence) | Durée | Notes |
|---|---|---|---|---|---|---|

La 2FA interactive (validation app, SMS) est une **donnée d'observation**
— elle conditionne l'UX du futur sidecar (refresh impossible en tâche de
fond silencieuse si SCA à chaque session).

## Phase 2 — script JSON (si ≥ 1 module OK en phase 1)

Script PEP 723 `fetch_balances.py` (woob en **librairie**, pas en CLI),
limité aux backends validés en phase 1 :

```json
{
  "fetched_at": "2026-06-11T22:00:00",
  "backends": [
    {
      "name": "boursorama",
      "status": "ok",
      "accounts": [
        { "id": "…", "label": "Livret A", "balance": 0.0, "type": "savings" }
      ]
    },
    { "name": "bp", "status": "error", "error": "…" }
  ]
}
```

- Sortie stdout (ou `--out fichier.json`)
- Un backend en échec ne fait pas échouer les autres (statut par backend)
- Prouve l'extractibilité programmatique — c'est l'embryon d'interface du
  futur sidecar, pas le sidecar

## Gestion d'erreurs

- Échec d'un module → diagnostic qualifié au rapport, on passe au suivant
- 2FA bloquante en CLI → noter le mécanisme exact demandé, tenter le flow
  interactif de woob si proposé, sinon statut "bloqué 2FA"
- Pas de retry automatique agressif (ne pas déclencher d'anti-fraude
  bancaire) : max 2 tentatives par module par session

## Livrable

`~/Documents/perso/woob-spike/rapport.md` :
- Grille de résultats des 4 modules
- Friction 2FA constatée par établissement
- Trous de couverture (Natixis Interépargne, Revolut→DSP2)
- JSON d'exemple de la phase 2 (soldes masqués)
- **Reco GO/NO-GO** pour l'étape suivante (sidecar woob dans Scrat), avec
  les conditions (ex. "GO si on accepte un refresh manuel à cause de la
  SCA")

## Suite si GO (hors spike)

- Spike jumeau Enable Banking (rail DSP2, Revolut + comptes courants)
- Design du sidecar : invocation depuis Scrat (Tauri → process Python),
  mapping comptes woob ↔ comptes Scrat, fréquence de refresh
