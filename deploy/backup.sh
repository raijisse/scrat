#!/usr/bin/env bash
# Backup offsite du data dir → Scaleway Object Storage (remote rclone `scw`,
# configuré une fois à la main — voir README). Rétention 30 jours.
set -euo pipefail

SRC="/var/lib/scrat"
BUCKET="${SCRAT_BUCKET:-scrat-backup}"
STAMP="$(date +%F)"
REMOTE="scw:${BUCKET}/scrat/${STAMP}"

rclone sync "$SRC" "$REMOTE" --exclude 'cache/**'

# Purge des sauvegardes de plus de 30 jours
rclone delete "scw:${BUCKET}/scrat" --min-age 30d
rclone rmdirs "scw:${BUCKET}/scrat" --leave-root
echo "backup ${STAMP} OK"
