import { describe, it, expect } from "vitest";
import { sortPositionLines, type PositionSort } from "../portfolioSort";
import type { PortfolioLine } from "../../types";

function line(
  ticker: string,
  over: Partial<Omit<PortfolioLine, "position">> & { label?: string; shares?: number; avg_cost?: number } = {},
): PortfolioLine {
  const { label, shares, avg_cost, ...lineOver } = over;
  return {
    position: {
      id: ticker, account_id: "a", ticker, label: label ?? "",
      shares: shares ?? 1, avg_cost: avg_cost ?? 1, shares_history: [],
    },
    current_price: null, change_pct: null, market_value: null,
    unrealized_gain: null, unrealized_gain_pct: null,
    ...lineOver,
  };
}

const tickers = (lines: PortfolioLine[]) => lines.map((l) => l.position.ticker);

describe("sortPositionLines", () => {
  it("Poids : valeur de marché décroissante", () => {
    const lines = [line("A", { market_value: 100 }), line("B", { market_value: 300 }), line("C", { market_value: 200 })];
    expect(tickers(sortPositionLines(lines, "weight"))).toEqual(["B", "C", "A"]);
  });

  it("Poids : repli valeur = parts × PRU quand market_value est null", () => {
    const lines = [line("A", { shares: 2, avg_cost: 10 }), line("B", { shares: 5, avg_cost: 10 })];
    expect(tickers(sortPositionLines(lines, "weight"))).toEqual(["B", "A"]);
  });

  it("Nom : alphabétique sur le libellé (repli ticker)", () => {
    const lines = [line("ZZZ", { label: "Alpha" }), line("AAA", { label: "Zeta" })];
    expect(tickers(sortPositionLines(lines, "name"))).toEqual(["ZZZ", "AAA"]); // Alpha avant Zeta
  });

  it("Perf : gain % décroissant, nulls en dernier", () => {
    const lines = [
      line("A", { unrealized_gain_pct: 5 }),
      line("B", { unrealized_gain_pct: -2 }),
      line("C", { unrealized_gain_pct: null }),
      line("D", { unrealized_gain_pct: 12 }),
    ];
    expect(tickers(sortPositionLines(lines, "perf"))).toEqual(["D", "A", "B", "C"]);
  });

  it("ne mute pas le tableau d'entrée", () => {
    const lines = [line("A", { market_value: 1 }), line("B", { market_value: 2 })];
    const before = tickers(lines);
    sortPositionLines(lines, "weight");
    expect(tickers(lines)).toEqual(before);
  });

  it("type PositionSort accepté", () => {
    const k: PositionSort = "weight";
    expect(sortPositionLines([], k)).toEqual([]);
  });
});
