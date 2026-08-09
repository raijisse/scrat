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

echo "==> Cross-compile serveur (x86_64 linux, sans Tauri)"
( cd src-tauri && cargo zigbuild --no-default-features --bin scrat-server \
    --target x86_64-unknown-linux-gnu --release )

echo "==> Image scrat:$TAG"
# DOCKER_BUILDKIT=1 OBLIGATOIRE : deploy/Dockerfile.dockerignore n'est honoré que par
# BuildKit ; sans lui le builder legacy enverrait ~9,7 Go de contexte (src-tauri/target).
DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f deploy/Dockerfile -t "scrat:$TAG" -t scrat:latest .

echo "==> Ship image → $VM (Tailscale SSH)"
docker save "scrat:$TAG" | gzip | ssh "$VM" 'gunzip | docker load'

echo "==> Ship backup.sh → $VM:/opt/scrat/backup.sh"
# /opt/scrat existe déjà (créé par cloud-init) ; le cron /etc/cron.d/scrat-backup
# (posé par cloud-init) référence ce chemin mais ne livre pas le script lui-même —
# c'est ce déploiement qui le fait. Idempotent : simple copie + chmod, ré-exécutable
# sans effet de bord à chaque déploiement.
scp "$ROOT/deploy/backup.sh" "$VM:/opt/scrat/backup.sh"
ssh "$VM" 'chmod +x /opt/scrat/backup.sh'

echo "==> compose up ($TAG)"
ssh "$VM" "cd /opt/scrat && SCRAT_TAG=$TAG docker compose up -d && SCRAT_TAG=$TAG docker compose ps"

echo "==> tailscale serve (HTTPS → localhost:3001)"
ssh "$VM" 'sudo tailscale serve --bg --https=443 http://127.0.0.1:3001 || true'

echo "OK — https://scrat.<ton-tailnet>.ts.net"
