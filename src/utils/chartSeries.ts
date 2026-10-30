import type { DailyPoint, PerfStat, PeriodPerf } from "../types";
import type { Period } from "../components/PeriodTabs";

export interface ChartPoint {
  /** Timestamp ms, minuit local : abscisse temporelle du graphe. */
  t: number;
  date: string;
  label: string;
  value: number;
}

export function buildChartPoints(history: DailyPoint[]): ChartPoint[] {
  return history.map((p) => {
    const [y, m, day] = p.date.split("-").map(Number);
    return {
      t: new Date(y, m - 1, day).getTime(),
      date: p.date,
      label: new Date(y, m - 1, day).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
      value: p.total,
    };
  });
}

/** Point du graphe de patrimoine : passé (`value`) et/ou projeté (`projected`). */
export interface NetWorthPoint {
  t: number;
  label: string;
  value?: number;
  projected?: number;
  /** Projection à intérêts composés : patrimoine sans intérêts (versé). */
  contributed?: number;
}

/** Ajoute la projection après le passé. Le dernier point passé reçoit aussi
 *  `projected` (jonction : le tracé pointillé part de lui) ; les points futurs
 *  n'ont que `projected` et un label « mois année ». Le point de la projection
 *  qui coïncide avec la jonction n'est pas dupliqué. */
export function withProjection(past: ChartPoint[], projection: (DailyPoint & { contributed?: number })[] | null): NetWorthPoint[] {
  const out: NetWorthPoint[] = past.map(({ t, label, value }) => ({ t, label, value }));
  if (!projection || projection.length === 0 || out.length === 0) return out;
  const last = out[out.length - 1];
  last.projected = last.value;
  if (projection[0].contributed !== undefined) last.contributed = last.value;
  for (const p of projection) {
    const [y, m, d] = p.date.split("-").map(Number);
    const t = new Date(y, m - 1, d).getTime();
    if (t <= last.t) continue;
    out.push({
      t,
      label: new Date(y, m - 1, d).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }),
      projected: p.total,
      ...(p.contributed !== undefined ? { contributed: p.contributed } : {}),
    });
  }
  return out;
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

const fmtPct = (v: number, suffix: string) =>
  `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")}${suffix}`;

export function isShortSpan(stat: PerfStat | null | undefined): boolean {
  return stat?.return_span_days != null && stat.return_span_days < 365;
}
export function showAnnualized(stat: PerfStat | null | undefined): boolean {
  return stat?.return_span_days != null && stat.return_span_days > 365 && stat.return_annualized != null;
}
export function returnSpanLabel(stat: PerfStat | null | undefined): string | undefined {
  const dd = stat?.return_span_days;
  if (dd == null) return undefined;
  if (dd < 365) return `${Math.max(1, Math.round(dd / 30))} mois`;
  const y = Math.round(dd / 365);
  return y <= 1 ? "1 an" : `${y} ans`;
}
export function formatCumulative(stat: PerfStat | null | undefined): string | undefined {
  const v = stat?.return_cumulative ?? stat?.gain_pct;
  if (v == null) return undefined;
  return fmtPct(v, " %"); // réutilise le helper privé existant (1 déc, virgule)
}
export function formatAnnualized(stat: PerfStat | null | undefined): string | undefined {
  const r = stat?.return_annualized;
  if (r == null) return undefined;
  return `≈ ${r >= 0 ? "+" : ""}${Math.round(r)} %/an`;
}
export function clampedPeriods(pp: PeriodPerf | null | undefined): Set<Period> {
  const out = new Set<Period>();
  const all = pp?.all?.return_span_days;
  if (pp == null || all == null) return out;
  (["1M", "3M", "1A"] as Period[]).forEach((p) => {
    const dd = pp[periodKey(p)]?.return_span_days;
    if (dd != null && dd === all) out.add(p);
  });
  return out;
}
