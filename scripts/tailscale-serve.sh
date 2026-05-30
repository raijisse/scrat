#!/usr/bin/env bash
set -euo pipefail

# Exposes the local Scrat server (127.0.0.1:3001) over HTTPS on this Mac's
# Tailscale MagicDNS name. Tailscale provisions the TLS cert automatically.
# Re-running is idempotent. Requires: `tailscale up` done, and MagicDNS + HTTPS
# Certificates enabled in the Tailscale admin console.

PORT="${SCRAT_PORT:-3001}"

if ! command -v tailscale >/dev/null 2>&1; then
  echo "tailscale CLI not found. Install Tailscale and run 'tailscale up' first." >&2
  exit 1
fi

echo "Current Tailscale identity:"
tailscale status --self --peers=false || true

echo "Starting Tailscale Serve: https/443 -> http://127.0.0.1:${PORT}"
tailscale serve --bg --https=443 "http://127.0.0.1:${PORT}"

echo
echo "Done. Serve status:"
tailscale serve status || true
echo
echo "Your phones (once on the tailnet) can open the https://<this-mac>.<tailnet>.ts.net URL above."
