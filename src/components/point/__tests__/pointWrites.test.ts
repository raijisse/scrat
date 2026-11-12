import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CashStep, PortfolioStep, PropertyStep } from "../pointModel";

const calls: [string, Record<string, unknown> | undefined][] = [];
let failOn: string | null = null;
vi.mock("../../../invoke-adapter", () => ({
  invoke: async (cmd: string, args?: Record<string, unknown>) => {
    calls.push([cmd, args]);
    await Promise.resolve();
    if (cmd === failOn) throw new Error("refus");
    return cmd === "add_entry" ? { id: `e-${calls.length}` } : true;
  },
}));
import { invokeAs, saveStep, writeAs } from "../pointWrites";

beforeEach(() => {
  calls.length = 0;
  failOn = null;
});

const cash: CashStep = {
  kind: "cash", key: "sam:livret-a", label: "Livret A", owners: ["sam"], lastDate: "2026-10-03", value: 100,
  accountId: "sam:livret-a", localId: "livret-a", profileId: "sam", envelope: "livret_a", valuation: "livrets",
  lastCash: 100, ambiguous: false, regularMonthly: 0, habitualMonthly: 0, ceilingPct: null,
};
const ctx = { current: "camille", today: "2026-11-12" };

describe("writeAs", () => {
  it("écrit chez l'autre membre puis revient au profil courant", async () => {
    await writeAs("sam", "camille", () => import("../../../invoke-adapter").then((m) => m.invoke("add_entry", {})));
    expect(calls.map((c) => [c[0], c[1]?.profileId])).toEqual([
      ["set_current_profile", "sam"], ["add_entry", undefined], ["set_current_profile", "camille"],
    ]);
  });

  it("ne bascule pas pour le profil courant", async () => {
    await writeAs("camille", "camille", async () => 1);
    expect(calls).toEqual([]);
  });

  it("revient au profil courant même si l'écriture échoue, et sérialise les bascules", async () => {
    failOn = "add_entry";
    const { invoke } = await import("../../../invoke-adapter");
    const a = writeAs("sam", "camille", () => invoke("add_entry", {})).catch(() => "ko");
    const b = writeAs("sam", "camille", () => invoke("update_position", {}));
    expect(await a).toBe("ko");
    await b;
    expect(calls.map((c) => c[0])).toEqual([
      "set_current_profile", "add_entry", "set_current_profile",
      "set_current_profile", "update_position", "set_current_profile",
    ]);
    expect(calls[calls.length - 1]?.[1]).toEqual({ profileId: "camille" });
  });
});

describe("invokeAs (fiche compte en foyer)", () => {
  it("écrit chez le titulaire, ids locaux (préfixe du foyer retiré), puis revient", async () => {
    const run = invokeAs("sam", "camille");
    await run("add_entry", { accountId: "sam:livret-a", date: "2026-11-12", contribution: 100, balance: 200, deductible: false });
    await run("update_position", { positionId: "sam:p2", shares: 3, avgCost: 10 });
    expect(calls).toEqual([
      ["set_current_profile", { profileId: "sam" }],
      ["add_entry", { accountId: "livret-a", date: "2026-11-12", contribution: 100, balance: 200, deductible: false }],
      ["set_current_profile", { profileId: "camille" }],
      ["set_current_profile", { profileId: "sam" }],
      ["update_position", { positionId: "p2", shares: 3, avgCost: 10 }],
      ["set_current_profile", { profileId: "camille" }],
    ]);
  });
  it("un id déjà local (rendu par add_position) passe tel quel ; titulaire courant : pas de bascule", async () => {
    await invokeAs("camille", "camille")("set_position_asset_class", { positionId: "p9", assetClass: "crypto" });
    expect(calls).toEqual([["set_position_asset_class", { positionId: "p9", assetClass: "crypto" }]]);
  });
});

