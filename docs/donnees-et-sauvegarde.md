# Données, sauvegarde et restauration

## Le dossier de données

Tout l'état d'une instance tient dans un dossier (`SCRAT_DATA_DIR`, `./data` avec `compose.yaml`) :

```
data/
├── config.json          # code d'accès (web_token) et port — SECRET
├── profiles.json        # liste des profils : id (= nom de dossier), nom affiché, couleur
├── households.json      # foyers fiscaux (déclarants = ids de profils)
├── shares.json          # liens de partage en lecture seule — SECRETS
├── <profil>/data.json   # comptes, opérations, titres, biens, objectifs d'un profil
├── <profil>/data.json.bak   # copie de la veille (une par jour)
├── cache/               # historique des cours (recalculable)
├── _trash/              # profils supprimés : <date>-<id>/ (+ profile.json)
└── _backups/            # état copié avant chaque restauration : <date>-avant-restauration/
```

- Un **id de profil** est un nom de dossier : minuscules, chiffres, `-` et `_`, 64 caractères au plus.
  Il ne change jamais (renommer un profil change seulement son nom affiché).
- Une **installation neuve** ne contient que `config.json` : aucun profil ni compte n'est créé avant
  l'onboarding. Lire un profil sans données ne crée aucun fichier.
- Chaque fichier est écrit de façon atomique (fichier temporaire puis renommage).

## Version du format

`data.json` porte un `schema_version` (actuellement **1**). Un fichier sans ce champ (écrit avant son
introduction) est lu comme la version 0, compatible : il reçoit le numéro à sa prochaine écriture,
sans autre changement. Un fichier d'une version **plus récente** que le serveur est **refusé**
(message « mets Scrat à jour ») : un serveur plus ancien ne doit pas réécrire, donc tronquer, des
données qu'il ne comprend pas. `GET /healthz` indique la version de l'application et du format.

Pour faire évoluer le format : incrémenter `SCHEMA_VERSION` (`src-tauri/src/storage/model.rs`) et ajouter
l'étape correspondante dans `migrate_schema`.

## Export (Réglages › Données › Exporter, `GET /api/export`)

Un seul fichier JSON :

```json
{
  "format": "scrat-export",
  "schema_version": 1,
  "app_version": "0.2.0",
  "exported_at": "2026-11-11T21:00:00Z",
  "profiles": [ { "id": "camille", "name": "Camille", "color": "#7c3aed" } ],
  "data": { "camille": { "accounts": [], "entries": [], "…": "…" } },
  "households": { "households": [], "tombstones": [] }
}
```

**Exclus volontairement :**

| Fichier | Pourquoi |
|---------|----------|
| `config.json` | c'est le code d'accès du serveur : il ne doit ni fuiter dans un fichier qu'on range n'importe où, ni changer quand on restaure sur un autre serveur |
| `shares.json` | les liens de partage sont des secrets ; on les recrée après une migration |
| `cache/` | historique des cours, re-téléchargé à la demande |
| `_trash/`, `_backups/`, `*.bak` | copies de sécurité locales |

Réservé au code d'accès propriétaire (un lien de partage reçoit 403).

## Restauration (Réglages › Données › Restaurer, `POST /api/import`)

1. Le fichier est validé en entier avant toute écriture : format `scrat-export`, version, ids de
   profils valides et uniques, données rattachées à un profil existant du fichier, au moins un profil.
2. Un fichier d'une version plus récente que le serveur est refusé (409).
3. L'état actuel est copié tel quel dans `_backups/<date>-avant-restauration/` (profiles.json,
   households.json, dossiers des profils).
4. Les profils absents du fichier sont déplacés dans `_trash/` ; ceux du fichier sont écrits ; la liste
   des profils est écrite en dernier.
5. Le code d'accès et les liens de partage de l'instance ne changent pas.

Pour revenir en arrière : restaurer un export plus ancien, ou recopier le contenu du dossier
`_backups/…` dans `data/` (Scrat arrêté).

## Import d'opérations (CSV, `POST /api/entries/{profil}`)

Le front lit le fichier (`src/utils/csvImport.ts`), propose la correspondance des comptes et un aperçu,
puis envoie un lot. Le serveur l'écrit en une seule fois : un compte inconnu ou un montant invalide fait
refuser tout le lot ; les doublons (même compte, même date, même solde au centime) sont ignorés, qu'ils
soient déjà enregistrés ou répétés dans le fichier.

## Supprimer un profil

`DELETE /api/profiles/{id}` refuse de supprimer le dernier profil. Le dossier du profil est déplacé dans
`_trash/<date>-<id>/` avec un `profile.json` (nom, couleur). Pour le restaurer : Scrat arrêté, remettre
le dossier sous son id dans `data/` et rajouter l'entrée dans `profiles.json`. Les foyers fiscaux qui
citent le profil ne sont pas modifiés.
