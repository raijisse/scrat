# Cross-Platform Storage Design

## Context

Ascent stores data in iCloud Drive on macOS (`~/Library/Mobile Documents/com~apple~CloudDocs/ascent`). To distribute the app to Windows, the storage path needs to be platform-aware.

## Decision

Use `#[cfg(target_os)]` to compile the correct `base_dir()` per OS:

- **macOS**: `~/Library/Mobile Documents/com~apple~CloudDocs/ascent` (unchanged)
- **Windows**: `%USERPROFILE%\iCloudDrive\iCloud~is~workflow~my~friend\ascent`, fallback to `%APPDATA%\ascent`

## Scope

- Single file change: `src-tauri/src/storage.rs` (`base_dir()`)
- Add GitHub Actions workflow for cross-platform builds (`.github/workflows/build.yml`)

## What doesn't change

- Data format (profiles.json, data.json, dashboard.html)
- Migration logic
- Dashboard generation
- Frontend code
