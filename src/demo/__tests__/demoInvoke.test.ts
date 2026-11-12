import { describe, it, expect, vi, afterEach } from "vitest";
import { createDemoInvoke, type DemoSeed } from "../demoInvoke";
import { DEMO_PROFILES } from "../seed";
import { WEB_COMMANDS } from "../../command-map";
import type { DashboardData, Entry, Position, Profile } from "../../types";
import camille from "../fixtures/camille.json";
import sam from "../fixtures/sam.json";

const TODAY = "2026-11-12";

function seed(): DemoSeed {
  return {
    profiles: DEMO_PROFILES,
    data: { camille: camille as unknown as DashboardData, sam: sam as unknown as DashboardData },
  };
}

function demo() {
  return createDemoInvoke(seed(), { today: () => TODAY });
}

async function all(invoke: ReturnType<typeof demo>, profileId = "camille"): Promise<DashboardData> {
  return invoke("get_all_data", { profileId });
}

const balanceOf = (d: DashboardData, accountId: string) =>
  d.projection.per_account.find((p) => p.account_id === accountId)!.current_balance;
const last = <T,>(xs: T[]) => xs[xs.length - 1];

afterEach(() => vi.restoreAllMocks());

describe("démo : lectures", () => {
  it("sert les deux profils fictifs et leurs données", async () => {
    const invoke = demo();
    const profiles: Profile[] = await invoke("get_profiles");
    expect(profiles.map((p) => p.name)).toEqual(["Camille", "Sam"]);
    expect((await all(invoke, "sam")).accounts.length).toBeGreaterThan(0);
  });

  it("chaque lecture est une copie : modifier le résultat ne touche pas la démo", async () => {
    const invoke = demo();
    const d = await all(invoke);
    d.accounts.length = 0;
    expect((await all(invoke)).accounts.length).toBeGreaterThan(0);
  });

  it("un profil inconnu est refusé, comme par le serveur", async () => {
    await expect(demo()("get_all_data", { profileId: "inconnu" })).rejects.toThrow();
  });

  it("la recherche de titres reste locale", async () => {
    const res = await demo()("search_ticker", { query: "world" });
    expect(res.map((r: { symbol: string }) => r.symbol)).toContain("CW8.PA");
  });
});

