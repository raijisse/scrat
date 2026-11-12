#!/usr/bin/env bash
# Déploiement Mac → VM : cross-compile, build front, build image, ship via
# `docker save | ssh docker load` (pas de registry), puis compose up.
set -euo pipefail

VM="${SCRAT_VM:-scrat}"                 # hostname Tailscale de la VM
TAG="$(git rev-parse --short HEAD)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Front"
npm run build

echo "==> Cross-compile serveur (x86_64 linux, sans Tauri, SQLite embarqué)"
# --features sqlite : SQLite compilé dans le binaire (rusqlite bundled). Le
# stockage reste en JSON tant que rien ne demande SQLite.
( cd src-tauri && cargo zigbuild --no-default-features --features sqlite --bin scrat-server \
    --target x86_64-unknown-linux-gnu --release )

echo "==> Image scrat:$TAG"
# DOCKER_BUILDKIT=1 OBLIGATOIRE : deploy/Dockerfile.dockerignore n'est honoré que par
# BuildKit ; sans lui le builder legacy enverrait ~9,7 Go de contexte (src-tauri/target).
DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f deploy/Dockerfile -t "scrat:$TAG" -t scrat:latest .

echo "==> Auto-test SQLite de l'image (linux/amd64, en local, avant l'envoi)"
docker run --rm --platform linux/amd64 "scrat:$TAG" --sqlite-selftest

echo "==> Ship image → $VM (Tailscale SSH)"
docker save "scrat:$TAG" | gzip | ssh "$VM" 'gunzip | docker load'

echo "==> compose up ($TAG)"
# Le tag va dans .env : les `docker compose run|up` du runbook doivent viser cette image, or la VM
# n'a pas de tag `latest` (seul scrat:$TAG est envoyé). .env garde ses autres lignes (SCRAT_STORAGE).
ssh "$VM" "cd /opt/scrat && touch .env && chmod 600 .env && sed -i '/^SCRAT_TAG=/d' .env && echo SCRAT_TAG=$TAG >> .env && docker compose up -d && docker compose ps"

echo "==> tailscale serve (HTTPS → localhost:3001)"
ssh "$VM" 'sudo tailscale serve --bg --https=443 http://127.0.0.1:3001 || true'

echo "OK — https://scrat.<ton-tailnet>.ts.net"
