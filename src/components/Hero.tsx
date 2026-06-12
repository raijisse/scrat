import type { ReactNode } from "react";
import { useMoney } from "../utils/money";
import "./Hero.css";

interface Props {
  netWorth: number;
  currency: string;
  annualPctText: string;
  objectiveLabel?: string;
  periodDelta?: number;
  periodDeltaLabel?: string;
  perfText?: string;
  onPerfClick?: () => void;
  chart?: ReactNode;
  periodTabs?: ReactNode;
}

export function Hero({
  netWorth,
  currency,
  annualPctText,
  objectiveLabel,
  periodDelta,
  periodDeltaLabel,
  perfText,
  onPerfClick,
  chart,
  periodTabs,
}: Props) {
  const money = useMoney();
  return (
    <section className={chart ? "hero hero-with-chart" : "hero"}>
      {chart && <div className="hero-chart-bg">{chart}</div>}
      {periodTabs && <div className="hero-period-tabs">{periodTabs}</div>}
      <div className="hero-content">
        <div className="hero-block hero-primary">
          <div className="hero-label">Patrimoine net</div>
          <div className="hero-num">{money(netWorth, currency)}</div>
          {periodDelta !== undefined && (
            <div className="hero-sub">
              <b className={periodDelta >= 0 ? "positive" : "negative"}>
                {periodDelta >= 0 ? "+" : ""}{money(periodDelta, currency)}
              </b> {periodDeltaLabel ?? "sur la période"}
            </div>
          )}
        </div>
        <div className="hero-block">
          <div className="hero-label">Progression annuelle</div>
          <div className="hero-kpi green">{annualPctText}</div>
        </div>
        {perfText !== undefined && (
          <button
            className="hero-block hero-perf-btn"
            onClick={onPerfClick}
            aria-label="Performance"
            type="button"
          >
            <div className="hero-label">Performance</div>
            <div className="hero-kpi violet">{perfText}</div>
          </button>
        )}
        {objectiveLabel && (
          <div className="hero-block">
            <div className="hero-label">Objectif</div>
            <div className="hero-kpi violet">{objectiveLabel}</div>
          </div>
        )}
      </div>
    </section>
  );
}