describe("démo : écritures simulées en mémoire", () => {
  it("un relevé plus récent déplace solde, patrimoine et courbes du même écart", async () => {
    const invoke = demo();
    await invoke("set_current_profile", { profileId: "camille" });
    const before = await all(invoke);
    const delta = 500;
    const entry: Entry = await invoke("add_entry", {
      accountId: "livret-a", date: TODAY, contribution: 500, balance: balanceOf(before, "livret-a") + delta,
    });
    expect(entry.id).toBeTruthy();

    const after = await all(invoke);
    expect(after.entries.some((e) => e.id === entry.id)).toBe(true);
    expect(balanceOf(after, "livret-a")).toBeCloseTo(balanceOf(before, "livret-a") + delta, 6);
    expect(after.projection.total_current).toBeCloseTo(before.projection.total_current + delta, 6);
    expect(after.net_worth.total).toBeCloseTo(before.net_worth.total + delta, 6);
    expect(last(after.history)).toEqual({ date: TODAY, total: last(before.history).total + delta });
    expect(last(after.account_history["livret-a"]).total).toBeCloseTo(balanceOf(before, "livret-a") + delta, 6);
    // Le passé ne bouge pas.
    expect(after.history[0]).toEqual(before.history[0]);
  });

  it("un relevé antérieur au dernier ne change pas le solde actuel", async () => {
    const invoke = demo();
    const before = await all(invoke);
    await invoke("add_entry", { accountId: "livret-a", date: "2025-02-10", contribution: 0, balance: 1 });
    const after = await all(invoke);
    expect(balanceOf(after, "livret-a")).toBe(balanceOf(before, "livret-a"));
    expect(after.net_worth.total).toBe(before.net_worth.total);
  });

  it("supprimer le relevé ajouté rétablit le solde", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const e: Entry = await invoke("add_entry", { accountId: "ldds", date: TODAY, contribution: 0, balance: 9999 });
    await invoke("delete_entry", { entryId: e.id });
    const after = await all(invoke);
    expect(balanceOf(after, "ldds")).toBeCloseTo(balanceOf(before, "ldds"), 6);
    expect(after.net_worth.total).toBeCloseTo(before.net_worth.total, 6);
  });

  it("un compte inconnu est refusé, sans rien écrire", async () => {
    const invoke = demo();
    await expect(invoke("add_entry", { accountId: "camille:pea", date: TODAY, contribution: 0, balance: 1 })).rejects.toThrow(/Compte inconnu/);
  });

  it("ajouter puis supprimer un compte", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const acc = await invoke("add_account", { label: "Livret jeune", envelopeType: "other", initialBalance: 1200, target: 1600 });
    let d = await all(invoke);
    expect(d.accounts.map((a) => a.label)).toContain("Livret jeune");
    expect(balanceOf(d, acc.id)).toBe(1200);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 1200, 6);

    await invoke("delete_account", { accountId: "livret-a" });
    d = await all(invoke);
    expect(d.accounts.some((a) => a.id === "livret-a")).toBe(false);
    expect(d.entries.some((e) => e.account_id === "livret-a")).toBe(false);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 1200 - balanceOf(before, "livret-a"), 6);
    // La courbe perd la contribution du compte supprimé, point par point.
    const first = before.account_history["livret-a"][0];
    const h = d.history.find((p) => p.date === first.date)!;
    const h0 = before.history.find((p) => p.date === first.date)!;
    expect(h.total).toBeCloseTo(h0.total - first.total, 6);
  });

  it("objectifs et réglages du profil", async () => {
    const invoke = demo();
    await invoke("set_account_target", { accountId: "pea", target: 50000 });
    await invoke("set_ultimate_target", { amount: 300000, targetDate: "2035-12-31" });
    await invoke("set_projection_interest", { enabled: false, rate: 0.05 });
    await invoke("set_currency", { currency: "USD" });
    const d = await all(invoke);
    expect(d.accounts.find((a) => a.id === "pea")!.target).toBe(50000);
    expect(d.projection.per_account.find((p) => p.account_id === "pea")!.target).toBe(50000);
    expect(d.ultimate_target).toEqual({ amount: 300000, target_date: "2035-12-31" });
    expect(d.projection_interest_enabled).toBe(false);
    expect(d.projection_interest_rate).toBe(0.05);
    expect(d.currency).toBe("USD");
    await invoke("clear_ultimate_target");
    expect((await all(invoke)).ultimate_target).toBeNull();
  });

  it("une position ajoutée est valorisée au cours figé du titre", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const line = before.portfolios.pea.lines.find((l) => l.position.ticker === "CW8.PA")!;
    const pos: Position = await invoke("add_position", { accountId: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 2, avgCost: 500 });
    const d = await all(invoke);
    const mv = 2 * line.current_price!;
    expect(d.positions.some((p) => p.id === pos.id)).toBe(true);
    expect(d.portfolios.pea.total_value).toBeCloseTo(before.portfolios.pea.total_value + mv, 6);
    expect(balanceOf(d, "pea")).toBeCloseTo(balanceOf(before, "pea") + mv, 6);
    expect(await invoke("get_portfolio", { accountId: "pea" })).toEqual(d.portfolios.pea);
    await invoke("delete_position", { positionId: pos.id });
    expect(balanceOf(await all(invoke), "pea")).toBeCloseTo(balanceOf(before, "pea"), 6);
  });

  it("une réestimation du bien change la valeur nette", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const prop = before.net_worth.properties[0];
    await invoke("add_property_update", { propertyId: prop.property_id, date: TODAY, estimatedValue: prop.estimated_value + 10000, crd: prop.crd });
    const d = await all(invoke);
    expect(d.net_worth.total_equity).toBeCloseTo(before.net_worth.total_equity + 10000 * prop.share, 6);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 10000 * prop.share, 6);
  });

  it("le foyer est commun aux deux profils", async () => {
    const invoke = demo();
    const hh = (await all(invoke)).households[0];
    await invoke("set_household", { household: { ...hh, parts: 3 } });
    expect((await all(invoke, "sam")).households[0].parts).toBe(3);
    await invoke("delete_household", { householdId: hh.id });
    expect((await all(invoke, "sam")).households).toEqual([]);
  });

  it("simulation PER : économie = versement × taux marginal du foyer", async () => {
    const invoke = demo();
    const res = await invoke("simulate_per_contribution", { householdId: "foyer-demo", extra: 1000 });
    expect(res).toEqual({ saving: 300, marginal_rate: 0.3, deductible_capped: false });
  });

  it("profils : ajout (vide, lisible), renommage, jamais le dernier supprimé", async () => {
    const invoke = demo();
    await invoke("add_profile", { id: "alex", name: "Alex", color: "#000" });
    const empty = await all(invoke, "alex");
    expect(empty.accounts).toEqual([]);
    expect(empty.net_worth.total).toBe(0);
    await invoke("rename_profile", { profileId: "alex", name: "Alexis" });
    expect((await invoke("get_profiles")).map((p: Profile) => p.name)).toContain("Alexis");
    await invoke("delete_profile", { profileId: "alex" });
    await invoke("delete_profile", { profileId: "sam" });
    await expect(invoke("delete_profile", { profileId: "camille" })).rejects.toThrow(/dernier profil/);
  });

  it("import CSV : les doublons sont ignorés", async () => {
    const invoke = demo();
    const d = await all(invoke);
    const existing = d.entries.find((e) => e.account_id === "ldds")!;
    const res = await invoke("import_entries", {
      entries: [
        { accountId: "ldds", date: existing.date, contribution: 0, balance: existing.balance },
        { accountId: "ldds", date: TODAY, contribution: 0, balance: 7000 },
        { accountId: "ldds", date: TODAY, contribution: 0, balance: 7000 },
      ],
    });
    expect(res).toEqual({ added: 1, skipped: 2 });
  });

  it("restaurer une sauvegarde est refusé, avec un message clair", async () => {
    await expect(demo()("import_data", { bundle: {} })).rejects.toThrow(/démo/i);
  });

  it("rien n'est enregistré : une nouvelle démo repart des données d'origine", async () => {
    const a = demo();
    await a("set_account_target", { accountId: "pea", target: 1 });
    const b = demo();
    expect((await all(b)).accounts.find((x) => x.id === "pea")!.target).not.toBe(1);
  });
});

