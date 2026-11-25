import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CashStep, PortfolioStep, PropertyStep } from "../pointModel";

const calls: [string, Record<string, unknown> | undefined][] = [];
vi.mock("../../../invoke-adapter", () => ({
  invoke: async (cmd: string, args?: Record<string, unknown>) => {
    calls.push([cmd, args]);
    // Une opération par échéance confirmée, puis une par opération envoyée.
    const n = ((args?.confirms as unknown[]) ?? []).length + Math.max(1, ((args?.ops as unknown[]) ?? []).length);
    return Array.from({ length: n }, (_, i) => ({ id: `op-${calls.length}${i ? `-${i}` : ""}` }));
  },
}));
import { saveStep, undoStep } from "../pointWrites";

beforeEach(() => {
  calls.length = 0;
});

const cash: CashStep = {
  kind: "cash", key: "sam:livret-a", label: "Livret A", owners: ["sam"], lastDate: "2026-10-03", value: 100,
  accountId: "sam:livret-a", localId: "livret-a", profileId: "sam", envelope: "livret_a", valuation: "livrets",
  lastCash: 100, ambiguous: false, regularMonthly: 0, habitualMonthly: 0, ceilingPct: null,
};
const ctx = { current: "camille", today: "2026-11-12" };

describe("saveStep : une étape = une requête", () => {
  it("solde : un relevé chez le propriétaire, id local, sans changer de profil courant", async () => {
    const res = await saveStep(cash, { kind: "cash", balance: 400, contribution: 300 }, ctx);
    expect(calls).toEqual([
      ["apply_operation", {
        profileId: "sam",
        ops: [{ kind: "releve", account_id: "livret-a", date: "2026-11-12", balance: 400, contribution: 300, deductible: false }],
      }],
    ]);
    expect(res.parts).toEqual([{ profileId: "sam", operationIds: ["op-1"] }]);
  });

  it("PER : un versement est déductible par défaut, comme dans la feuille « Opération »", async () => {
    // Régression e2e : le point écrivait deductible=false, l'économie d'impôt PER
    // (Fiscalité) ignorait donc tout versement saisi au point.
    const per: CashStep = { ...cash, key: "per", accountId: "per", localId: "per", profileId: "camille", envelope: "per", valuation: "placements" };
    await saveStep(per, { kind: "cash", balance: 3500, contribution: 500 }, ctx);
    await saveStep(per, { kind: "cash", balance: 3000, contribution: -500 }, ctx);
    await saveStep(per, { kind: "cash", balance: 3100, contribution: 0 }, ctx);
    const deductible = calls.map((c) => (c[1]!.ops as { deductible: boolean }[])[0].deductible);
    expect(deductible).toEqual([true, false, false]);
  });

  it("revalider une étape remplace son opération dans la même requête (pas de versement compté deux fois)", async () => {
    const first = await saveStep(cash, { kind: "cash", balance: 400, contribution: 300 }, ctx);
    calls.length = 0;
    await saveStep(cash, { kind: "cash", balance: 450, contribution: 300 }, { ...ctx, replaces: first.parts });
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({ profileId: "sam", replaces: ["op-1"] });
  });

  it("portefeuille : liquidités et seules les lignes recomptées, PRU au cours du jour, en un relevé", async () => {
    const pf: PortfolioStep = {
      kind: "portfolio", key: "camille:pea", label: "PEA", owners: ["camille"], lastDate: "2026-10-03", value: 0,
      accountId: "camille:pea", localId: "pea", profileId: "camille", envelope: "pea", lastCash: 130,
      positions: [
        { id: "camille:p1", localId: "p1", ticker: "CW8", label: "", shares: 25, avgCost: 400, price: 700 },
        { id: "camille:p2", localId: "p2", ticker: "AI", label: "", shares: 11, avgCost: 150, price: 190 },
      ],
    };
    await saveStep(pf, { kind: "portfolio", cash: 657, contribution: 1227, shares: [26, 11] }, ctx);
    expect(calls).toEqual([
      ["apply_operation", {
        profileId: "camille",
        ops: [{
          kind: "releve", account_id: "pea", date: "2026-11-12", balance: 657, contribution: 1227, deductible: false,
          positions: [{ position_id: "p1", shares: 26, avg_cost: (25 * 400 + 700) / 26 }],
        }],
      }],
    ]);
  });

  it("bien commun : un relevé, toutes les copies, au profil courant s'il est propriétaire", async () => {
    const apt: PropertyStep = {
      kind: "property", key: "bien:apt", label: "Appartement", owners: ["camille", "sam"], lastDate: "2026-10-01", value: 0,
      refs: [
        { id: "sam:apt2", localId: "apt2", profileId: "sam", share: 0.5 },
        { id: "camille:apt", localId: "apt", profileId: "camille", share: 0.5 },
      ],
      share: 1, lastValue: 322500, lastCrd: 199510, loanCrd: null,
    };
    await saveStep(apt, { kind: "property", value: 325000, crd: 198600 }, ctx);
    expect(calls).toEqual([
      ["apply_operation", {
        profileId: "camille",
        ops: [{
          kind: "property_valuation", date: "2026-11-12", estimated_value: 325000, crd: 198600,
          targets: [{ profile_id: "sam", property_id: "apt2" }, { profile_id: "camille", property_id: "apt" }],
        }],
      }],
    ]);
  });

  it("D1 : l'échéance comptée dans l'étape est confirmée avec le relevé, en une requête, ids du titulaire", async () => {
    const pf: PortfolioStep = {
      kind: "portfolio", key: "camille:pea", label: "PEA", owners: ["camille"], lastDate: "2026-10-03", value: 0,
      accountId: "camille:pea", localId: "pea", profileId: "camille", envelope: "pea", lastCash: 166.29,
      positions: [{ id: "camille:cw8", localId: "cw8", ticker: "CW8", label: "", shares: 26, avgCost: 478, price: 711.81 }],
    };
    const confirms = [{ plan_id: "camille:dca", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } }];
    const res = await saveStep(pf, { kind: "portfolio", cash: 166.29, contribution: 0, shares: [26], confirms }, ctx);
    expect(calls).toEqual([
      ["apply_operation", {
        profileId: "camille",
        ops: [{ kind: "releve", account_id: "pea", date: "2026-11-12", balance: 166.29, contribution: 0, deductible: false }],
        confirms: [{ plan_id: "dca", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } }],
      }],
    ]);

    // « Annuler » : une seule requête défait l'achat et le relevé (l'échéance redevient due).
    calls.length = 0;
    await undoStep(res);
    expect(res.parts).toEqual([{ profileId: "camille", operationIds: ["op-1", "op-1-1"] }]);
    expect(calls).toEqual([["apply_operation", { profileId: "camille", ops: [], replaces: ["op-1", "op-1-1"] }]]);
  });

  it("bien commun en vue profil : les copies des co-propriétaires sont visées aussi (incident du 12/11/2026)", async () => {
    const rp: PropertyStep = {
      kind: "property", key: "bien:rp", label: "Résidence principale", owners: ["regis"], lastDate: "2026-10-28", value: 0,
      refs: [{ id: "rp", localId: "rp", profileId: "regis", share: 0.55 }],
      share: 0.55, lastValue: 350000, lastCrd: 262034.49, loanCrd: null,
    };
    const coOwners = [{ profile_id: "eva", property_id: "rp-eva" }, { profile_id: "regis", property_id: "rp" }];
    await saveStep(rp, { kind: "property", value: 350000, crd: 262034 }, { current: "regis", today: "2026-11-12", coOwners });
    expect(calls[0][1]).toMatchObject({
      profileId: "regis",
      ops: [{ targets: [{ profile_id: "regis", property_id: "rp" }, { profile_id: "eva", property_id: "rp-eva" }] }],
    });
  });
});
