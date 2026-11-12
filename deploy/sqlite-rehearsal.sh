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
#     refus du démarrage sqlite sans --migrate-storage → --migrate-storage →
#     --verify-storage --against-db → sqlite → contrôles → arrêt SIGTERM < 10 s
#     sans -wal/-shm → écriture puis suppression → retour json sans écriture
#     (§7a) et de nouveau sqlite → sauvegardes (backup.sh avec un faux rclone)
#     → --restore-db d'une copie quotidienne → une saisie gardée → refus du
#     json → --dump-json /data (§7b) → json → contrôles.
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
[ -n "$TARBALL" ] && [ -n "$PRICE" ] && [ -n "$BINARY" ] && [ -n "$W" ] || { sed -n '2,23p' "$0"; exit 2; }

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
# Journal du conteneur dans un fichier : un grep qui s'arrête au premier
# résultat ferait échouer docker compose logs (SIGPIPE) sous pipefail.
journal() { compose logs --no-color scrat > "$W/journal.txt" 2>&1 || true; }
storage_note() { journal; grep -A"$1" "Stockage" "$W/journal.txt" | tail -$(($1 + 1)) | sed 's/^/  /'; }
now_ms() { python3 -I -c 'import time; print(int(time.time() * 1000))'; }
# docker compose stop (SIGTERM au PID 1) : moins de 10 s, et en sqlite la base
# fermée proprement (ni -wal ni -shm laissés).
stop_quickly() {
  local t0 t1
  t0="$(now_ms)"
  compose stop scrat >/dev/null 2>&1
  t1="$(now_ms)"
  [ $((t1 - t0)) -lt 10000 ] || fail "arrêt en $((t1 - t0)) ms (≥ 10 s : SIGTERM ignoré ?)"
  for f in scrat.db-wal scrat.db-shm; do [ ! -e "$DATA/$f" ] || fail "$f laissé après l'arrêt"; done
  journal
  [ "$(tail -5 "$W/journal.txt" | grep -c "Arrêt : stockage fermé")" -ge 1 ] || fail "pas de fermeture propre dans le journal"
  ok "arrêt en $((t1 - t0)) ms, stockage fermé, ni -wal ni -shm"
}
# Le serveur (sans commande) doit refuser de démarrer : code 1, message attendu.
# Garde-fou de 60 s (perl alarm) si jamais il démarrait.
expect_refusal() {
  local what="$1" needle="$2" log="$W/refus-$(date +%s).log"
  if (cd "$OPT" && perl -e 'alarm 60; exec @ARGV' docker compose run --rm -T --no-deps scrat) >"$log" 2>&1; then
    cat "$log"; fail "$what : le serveur a démarré"
  fi
  grep -q -- "$needle" "$log" || { cat "$log"; fail "$what : message sans « $needle »"; }
  ok "$what : démarrage refusé"
  sed 's/^/  | /' "$log" | head -8
}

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
storage_note 0
curl -fsS --noproxy '*' -H "Authorization: Bearer $(token)" "$URL/api/export" -o "$SNAP/export-avant.json"
snap json-avant

step "3. --verify-storage (à blanc, serveur en marche)"
cli --verify-storage --offline || fail "verify à blanc"

step "4. Bascule : arrêt, refus sans --migrate-storage, --migrate-storage, --verify-storage --against-db, SCRAT_STORAGE=sqlite"
compose stop scrat
set_storage sqlite
expect_refusal "sqlite sans scrat.db" "--migrate-storage"
[ ! -e "$DATA/scrat.db" ] || fail "base créée par le démarrage refusé"
set_storage ""
cli --migrate-storage || fail "migration"
cli --verify-storage --against-db --offline || fail "verify contre la base"
set_storage sqlite
compose up -d
wait_up
storage_is sqlite
storage_note 0
MODE="$(compose exec -T scrat stat -c '%a %n' /data/scrat.db)"
case "$MODE" in 600*) ok "droits $MODE" ;; *) fail "droits $MODE" ;; esac
snap sqlite-apres-bascule
same json-avant sqlite-apres-bascule

