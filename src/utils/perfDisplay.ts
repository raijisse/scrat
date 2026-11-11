import type { PerfStat } from "../types";
import { fmtPct } from "./format";
import { todayLocalIso } from "./dates";

/**
 * Règle d'honnêteté du rendement (spec premium §0.3) en un seul endroit :
 * - le rendement CUMULÉ est affiché par défaut ;
 * - le « %/an » n'apparaît que si la période réelle dépasse 365 jours (un
 *   rendement annualisé sur 3 mois extrapole une saison en année) ;
 * - toujours « depuis le … », date calculée depuis return_span_days ;
 * - pas de % sans le gain en € de la même base.
 */

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function addDays(iso: string, days: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + days));
  return d.toISOString().slice(0, 10);
}

/** « 1er janv. », « 3 janv. 2025 » : l'année seulement si elle diffère de celle
 *  de `asOf` (« depuis le 1er janv. » se lit « cette année »). */
export function fmtSince(iso: string, asOf: string): string {
  const d = +iso.slice(8, 10);
  const head = `${d === 1 ? "1er" : d} ${MONTHS_SHORT[+iso.slice(5, 7) - 1]}`;
  return iso.slice(0, 4) === asOf.slice(0, 4) ? head : `${head} ${iso.slice(0, 4)}`;
}

/** Durée lisible d'une période : « 12 jours », « 22 mois », « 3 ans ». */
export function fmtSpan(days: number): string {
  if (days < 45) return `${days} jour${days > 1 ? "s" : ""}`;
  const months = Math.round(days / 30.44);
  if (months < 36) return `${months} mois`;
  const years = Math.round(days / 365.25);
  return `${years} ans`;
}

export type PerfDisplay =
  /** Aucune mesure : compte jamais réévalué, livret, perf non calculée. */
  | { state: "none" }
  /** Un gain en € sans taux comparable (foyer fusionné : taux non additifs). */
  | { state: "gain"; gainEur: number; tone: "pos" | "neg" | "neutral" }
  | {
      state: "full";
      gainEur: number;
      cumulativePct: number;
      /** null tant que la période ne dépasse pas 365 jours. */
      annualizedPct: number | null;
      spanDays: number;
      /** Date de début réelle : asOf − return_span_days. */
      since: string;
      /** « 3 janv. 2025 » / « 1er janv. » */
      sinceLabel: string;
      /** « 22 mois » */
      spanLabel: string;
      tone: "pos" | "neg" | "neutral";
      /** « +39,0 % » */
      pctText: string;
      /** « +19,4 %/an » ou null */
      annualText: string | null;
    };

function toneOf(v: number, decimals = 1): "pos" | "neg" | "neutral" {
  const r = Math.round(v * 10 ** decimals);
  return r > 0 ? "pos" : r < 0 ? "neg" : "neutral";
}

/**
 * Ce qu'on a le droit d'afficher d'un PerfStat. `asOf` = date de fin de la
 * mesure (aujourd'hui côté backend).
 */
export function perfDisplay(stat: PerfStat | null | undefined, asOf: string = todayLocalIso()): PerfDisplay {
  if (!stat) return { state: "none" };
  const cum = stat.return_cumulative;
  const span = stat.return_span_days;
  if (cum == null || span == null || !Number.isFinite(cum)) {
    return Number.isFinite(stat.gain_eur) ? { state: "gain", gainEur: stat.gain_eur, tone: toneOf(stat.gain_eur, 0) } : { state: "none" };
  }
  const annual = span > 365 && stat.return_annualized != null && Number.isFinite(stat.return_annualized) ? stat.return_annualized : null;
  const since = addDays(asOf, -span);
  return {
    state: "full",
    gainEur: stat.gain_eur,
    cumulativePct: cum,
    annualizedPct: annual,
    spanDays: span,
    since,
    sinceLabel: fmtSince(since, asOf),
    spanLabel: fmtSpan(span),
    tone: toneOf(cum),
    pctText: fmtPct(cum, { signed: true }),
    annualText: annual == null ? null : `${fmtPct(annual, { signed: true })}/an`,
  };
}
