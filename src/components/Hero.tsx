import type { ReactNode } from "react";
import { useMoney } from "../utils/money";
import type { PerfStat } from "../types";
import "./Hero.css";

interface Props {
  netWorth: number;
  currency: string;
  annualPctText: string;
  /** Annual objective amount (e.g. "91 200 €"), shown under the progress %. */
  annualTargetText?: string;
  objectiveLabel?: string;
  /** Investment performance over the selected period (€ + %), shown under the
   *  net worth. € and % come from the same source so they never contradict. */
  perf?: PerfStat | null;
  perfLabel?: string;
  chart?: ReactNode;
  periodTabs?: ReactNode;
}

export function Hero({
  netWorth,
  currency,
  annualPctText,
  annualTargetText,
  objectiveLabel,
  perf,
  perfLabel,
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
          {perf && (
            <div className="hero-sub">
              <b className={perf.gain_eur >= 0 ? "positive" : "negative"}>
                {perf.gain_eur >= 0 ? "+" : ""}{money(perf.gain_eur, currency)}
                {perf.gain_pct != null && ` · ${perf.gain_pct >= 0 ? "+" : ""}${perf.gain_pct.toFixed(1).replace(".", ",")} %`}
              </b>{perfLabel ? ` ${perfLabel}` : ""}
            </div>
          )}
        </div>
        <div className="hero-block">
          <div className="hero-label">Vers l'objectif annuel</div>
          <div className="hero-kpi green">{annualPctText}</div>
          {annualTargetText && <div className="hero-kpi-sub">{annualTargetText}</div>}
        </div>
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
