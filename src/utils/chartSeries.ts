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

export function sliceByDate(points: ChartPoint[], period: Period, today = new Date()): ChartPoint[] {
  const months = WINDOW_MONTHS[period];
  if (months == null) return points;
  // Pure local calendar arithmetic: no setMonth overflow (Jan 31 − 1M must be
  // Dec 31, not Jan 1) and no toISOString UTC drift on the cutoff string.
  let cy = today.getFullYear();
  let cm = today.getMonth() - months;
  while (cm < 0) { cm += 12; cy--; }
  const daysInMonth = new Date(cy, cm + 1, 0).getDate();
  const cd = Math.min(today.getDate(), daysInMonth);
  const iso = `${cy}-${String(cm + 1).padStart(2, "0")}-${String(cd).padStart(2, "0")}`;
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
  Tout: "depuis le début",
};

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
