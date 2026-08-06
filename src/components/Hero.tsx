import { useState, type ReactNode } from "react";
import { useMoney } from "../utils/money";
import type { PerfStat } from "../types";
import type { Period } from "./PeriodTabs";
import { formatCumulative, formatAnnualized, isShortSpan, showAnnualized, returnSpanLabel } from "../utils/chartSeries";
import "./Hero.css";

const NET_KEY = "scrat.networth.net";

interface Props {
  netWorth: number;
  /** Impôt de sortie latent estimé (titres). > 0 → affiche le toggle Brut/Net*. */
  latentExitTax?: number;
  currency: string;
  annualPctText: string;
  /** Annual objective amount (e.g. "91 200 €"), shown under the progress %. */
  annualTargetText?: string;
  objectiveLabel?: string;
  /** Investment performance over the selected period (€ + %), shown under the
   *  net worth. € and % come from the same source so they never contradict. */
  perf?: PerfStat | null;
  perfLabel?: string;
  /** Year-to-date: net savings (€, all accounts). */
  ytdSavings?: number;
  chart?: ReactNode;
  periodTabs?: ReactNode;
  /** Currently selected period. Used to dedupe the "Depuis l'origine" line
   *  against the primary perf line when the "Tout" tab is selected (both
   *  would otherwise show the same all-time cumulative return). */
  period?: Period;
  /** All-time (since-inception) money-weighted perf, shown as a persistent
   *  "Depuis l'origine" line so the global cumulative return stays visible
   *  even when a shorter period tab is selected. */
  allTimePerf?: PerfStat | null;
}

export function Hero({
  netWorth,
  latentExitTax,
  currency,
  annualPctText,
  annualTargetText,
  objectiveLabel,
  perf,
  perfLabel,
  ytdSavings,
  chart,
  periodTabs,
  period,
  allTimePerf,
}: Props) {
  const money = useMoney();
  const tax = latentExitTax ?? 0;
  const [showNet, setShowNet] = useState(() => localStorage.getItem(NET_KEY) === "true");
  const netMode = showNet && tax > 0;
  const displayed = netMode ? netWorth - tax : netWorth;
  const setMode = (net: boolean) => {
    setShowNet(net);
    localStorage.setItem(NET_KEY, String(net));
  };
  const cumulativeText = formatCumulative(perf);
  return (
    <section className={chart ? "hero hero-with-chart" : "hero"}>
      {chart && <div className="hero-chart-bg">{chart}</div>}
      {periodTabs && <div className="hero-period-tabs">{periodTabs}</div>}
      <div className="hero-content">
        <div className="hero-block hero-primary" data-tour="dashboard-perf">
          <div className="hero-label">Patrimoine net</div>
          <div className="hero-num">{money(displayed, currency)}</div>
          {tax > 0 && (
            <div className="hero-netmode" role="group" aria-label="Patrimoine brut ou net de fiscalité de sortie">
              <button type="button" aria-pressed={!netMode} className={netMode ? "" : "hero-netmode-active"} onClick={() => setMode(false)}>Brut</button>
              <button type="button" aria-pressed={netMode} className={netMode ? "hero-netmode-active" : ""} onClick={() => setMode(true)}>Net*</button>
            </div>
          )}
          {netMode && (
            <div className="hero-net-note">
              * net de fiscalité de sortie estimée sur les titres (CTO/PEA) ; livrets, immo et AV au brut.
            </div>
          )}
          {perf && (
            <div className="hero-sub">
              <b className={perf.gain_eur >= 0 ? "positive" : "negative"}>
                {perf.gain_eur >= 0 ? "+" : ""}{money(perf.gain_eur, currency)}
                {cumulativeText ? ` · ${cumulativeText}` : ""}
              </b>{perfLabel ? ` ${perfLabel}` : ""}{!isShortSpan(perf) && returnSpanLabel(perf) ? ` · ${returnSpanLabel(perf)}` : ""}
            </div>
          )}
          {perf && showAnnualized(perf) && (
            <div className="hero-return-annual">{formatAnnualized(perf)} · rythme annuel</div>
          )}
          {perf && isShortSpan(perf) && (
            <div className="hero-net-note">Basé sur ~{returnSpanLabel(perf)} de recul — le rythme annuel s'affichera à partir d'un an de suivi.</div>
          )}
          {allTimePerf && period !== "Tout" && (
            <div className="hero-alltime">
              Depuis l'origine : {formatCumulative(allTimePerf)} ({allTimePerf.gain_eur >= 0 ? "+" : ""}{money(allTimePerf.gain_eur, currency)}) · {returnSpanLabel(allTimePerf)}
              {showAnnualized(allTimePerf) ? ` · ${formatAnnualized(allTimePerf)}` : ""}
            </div>
          )}
          {ytdSavings != null && ytdSavings !== 0 && (
            <div className="hero-ytd">
              Cette année :{" "}
              <span className={ytdSavings >= 0 ? "positive" : "negative"}>
                {ytdSavings >= 0 ? "+" : ""}{money(ytdSavings, currency)} épargnés
              </span>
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
