import type { PerfStat as PerfStatData } from "../../types";
import { breakdownRows, splitParts, type PeriodBreakdown } from "../../utils/growth";
import { BenchmarkLine, Card, CardHeader, Money, PerfStat } from "../ui";
import { ROW_LABEL } from "./homeModel";
import "./ValuationDetail.css";

/**
 * Ce que l'argent a rapporté sur la période, et lui seul : la part
 * « Valorisation » de la barre du héros détaillée (marchés, intérêts des
 * livrets, immobilier réestimé, crypto), puis le rendement des placements.
 * Mêmes totaux à l'euro que la barre (breakdownRows ⊂ splitParts).
 */
interface Props {
  b: PeriodBreakdown;
  currency: string;
  perf: PerfStatData | null | undefined;
  /** Faux sans compte de placement : pas de rendement à montrer. */
  showPerf: boolean;
  perfPeriodLabel: string;
  asOf: string;
  /** Toucher le titre ouvre la cascade complète. */
  onOpenCascade?: () => void;
  className?: string;
}

export function ValuationDetail({ b, currency, perf, showPerf, perfPeriodLabel, asOf, onOpenCascade, className }: Props) {
  const total = splitParts(b).valorisation;
  const rows = breakdownRows(b).filter((r) => r.group === "valorisation");
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <Card className={className ? `vd ${className}` : "vd"}>
      <CardHeader
        title={
          onOpenCascade ? (
            <button type="button" className="vd-title-btn" onClick={onOpenCascade}>
              Valorisation
            </button>
          ) : (
            "Valorisation"
          )
        }
        action={<Money value={total} currency={currency} signed tone="auto" className="vd-total" />}
      />
      {rows.length > 0 && (
        <ul className="vd-rows">
          {rows.map((r) => (
            <li key={r.key} className="vd-row">
              <span className="vd-k">{ROW_LABEL[r.key]}</span>
              <Money value={r.value} currency={currency} signed tone="auto" className="vd-v" />
              <i
                className={`vd-bar ${r.value < 0 ? "vd-bar--neg" : r.estimate ? "vd-bar--est" : ""}`}
                style={{ width: `${(Math.abs(r.value) / max) * 100}%` }}
                aria-hidden="true"
              />
            </li>
          ))}
        </ul>
      )}
      {showPerf && (
        <div className="vd-perf">
          <PerfStat stat={perf} layout="hero" label="Rendement des placements" asOf={asOf} periodLabel={perfPeriodLabel} currency={currency} />
          <BenchmarkLine stat={perf} />
        </div>
      )}
    </Card>
  );
}
