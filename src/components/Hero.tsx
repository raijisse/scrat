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
  /** Year-to-date: net savings (€, all accounts) + investment perf (PerfStat). */
  ytdSavings?: number;
  ytdPerf?: PerfStat | null;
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
  ytdSavings,
  ytdPerf,
  chart,
  periodTabs,
}: Props) {
  const money = useMoney();
  return (
    <section className={chart ? "hero hero-with-chart" : "hero"}>
      {chart && <div className="hero-chart-bg">{chart}</div>}
      {periodTabs && <div className="hero-period-tabs">{periodTabs}</div>}
      <div className="hero-content">
        <div className="hero-block hero-primary" data-tour="dashboard-perf">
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
          {(() => {
            const hasSavings = ytdSavings != null && ytdSavings !== 0;
            const hasPerf = !!ytdPerf;
            if (!hasSavings && !hasPerf) return null;
            return (
              <div className="hero-ytd">
                Cette année :{" "}
                {hasSavings && (
                  <span className={ytdSavings! >= 0 ? "positive" : "negative"}>
                    {ytdSavings! >= 0 ? "+" : ""}{money(ytdSavings!, currency)} épargnés
                  </span>
                )}
                {hasSavings && hasPerf ? " · " : ""}
                {hasPerf && (
                  <span className={ytdPerf!.gain_eur >= 0 ? "positive" : "negative"}>
                    {ytdPerf!.gain_pct != null
                      ? `${ytdPerf!.gain_pct >= 0 ? "+" : ""}${ytdPerf!.gain_pct.toFixed(1).replace(".", ",")} %`
                      : `${ytdPerf!.gain_eur >= 0 ? "+" : ""}${money(ytdPerf!.gain_eur, currency)}`} de perf
                  </span>
                )}
              </div>
            );
          })()}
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
