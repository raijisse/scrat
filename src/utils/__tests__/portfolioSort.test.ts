import { describe, it, expect } from "vitest";
import { sortPositionLines, nextPositionSort, type PositionSort } from "../portfolioSort";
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
  it("Valeur/Poids décroissant puis croissant", () => {
    const lines = [line("A", { market_value: 100 }), line("B", { market_value: 300 }), line("C", { market_value: 200 })];
    expect(tickers(sortPositionLines(lines, "value", "desc"))).toEqual(["B", "C", "A"]);
    expect(tickers(sortPositionLines(lines, "value", "asc"))).toEqual(["A", "C", "B"]);
    // "weight" (poids) = même métrique que "value"
    expect(tickers(sortPositionLines(lines, "weight", "desc"))).toEqual(["B", "C", "A"]);
  });

  it("Valeur : repli parts × PRU quand market_value est null", () => {
    const lines = [line("A", { shares: 2, avg_cost: 10 }), line("B", { shares: 5, avg_cost: 10 })];
    expect(tickers(sortPositionLines(lines, "value", "desc"))).toEqual(["B", "A"]);
  });

  it("Parts (nombre d'actions)", () => {
    const lines = [line("A", { shares: 6 }), line("B", { shares: 200 }), line("C", { shares: 25 })];
    expect(tickers(sortPositionLines(lines, "shares", "desc"))).toEqual(["B", "C", "A"]);
    expect(tickers(sortPositionLines(lines, "shares", "asc"))).toEqual(["A", "C", "B"]);
  });

  it("Nom : desc = Z→A, asc = A→Z (sur le libellé, repli ticker)", () => {
    const lines = [line("ZZZ", { label: "Alpha" }), line("AAA", { label: "Zeta" })];
    expect(tickers(sortPositionLines(lines, "name", "asc"))).toEqual(["ZZZ", "AAA"]); // Alpha < Zeta
    expect(tickers(sortPositionLines(lines, "name", "desc"))).toEqual(["AAA", "ZZZ"]);
  });

  it("+/− (gain) et Jour : nulls toujours en dernier, quel que soit le sens", () => {
    const g = [line("A", { unrealized_gain: 50 }), line("B", { unrealized_gain: null }), line("C", { unrealized_gain: -10 })];
    expect(tickers(sortPositionLines(g, "gain", "desc"))).toEqual(["A", "C", "B"]);
    expect(tickers(sortPositionLines(g, "gain", "asc"))).toEqual(["C", "A", "B"]); // null reste dernier
    const d = [line("A", { change_pct: 1.2 }), line("B", { change_pct: -0.5 })];
    expect(tickers(sortPositionLines(d, "day", "desc"))).toEqual(["A", "B"]);
  });

  it("ne mute pas le tableau d'entrée", () => {
    const lines = [line("A", { market_value: 1 }), line("B", { market_value: 2 })];
    const before = tickers(lines);
    sortPositionLines(lines, "value", "desc");
    expect(tickers(lines)).toEqual(before);
  });
});

describe("nextPositionSort (clic sur en-tête)", () => {
  const start: PositionSort = { col: "weight", dir: "desc" };

  it("colonne différente → décroissant d'abord", () => {
    expect(nextPositionSort(start, "name")).toEqual({ col: "name", dir: "desc" });
  });

  it("même colonne → bascule desc ↔ asc", () => {
    expect(nextPositionSort({ col: "name", dir: "desc" }, "name")).toEqual({ col: "name", dir: "asc" });
    expect(nextPositionSort({ col: "name", dir: "asc" }, "name")).toEqual({ col: "name", dir: "desc" });
  });
});
