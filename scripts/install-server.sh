#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== Ascent Auto-Start Installer ==="
echo ""

echo "1/3  Building web frontend..."
cd "$PROJECT_DIR" && npm run build:web

echo "2/3  Building Tauri app..."
cd "$PROJECT_DIR" && npm run tauri build

echo "3/3  Installing Launch Agent (open Ascent at login)..."
# Unload old agent if present
launchctl unload ~/Library/LaunchAgents/com.ascent.server.plist 2>/dev/null || true
launchctl unload ~/Library/LaunchAgents/com.ascent.app.plist 2>/dev/null || true

cp "$PROJECT_DIR/com.ascent.server.plist" ~/Library/LaunchAgents/com.ascent.app.plist
launchctl load ~/Library/LaunchAgents/com.ascent.app.plist

echo ""
echo "Done! Ascent will open automatically at login."
echo "The web server starts with the app on :3001."
