#!/usr/bin/env bash
# Répétition locale du runbook de bascule JSON → SQLite
# (docs/runbook-bascule-sqlite.md) sur une copie de la prod :
#   - image linux/amd64 construite avec deploy/Dockerfile (binaire cross-compilé
#     comme deploy/deploy.sh), auto-test SQLite ;
#   - serveur lancé par deploy/docker-compose.yml, plus une surcouche locale
#     (docker-compose.override.yml) : dossier de données = la copie, port publié
#     sur 127.0.0.1, aucun accès réseau sortant (proxy fermé : mêmes cours des
#     deux côtés), image de répétition ;
#   - étapes du runbook à l'identique : json → --verify-storage → arrêt →
#     --migrate-storage → --verify-storage --against-db → sqlite → contrôles →
#     écriture puis suppression → sauvegardes (backup.sh avec un faux rclone) →
#     --dump-json → retour en json → contrôles.
#
#   deploy/sqlite-rehearsal.sh --tarball scrat-prod.tgz --price-cache price_history.json \
#       --binary <scrat-server linux amd64> --workdir <dossier> [--port 3901]
#
# Ne touche ni à la VM ni au vrai dossier de données : tout se passe sous
# --workdir. Image scrat-rehearsal:<horodatage> (jamais scrat:*), projet compose
# dédié, retirés à la fin si tout passe.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT=3901
TARBALL="" PRICE="" BINARY="" W=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tarball) TARBALL="$2"; shift 2 ;;
    --price-cache) PRICE="$2"; shift 2 ;;
    --binary) BINARY="$2"; shift 2 ;;
    --workdir) W="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    *) echo "argument inconnu : $1" >&2; exit 2 ;;
  esac
done
[ -n "$TARBALL" ] && [ -n "$PRICE" ] && [ -n "$BINARY" ] && [ -n "$W" ] || { sed -n '2,22p' "$0"; exit 2; }

STAMP="$(date +%Y%m%d-%H%M%S)"
IMAGE="scrat-rehearsal:$STAMP"
PROJECT="scrat-rehearsal-$STAMP"
OPT="$W/vm/opt"
DATA="$W/vm/scrat"
SNAP="$W/snapshots"
URL="http://127.0.0.1:$PORT"
rm -rf "$W/vm" "$W/image" "$SNAP" "$W/fakebin"
mkdir -p "$OPT" "$SNAP" "$W/fakebin"

step() { printf '\n=== %s\n' "$*"; }
ok() { printf 'OK — %s\n' "$*"; }
fail() { printf 'ÉCHEC — %s\n' "$*" >&2; exit 1; }
compose() { (cd "$OPT" && docker compose "$@"); }
cli() { compose run --rm -T --no-deps scrat "$@"; }
healthz() { curl -fsS --noproxy '*' "$URL/healthz"; }
wait_up() {
  for _ in $(seq 1 120); do healthz >/dev/null 2>&1 && return 0; sleep 0.5; done
  compose logs --tail 50 scrat; fail "/healthz ne répond pas"
}
token() { cli --print-login-url | sed -E 's/.*token=//' | tr -d '\r\n'; }
snap() { SCRAT_TOKEN="$(token)" python3 -I "$ROOT/deploy/api-snapshot.py" snapshot "$SNAP/$1.json" --url "$URL"; }
same() { python3 -I "$ROOT/deploy/api-snapshot.py" compare "$SNAP/$1.json" "$SNAP/$2.json" || fail "$1 ≠ $2"; }
storage_is() { healthz | grep -q "\"storage\":\"$1\"" || fail "/healthz : stockage $(healthz) au lieu de $1"; ok "/healthz : $(healthz)"; }
set_storage() { printf 'COMPOSE_PROJECT_NAME=%s\n' "$PROJECT" > "$OPT/.env"; [ -n "$1" ] && printf 'SCRAT_STORAGE=%s\n' "$1" >> "$OPT/.env"; return 0; }

step "0. Image linux/amd64 (deploy/Dockerfile) et « VM » locale"
mkdir -p "$W/image/src-tauri/target/x86_64-unknown-linux-gnu/release" "$W/image/dist"
cp "$BINARY" "$W/image/src-tauri/target/x86_64-unknown-linux-gnu/release/scrat-server"
echo '<!doctype html><title>Scrat (répétition)</title>' > "$W/image/dist/index.html"
DOCKER_BUILDKIT=1 docker build -q --platform linux/amd64 -f "$ROOT/deploy/Dockerfile" -t "$IMAGE" "$W/image" >/dev/null
docker run --rm --platform linux/amd64 "$IMAGE" --sqlite-selftest
tar -xzf "$TARBALL" -C "$W/vm"
mkdir -p "$DATA/cache" && cp "$PRICE" "$DATA/cache/price_history.json"
cp "$ROOT/deploy/docker-compose.yml" "$ROOT/deploy/backup.sh" "$OPT/"
cat > "$OPT/docker-compose.override.yml" <<EOF
# Surcouche de répétition (jamais sur la VM).
services:
  scrat:
    image: $IMAGE
    platform: linux/amd64
    network_mode: bridge
    ports: ["127.0.0.1:$PORT:3001"]
    volumes: ["$DATA:/data"]
    environment:
      SCRAT_BIND: 0.0.0.0
      HTTPS_PROXY: http://127.0.0.1:9
      HTTP_PROXY: http://127.0.0.1:9
      ALL_PROXY: http://127.0.0.1:9
      https_proxy: http://127.0.0.1:9
      http_proxy: http://127.0.0.1:9
