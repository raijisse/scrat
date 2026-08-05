import { useState, type ReactNode } from "react";
import { useMoney } from "../utils/money";
import type { PerfStat } from "../types";
import type { Period } from "../components/PeriodTabs";
import { formatReturn, isShortPeriod, type ReturnMode } from "../utils/chartSeries";
import "./Hero.css";

const NET_KEY = "scrat.networth.net";
const RETURN_KEY = "scrat.return.mode";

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
  /** Year-to-date: net savings (€, all accounts) + investment perf (PerfStat). */
  ytdSavings?: number;
  ytdPerf?: PerfStat | null;
  chart?: ReactNode;
  periodTabs?: ReactNode;
  /** Currently selected period (drives the Annualisé/Cumulé toggle + short-period
   *  caveat). Optional so legacy/other Hero usages without a period keep the old
   *  gain_pct-only display and no toggle. */
  period?: Period;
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
  ytdPerf,
  chart,
  periodTabs,
  period,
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
  const [returnMode, setReturnMode] = useState<ReturnMode>(
    () => (localStorage.getItem(RETURN_KEY) as ReturnMode) || "annualise",
  );
  const setMode2 = (m: ReturnMode) => {
    setReturnMode(m);
    localStorage.setItem(RETURN_KEY, m);
  };
  const returnText = period ? formatReturn(perf, returnMode) : undefined;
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
                {returnText
                  ? ` · ${returnText}`
                  : perf.gain_pct != null && ` · ${perf.gain_pct >= 0 ? "+" : ""}${perf.gain_pct.toFixed(1).replace(".", ",")} %`}
              </b>
              {perfLabel && !(period && returnMode === "annualise") ? ` ${perfLabel}` : ""}
            </div>
          )}
          {perf && period && (
            <div className="hero-netmode hero-returnmode" role="group"
                 title="Annualisé = rendement moyen par an. Cumulé = gain total sur la période affichée."
                 aria-label="Rendement annualisé ou cumulé">
              <button type="button" aria-pressed={returnMode === "annualise"}
                      className={returnMode === "annualise" ? "hero-netmode-active" : ""}
                      onClick={() => setMode2("annualise")}>Annualisé</button>
              <button type="button" aria-pressed={returnMode === "cumule"}
                      className={returnMode === "cumule" ? "hero-netmode-active" : ""}
                      onClick={() => setMode2("cumule")}>Cumulé</button>
            </div>
          )}
          {perf && period && returnMode === "annualise" && isShortPeriod(period) && (
            <div className="hero-net-note">Rendement extrapolé sur un an à partir d'une courte période — à interpréter avec prudence.</div>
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
