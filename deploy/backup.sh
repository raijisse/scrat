#!/usr/bin/env bash
# Backup offsite du data dir → Scaleway Object Storage (remote rclone `scw`,
# configuré une fois à la main — voir README). Rétention 30 jours.
#
# Mode json (pas de scrat.db) : le dossier est envoyé tel quel (chaque fichier
# est écrit de façon atomique), comme avant.
# Mode sqlite (scrat.db présent) : une base en marche ne se copie pas fichier
# par fichier. `scrat-server --backup-db` en fait d'abord une copie cohérente
# (VACUUM INTO, contrôlée) dans _backups/offsite/scrat.db, puis rclone envoie
# le dossier SANS scrat.db, scrat.db-wal ni scrat.db-shm.
set -euo pipefail

SRC="${SCRAT_HOST_DATA_DIR:-/var/lib/scrat}"     # /data dans le conteneur
COMPOSE_DIR="${SCRAT_COMPOSE_DIR:-/opt/scrat}"
BUCKET="${SCRAT_BUCKET:-scrat-backup}"
STAMP="$(date +%F)"
REMOTE="scw:${BUCKET}/scrat/${STAMP}"

DB_EXCLUDES=()
if [ -f "$SRC/scrat.db" ]; then
  mkdir -p "$SRC/_backups/offsite"
  rm -f "$SRC/_backups/offsite/scrat.db"     # --backup-db n'écrase jamais
  # Le binaire du serveur : dans le conteneur s'il tourne, sinon un conteneur
  # éphémère sur la même image et le même volume.
  if [ -n "$(cd "$COMPOSE_DIR" && docker compose ps --status running -q scrat 2>/dev/null)" ]; then
    (cd "$COMPOSE_DIR" && docker compose exec -T scrat /app/scrat-server --backup-db /data/_backups/offsite/scrat.db)
  else
    (cd "$COMPOSE_DIR" && docker compose run --rm -T --no-deps scrat --backup-db /data/_backups/offsite/scrat.db)
  fi
  DB_EXCLUDES=(--exclude '/scrat.db' --exclude '/scrat.db-wal' --exclude '/scrat.db-shm' --exclude '/scrat.db.tmp*')
fi

rclone sync "$SRC" "$REMOTE" --exclude 'cache/**' ${DB_EXCLUDES[@]+"${DB_EXCLUDES[@]}"}

# Purge des sauvegardes de plus de 30 jours
rclone delete "scw:${BUCKET}/scrat" --min-age 30d
rclone rmdirs "scw:${BUCKET}/scrat" --leave-root
echo "backup ${STAMP} OK"
