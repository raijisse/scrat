import type { DailyPoint, PerfStat, PeriodPerf } from "../types";
import type { Period } from "../components/PeriodTabs";

export interface ChartPoint {
  date: string;
  label: string;
  value: number;
}

export function buildChartPoints(history: DailyPoint[]): ChartPoint[] {
  return history.map((p) => {
    const [y, m, day] = p.date.split("-").map(Number);
    return {
      date: p.date,
      label: new Date(y, m - 1, day).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
      value: p.total,
    };
  });
}

const WINDOW_MONTHS: Record<Period, number | null> = { "1M": 1, "3M": 3, "1A": 12, Tout: null };

/** ISO cutoff date for a period window (null for "Tout" — no cutoff). */
export function periodCutoffIso(period: Period, today = new Date()): string | null {
  const months = WINDOW_MONTHS[period];
  if (months == null) return null;
  // Pure local calendar arithmetic: no setMonth overflow (Jan 31 − 1M must be
  // Dec 31, not Jan 1) and no toISOString UTC drift on the cutoff string.
  let cy = today.getFullYear();
  let cm = today.getMonth() - months;
  while (cm < 0) { cm += 12; cy--; }
  const daysInMonth = new Date(cy, cm + 1, 0).getDate();
  const cd = Math.min(today.getDate(), daysInMonth);
  return `${cy}-${String(cm + 1).padStart(2, "0")}-${String(cd).padStart(2, "0")}`;
}

export function sliceByDate(points: ChartPoint[], period: Period, today = new Date()): ChartPoint[] {
  const iso = periodCutoffIso(period, today);
  if (iso == null) return points;
  return points.filter((p) => p.date >= iso);
}

/** Keep recharts fluid on multi-year ranges; always keeps the last point. */
export function downsample(points: ChartPoint[], maxPoints = 1500): ChartPoint[] {
  if (points.length <= maxPoints) return points;
  const last = points[points.length - 1];
  // Reserve one slot for the guaranteed last point, then sample the rest.
  const step = Math.ceil(points.length / (maxPoints - 1));
  const sampled = points.filter((_, i) => i % step === 0);
  // Replace or append the true last point.
  if (sampled[sampled.length - 1] !== last) {
    sampled[sampled.length - 1] = last;
  }
  return sampled;
}

export function periodKey(period: Period): keyof PeriodPerf {
  return ({ "1M": "m1", "3M": "m3", "1A": "y1", Tout: "all" } as const)[period];
}

export const PERIOD_DELTA_LABEL: Record<Period, string> = {
  "1M": "sur 1 mois",
  "3M": "sur 3 mois",
  "1A": "sur 1 an",
  Tout: "depuis l'origine",
};

/** Delta label for the selected period; « depuis le D mmm » when the data
 *  is shorter than the window (the backend clamps the perf the same way). */
export function periodDeltaLabel(period: Period, points: ChartPoint[], today = new Date()): string {
  const cutoff = periodCutoffIso(period, today);
  if (cutoff == null || points.length === 0) return PERIOD_DELTA_LABEL[period];
  if (points[0].date > cutoff) return `depuis le ${points[0].label}`;
  return PERIOD_DELTA_LABEL[period];
}

export function formatPerfStat(
  stat: PerfStat | null | undefined,
  unit: "pct" | "eur",
  money: (n: number, c?: string) => string,
  currency: string,
): string | undefined {
  if (!stat) return undefined;
  if (unit === "eur" || stat.gain_pct == null) {
    return `${stat.gain_eur >= 0 ? "+" : ""}${money(stat.gain_eur, currency)}`;
  }
  return `${stat.gain_pct >= 0 ? "+" : ""}${stat.gain_pct.toFixed(1).replace(".", ",")} %`;
}

export type ReturnMode = "annualise" | "cumule";

export function isShortPeriod(period: Period): boolean {
  return period === "1M" || period === "3M";
}

const fmtPct = (v: number, suffix: string) =>
  `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")}${suffix}`;

/** Rendement money-weighted pour le Hero : XIRR annualisé ("+8,0 %/an") ou son
 *  équivalent cumulé sur la fenêtre ("+26,0 %"). Repli sur le gain_pct de période
 *  quand le XIRR est indisponible (trop peu de flux / pas de racine). undefined
 *  si aucune donnée de perf. (1 décimale partout, cohérent avec formatPerfStat.) */
export function formatReturn(
  stat: PerfStat | null | undefined,
  mode: ReturnMode,
): string | undefined {
  if (!stat) return undefined;
  if (mode === "annualise" && stat.return_annualized != null) return fmtPct(stat.return_annualized, " %/an");
  if (mode === "cumule" && stat.return_cumulative != null) return fmtPct(stat.return_cumulative, " %");
  if (stat.gain_pct != null) return fmtPct(stat.gain_pct, " %");
  return undefined;
}
