import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { WEB_COMMANDS, type CommandMap, type WebCommand } from "../command-map";
import { createWebApiInvoke } from "../web-invoke";
import * as webApi from "../web-api";

/**
 * Garde de câblage : chaque commande web (`CommandMap`) envoie des requêtes que
 * `build_router` (src-tauri/src/web_server.rs) sait router, même chemin et même
 * méthode. Tous les clients (navigateur, app macOS, iPhone) passent par
 * `web-invoke.ts` → `web-api.ts` → HTTP : une commande sans route ne marche
 * nulle part, et le serveur répond 404 ou 405 sans que rien ne casse à la
 * compilation (ex. `delete_property`, longtemps sans route).
 *
 * Chaque commande est réellement invoquée avec `fetch` intercepté ; les routes
 * sont lues dans le source Rust. Le compilateur impose un exemple d'arguments
 * par commande (`SAMPLE_ARGS`), donc une nouvelle commande est forcément testée.
 */

/** Commandes qui ne font aucun appel réseau, et pourquoi. */
const LOCAL: Record<string, string> = {
  get_current_profile: "profil choisi sur l'appareil (stockage local)",
  set_current_profile: "profil choisi sur l'appareil (stockage local)",
  unlock_badge: "badges désactivés : réponse locale, sans écriture",
};

/** Les seules commandes Tauri : le cache hors ligne durable du client iOS
 *  (src/utils/offlineCache.ts, via `@tauri-apps/api/core`). */
const TAURI_COMMANDS = ["offline_cache_read", "offline_cache_write"];

