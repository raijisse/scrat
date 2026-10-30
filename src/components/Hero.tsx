import { useState, type ReactNode } from "react";
import { useMoney } from "../utils/money";
import type { PerfStat } from "../types";
import { formatCumulative, formatAnnualized, showAnnualized, returnSpanLabel } from "../utils/chartSeries";
import "./Hero.css";
import { Money } from "./Money";

const NET_KEY = "scrat.networth.net";

/** Détail de la fiscalité de sortie, en infobulle sur le bouton « Net* » plutôt
 *  qu'en note permanente : l'astérisque promet déjà une définition, et la note
 *  occupait 3 lignes dans le bloc le plus dense du hero. */
const NET_NOTE =
  "Net de fiscalité de sortie estimée sur les titres (CTO/PEA) ; livrets, immo et AV au brut.";

interface Props {
  netWorth: number;
  /** Impôt de sortie latent estimé (titres). > 0 → affiche le toggle Brut/Net*. */
  latentExitTax?: number;
  currency: string;
  annualPctText: string;
  /** Annual objective amount (e.g. "91 200 €"), shown under the progress %. */
  annualTargetText?: string;
  /** Investment performance over the selected period (€ + %), shown under the
   *  net worth. € and % come from the same source so they never contradict.
   *  The annualized rate is appended to that same line when the span allows it
   *  — one perf line, never a stack of them. */
  perf?: PerfStat | null;
  perfLabel?: string;
  /** Year-to-date: net savings (€, all accounts). */
  ytdSavings?: number;
  chart?: ReactNode;
  periodTabs?: ReactNode;
  /** Sélecteur d'horizon de projection, à côté des onglets de période. */
  projectionTabs?: ReactNode;
  /** Ligne « ≈ X € en <mois> · rythme … » sous la perf (déjà formatée via useMoney). */
  projectionText?: string;
  /** Rendement implicite des 12 derniers mois (fraction), et le taux d'hypothèse
   *  des intérêts composés quand il est actif. */
  projectionReturn?: { implied: number; hypothesis: number | null };
}

/** 0.084 → « +8,4 %/an ». */
function fmtRate(r: number, signed: boolean): string {
  const pct = (r * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: signed ? 1 : 0 });
  return `${signed && r >= 0 ? "+" : ""}${pct} %/an`;
}

export function Hero({
  netWorth,
  latentExitTax,
  currency,
  annualPctText,
  annualTargetText,
  perf,
  perfLabel,
  ytdSavings,
  chart,
  periodTabs,
  projectionTabs,
  projectionText,
  projectionReturn,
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
  // Suffixes de la ligne de perf. Le recul ne s'affiche QUE quand il qualifie
  // le rythme annuel : c'est le seul cas où la durée porte de l'information
  // (« ≈ +8 %/an » a besoin de son horizon). Partout ailleurs le libellé de
  // période la dit déjà — sur l'onglet 1A avec un an de données pleines, on
  // lisait « sur 1 an · 1 an ».
  const cumulativeText = formatCumulative(perf);
  const annualizedText = showAnnualized(perf) ? formatAnnualized(perf) : undefined;
  const spanText = annualizedText ? returnSpanLabel(perf) : undefined;
  return (
    <section className={chart ? "hero hero-with-chart" : "hero"}>
      {chart && <div className="hero-chart-bg">{chart}</div>}
      {(periodTabs || projectionTabs) && (
        <div className="hero-period-tabs">{periodTabs}{projectionTabs}</div>
      )}
      <div className="hero-content">
        <div className="hero-block hero-primary" data-tour="dashboard-perf">
          <div className="hero-label">Patrimoine net</div>
          <div className="hero-num"><Money value={displayed} currency={currency} /></div>
          {tax > 0 && (
            <div className="hero-netmode" role="group" aria-label="Patrimoine brut ou net de fiscalité de sortie">
              <button type="button" aria-pressed={!netMode} className={netMode ? "" : "hero-netmode-active"} onClick={() => setMode(false)}>Brut</button>
              <button type="button" aria-pressed={netMode} className={netMode ? "hero-netmode-active" : ""} title={NET_NOTE} onClick={() => setMode(true)}>Net*</button>
            </div>
          )}
          {perf && (
            <div className="hero-sub">
              <b className={perf.gain_eur >= 0 ? "positive" : "negative"}>
                {perf.gain_eur >= 0 ? "+" : ""}{money(perf.gain_eur, currency)}
                {cumulativeText ? ` · ${cumulativeText}` : ""}
              </b>{perfLabel ? ` ${perfLabel}` : ""}{spanText ? ` · ${spanText}` : ""}{annualizedText ? ` · ${annualizedText}` : ""}
            </div>
          )}
          {projectionText && <div className="hero-projection">{projectionText}</div>}
          {projectionText && projectionReturn && (
            <div className="hero-projection">
              Rendement implicite sur 12 mois{" "}
              <b className={projectionReturn.implied >= 0 ? "positive" : "negative"}>{fmtRate(projectionReturn.implied, true)}</b>
              {projectionReturn.hypothesis !== null && <> · intérêts composés {fmtRate(projectionReturn.hypothesis, false)}</>}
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
      </div>
    </section>
  );
}
