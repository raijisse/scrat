import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { WEB_COMMANDS } from "../command-map";

/**
 * Drift guard: every command registered in src-tauri's `generate_handler!`
 * must be either web-handled (present in CommandMap / WEB_COMMANDS, wired in
 * web-invoke.ts) or explicitly acknowledged as Tauri-only here. Without this,
 * a new Rust command can ship with zero web/iOS wiring and no one notices
 * until it breaks in production on mobile/PWA (see `deductible` and
 * `simulate_per_contribution`, both shipped broken on web before this test).
 *
 * Determined by cross-referencing every `invoke("...")` call site under
 * src/ (excluding web-invoke.ts/invoke-adapter.ts/offlineCache.ts) against
 * this Rust command list.
 */
const TAURI_ONLY = new Set([
  // Desktop-only profile creation — the front never calls this directly.
  "add_profile",
  // Standalone getters the front never calls: their data ships embedded in
  // the DashboardData payload returned by get_all_data instead.
  "get_accounts",
  "get_entries",
  "get_monthly_snapshots",
  "get_projection",
  "get_currency",
  "get_envelope_summaries",
  "get_maturities",
  "get_properties",
  "get_net_worth",
  "get_ultimate_target",
  "get_tax_saving",
  "get_ceiling_status",
  "get_households",
  "get_quotes",
  // Desktop-only property deletion — no web UI wired to it (yet).
  "delete_property",
  // Share-link management — desktop-only feature, no web/iOS UI.
  "create_share",
  "list_shares",
  "revoke_share",
  // Durable offline-cache backend (iOS thin-client). Called directly via
  // `@tauri-apps/api/core`'s invoke from src/utils/offlineCache.ts, bypassing
  // web-invoke.ts's handler map entirely — verified by grep, see
  // src/__tests__/web-invoke.test.ts and the task's verification step.
  "offline_cache_read",
  "offline_cache_write",
]);

/** Extracts command names from the `tauri::generate_handler![...]` block in
 *  lib.rs, e.g. `commands::accounts::add_entry,` → `add_entry`. */
function extractRustCommands(src: string): string[] {
  const match = src.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  if (!match) throw new Error("Could not locate tauri::generate_handler![...] in lib.rs — parsing broke?");
  const lines = match[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));
  return lines
    .join(" ")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => entry.split("::").pop()!.trim());
}

describe("command wiring — Rust ↔ web CommandMap drift check", () => {
  // process.cwd() is the repo root under `npx vitest run` (and CI); avoids
  // relying on import.meta.url, whose scheme vite-node doesn't guarantee to
  // be "file:" during test collection.
  const libRsPath = path.resolve(process.cwd(), "src-tauri/src/lib.rs");
  const rustCommands = extractRustCommands(fs.readFileSync(libRsPath, "utf-8"));
  const webCommands = new Set<string>(WEB_COMMANDS);

  it("sanity: actually parsed a non-trivial command list out of lib.rs", () => {
    expect(rustCommands.length).toBeGreaterThan(20);
  });

  it("every Tauri command is web-handled or explicitly TAURI_ONLY", () => {
    const unhandled = rustCommands.filter((cmd) => !webCommands.has(cmd) && !TAURI_ONLY.has(cmd));
    expect(
      unhandled,
      `New Rust command(s) not wired on web and not TAURI_ONLY-allowlisted: ${unhandled.join(", ")}. ` +
        "Either wire it in CommandMap + web-invoke.ts's handler map, or add it to TAURI_ONLY here with a reason.",
    ).toEqual([]);
  });

  it("TAURI_ONLY entries are real, current Rust commands (no stale allowlist entries)", () => {
    const rustSet = new Set(rustCommands);
    const stale = [...TAURI_ONLY].filter((cmd) => !rustSet.has(cmd));
    expect(stale, `TAURI_ONLY entries no longer present as Rust commands: ${stale.join(", ")}`).toEqual([]);
  });

  it("TAURI_ONLY and CommandMap are disjoint", () => {
    const overlap = [...TAURI_ONLY].filter((cmd) => webCommands.has(cmd));
    expect(overlap, `Command(s) both web-handled and TAURI_ONLY-allowlisted (pick one): ${overlap.join(", ")}`).toEqual([]);
  });
});
