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

Commandes (`scrat-server --help`) : `--verify-storage [--against-db] [--offline]`, `--migrate-storage`,
`--dump-json <dossier>`, `--backup-db <fichier>`, `--print-login-url`, `--purge-orphans [--apply]`.
Code de sortie 0 = fait / 0 écart.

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
des JSON, puis renomme en `scrat.db` (droits 600). Les JSON ne sont jamais modifiés. Relancée, la
commande ne fait rien (« rien à faire »). Attendu ensuite : `Résultat : 0 écart`.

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

## 5. Sauvegardes en mode sqlite

- **Copies quotidiennes** : le serveur copie la base avant la première écriture du jour (et au
  démarrage) dans `_backups/daily/scrat-AAAA-MM-JJ.db` ; les 7 plus récentes restent.
- **Hors site** : `/opt/scrat/backup.sh` (nouvelle version, copiée au §2). Avec `scrat.db` présent, il
  fait `scrat-server --backup-db /data/_backups/offsite/scrat.db` (VACUUM INTO, copie cohérente
  contrôlée, base en marche) puis `rclone sync` du dossier **sans** `scrat.db`, `scrat.db-wal`,
  `scrat.db-shm`. À lancer une fois à la main, puis vérifier dans le bucket la présence de
  `_backups/offsite/scrat.db`. (Sans `scrat.db`, il se comporte comme avant.)
- **À la demande** : `docker compose exec -T scrat /app/scrat-server --backup-db /data/_backups/copie-$(date +%F).db`.
- Snapshot du volume Scaleway : inchangé (SQLite en WAL résiste à un arrêt brutal ; la copie quotidienne
  est de toute façon dans le snapshot).
- **Ne jamais copier `scrat.db` à chaud avec `cp`/`rsync`** : passer par `--backup-db`.

## 6. Observation (2 semaines)

Chaque jour ou presque :

```bash
curl -s http://127.0.0.1:3001/healthz
docker compose logs --since 24h scrat | grep -iE "erreur|error|copie quotidienne" || true
ls -l /var/lib/scrat/_backups/daily/
```

Ne pas toucher aux JSON de `/var/lib/scrat` (figés). Ne pas repasser en json « pour voir » avec des
écritures : la base serait alors périmée (§7).

## 7. Retour arrière

### a. Sans écriture depuis la bascule

```bash
cd /opt/scrat
docker compose run --rm --no-deps scrat --verify-storage --against-db   # 0 écart = les JSON sont à jour
sed -i 's/^SCRAT_STORAGE=.*/SCRAT_STORAGE=json/' .env
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                                    # "storage":"json"
```

`scrat.db` reste à côté, ignorée (le journal le signale). Rebasculer plus tard : si les JSON n'ont pas
bougé, `SCRAT_STORAGE=sqlite` suffit. S'ils ont été écrits entre-temps, le serveur refuse la base
périmée (message avec les fichiers modifiés) : réimporter avec
`docker compose run --rm --no-deps -e SCRAT_SQLITE_REIMPORT=1 scrat --migrate-storage` (l'ancienne base
part dans `_backups/<date>-avant-reimport/`), puis §4.

### b. Avec écritures depuis la bascule (sans perte)

La base est la seule à avoir les dernières saisies : on la réécrit en JSON, on met les JSON figés de côté
et on met le dump à leur place.

```bash
cd /opt/scrat
docker compose stop scrat
R=$(date +%F-%H%M)
docker compose run --rm --no-deps scrat --backup-db /data/_backups/$R-scrat.db
docker compose run --rm --no-deps scrat --dump-json /data/_backups/$R-dump-json
cd /var/lib/scrat
F=_backups/$R-json-figes
mkdir -p "$F"
for f in config.json profiles.json households.json shares.json; do [ -f "$f" ] && mv "$f" "$F/"; done
for p in */data.json; do mkdir -p "$F/$(dirname "$p")" && mv "$p" "$F/$p"; done
cp -a "_backups/$R-dump-json/." .
cd /opt/scrat
docker compose run --rm --no-deps scrat --verify-storage --against-db   # 0 écart : les JSON = la base
sed -i 's/^SCRAT_STORAGE=.*/SCRAT_STORAGE=json/' .env
docker compose up -d
curl -s http://127.0.0.1:3001/healthz                                    # "storage":"json"
```

`--dump-json` écrit un dossier JSON complet (code d'accès, profils, foyers, liens de partage, données de
chaque profil, profils « dossier seul » compris), le relit et le compare à la base avant de rendre la
main. Le `--verify-storage --against-db` signale « JSON modifiés depuis l'import » : normal, c'est le dump.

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
sur 127.0.0.1, réseau sortant coupé), et joue les §2 à §7b : `/healthz`, `--verify-storage`,
`--migrate-storage`, `--verify-storage --against-db`, `/api/all` des 3 profils identiques en json et en
sqlite, une écriture puis sa suppression, `--backup-db`, `backup.sh` avec un faux `rclone`,
`--dump-json` puis retour en json, `/api/all` identiques, et JSON d'origine intacts octet pour octet.