step "4b. docker compose stop (SIGTERM, PID 1) : moins de 10 s, base fermée sans -wal ni -shm"
stop_quickly
compose up -d
wait_up
storage_is sqlite

step "5. Une écriture puis sa suppression (sqlite)"
SCRAT_TOKEN="$(token)" python3 -I "$ROOT/deploy/api-snapshot.py" write-then-delete --url "$URL"
snap sqlite-apres-ecriture
same sqlite-apres-bascule sqlite-apres-ecriture
ls "$DATA/_backups/daily/" | sed 's/^/  copie quotidienne : /'

step "5b. Retour arrière sans écriture (§7a) : json démarre (contenus comparés), puis de nouveau sqlite"
stop_quickly
set_storage json
compose up -d
wait_up
storage_is json
storage_note 1
snap json-7a
same sqlite-apres-ecriture json-7a
stop_quickly
set_storage sqlite
compose up -d
wait_up
storage_is sqlite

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

step "6b. --restore-db d'une copie quotidienne (§5)"
stop_quickly
DAILY="$(cd "$DATA/_backups/daily" && ls scrat-*.db | sort | tail -1)"
cli --restore-db "/data/_backups/daily/$DAILY" || fail "--restore-db"
ls -d "$DATA"/_backups/*-avant-restore-db >/dev/null 2>&1 || fail "trio d'avant non mis de côté"
ls "$DATA"/_backups/*-avant-restore-db/ | sed 's/^/  mis de côté : /'
for f in scrat.db-wal scrat.db-shm; do [ ! -e "$DATA/$f" ] || fail "$f à la racine après --restore-db"; done
compose up -d
wait_up
storage_is sqlite
snap sqlite-apres-restore
same sqlite-apres-bascule sqlite-apres-restore

step "7. Retour arrière avec écritures (§7b) : une saisie gardée, refus du json, --dump-json /data, json"
SCRAT_TOKEN="$(token)" python3 -I "$ROOT/deploy/api-snapshot.py" write --url "$URL"
snap sqlite-avec-ecriture
stop_quickly
set_storage json
expect_refusal "json sur des JSON sans la saisie" "--dump-json"
R="$(date +%Y-%m-%d-%H%M)"
cli --backup-db "/data/_backups/$R-scrat.db" || fail "backup avant dump"
cli --dump-json /data || fail "dump en place"
FIGES="$(ls -d "$DATA"/_backups/*-json-figes | tail -1)"
ok "JSON figés mis de côté : ${FIGES#$DATA/}"
cli --verify-storage --against-db --offline > "$W/verify-apres-dump.log" || { cat "$W/verify-apres-dump.log"; fail "verify dump ↔ base"; }
grep -q "JSON inchangés depuis" "$W/verify-apres-dump.log" || fail "point de synchronisation non mis à jour"
grep "Base :\|Résultat" "$W/verify-apres-dump.log" | sed 's/^/  /'
compose up -d
wait_up
storage_is json
storage_note 1
snap json-apres-retour
same sqlite-avec-ecriture json-apres-retour

step "8. Les JSON d'origine n'ont jamais été modifiés (migration, mode sqlite, retour json)"
(cd "$FIGES" && find . -type f | sort | xargs shasum -a 256) > "$W/json-figes.sha256"
MISSING=0
while read -r sum path; do
  grep -q "^$sum  $path\$" "$W/json-origine.sha256" || { echo "  modifié : $path"; MISSING=1; }
done < "$W/json-figes.sha256"
[ "$MISSING" = 0 ] || fail "JSON d'origine modifiés"
ok "$(wc -l < "$W/json-figes.sha256" | tr -d ' ') fichiers JSON identiques octet pour octet à la copie de la prod"

step "9. Arrêt en mode json : moins de 10 s"
stop_quickly

compose down >/dev/null 2>&1
docker image rm "$IMAGE" >/dev/null
printf '\nRÉPÉTITION RÉUSSIE — instantanés : %s\n' "$SNAP"