EOF
set_storage ""
compose config | grep -E "SCRAT_STORAGE|source:|target: /data" | sed 's/^/  /'
(cd "$DATA" && find . -type f -not -path './cache/*' | sort | xargs shasum -a 256) > "$W/json-origine.sha256"
ok "copie de la prod : $(wc -l < "$W/json-origine.sha256" | tr -d ' ') fichiers, image $IMAGE"

step "1. Filet : tarball du dossier + export"
tar -czf "$W/vm/scrat-avant-sqlite-$STAMP.tgz" -C "$W/vm" scrat
ok "tarball $(du -h "$W/vm/scrat-avant-sqlite-$STAMP.tgz" | cut -f1)"

step "2. Déploiement de B en json (.env sans SCRAT_STORAGE)"
compose up -d
wait_up
storage_is json
compose logs scrat | grep -m1 "Stockage" | sed 's/^/  /'
curl -fsS --noproxy '*' -H "Authorization: Bearer $(token)" "$URL/api/export" -o "$SNAP/export-avant.json"
snap json-avant

step "3. --verify-storage (à blanc, serveur en marche)"
cli --verify-storage --offline || fail "verify à blanc"

step "4. Bascule : arrêt, --migrate-storage, --verify-storage --against-db, SCRAT_STORAGE=sqlite"
compose stop scrat
cli --migrate-storage || fail "migration"
cli --verify-storage --against-db --offline || fail "verify contre la base"
set_storage sqlite
compose up -d
wait_up
storage_is sqlite
compose logs scrat | grep -m1 "Stockage" | sed 's/^/  /'
MODE="$(compose exec -T scrat stat -c '%a %n' /data/scrat.db)"
case "$MODE" in 600*) ok "droits $MODE" ;; *) fail "droits $MODE" ;; esac
snap sqlite-apres-bascule
same json-avant sqlite-apres-bascule

step "5. Une écriture puis sa suppression (sqlite)"
SCRAT_TOKEN="$(token)" python3 -I "$ROOT/deploy/api-snapshot.py" write-then-delete --url "$URL"
snap sqlite-apres-ecriture
same sqlite-apres-bascule sqlite-apres-ecriture
ls "$DATA/_backups/daily/" | sed 's/^/  copie quotidienne : /'

step "6. Sauvegardes : --backup-db (serveur en marche) et backup.sh (faux rclone)"
compose exec -T scrat /app/scrat-server --backup-db /data/_backups/repetition-check.db
rm -f "$DATA/_backups/repetition-check.db"
cat > "$W/fakebin/rclone" <<'EOF'
#!/usr/bin/env bash
echo "rclone $*" >> "$RCLONE_LOG"
EOF
chmod +x "$W/fakebin/rclone"
RCLONE_LOG="$W/rclone.log" PATH="$W/fakebin:$PATH" SCRAT_HOST_DATA_DIR="$DATA" SCRAT_COMPOSE_DIR="$OPT" \
  SCRAT_BUCKET=repetition bash "$OPT/backup.sh"
sed 's/^/  /' "$W/rclone.log"
grep -q -- "--exclude /scrat.db --exclude /scrat.db-wal --exclude /scrat.db-shm" "$W/rclone.log" || fail "backup.sh n'exclut pas la base"
[ -f "$DATA/_backups/offsite/scrat.db" ] || fail "pas de copie offsite"
ok "copie offsite $(du -h "$DATA/_backups/offsite/scrat.db" | cut -f1), base en marche exclue de rclone"

step "7. Retour arrière avec écritures : --dump-json, JSON figés de côté, dump à leur place, json"
compose stop scrat
R="$(date +%Y-%m-%d-%H%M)"
cli --dump-json "/data/_backups/$R-dump-json" || fail "dump"
(
  cd "$DATA"
  F="_backups/$R-json-figes"
  mkdir -p "$F"
  for f in config.json profiles.json households.json shares.json; do [ -f "$f" ] && mv "$f" "$F/"; done
  for p in */data.json; do mkdir -p "$F/$(dirname "$p")" && mv "$p" "$F/$p"; done
  cp -a "_backups/$R-dump-json/." .
)
cli --verify-storage --against-db --offline || fail "verify dump ↔ base"
set_storage json
compose up -d
wait_up
storage_is json
compose logs scrat | grep -A1 -m1 "Stockage" | sed 's/^/  /'
snap json-apres-retour
same sqlite-apres-ecriture json-apres-retour

step "8. Les JSON d'origine n'ont jamais été modifiés (migration, mode sqlite)"
(cd "$DATA/_backups/$R-json-figes" && find . -type f | sort | xargs shasum -a 256) > "$W/json-figes.sha256"
MISSING=0
while read -r sum path; do
  grep -q "^$sum  $path\$" "$W/json-origine.sha256" || { echo "  modifié : $path"; MISSING=1; }
done < "$W/json-figes.sha256"
[ "$MISSING" = 0 ] || fail "JSON d'origine modifiés"
ok "$(wc -l < "$W/json-figes.sha256" | tr -d ' ') fichiers JSON identiques octet pour octet à la copie de la prod"

compose down >/dev/null 2>&1
docker image rm "$IMAGE" >/dev/null
printf '\nRÉPÉTITION RÉUSSIE — instantanés : %s\n' "$SNAP"
