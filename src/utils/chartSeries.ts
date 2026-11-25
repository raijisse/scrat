import type { DailyPoint, PerfStat } from "../types";

/** Fenêtre de la courbe de projection (page Objectifs). L'accueil a ses
 *  propres périodes (utils/growth : GrowthPeriod). */
export type Period = "1M" | "3M" | "1A" | "Tout";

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
  /** Fourchette de la projection (rendement ± 2 points, lot D). */
  low?: number;
  high?: number;
}

type ProjectedPoint = DailyPoint & { contributed?: number; low?: number; high?: number };

/** Ajoute la projection après le passé. Le dernier point passé reçoit aussi
 *  `projected` (jonction : le tracé pointillé part de lui) ; les points futurs
 *  n'ont que `projected` et un label « mois année ». Le point de la projection
 *  qui coïncide avec la jonction n'est pas dupliqué. */
export function withProjection(past: ChartPoint[], projection: ProjectedPoint[] | null): NetWorthPoint[] {
  const out: NetWorthPoint[] = past.map(({ t, label, value }) => ({ t, label, value }));
  if (!projection || projection.length === 0 || out.length === 0) return out;
  const last = out[out.length - 1];
  last.projected = last.value;
  if (projection[0].contributed !== undefined) last.contributed = last.value;
  if (projection[0].low !== undefined) {
    last.low = last.value;
    last.high = last.value;
  }
  for (const p of projection) {
    const [y, m, d] = p.date.split("-").map(Number);
    const t = new Date(y, m - 1, d).getTime();
    if (t <= last.t) continue;
    out.push({
      t,
      label: new Date(y, m - 1, d).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }),
      projected: p.total,
      ...(p.contributed !== undefined ? { contributed: p.contributed } : {}),
      ...(p.low !== undefined && p.high !== undefined ? { low: p.low, high: p.high } : {}),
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

const fmtPct = (v: number, suffix: string) =>
  `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")}${suffix}`;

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
