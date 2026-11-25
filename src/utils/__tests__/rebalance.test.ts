import { describe, it, expect } from "vitest";
import type { Allocation } from "../../types";
import { mergeRebalance } from "../rebalance";

describe("allocation cible du foyer (lot D, P5)", () => {
  const camille: Allocation = {
    slices: [
      { asset_class: "real_estate", amount: 100_000, pct: 50 },
      { asset_class: "stocks", amount: 30_000, pct: 15 },
      { asset_class: "money_market", amount: 70_000, pct: 35 },
    ],
    unclassified: [],
    total: 200_000,
    rebalance: {
      base: 100_000,
      rows: [
        { asset_class: "stocks", amount: 30_000, pct: 30, target_pct: 50, gap: -20_000, sale_tax: 0 },
        { asset_class: "money_market", amount: 70_000, pct: 70, target_pct: 50, gap: 20_000, sale_tax: 0 },
      ],
      sale_tax: 0,
    },
  };
  const sam: Allocation = {
    slices: [
      { asset_class: "real_estate", amount: 60_000, pct: 60 },
      { asset_class: "stocks", amount: 10_000, pct: 10 },
      { asset_class: "money_market", amount: 30_000, pct: 30 },
    ],
    unclassified: [{ id: "pee", kind: "account", label: "PEE", amount: 12_000 }],
    total: 112_000,
  };

  it("somme des cibles de chacun ; sans cible, la répartition actuelle compte comme cible", () => {
    const r = mergeRebalance([camille, sam])!;
    expect(r.base).toBe(140_000);
    const stocks = r.rows.find((x) => x.asset_class === "stocks")!;
    expect(stocks).toMatchObject({ amount: 40_000, gap: -20_000 });
    expect(stocks.pct).toBeCloseTo((40_000 / 140_000) * 100, 9);
    expect(stocks.target_pct).toBeCloseTo((60_000 / 140_000) * 100, 9);
    expect(r.rows.reduce((t, x) => t + x.target_pct, 0)).toBeCloseTo(100, 9);
    expect(r.rows.some((x) => x.asset_class === "real_estate")).toBe(false);
  });

  it("personne n'a de cible : rien", () => {
    expect(mergeRebalance([{ ...camille, rebalance: null }, sam])).toBeNull();
  });
});
