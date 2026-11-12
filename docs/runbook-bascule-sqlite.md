# Runbook — bascule du stockage JSON → SQLite (VM) et retour arrière

Plan : `docs/superpowers/plans/2026-11-12-sqlite-operations-pret.md` (§3, §7). Étape **B5** :
ne se joue **qu'avec l'accord explicite de Régis**.

Ce qui ne bouge pas : l'API, le front, les calculs. Ce qui change : en mode `sqlite`, le serveur lit et
écrit `/var/lib/scrat/scrat.db` ; les fichiers JSON restent sur le disque, **figés** (plus jamais écrits),
comme filet. Le mode `json` reste le défaut tant que `SCRAT_STORAGE` n'est pas réglé.

Répétition complète en local, sur une copie de la prod, dans le même conteneur linux/amd64 :
`deploy/sqlite-rehearsal.sh` (voir §8).

## 0. Repères

| | |
|---|---|
| Machine | `ssh root@scrat` (Tailscale SSH) |
| Compose | `/opt/scrat/docker-compose.yml` (+ `/opt/scrat/.env`, lu automatiquement par `docker compose`) |
| Données | `/var/lib/scrat` sur la VM = `/data` dans le conteneur |
| Lancer une commande d'exploitation | `cd /opt/scrat && docker compose run --rm --no-deps scrat <commande>` (même image, même volume, mêmes variables) |
| Serveur en marche | `docker compose exec -T scrat /app/scrat-server <commande>` |
| État | `curl -s http://127.0.0.1:3001/healthz` → `"storage":"json"` ou `"sqlite"` |

Commandes (`scrat-server --help`) : `--verify-storage [--against-db] [--offline]`,
`--migrate-storage [--reimport] [--force]`, `--dump-json <dossier>`, `--backup-db <fichier>`,
`--restore-db <copie>`, `--print-login-url`, `--purge-orphans [--apply]`. Code de sortie 0 = fait /
0 écart.

Règles qui valent pour tout ce qui suit :

- Le serveur **n'importe jamais au démarrage** : seul `--migrate-storage` (serveur arrêté) crée la base
  à partir des JSON. Sans `scrat.db`, le serveur sqlite refuse de démarrer à côté de JSON ou de copies
  d'une base précédente (une base vide n'est créée que dans un dossier neuf).
