#!/usr/bin/env bash
# Test de fumée local : lance le conteneur `scrat:test` (image supposée déjà
# buildée par Task 5) sur un data dir temporaire seedé avec un token connu,
# puis vérifie via curl que le serveur packagé démarre, sert le front et
# applique l'authentification sur l'API.
#
# Vérifié dans src-tauri/src/web_server.rs et storage.rs avant d'écrire ce
# script (ne pas se fier à la route/paramètres/réseau suivants sans relire le
# code si web_server.rs change) :
#   - Route "toutes les données" = `/api/all/{profile}` (PAS `/api/all` seul :
#     le profil est un segment d'URL, pas un query param).
#   - `?token=` est accepté (vérifié en priorité sur le header Authorization
#     par `auth_middleware`, web_server.rs ~L177-191).
#   - Requête sans aucun token → 401 UNAUTHORIZED (branche `.ok_or(StatusCode::
#     UNAUTHORIZED)` quand ni query ni header ne sont fournis).
#   - `config.json` est le SEUL fichier à seeder : `storage::load_config()`,
#     `load_profiles()` et `load_data(profile)` retombent tous sur des valeurs
#     par défaut et se persistent eux-mêmes s'ils sont absents (pas d'erreur,
#     pas de 500) — donc un profil arbitraire ("smoketest") fonctionne sans
#     préexister dans profiles.json.
#   - La route `/` (fichiers statiques) est servie par le fallback du routeur,
#     placé APRÈS le `route_layer` qui applique `auth_middleware` — elle n'est
#     donc PAS authentifiée. `/?token=...` prouve seulement que `dist/` est
#     servi et que le serveur écoute, pas que l'auth est active (d'où le test
#     séparé et load-bearing sur `/api/all` sans token, plus bas).
#
# Réseau — pourquoi un sidecar plutôt qu'un simple `curl` hôte :
#   `scrat-server` bind TOUJOURS 127.0.0.1 (jamais 0.0.0.0, web_server.rs
#   ~L754, aucune variable d'env ne change ça). En bridge Docker par défaut
#   (`docker run -p host:container`), le NAT du port-publish arrive sur
#   l'interface eth0 du conteneur, jamais sur son loopback interne : la
#   connexion ne répond jamais (confirmé via `/proc/net/tcp` dans le
#   conteneur : `local_address = 0100007F` = 127.0.0.1, jamais 0.0.0.0/eth0).
#   On lance donc le conteneur en `--network host`, comme
#   deploy/docker-compose.yml, pour que son loopback SOIT celui de la machine
#   Docker. Sur Docker Desktop for Mac, cette machine reste la VM Linux
#   interne (le partage vers le vrai macOS est un toggle beta désactivé par
#   défaut : ~/Library/Group Containers/group.com.docker/settings-store.json
#   → HostNetworkingEnabled=false) — un `curl` lancé depuis macOS ne verrait
#   donc toujours rien. On teste plutôt depuis UN SIDECAR CONTENEUR joint au
#   netns du conteneur applicatif via `--network container:<id>` : ce
#   mécanisme Docker standard fonctionne indépendamment de ce toggle, sur
#   Docker Desktop comme sur un Docker Engine natif (la VM cible), et prouve
#   la même chose que "le processus répond sur son propre loopback".
set -euo pipefail

IMG="${1:-scrat:test}"
PORT=3101
TOKEN="smoketest0000000000000000000000"
PROFILE="smoketest"
DATADIR="$(mktemp -d)"

# config.json minimal (WebConfig : web_token + port). Tout le reste
# (profiles.json, data/<profile>.json, ...) est créé par le serveur au premier
# accès, avec des valeurs par défaut vides — inutile de le seeder ici.
cat > "$DATADIR/config.json" <<JSON
{ "web_token": "$TOKEN", "port": $PORT }
JSON

CID="$(docker run -d --platform linux/amd64 --network host \
  -e SCRAT_DATA_DIR=/data -v "$DATADIR":/data "$IMG")"
SIDECAR="$(docker run -d --platform linux/amd64 --network "container:$CID" \
  --entrypoint sh curlimages/curl:latest -c "sleep 300")"
cleanup() {
  docker logs "$CID" 2>&1 | tail -40
  docker rm -f "$SIDECAR" "$CID" >/dev/null 2>&1 || true
  rm -rf "$DATADIR"
}
trap cleanup EXIT

curl_ns() { docker exec "$SIDECAR" curl "$@"; }

# Attendre le listen (condition-based, pas de sleep arbitraire). L'image est
# linux/amd64 et peut tourner ici sous émulation QEMU (Mac arm64) : le boot
# peut prendre plusieurs secondes.
up=false
for i in $(seq 1 60); do
  if curl_ns -fsS -m 2 "http://127.0.0.1:$PORT/?token=$TOKEN" -o /dev/null 2>/dev/null; then
    up=true
    break
  fi
  sleep 1
done
if [ "$up" != true ]; then
  echo "SMOKE TEST FAILED: server never answered on :$PORT after 60s" >&2
  exit 1
fi

echo "== index (avec token) : prouve dist servi + serveur up (route non authentifiée) =="
code=$(curl_ns -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/?token=$TOKEN")
echo "HTTP $code"; test "$code" = "200"

echo "== /api/all/\$PROFILE (avec token) : dashboard calculé sur un profil neuf/vide =="
code=$(curl_ns -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/all/$PROFILE?token=$TOKEN")
echo "HTTP $code"; test "$code" = "200"

echo "== /api/all/\$PROFILE SANS token : prouve que l'auth est active (load-bearing) =="
code=$(curl_ns -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/all/$PROFILE")
echo "HTTP $code"; test "$code" = "401" -o "$code" = "403"

echo "SMOKE TEST OK"
