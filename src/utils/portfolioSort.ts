import type { PortfolioLine } from "../types";

/** Colonnes triables du tableau de positions. « weight » (Poids) et « value »
 *  (Valeur) utilisent la même métrique (valeur de marché) mais restent deux
 *  colonnes distinctes côté UI — d'où deux clés pour surligner indépendamment. */
export type SortCol = "name" | "shares" | "weight" | "value" | "gain" | "day";
export type SortDir = "asc" | "desc";
export interface PositionSort {
  col: SortCol;
  dir: SortDir;
}

/** Valeur de marché d'une ligne, avec repli sur parts × PRU si le cours manque. */
function lineValue(l: PortfolioLine): number {
  return l.market_value ?? l.position.shares * l.position.avg_cost;
}

/** Comparateur numérique ; les valeurs absentes (null) restent TOUJOURS en
 *  dernier, quel que soit le sens. */
function byNum(get: (l: PortfolioLine) => number | null, dir: SortDir) {
  return (a: PortfolioLine, b: PortfolioLine): number => {
    const av = get(a);
    const bv = get(b);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return dir === "desc" ? bv - av : av - bv;
  };
}

/** Trie une COPIE des lignes (jamais de mutation). */
export function sortPositionLines(lines: PortfolioLine[], col: SortCol, dir: SortDir): PortfolioLine[] {
  const out = [...lines];
  switch (col) {
    case "name": {
      const c = (a: PortfolioLine, b: PortfolioLine) =>
        (a.position.label || a.position.ticker).localeCompare(
          b.position.label || b.position.ticker,
          "fr",
          { sensitivity: "base" },
        );
      return out.sort((a, b) => (dir === "desc" ? -c(a, b) : c(a, b)));
    }
    case "shares":
      return out.sort(byNum((l) => l.position.shares, dir));
    case "gain":
      return out.sort(byNum((l) => l.unrealized_gain, dir));
    case "day":
      return out.sort(byNum((l) => l.change_pct, dir));
    case "value":
    case "weight":
    default:
      return out.sort(byNum(lineValue, dir));
  }
}

/** Règle de clic sur en-tête : nouvelle colonne → décroissant d'abord ;
 *  re-clic sur la même → bascule décroissant ↔ croissant. */
export function nextPositionSort(prev: PositionSort, col: SortCol): PositionSort {
  if (prev.col === col) return { col, dir: prev.dir === "desc" ? "asc" : "desc" };
  return { col, dir: "desc" };
}