- **`scrat.db` ne se manipule jamais sans `scrat.db-wal` et `scrat.db-shm`** (pas de `cp`, `mv` ni `rm`
  de l'un sans les autres) : copier avec `--backup-db`, remettre en service avec `--restore-db`.
  `docker compose stop scrat` arrête le serveur proprement (SIGTERM, quelques secondes au plus) : il
  replie le journal dans la base et efface `-wal` et `-shm`.
- La base retient le moment où elle et les JSON étaient identiques (import, ou `--dump-json` dans le
  dossier de données) et compte ses écritures. Chaque mode refuse de démarrer sur des données
  périmées : **json** si la base a des écritures absentes des JSON (dérogation explicite :
  `SCRAT_JSON_IGNORE_DB=1` dans `.env`) ; **sqlite** si les JSON ont changé depuis. Le message dit
  quoi faire ; il ne propose jamais d'écarter des écritures sans `--force`.

Faire la bascule **marché fermé** (soir, week-end) : les contrôles d'avant/après à l'API (§4) comparent
alors des tableaux de bord calculés sur les mêmes cours.

## 1. Filet (avant tout)

```bash
ssh root@scrat
STAMP=$(date +%F-%H%M)
tar -czf /root/scrat-avant-sqlite-$STAMP.tgz -C /var/lib scrat
ls -lh /root/scrat-avant-sqlite-$STAMP.tgz
exit
scp root@scrat:/root/scrat-avant-sqlite-*.tgz ~/Documents/perso/scrat-sauvegardes/
```

Puis **Réglages › Données › Exporter** dans l'app (fichier `scrat-sauvegarde-AAAA-MM-JJ.json`).

## 2. Déployer B en mode json

Depuis le Mac, sur le commit validé :

```bash
scp deploy/docker-compose.yml deploy/backup.sh deploy/api-snapshot.py root@scrat:/opt/scrat/
SCRAT_VM=root@scrat ./deploy/deploy.sh
```

`/opt/scrat/.env` ne contient pas `SCRAT_STORAGE` (ou `SCRAT_STORAGE=json`) : rien ne change.

```bash
ssh root@scrat
cd /opt/scrat
curl -s http://127.0.0.1:3001/healthz                  # "storage":"json"
docker compose logs --tail 20 scrat | grep Stockage    # Stockage : json (/data)
```

Ouvrir les 3 profils dans l'app : montants habituels. Instantané de l'API (pour le §4) :

```bash
export SCRAT_TOKEN=$(docker compose run --rm --no-deps scrat --print-login-url | sed 's/.*token=//' | tr -d '\r')
python3 /opt/scrat/api-snapshot.py snapshot /root/api-json.json
```

## 3. Répétition à blanc sur la VM (serveur en marche)

```bash
docker compose run --rm --no-deps scrat --verify-storage
```

Attendu : `Résultat : 0 écart` (code 0). La commande importe les JSON dans une base jetable (dans `/tmp`
du conteneur, rien n'est écrit dans `/data`) et compare configuration, profils, foyers, liens de partage,
données de chaque profil (égalité exacte), puis les tableaux de bord (mêmes cours, mêmes clôtures).
La seule tolérance (1e-12 en relatif, listée) porte sur `allocation.total` et ses `pct` : des sommes sur
un HashMap dont le dernier chiffre varie d'un calcul à l'autre, même sans changer de stockage.

**S'il y a des orphelins** (saisie, ligne ou relevé qui vise un compte ou un bien absent ; lien de
partage d'un profil disparu) ou des doublons, la commande les liste (profil, type, id, date, montant) :
**s'arrêter**, décider avec Régis. Pour retirer les orphelins (les JSON sont d'abord copiés dans
`_backups/<date>-avant-purge-orphelins/` avec la liste `orphelins.json`) :

```bash
docker compose run --rm --no-deps scrat --purge-orphans          # aperçu, n'écrit rien
docker compose stop scrat
docker compose run --rm --no-deps scrat --purge-orphans --apply
docker compose up -d
```

puis reprendre au §3. Les doublons se corrigent à la main (aucune purge automatique).

## 4. Bascule

```bash
cd /opt/scrat
docker compose stop scrat
docker compose run --rm --no-deps scrat --migrate-storage
docker compose run --rm --no-deps scrat --verify-storage --against-db
```

`--migrate-storage` lit les JSON **en lecture seule**, importe tout dans `scrat.db.tmp` en une
transaction, relit et compare agrégat par agrégat, contrôle l'intégrité, enregistre l'empreinte sha256
des JSON (le point de synchronisation), puis renomme en `scrat.db` (droits 600). Les JSON ne sont
jamais modifiés. Relancée, la commande ne fait rien (« rien à faire »). Attendu ensuite :
`Résultat : 0 écart`. Un `scrat.db-wal`/`-shm` qui traînerait sans base est d'abord mis de côté
(`_backups/<date>-wal-orphelin/`, signalé).

```bash
grep -q '^SCRAT_STORAGE=' .env && sed -i 's/^SCRAT_STORAGE=.*/SCRAT_STORAGE=sqlite/' .env || echo 'SCRAT_STORAGE=sqlite' >> .env
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                  # "storage":"sqlite"
docker compose logs --tail 20 scrat | grep Stockage    # Stockage : sqlite (/data/scrat.db)
ls -l /var/lib/scrat/scrat.db*                         # -rw------- (sinon : chmod 600 /var/lib/scrat/scrat.db*)
ls /var/lib/scrat/_backups/daily/                      # scrat-AAAA-MM-JJ.db
```

Contrôles :

```bash
python3 /opt/scrat/api-snapshot.py snapshot /root/api-sqlite.json
python3 /opt/scrat/api-snapshot.py compare /root/api-json.json /root/api-sqlite.json   # Résultat : identiques
```

Puis les 3 profils dans l'app, et une saisie de test supprimée aussitôt (l'état revient à l'identique).
Le lien de première connexion n'est plus dans `config.json` mais dans la base :
`docker compose run --rm --no-deps scrat --print-login-url`.

En cas de doute à ce stade : retour arrière §7a (aucune écriture n'est perdue tant qu'on n'a rien saisi).

## 5. Sauvegardes et restauration en mode sqlite

- **Copies quotidiennes** : le serveur copie la base avant la première écriture du jour (et au
  démarrage) dans `_backups/daily/scrat-AAAA-MM-JJ.db` ; les 7 plus récentes restent.
- **Hors site** : `/opt/scrat/backup.sh` (nouvelle version, copiée au §2). Avec `scrat.db` présent, il
  fait `scrat-server --backup-db /data/_backups/offsite/scrat.db` (VACUUM INTO, copie cohérente
  contrôlée, base en marche) puis `rclone sync` du dossier **sans** `scrat.db`, `scrat.db-wal`,
  `scrat.db-shm`. À lancer une fois à la main, puis vérifier dans le bucket la présence de
  `_backups/offsite/scrat.db`. (Sans `scrat.db`, il se comporte comme avant.)
- **Hors VM, sur un Mac** : `deploy/pull-backup.sh` rapatrie chaque jour une copie contrôlée
  (`--backup-db` en sqlite, archive du dossier en json) dans `~/scrat-sauvegardes/quotidien/` (30 gardées ;
  pas sous `~/Documents`, que macOS interdit aux tâches launchd). Installé comme agent launchd
  `com.scrat.backup-pull` (21 h, rattrapé au réveil), journal `~/Library/Logs/scrat-backup.log`,
  notification macOS en cas d'échec.
- **À la demande** : `docker compose exec -T scrat /app/scrat-server --backup-db /data/_backups/copie-$(date +%F).db`.
- Snapshot du volume Scaleway : inchangé (SQLite en WAL résiste à un arrêt brutal ; la copie quotidienne
  est de toute façon dans le snapshot).
- **Ne jamais copier, déplacer ni effacer `scrat.db` sans `scrat.db-wal` et `scrat.db-shm`** (pas de
  `cp`/`mv`/`rm`/`rsync` à la main) : passer par `--backup-db` et `--restore-db`.

### Remettre une copie quotidienne en service

```bash
cd /opt/scrat
ls -l /var/lib/scrat/_backups/daily/                   # choisir le jour
docker compose stop scrat
docker compose run --rm --no-deps scrat --backup-db /data/_backups/avant-restore-$(date +%F-%H%M).db   # si la base existe encore
docker compose run --rm --no-deps scrat --restore-db /data/_backups/daily/scrat-AAAA-MM-JJ.db
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                  # "storage":"sqlite"
```

`--restore-db` contrôle la copie (intégrité, clés étrangères, version), met le trio `scrat.db`,
`scrat.db-wal`, `scrat.db-shm` d'avant dans `_backups/<date>-avant-restore-db/`, puis copie, fsync et
droits 600. Il refuse si le serveur tourne encore. Tout ce qui a été saisi après la copie est perdu
(il reste dans `_backups/<date>-avant-restore-db/scrat.db`). Code 1 et message si le serveur sqlite
refusera cette copie (JSON modifiés depuis la copie : voir §7).

### Restaurer depuis le stockage hors site (VM perdue ou dossier abîmé)

Sur une VM refaite (§2 du déploiement), serveur arrêté :

```bash
cd /opt/scrat
docker compose stop scrat
rclone copy scw:scrat-backup/scrat/<AAAA-MM-JJ> /var/lib/scrat     # JSON figés, _backups/, sans scrat.db
docker compose run --rm --no-deps scrat --restore-db /data/_backups/offsite/scrat.db
grep -q '^SCRAT_STORAGE=sqlite' .env || echo 'SCRAT_STORAGE=sqlite' >> .env
docker compose up -d
```

Le bucket ne contient pas `scrat.db` (base en marche exclue) mais `_backups/offsite/scrat.db` :
`--restore-db` la remet à la racine (`/data/scrat.db`) avant le démarrage. **Ne pas** démarrer en sqlite
avant : sans `scrat.db`, le serveur refuse (il ne réimporte jamais les JSON figés, périmés depuis la
bascule) et renvoie vers `--restore-db`.

## 6. Observation (2 semaines)

Chaque jour ou presque :

```bash
curl -s http://127.0.0.1:3001/healthz
docker compose logs --since 24h scrat | grep -iE "erreur|error|copie quotidienne|refus" || true
ls -l /var/lib/scrat/_backups/daily/
```

Ne pas toucher aux JSON de `/var/lib/scrat` (figés). Repasser en json « pour voir » avec des écritures
est refusé au démarrage (la base a des écritures absentes des JSON) : §7b.

## 7. Retour arrière

### a. Sans écriture depuis la bascule

```bash
cd /opt/scrat
docker compose run --rm --no-deps scrat --verify-storage --against-db   # 0 écart = les JSON ont tout
sed -i 's/^SCRAT_STORAGE=.*/SCRAT_STORAGE=json/' .env
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                                    # "storage":"json"
docker compose logs --tail 20 scrat | grep -A1 Stockage                  # scrat.db présent, ignoré en mode json : …
```

Le serveur json vérifie que la base n'a aucune écriture absente des JSON (la saisie de test du §4,
supprimée aussitôt, ne gêne pas : les contenus sont comparés). Sinon il refuse : §7b. `scrat.db` reste à
côté, ignorée. Rebasculer plus tard : si les JSON n'ont pas bougé, `SCRAT_STORAGE=sqlite` suffit. S'ils
ont été écrits entre-temps, le serveur sqlite refuse (message avec les fichiers modifiés) : réimporter,
serveur arrêté, avec `docker compose run --rm --no-deps scrat --migrate-storage --reimport` (l'ancienne
base part dans `_backups/<date>-avant-reimport/` ; refusé sans `--force` si elle a des écritures
absentes des JSON), puis §4.

### b. Avec écritures depuis la bascule (sans perte)

La base est la seule à avoir les dernières saisies : `--dump-json` sur le dossier de données lui-même
la réécrit en JSON à la place des JSON figés (mis de côté dans `_backups/<date>-json-figes/`).

```bash
cd /opt/scrat
docker compose stop scrat
R=$(date +%F-%H%M)
docker compose run --rm --no-deps scrat --backup-db /data/_backups/$R-scrat.db
docker compose run --rm --no-deps scrat --dump-json /data
docker compose run --rm --no-deps scrat --verify-storage --against-db   # 0 écart, « JSON inchangés depuis »
sed -i 's/^SCRAT_STORAGE=.*/SCRAT_STORAGE=json/' .env
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                                    # "storage":"json"
```

`--dump-json /data` (serveur arrêté : refusé sinon) met les JSON figés dans
`_backups/<date>-json-figes/`, écrit un dossier JSON complet à leur place (code d'accès, profils,
foyers, liens de partage, données de chaque profil, profils « dossier seul » compris), le relit, le
compare à la base, puis enregistre dans la base que ces JSON sont les siens : le mode json démarre, et
un retour en sqlite plus tard aussi (tant que les JSON n'ont pas changé). En cas d'échec, les JSON figés
reviennent à leur place.

Démarrage json refusé alors qu'on veut **vraiment** servir les JSON figés (en perdant les saisies faites
en sqlite, qui restent dans `scrat.db`) : `SCRAT_JSON_IGNORE_DB=1` dans `.env`, à retirer ensuite.

### c. Revenir à l'image d'avant B

B ne change pas le format des JSON : après a. ou b., l'image précédente tourne sur ces JSON
(`cd /opt/scrat && SCRAT_TAG=<tag d'avant> docker compose up -d` ; elle ignore `SCRAT_STORAGE`). Dernier
recours, en perdant ce qui a été saisi depuis le §1 :

```bash
docker compose down
mv /var/lib/scrat /var/lib/scrat.abandonne-$(date +%F-%H%M)
tar -xzf /root/scrat-avant-sqlite-<STAMP>.tgz -C /var/lib
docker compose up -d
```

La tarball du §1 est **obligatoire** avant les étapes C et D (elles changeront le format).

### d. Après C (format 2, opérations)

C passe le format à 2 (journal des opérations). En json, chaque `data.json` est réécrit au format 2 à
sa première écriture ; en sqlite, la base est mise à niveau (DDL v2) à sa première ouverture, en une
transaction, après une copie `_backups/<date>-avant-schema-v2/scrat.db`. Une image d'avant C refuse
ensuite ces données (« format 2 ») : tarball du §1 d'abord.

Le serveur en mode json et `--verify-storage` ne mettent jamais à niveau une `scrat.db` voisine d'un
format plus ancien (ils la lisent sur une copie temporaire) : seul le mode sqlite (ou `--migrate-storage`,
`--dump-json`, `--restore-db`) la met à niveau, avec sa copie d'avant.

Revenir à l'image d'avant C, en sqlite, en perdant ce qui a été saisi depuis la mise à niveau :

```bash
docker compose stop scrat
mkdir -p /var/lib/scrat/_backups/base-v2 && mv /var/lib/scrat/scrat.db* /var/lib/scrat/_backups/base-v2/
SCRAT_TAG=<tag d'avant C> docker compose run --rm -T --no-deps scrat \
  --restore-db /data/_backups/<date>-avant-schema-v2/scrat.db
SCRAT_TAG=<tag d'avant C> docker compose up -d
```

(Sans le déplacement, l'ancienne image refuse `--restore-db` : elle ouvre d'abord la base en service, au
format 2.) En json : `tar -xzf` de la tarball, comme au c.

### e. Après D (format 3, prêts)

D passe le format à 3 (prêts, CRD d'un relevé facultatif). En json, chaque `data.json` est réécrit au
format 3 à sa première écriture (relevés et CRD saisis inchangés) ; en sqlite, la base est mise à niveau
(DDL v3) à sa première ouverture, en une transaction, après une copie
`_backups/<date>-avant-schema-v3/scrat.db` : tables `loans`, `loan_adjustments`, `loan_insurance_periods`,
et `property_updates` refaite avec un `crd` facultatif (lignes recopiées telles quelles). Une image d'avant
D refuse ensuite ces données (« format 3 ») : tarball du §1 d'abord.

Revenir à l'image d'avant D (celle de C), en sqlite, en perdant ce qui a été saisi depuis la mise à
niveau : comme au d, avec `base-v3` et la copie `<date>-avant-schema-v3`. En json : `tar -xzf` de la
tarball.

**C et D déployés ensemble** (image `step-up/d2` ou suivante, directement après B) : la base passe de la
v1 à la v3 en une seule mise à niveau, avec une seule copie, `_backups/<date>-avant-schema-v3/scrat.db`,
qui contient la base **v1** ; il n'y a ni copie `avant-schema-v2` ni image de C. Le retour arrière va
donc à l'image de B :

```bash
docker compose stop scrat
mkdir -p /var/lib/scrat/_backups/base-v3 && mv /var/lib/scrat/scrat.db* /var/lib/scrat/_backups/base-v3/
SCRAT_TAG=<tag de B> docker compose run --rm -T --no-deps scrat \
  --restore-db /data/_backups/<date>-avant-schema-v3/scrat.db
SCRAT_TAG=<tag de B> docker compose up -d
```

En json avec l'image de B : `tar -xzf` de la tarball (les `data.json` déjà réécrits au format 3 sont
refusés par B). Si la `scrat.db` voisine a été mise à niveau en v3 (l'image C+D a tourné en sqlite), B
refuse aussi de démarrer en json (« scrat.db illisible… format 3 ») : remettre la copie
`<date>-avant-schema-v3` comme ci-dessus (B la relit), ou démarrer avec `SCRAT_JSON_IGNORE_DB=1` dans
`.env` (sans contrôle de la base, à retirer ensuite). Tant que l'image C+D n'a tourné qu'en json, la base
est restée en v1 : rien à faire de ce côté.

### f. Après E1 (format 4, versements programmés)

E1 passe le format à 4 (`plans`, `plan_occurrences`). En json, chaque `data.json` est réécrit au format 4
à sa première écriture (le reste à l'identique) ; en sqlite, la base est mise à niveau (DDL v4 : tables
`plans` et `plan_occurrences`) à sa première ouverture, en une transaction, après une copie
`_backups/<date>-avant-schema-v4/scrat.db`. La prod étant en v1, la mise à niveau va de la v1 à la v4
d'un coup : la copie `avant-schema-v4` contient alors la base **v1**, relue par l'image de B. Une image
d'avant E1 refuse ensuite les données au format 4 : tarball du §1 d'abord.

Revenir à l'image d'avant E1, en sqlite, en perdant ce qui a été saisi depuis la mise à niveau : comme au
d, avec `base-v4`, la copie `<date>-avant-schema-v4` et le tag de l'image dont elle vient (B si la prod
était en v1). En json : `tar -xzf` de la tarball.

## 8. Répétition locale (Mac)

```bash
# binaire comme deploy/deploy.sh
( cd src-tauri && cargo zigbuild --no-default-features --features sqlite --bin scrat-server \
    --target x86_64-unknown-linux-gnu --release )
deploy/sqlite-rehearsal.sh --tarball <copie de la prod>.tgz --price-cache <price_history.json> \
    --binary src-tauri/target/x86_64-unknown-linux-gnu/release/scrat-server --workdir <dossier de travail>
```

Elle construit l'image avec `deploy/Dockerfile` (linux/amd64), lance le serveur avec
`deploy/docker-compose.yml` (plus une surcouche locale : la copie comme dossier de données, port publié
sur 127.0.0.1, réseau sortant coupé), et joue les §2 à §7b : `/healthz`, `--verify-storage`, refus du
démarrage sqlite sans `--migrate-storage`, `--migrate-storage`, `--verify-storage --against-db`,
`/api/all` des 3 profils identiques en json et en sqlite, `docker compose stop` en moins de 10 s sans
`-wal` ni `-shm`, une écriture puis sa suppression, retour en json sans écriture (§7a) puis de nouveau
sqlite, `--backup-db`, `backup.sh` avec un faux `rclone`, `--restore-db` d'une copie quotidienne, une
écriture gardée, refus du démarrage json, `--dump-json /data` puis json (§7b), `/api/all` identiques,
et JSON d'origine intacts octet pour octet.