const SAMPLE_ARGS: { [C in WebCommand]: CommandMap[C] } = {
  get_profiles: undefined,
  get_current_profile: undefined,
  set_current_profile: { profileId: "alice" },
  add_profile: { id: "bob", name: "Bob", color: "#000000" },
  rename_profile: { profileId: "bob", name: "Robert" },
  set_birth_year: { profileId: "bob", birthYear: 1956 },
  delete_profile: { profileId: "bob" },
  get_all_data: undefined,
  export_data: undefined,
  import_data: { bundle: { format: "scrat-export" } },
  import_entries: { entries: [{ accountId: "acc", date: "2026-01-01", contribution: 0, balance: 10 }] },
  add_entry: { accountId: "acc", date: "2026-01-01", contribution: 10, balance: 100, deductible: true },
  delete_entry: { entryId: "e1" },
  delete_account: { accountId: "acc" },
  add_account: { label: "Livret A", envelopeType: "livret_a", initialBalance: 0, target: 0 },
  update_account: { accountId: "acc", label: "Livret A", envelopeType: "livret_a", initialBalance: 0, abroad: true },
  set_account_target: { accountId: "acc", target: 1000 },
  set_projection_interest: { enabled: true, rate: 3 },
  set_pace_override: { accountId: "acc", month: "2026-01", included: false, rule: "yearly" },
  set_allocation_targets: { profileId: "alice", targets: [{ asset_class: "stocks", pct: 100 }] },
  set_ticker_zones: { profileId: "alice", ticker: "CW8.PA", zones: [{ zone: "Europe", weight: 1 }] },
  set_yearly_targets: { archiveYear: 2025, targets: [{ account_id: "acc", target: 1000 }] },
  set_currency: { currency: "EUR" },
  set_account_envelope: { accountId: "acc", envelopeType: "pea", openingDate: "2020-01-01" },
  set_account_asset_class: { accountId: "acc", assetClass: null },
  set_account_euro_rate: { profileId: "alice", accountId: "av", rate: 0.025 },
  set_account_for_projects: { profileId: "alice", accountId: "per", forProjects: true },
  add_property: { label: "Maison", purchasePrice: 300000, owners: [{ profile_id: "alice", share: 0.5 }] },
  get_property_owners: { propertyId: "p1" },
  update_property: {
    profileId: "bob", propertyId: "p1", label: "Maison", purchasePrice: 300000, owners: [{ profile_id: "bob", share: 1 }],
    seen: { copies: [{ profile_id: "bob", property_id: "p1" }], modified_at: "2026-01-01T00:00:00Z" },
  },
  add_property_update: { propertyId: "p1", date: "2026-01-01", estimatedValue: 320000, crd: 150000 },
  get_badges: undefined,
  unlock_badge: { badgeId: "first", date: "2026-01-01" },
  set_ultimate_target: { amount: 100000, targetDate: "2030-01-01" },
  clear_ultimate_target: undefined,
  add_position: { accountId: "acc", ticker: "CW8.PA", label: "MSCI World", shares: 1, avgCost: 500 },
  update_position: { positionId: "pos", shares: 2, avgCost: 510 },
  set_position_asset_class: { positionId: "pos", assetClass: "stocks" },
  delete_position: { positionId: "pos" },
  get_portfolio: { accountId: "acc" },
  search_ticker: { query: "world" },
  get_isin: { ticker: "CW8.PA" },
  get_seen_insights: { profileId: "alice" },
  mark_insights_seen: { profileId: "alice", add: ["ceiling-full:alice:livret-a"], remove: [] },
  apply_operation: { ops: [{ kind: "deposit", account_id: "acc", date: "2026-01-01", amount: 10 }], expectedCash: 100 },
  update_operation: { profileId: "bob", operationId: "op1", op: { kind: "correction", account_id: "acc", date: "2026-01-01", balance: 5 } },
  delete_operation: { operationId: "op1" },
  add_loan: {
    loan: {
      label: "Prêt", kind: "amortissable", principal: 200000, annual_rate: 0.035, duration_months: 300,
      start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
    },
    targets: [{ profile_id: "alice", property_id: "p1" }],
    insurance: [{ start_date: "2024-01-10", label: "Banque", mode: "fixed", monthly: 40 }],
  },
  update_loan: {
    profileId: "bob", loanId: "l1",
    loan: {
      label: "Prêt", kind: "in_fine", principal: 100000, annual_rate: 0.03, duration_months: 120,
      start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
    },
  },
  delete_loan: { loanId: "l1" },
  add_loan_adjustment: { loanId: "l1", date: "2026-01-05", outstanding: 180000 },
  delete_loan_adjustment: { adjustmentId: "a1" },
  add_loan_insurance: { loanId: "l1", period: { start_date: "2026-03-05", label: "Délégation", mode: "rate_on_crd", annual_rate: 0.0012 } },
  update_loan_insurance: { periodId: "i1", period: { start_date: "2026-03-05", label: "Délégation", mode: "fixed", monthly: 20 } },
  delete_loan_insurance: { periodId: "i1" },
  add_plan: {
    plan: { account_id: "pea", kind: "buy", amount: 200, day_of_month: 5, start_date: "2026-01-05", position_id: "cw8", fees: { fixed: 0, pct: 0, min: 1 } },
  },
  update_plan: {
    profileId: "bob", planId: "p1",
    plan: { account_id: "av", kind: "deposit", amount: 100, day_of_month: 0, start_date: "2026-01-31", paused: true, fees: { preset: "linxea-spirit-2", fixed: 0, pct: 0, min: 0 } },
  },
  delete_plan: { planId: "p1" },
  confirm_plan_occurrence: { planId: "p1", date: "2026-11-05", overrides: { price: 101.5, shares: 2 } },
  skip_plan_occurrence: { profileId: "bob", planId: "p1", date: "2026-11-05" },
  unskip_plan_occurrence: { profileId: "bob", planId: "p1", date: "2026-11-05" },
  confirm_plan_occurrences: { items: [{ plan_id: "p1", date: "2026-11-05" }, { profile_id: "bob", plan_id: "p2", date: "2026-11-10" }] },
  add_subscription: { subscription: { label: "Netflix", amount: 13.49, every_months: 1, debit_date: "2026-11-17", shared: false } },
  update_subscription: {
    profileId: "bob", subscriptionId: "s1",
    subscription: { label: "Box", amount: 39.99, every_months: 12, debit_date: "2026-12-14", shared: true },
  },
  delete_subscription: { subscriptionId: "s1" },
  add_project: { project: { label: "Voyage", amount: 3000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: null, shared: false, keeps_value: true } },
  update_project: {
    profileId: "bob", projectId: "p1",
    project: { label: "Apport", amount: 100000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2028-03", shared: true, keeps_value: true },
  },
  delete_project: { projectId: "p1" },
  set_project_reserve: { amount: 5000 },
  set_pinned_project: { pin: { project_profile_id: null, project_id: "p1" } },
  set_project_parts: {
    projectProfileId: "alice", projectId: "p1",
    parts: [{ account_id: "livret-a", base_amount: 1000, base_month: "2026-11", monthly: 200 }],
  },
  finish_project: { projectId: "p1", request: { spent: false, date: "2026-12-03", withdrawals: [] } },
  follow_stock: { ticker: "SU.PA", label: "Schneider Electric" },
  unfollow_stock: { ticker: "SU.PA" },
  set_price_alert: { ticker: "SU.PA", direction: "below", price: 225 },
  delete_price_alert: { ticker: "SU.PA" },
  get_candles: { ticker: "SU.PA" },
  set_household: {
    household: { id: "h1", label: "Foyer", parts: 2, declarants: [{ profile_id: "alice", taxable_income: 40000 }] },
  },
  delete_household: { householdId: "h1" },
  simulate_per_contribution: { householdId: "h1", extra: 1000 },
  whoami: undefined,
  create_share: { label: "Parents", profileId: "alice" },
  list_shares: undefined,
  revoke_share: { id: "s1" },
  list_imports: { profileId: "alice" },
  undo_import: { id: "i1", profileId: "alice" },
};

interface Route {
  path: string;
  methods: string[];
  pattern: RegExp;
}

/** Routes de `build_router` : `.route("/api/x/{p}", get(h).post(h2))` → chemin + méthodes. */
function extractRoutes(src: string): Route[] {
  const start = src.indexOf("pub fn build_router(");
  if (start < 0) throw new Error("build_router introuvable dans web_server.rs");
  const end = src.indexOf("\n}\n", start);
  const body = src.slice(start, end);
  const routes: Route[] = [];
  let at = body.indexOf(".route(");
  while (at >= 0) {
    // Argument de .route(...) : jusqu'à la parenthèse fermante correspondante.
    let depth = 0;
    let i = at + ".route".length;
    for (; i < body.length; i++) {
      if (body[i] === "(") depth++;
      else if (body[i] === ")" && --depth === 0) break;
    }
    const args = body.slice(at + ".route(".length, i);
    const path = args.match(/^\s*"([^"]+)"/)?.[1];
    if (!path) throw new Error(`route sans chemin littéral : ${args.slice(0, 80)}`);
    const methods = [...args.matchAll(/\b(get|post|put|delete|patch)\(/g)].map((m) => m[1].toUpperCase());
    const pattern = new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    routes.push({ path, methods, pattern });
    at = body.indexOf(".route(", i);
  }
  return routes;
}

/** Commandes de `tauri::generate_handler![...]` dans lib.rs. */
function extractTauriCommands(src: string): string[] {
  const match = src.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  if (!match) throw new Error("tauri::generate_handler![...] introuvable dans lib.rs");
  return match[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"))
    .join(" ")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => entry.split("::").pop()!.trim());
}

function memoryStore(current: string): Storage {
  const m = new Map<string, string>([["scrat-current-profile", current]]);
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as unknown as Storage;
}

/** Requêtes (méthode, chemin sans query string) envoyées par une commande. */
async function requestsOf(cmd: WebCommand): Promise<{ method: string; path: string }[]> {
  const sent: { method: string; path: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ method: (init?.method ?? "GET").toUpperCase(), path: String(url).split("?")[0] });
      return { ok: true, status: 200, statusText: "OK", json: async () => null, text: async () => "" };
    }),
  );
  // Une instance par commande : delete_profile ou set_current_profile ne
  // changent pas le profil des commandes suivantes.
  const { invoke } = createWebApiInvoke(webApi, memoryStore("alice"));
  try {
    await invoke(cmd, SAMPLE_ARGS[cmd] as Record<string, unknown> | undefined);
  } catch (e) {
    throw new Error(`${cmd} a échoué avec une réponse 200 simulée : ${e}`);
  }
  return sent;
}

