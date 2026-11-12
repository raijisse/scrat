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

## Stockage SQLite (`SCRAT_STORAGE=sqlite`)

Par défaut (`SCRAT_STORAGE` absent ou `json`), tout est en JSON comme ci-dessus. Avec
`SCRAT_STORAGE=sqlite` (binaire compilé avec la feature `sqlite`, celle de l'image), le même contenu vit
dans une base relationnelle `scrat.db` du même dossier :

```
data/
├── scrat.db             # code d'accès, profils, foyers, liens de partage, données — SECRET (droits 600)
├── scrat.db-wal, -shm   # journal WAL de la base en marche : jamais copiés, déplacés ni effacés à part
├── config.json, profiles.json, … <profil>/data.json   # JSON d'avant la bascule, FIGÉS (plus écrits)
├── cache/  _trash/
└── _backups/
    ├── daily/scrat-AAAA-MM-JJ.db           # copie avant la 1re écriture du jour, 7 gardées
    ├── offsite/scrat.db                    # copie de backup.sh, envoyée hors site
    └── <date>-avant-restauration/          # scrat.db + export.json
```

**`scrat.db` ne se manipule jamais sans `scrat.db-wal` et `scrat.db-shm`** : le journal contient les
dernières écritures tant que le serveur tourne. Arrêté proprement (SIGTERM, `docker compose stop`), le
serveur replie le journal dans la base et efface ces deux fichiers. Copier : `--backup-db` ; remettre
une copie en service : `--restore-db` ; un `-wal`/`-shm` trouvé sans `scrat.db` est mis de côté dans
`_backups/<date>-wal-orphelin/` (sinon SQLite rejouerait ses pages dans la base suivante).

- **Bascule** : `scrat-server --migrate-storage`, serveur arrêté (jamais au démarrage). Les JSON sont
  lus **en lecture seule** (migrations en mémoire, aucun `.bak`), audités, importés dans `scrat.db.tmp`
  en une transaction, relus et comparés agrégat par agrégat (le moindre écart = échec), puis la base est
  renommée en `scrat.db`. Les JSON ne sont jamais modifiés.
- **Démarrage en sqlite sans `scrat.db`** : base vide seulement dans un dossier neuf. Avec des JSON, ou
  des traces d'une base (copies quotidiennes, copie hors site), le serveur refuse et renvoie vers
  `--migrate-storage` (première bascule) ou `--restore-db` (base perdue) : jamais de réimport silencieux
  de JSON figés, donc périmés.
- **Base et JSON synchronisés** : la base garde l'empreinte sha256 des JSON et son compteur
  d'écritures au moment de leur dernière synchronisation (import, ou `--dump-json` dans le dossier de
  données). Si un côté a changé, les contenus sont comparés ; identiques, le point est mis à jour. Sinon :
  en **json**, le serveur refuse une base qui a des écritures absentes des JSON (`--dump-json`, ou
  `SCRAT_JSON_IGNORE_DB=1` pour passer outre) ; en **sqlite**, il refuse des JSON modifiés depuis
  (`--migrate-storage --reimport` s'ils ont tout, ou divergence à trancher : `--verify-storage
  --against-db`, puis `--dump-json` ou `--reimport --force`).
- **Orphelins** : une saisie, une ligne ou un relevé qui vise un compte ou un bien absent, un lien de
  partage d'un profil disparu, un identifiant en double font refuser l'import, avec leur liste
  (profil, type, id, date, montant). `scrat-server --purge-orphans` les montre ; `--apply` les retire des
  JSON après les avoir copiés dans `_backups/<date>-avant-purge-orphelins/` (serveur arrêté). Jamais
  automatique.
- **Vérifier** : `scrat-server --verify-storage` compare les JSON à un import à blanc (rien n'est écrit) ;
  `--against-db` les compare à `scrat.db` ; configuration, profils, foyers, partages et données de
  chaque profil à l'identique, puis le tableau de bord de chaque profil calculé des deux côtés sur les
  mêmes cours ; `integrity_check`. 0 écart = code 0.
- **Copie à chaud** : `scrat-server --backup-db <fichier>` (VACUUM INTO, contrôlée, droits 600), base
  en marche. Ne jamais copier `scrat.db` avec `cp` ou `rsync` pendant que le serveur tourne.
- **Remettre une copie en service** : `scrat-server --restore-db <copie>`, serveur arrêté : contrôle de
  la copie (intégrité, clés étrangères, version), trio `scrat.db`/`-wal`/`-shm` d'avant mis de côté dans
  `_backups/<date>-avant-restore-db/`, copie, fsync, droits 600.
- **Retour en JSON sans perte** : `scrat-server --dump-json <dossier>` réécrit toute la base en dossier
  JSON complet (code d'accès et liens de partage compris), relu et comparé avant de rendre la main. Avec
  le dossier de données lui-même (serveur arrêté), les JSON figés partent dans
  `_backups/<date>-json-figes/` et le dump prend leur place : le mode json redémarre sans perte.
- **Code d'accès** : il est dans la base ; `scrat-server --print-login-url` réaffiche le lien de
  première connexion.
- **Suppression d'un profil** : ses données sont écrites dans `_trash/<date>-<id>/data.json` (avec
  `profile.json`), puis effacées de la base dans la même transaction.
- **Restauration** : l'état d'avant est copié dans `_backups/<date>-avant-restauration/` (`scrat.db` et
  `export.json`, restaurable depuis l'interface), puis remplacé en une transaction. Comme en json : un
  fichier avec des identifiants en double est refusé (avec leur liste) ; les orphelins (saisie, ligne,
  relevé ou prêt d'un compte ou d'un bien absent, correction ou assurance d'un tel prêt, lien de partage
  d'un profil retiré) sont écartés et listés dans le résultat.

Procédure de bascule sur la VM et retour arrière : [runbook-bascule-sqlite.md](runbook-bascule-sqlite.md).

## Version du format

`data.json` (et, en SQLite, `profile_settings.schema_version`) porte un `schema_version` (actuellement
**4** : versements programmés `plans` et leurs échéances confirmées ou passées `plan_occurrences` ;
3 = prêts `loans`, `loan_adjustments`, `loan_insurance_periods`, et `crd` d'un relevé facultatif ;
2 = journal des opérations `operations`, `operation_id` des saisies et relevés). Un fichier sans ce
champ (écrit avant son introduction) est lu comme la version 0, compatible ; un fichier au format 1 à 3
est lu au format 4 (journal vide, aucun prêt, aucun plan, chaque relevé avec son CRD) : chacun reçoit le
numéro à sa prochaine écriture, sans autre changement.

Prêts : un bien qui a des prêts prend le CRD de leurs échéanciers partout (patrimoine, courbe, relevés
renvoyés par `/api/all` avec `crd_source` = `pret`) ; les CRD saisis avant restent dans les relevés et
l'export, et reviennent si l'on supprime les prêts. Un relevé saisi pendant un prêt n'a pas de CRD.
En SQLite, une base plus ancienne est mise à niveau en place à son ouverture (copie
`_backups/<date>-avant-schema-vN/scrat.db` d'abord, puis une transaction) ; le serveur en mode json et
`--verify-storage` la lisent sur une copie temporaire, sans la mettre à niveau. Un fichier d'une version **plus récente** que le serveur est **refusé**
(message « mets Scrat à jour ») : un serveur plus ancien ne doit pas réécrire, donc tronquer, des
données qu'il ne comprend pas. `GET /healthz` indique la version de l'application et du format.

Pour faire évoluer le format : incrémenter `SCHEMA_VERSION` (`src-tauri/src/storage/model.rs`) et ajouter
l'étape correspondante dans `migrate_schema`.

## Export (Réglages › Données › Exporter, `GET /api/export`)

Un seul fichier JSON :

```json
{
  "format": "scrat-export",
  "schema_version": 3,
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
   households.json, dossiers des profils ; en SQLite : `scrat.db` et `export.json`).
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
citent le profil ne sont pas modifiés. En SQLite, `_trash/<date>-<id>/data.json` est un `data.json`
ordinaire : le plus simple pour le récupérer est d'exporter, d'ajouter le profil et ses données au
fichier d'export, puis de restaurer.
