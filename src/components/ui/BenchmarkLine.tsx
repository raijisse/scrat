import type { PerfStat } from "../../types";
import { benchmarkOf, indexOf, useBenchmark } from "../../utils/benchmark";
import { fmtPct } from "../../utils/format";
import { InfoTip } from "./InfoTip";
import "./BenchmarkLine.css";

/**
 * « MSCI World : +18,4 % sur la même période » : les mêmes versements, aux
 * mêmes dates, placés sur l'indice choisi (Réglages). Même règle que le
 * rendement : cumulé, même durée. Rien quand l'indice n'est pas mesuré.
 */
export function BenchmarkLine({ stat, className }: { stat: PerfStat | null | undefined; className?: string }) {
  const [ticker] = useBenchmark();
  const b = benchmarkOf(stat, ticker);
  if (!b) return null;
  const index = indexOf(ticker);
  return (
    <p className={`ui-bench${className ? ` ${className}` : ""}`}>
      {index.label} : <span className="num">{fmtPct(b.return_cumulative!, { signed: true })}</span> sur la même période{" "}
      <InfoTip
        label={`Comparaison à ${index.label}`}
        text={`Mêmes versements, aux mêmes dates, placés sur l'${index.detail}. Indice à choisir dans Réglages.`}
      />
    </p>
  );
}
