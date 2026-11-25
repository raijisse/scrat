import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PortfolioStep } from "../pointModel";
import { initialPrices, needsTypedPrice, readPrices, withTypedPrices } from "../typedPrices";
import { portfolioValue } from "../pointModel";

const calls: [string, Record<string, unknown> | undefined][] = [];
vi.mock("../../../invoke-adapter", () => ({
  invoke: async (cmd: string, args?: Record<string, unknown>) => {
    calls.push([cmd, args]);
    return [{ id: `op-${calls.length}` }];
  },
}));
import { saveStep } from "../pointWrites";

beforeEach(() => {
  calls.length = 0;
});

// Assurance-vie : une UC cotée (Carmignac Patrimoine), une UC sans cotation
// (Carmignac Investissement, ticker = ISIN) déjà relevée, une jamais relevée.
const positions = [
  { id: "p1", localId: "p1", ticker: "Y9U6.F", label: "Carmignac Patrimoine", shares: 3, avgCost: 700, price: 820.4, manual: null },
  { id: "p2", localId: "p2", ticker: "FR0010148981", label: "Carmignac Investissement", shares: 2, avgCost: 280, price: 312.5, manual: "2026-10-03" },
  { id: "p3", localId: "p3", ticker: "FR0000292278", label: "Fonds maison", shares: 5, avgCost: 100, price: null, manual: null },
];

describe("cours saisis au point", () => {
  it("seules les lignes sans cotation demandent un cours", () => {
    expect(positions.map(needsTypedPrice)).toEqual([false, true, true]);
  });

  it("pré-rempli : le dernier cours saisi ; rien pour une ligne jamais relevée ni pour une ligne cotée", () => {
    expect(initialPrices(positions)).toEqual(["", "312,50", ""]);
  });

  it("lecture : vide = rien à écrire, illisible ou nul = refus", () => {
    expect(readPrices(positions, ["", "315,2", ""])).toEqual([undefined, 315.2, undefined]);
    expect(readPrices(positions, ["999", "", "101"])).toEqual([undefined, undefined, 101]);
    expect(readPrices(positions, ["", "abc", ""])).toBeNull();
    expect(readPrices(positions, ["", "0", ""])).toBeNull();
  });

  it("la valeur du point suit le cours qu'on tape ; vide ou illisible, le dernier connu", () => {
    const shares = positions.map((p) => p.shares);
    // 1 000 € d'espèces + 3 × 820,4 + 2 × 315,2 + 5 × 101 (au lieu du PRU de 100).
    expect(portfolioValue(1000, withTypedPrices(positions, ["", "315,2", "101"]), shares)).toBeCloseTo(1000 + 2461.2 + 630.4 + 505, 6);
    expect(portfolioValue(1000, withTypedPrices(positions, ["999", "abc", ""]), shares)).toBeCloseTo(1000 + 2461.2 + 625 + 500, 6);
  });

  it("un cours saisi part avec la ligne dans le relevé, même à parts inchangées", async () => {
    const step: PortfolioStep = {
      kind: "portfolio", key: "camille:av", label: "AV", owners: ["camille"], lastDate: "2026-10-03", value: 0,
      accountId: "camille:av", localId: "av", profileId: "camille", envelope: "assurance_vie", lastCash: 5000, positions,
    };
    await saveStep(step, { kind: "portfolio", cash: 5000, contribution: 0, shares: [3, 2, 5], prices: [undefined, 315.2, 101] }, { current: "camille", today: "2026-11-25" });
    const op = (calls[0][1]!.ops as { positions: unknown[] }[])[0];
    expect(op.positions).toEqual([
      { position_id: "p2", shares: 2, price: 315.2 },
      { position_id: "p3", shares: 5, price: 101 },
    ]);
  });
});