describe("saveStep", () => {
  it("solde : add_entry sur l'id local, chez le propriétaire", async () => {
    const res = await saveStep(cash, { kind: "cash", balance: 400, contribution: 300 }, ctx);
    expect(calls[1]).toEqual(["add_entry", { accountId: "livret-a", date: "2026-11-12", contribution: 300, balance: 400, deductible: false }]);
    expect(res.entryId).toBe("e-2");
  });

  it("PER : un versement est déductible par défaut, comme dans la feuille « Opération »", async () => {
    // Régression e2e : le point écrivait deductible=false, l'économie d'impôt PER
    // (Fiscalité) ignorait donc tout versement saisi au point.
    const per: CashStep = { ...cash, key: "per", accountId: "per", localId: "per", profileId: "camille", envelope: "per", valuation: "placements" };
    await saveStep(per, { kind: "cash", balance: 3500, contribution: 500 }, ctx);
    expect(calls[0]).toEqual(["add_entry", { accountId: "per", date: "2026-11-12", contribution: 500, balance: 3500, deductible: true }]);
    calls.length = 0;
    // Retrait ou simple relevé : rien à déduire.
    await saveStep(per, { kind: "cash", balance: 3000, contribution: -500 }, ctx);
    await saveStep(per, { kind: "cash", balance: 3100, contribution: 0 }, ctx);
    expect(calls.map((c) => c[1]?.deductible)).toEqual([false, false]);
    calls.length = 0;
    // PER à positions : même règle sur la saisie des liquidités.
    const perPf: PortfolioStep = {
      kind: "portfolio", key: "per", label: "PER", owners: ["camille"], lastDate: "2026-10-03", value: 0,
      accountId: "per", localId: "per", profileId: "camille", envelope: "per", lastCash: 100,
      positions: [{ id: "p1", localId: "p1", ticker: "CW8", label: "", shares: 1, avgCost: 400, price: 500 }],
    };
    await saveStep(perPf, { kind: "portfolio", cash: 100, contribution: 500, shares: [2] }, ctx);
    expect(calls[0]).toEqual(["add_entry", { accountId: "per", date: "2026-11-12", contribution: 500, balance: 100, deductible: true }]);
  });

  it("revalider une étape remplace sa saisie (pas de versement compté deux fois)", async () => {
    await saveStep(cash, { kind: "cash", balance: 400, contribution: 300 }, { ...ctx, previous: { entryId: "e-old" } });
    expect(calls.map((c) => c[0])).toEqual(["set_current_profile", "delete_entry", "add_entry", "set_current_profile"]);
    expect(calls[1][1]).toEqual({ entryId: "e-old" });
  });

  it("portefeuille : liquidités + seules les lignes changées, PRU au cours du jour", async () => {
    const pf: PortfolioStep = {
      kind: "portfolio", key: "camille:pea", label: "PEA", owners: ["camille"], lastDate: "2026-10-03", value: 0,
      accountId: "camille:pea", localId: "pea", profileId: "camille", envelope: "pea", lastCash: 130,
      positions: [
        { id: "camille:p1", localId: "p1", ticker: "CW8", label: "", shares: 25, avgCost: 400, price: 700 },
        { id: "camille:p2", localId: "p2", ticker: "AI", label: "", shares: 11, avgCost: 150, price: 190 },
      ],
    };
    const res = await saveStep(pf, { kind: "portfolio", cash: 657, contribution: 1227, shares: [26, 11] }, ctx);
    expect(calls.map((c) => c[0])).toEqual(["add_entry", "update_position"]);
    expect(calls[1][1]).toEqual({ positionId: "p1", shares: 26, avgCost: (25 * 400 + 700) / 26 });
    expect(res.shares).toEqual([26, 11]);
    // Retour arrière puis parts rétablies : la ligne déjà écrite est remise à sa valeur.
    calls.length = 0;
    await saveStep(pf, { kind: "portfolio", cash: 657, contribution: 527, shares: [25, 11] }, { ...ctx, previous: res });
    expect(calls.map((c) => c[0])).toEqual(["delete_entry", "add_entry", "update_position"]);
    expect(calls[2][1]).toMatchObject({ positionId: "p1", shares: 25, avgCost: 400 });
  });

  it("bien commun : un relevé chez chacun des propriétaires", async () => {
    const apt: PropertyStep = {
      kind: "property", key: "bien:apt", label: "Appartement", owners: ["camille", "sam"], lastDate: "2026-10-01", value: 0,
      refs: [
        { id: "camille:apt", localId: "apt", profileId: "camille", share: 0.5 },
        { id: "sam:apt2", localId: "apt2", profileId: "sam", share: 0.5 },
      ],
      share: 1, lastValue: 322500, lastCrd: 199510, crdMonthly: 690,
    };
    await saveStep(apt, { kind: "property", value: 325000, crd: 198600 }, ctx);
    expect(calls).toEqual([
      ["add_property_update", { propertyId: "apt", date: "2026-11-12", estimatedValue: 325000, crd: 198600 }],
      ["set_current_profile", { profileId: "sam" }],
      ["add_property_update", { propertyId: "apt2", date: "2026-11-12", estimatedValue: 325000, crd: 198600 }],
      ["set_current_profile", { profileId: "camille" }],
    ]);
  });
});