const root = process.cwd(); // racine du dépôt sous `npx vitest run` (et en CI)
const routes = extractRoutes(fs.readFileSync(path.resolve(root, "src-tauri/src/web_server.rs"), "utf-8"));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("câblage — chaque commande web a sa route dans build_router", () => {
  it("lit bien les routes de build_router", () => {
    expect(routes.length).toBeGreaterThan(30);
    const all = routes.find((r) => r.path === "/api/all/{profile}");
    expect(all?.methods).toEqual(["GET"]);
    const position = routes.find((r) => r.path === "/api/position/{profile}/{id}");
    expect(position?.methods.sort()).toEqual(["DELETE", "PUT"]);
  });

  it("chaque commande non locale envoie des requêtes que le serveur route", async () => {
    const problems: string[] = [];
    for (const cmd of WEB_COMMANDS) {
      if (cmd in LOCAL) continue;
      const sent = await requestsOf(cmd);
      if (sent.length === 0) problems.push(`${cmd} : aucune requête HTTP`);
      for (const { method, path: p } of sent) {
        const route = routes.filter((r) => r.pattern.test(p));
        if (route.length === 0) problems.push(`${cmd} : ${method} ${p} — aucune route pour ce chemin`);
        else if (!route.some((r) => r.methods.includes(method)))
          problems.push(`${cmd} : ${method} ${p} — route sans ${method} (${route.map((r) => r.methods.join("/")).join(", ")})`);
      }
    }
    expect(
      problems,
      "Une commande web sans route : ajouter la route dans build_router (web_server.rs), " +
        "ou corriger le chemin dans web-api.ts.",
    ).toEqual([]);
  });

  it("les commandes locales n'appellent pas le serveur, et existent toujours", async () => {
    for (const cmd of Object.keys(LOCAL)) {
      expect(WEB_COMMANDS as readonly string[]).toContain(cmd);
      expect(await requestsOf(cmd as WebCommand), cmd).toEqual([]);
    }
  });

  it("l'app Tauri n'expose que le cache hors ligne (aucune commande de stockage)", () => {
    const tauri = extractTauriCommands(fs.readFileSync(path.resolve(root, "src-tauri/src/lib.rs"), "utf-8"));
    expect(tauri.sort()).toEqual([...TAURI_COMMANDS].sort());
    expect(tauri.filter((c) => (WEB_COMMANDS as readonly string[]).includes(c))).toEqual([]);
  });
});
