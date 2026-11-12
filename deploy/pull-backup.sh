#!/usr/bin/env bash
# Copie hors VM, lancée depuis un Mac (launchd) : rapatrie une copie cohérente des données.
# - mode sqlite : `--backup-db` (VACUUM INTO contrôlé, serveur en marche) → scrat-AAAA-MM-JJ.db
# - mode json   : archive du dossier de données (sans cache) → scrat-AAAA-MM-JJ.tgz
# Garde les SCRAT_BACKUP_KEEP plus récentes. Échec → notification macOS + code ≠ 0.
set -euo pipefail

VM="${SCRAT_VM:-root@scrat}"
# Hors ~/Documents : macOS (TCC) y interdit l'écriture aux tâches launchd.
DEST="${SCRAT_BACKUP_DEST:-$HOME/scrat-sauvegardes/quotidien}"
KEEP="${SCRAT_BACKUP_KEEP:-30}"
STAMP="$(date +%F)"
TMP_NAME="pull-$STAMP-$$"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=30)

notify_failure() {
  osascript -e 'display notification "La copie quotidienne de Scrat a échoué (voir ~/Library/Logs/scrat-backup.log)." with title "Scrat"' >/dev/null 2>&1 || true
}
trap 'notify_failure' ERR

echo "== $(date '+%F %T') copie depuis $VM"
mkdir -p "$DEST"
chmod 700 "$DEST"

STORAGE="$("${SSH[@]}" "$VM" "curl -s http://127.0.0.1:3001/healthz" | sed -n 's/.*"storage":"\([a-z]*\)".*/\1/p')"

if [ "$STORAGE" = "sqlite" ]; then
  REMOTE="/var/lib/scrat/_backups/$TMP_NAME.db"
  # --backup-db n'écrase jamais : nom unique, effacé côté VM une fois rapatrié.
  "${SSH[@]}" "$VM" "cd /opt/scrat && docker compose exec -T scrat /app/scrat-server --backup-db /data/_backups/$TMP_NAME.db"
  OUT="$DEST/scrat-$STAMP.db"
  scp -q -o BatchMode=yes "$VM:$REMOTE" "$OUT.part"
  "${SSH[@]}" "$VM" "rm -f '$REMOTE'"
  # Contrôle local indépendant du serveur avant de garder la copie.
  [ "$(sqlite3 "$OUT.part" 'PRAGMA integrity_check;')" = "ok" ] || { echo "copie abîmée : $OUT.part"; false; }
else
  # json (ou serveur arrêté) : archive du dossier, comme le filet du runbook.
  REMOTE="/root/$TMP_NAME.tgz"
  "${SSH[@]}" "$VM" "tar -czf '$REMOTE' --exclude=scrat/cache -C /var/lib scrat"
  OUT="$DEST/scrat-$STAMP.tgz"
  scp -q -o BatchMode=yes "$VM:$REMOTE" "$OUT.part"
  "${SSH[@]}" "$VM" "rm -f '$REMOTE'"
  tar -tzf "$OUT.part" >/dev/null
fi

chmod 600 "$OUT.part"
mv -f "$OUT.part" "$OUT"
echo "ok : $OUT ($(du -h "$OUT" | cut -f1), stockage ${STORAGE:-inconnu})"

# Rotation : seules les KEEP copies les plus récentes restent.
shopt -s nullglob
copies=("$DEST"/scrat-*.db "$DEST"/scrat-*.tgz)
if [ "${#copies[@]}" -gt "$KEEP" ]; then
  ls -1t "${copies[@]}" | tail -n +"$((KEEP + 1))" | while read -r old; do
    rm -f "$old" && echo "supprimée : $old"
  done
fi
