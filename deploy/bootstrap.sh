#!/usr/bin/env bash
# Bootstrap de la VM Scaleway, à lancer DEPUIS LE MAC une fois que Tailscale est
# installé + joint sur la VM (étape console série — voir le README). En IPv6-only,
# cloud-init ne fait pas cette partie réseau ; ce script la fait proprement en SSH.
#
#   SCRAT_VM=root@scrat ./deploy/bootstrap.sh
#
# Installe Docker, configure ufw (tout entrant refusé SAUF l'interface tailscale0),
# crée le répertoire de données. Idempotent (ré-exécutable sans effet de bord).
set -euo pipefail

VM="${SCRAT_VM:-root@scrat}"
echo "==> Bootstrap de $VM"

ssh "$VM" 'bash -seuo pipefail' <<'REMOTE'
# --- Docker (si absent) ---
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

# --- Pare-feu : IMPORTANT, autoriser tailscale0 AVANT d'activer ufw pour ne pas
#     couper la session SSH-over-Tailscale en cours. ---
ufw allow in on tailscale0
ufw default deny incoming
ufw default allow outgoing
yes | ufw enable

# --- Répertoire de données (sur le disque de boot Block Storage) ---
mkdir -p /var/lib/scrat/cache

echo "bootstrap: docker=$(docker --version 2>/dev/null | cut -d' ' -f3), ufw=$(ufw status | head -1), data=/var/lib/scrat prêt"
REMOTE

echo "==> Bootstrap terminé. Suite : migrer les données puis ./deploy/deploy.sh"
