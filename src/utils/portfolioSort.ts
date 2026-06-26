import type { PortfolioLine } from "../types";

/** Critères de tri des positions d'un compte. « weight » (poids/proportion) =
 *  valeur de marché décroissante — c'est le même ordre que par valeur absolue,
 *  donc on n'expose qu'une option. */
export type PositionSort = "weight" | "name" | "perf";

/** Valeur de marché d'une ligne, avec repli sur parts × PRU si le cours manque. */
function lineValue(l: PortfolioLine): number {
  return l.market_value ?? l.position.shares * l.position.avg_cost;
}

/** Trie une COPIE des lignes (jamais de mutation). Stable par construction de
 *  Array.prototype.sort en JS moderne. */
export function sortPositionLines(lines: PortfolioLine[], key: PositionSort): PortfolioLine[] {
  const out = [...lines];
  switch (key) {
    case "name":
      return out.sort((a, b) =>
        (a.position.label || a.position.ticker).localeCompare(
          b.position.label || b.position.ticker,
          "fr",
          { sensitivity: "base" },
        ),
      );
    case "perf":
      // Gain % décroissant ; les lignes sans perf (null) en dernier.
      return out.sort(
        (a, b) => (b.unrealized_gain_pct ?? -Infinity) - (a.unrealized_gain_pct ?? -Infinity),
      );
    case "weight":
    default:
      return out.sort((a, b) => lineValue(b) - lineValue(a));
  }
}