describe("démo : couverture des commandes", () => {
  it("répond à toutes les commandes du front, sans aucun appel réseau", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invoke = demo();
    const d = await all(invoke);
    const pos = d.positions[0];
    const entry = d.entries[0];
    const hh = d.households[0];
    const ARGS: Record<string, Record<string, unknown> | undefined> = {
      set_current_profile: { profileId: "camille" },
      add_profile: { id: "zoe", name: "Zoé", color: "#111" },
      rename_profile: { profileId: "zoe", name: "Zoë" },
      delete_profile: { profileId: "zoe" },
      get_all_data: { profileId: "camille" },
      import_entries: { entries: [] },
      add_entry: { accountId: "ldds", date: TODAY, contribution: 0, balance: 1 },
      delete_entry: { entryId: entry.id },
      delete_account: { accountId: "av" },
      add_account: { label: "X", envelopeType: "other", initialBalance: 0, target: 0 },
      update_account: { accountId: "ldds", label: "LDDS", envelopeType: "ldds", initialBalance: 6400 },
      set_account_target: { accountId: "ldds", target: 1 },
      set_projection_interest: { enabled: true, rate: 0.03 },
      set_pace_override: { accountId: "ldds", month: "2026-10", included: false },
      set_yearly_targets: { archiveYear: 2026, targets: [{ account_id: "ldds", target: 2 }] },
      set_currency: { currency: "EUR" },
      set_account_envelope: { accountId: "ldds", envelopeType: "ldds" },
      set_account_asset_class: { accountId: "ldds", assetClass: "cash" },
      add_property: { label: "Studio", purchasePrice: 100000, share: 1 },
      add_property_update: { propertyId: d.properties[0].id, date: TODAY, estimatedValue: 1, crd: 0 },
      unlock_badge: { badgeId: "b", date: TODAY },
      set_ultimate_target: { amount: 1 },
      add_position: { accountId: "pea", ticker: "NEW.PA", label: "Nouveau", shares: 1, avgCost: 10 },
      update_position: { positionId: pos.id, shares: 1, avgCost: 1 },
      set_position_asset_class: { positionId: pos.id, assetClass: "stocks" },
      delete_position: { positionId: pos.id },
      get_portfolio: { accountId: "pea" },
      search_ticker: { query: "a" },
      set_household: { household: hh },
      delete_household: { householdId: hh.id },
      simulate_per_contribution: { householdId: hh.id, extra: 100 },
      import_data: { bundle: {} },
      create_share: { label: "Parents", profileId: "camille" },
      revoke_share: { id: "demo-share-1" },
    };
    for (const cmd of WEB_COMMANDS) {
      const run = invoke(cmd, ARGS[cmd]);
      if (cmd === "import_data") await expect(run).rejects.toThrow(/démo/i);
      else await expect(run, cmd).resolves.not.toBeUndefined();
    }
    await expect(invoke("commande_inconnue")).rejects.toThrow(/Unknown/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("l'export produit une sauvegarde Scrat des données fictives", async () => {
    const bundle = await demo()("export_data");
    expect(bundle.format).toBe("scrat-export");
    expect(bundle.profiles.map((p: Profile) => p.id)).toEqual(["camille", "sam"]);
    expect(bundle.data.camille.accounts.length).toBeGreaterThan(0);
    expect(bundle.data.camille.objective_deadline).toMatch(/^\d{4}-12-31$/);
  });
});
