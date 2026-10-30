import { describe, expect, it } from "vitest";
import {
  buildChartPoints,
  withProjection,
  clampedPeriods,
  downsample,
  formatAnnualized,
  formatCumulative,
  formatPerfStat,
  isShortSpan,
  PERIOD_DELTA_LABEL,
  periodCutoffIso,
  periodDeltaLabel,
  periodKey,
  returnSpanLabel,
  showAnnualized,
  sliceByDate,
} from "../chartSeries";
import type { DailyPoint, PerfStat } from "../../types";

const mkHistory = (n: number, start = "2026-01-01"): DailyPoint[] => {
  const out: DailyPoint[] = [];
  const d = new Date(start);
  for (let i = 0; i < n; i++) {
    out.push({ date: d.toISOString().slice(0, 10), total: 1000 + i });
    d.setDate(d.getDate() + 1);
  }
  return out;
};

describe("chartSeries", () => {
  it("buildChartPoints maps date → fr label", () => {
    const pts = buildChartPoints([{ date: "2026-06-12", total: 50000 }]);
    expect(pts[0].value).toBe(50000);
    expect(pts[0].label).toMatch(/12/);
  });

  it("sliceByDate keeps only the period window", () => {
    const pts = buildChartPoints(mkHistory(400));
    const today = new Date("2027-02-04");
    expect(sliceByDate(pts, "1M", today).length).toBeLessThanOrEqual(32);
    expect(sliceByDate(pts, "1A", today).length).toBeLessThanOrEqual(367);
    expect(sliceByDate(pts, "Tout", today).length).toBe(400);
  });

  it("downsample caps point count and keeps last point", () => {
    const pts = buildChartPoints(mkHistory(3000));
    const ds = downsample(pts, 1500);
    expect(ds.length).toBeLessThanOrEqual(1500);
    expect(ds[ds.length - 1]).toEqual(pts[pts.length - 1]);
  });

  it("periodKey maps tabs to PeriodPerf keys", () => {
    expect(periodKey("1M")).toBe("m1");
    expect(periodKey("3M")).toBe("m3");
    expect(periodKey("1A")).toBe("y1");
    expect(periodKey("Tout")).toBe("all");
  });

  it("formatPerfStat renders both units and handles null", () => {
    const money = (n: number) => `${n.toFixed(0)} €`;
    const stat: PerfStat = { gain_eur: 250, gain_pct: 5.25 };
    expect(formatPerfStat(stat, "eur", money, "EUR")).toBe("+250 €");
    expect(formatPerfStat(stat, "pct", money, "EUR")).toBe("+5,3 %");
    expect(formatPerfStat(null, "pct", money, "EUR")).toBeUndefined();
    expect(formatPerfStat({ gain_eur: 250, gain_pct: null }, "pct", money, "EUR")).toBe("+250 €");
  });

  it("PERIOD_DELTA_LABEL covers every period", () => {
    expect(Object.keys(PERIOD_DELTA_LABEL)).toEqual(["1M", "3M", "1A", "Tout"]);
  });

  it("buildChartPoints labels use the calendar date regardless of timezone", () => {
    const pts = buildChartPoints([{ date: "2026-06-12", total: 1 }]);
    expect(pts[0].label).toMatch(/12/); // would be "11 juin" west of UTC with UTC parsing
  });

  it("sliceByDate handles month-end overflow (Jan 31 − 1M → Dec 31)", () => {
    const pts = buildChartPoints(mkHistory(120, "2026-10-01"));
    const today = new Date(2027, 0, 31); // Jan 31 local
    const sliced = sliceByDate(pts, "1M", today);
    expect(sliced[0].date).toBe("2026-12-31");
  });

  it("periodCutoffIso preserves month-end overflow behavior and is null for Tout", () => {
    expect(periodCutoffIso("1M", new Date(2027, 0, 31))).toBe("2026-12-31"); // not Jan 1
    expect(periodCutoffIso("3M", new Date(2026, 4, 31))).toBe("2026-02-28"); // May 31 − 3M
    expect(periodCutoffIso("1A", new Date(2026, 5, 12))).toBe("2025-06-12");
    expect(periodCutoffIso("Tout", new Date(2026, 5, 12))).toBeNull();
  });

  it("periodDeltaLabel says « depuis le … » when history is shorter than the window", () => {
    const today = new Date(2026, 5, 12); // 2026-06-12
    const pts = buildChartPoints(mkHistory(14, "2026-05-30")); // first point 30 mai
    expect(periodDeltaLabel("1A", pts, today)).toBe(`depuis le ${pts[0].label}`);
    expect(periodDeltaLabel("1A", pts, today)).toMatch(/^depuis le 30/);
    expect(periodDeltaLabel("3M", pts, today)).toMatch(/^depuis le 30/);
  });

  it("periodDeltaLabel keeps the standard labels when history covers the window", () => {
    const today = new Date(2026, 5, 12);
    const pts = buildChartPoints(mkHistory(400, "2025-05-01"));
    expect(periodDeltaLabel("1M", sliceByDate(pts, "1M", today), today)).toBe("sur 1 mois");
    expect(periodDeltaLabel("1A", sliceByDate(pts, "1A", today), today)).toBe("sur 1 an");
    expect(periodDeltaLabel("Tout", pts, today)).toBe("depuis l'origine");
  });

  it("periodDeltaLabel falls back to the standard label on empty data", () => {
    expect(periodDeltaLabel("1A", [], new Date(2026, 5, 12))).toBe("sur 1 an");
  });

  const s = (o: Partial<PerfStat>): PerfStat => ({ gain_eur: 0, gain_pct: null, ...o });
  it("isShortSpan / showAnnualized au seuil 365", () => {
    expect(isShortSpan(s({ return_span_days: 364 }))).toBe(true);
    expect(isShortSpan(s({ return_span_days: 365 }))).toBe(false);
    expect(showAnnualized(s({ return_span_days: 365, return_annualized: 8 }))).toBe(false);
    expect(showAnnualized(s({ return_span_days: 366, return_annualized: 8 }))).toBe(true);
    expect(showAnnualized(s({ return_span_days: 800, return_annualized: null }))).toBe(false);
  });
  it("formatCumulative (1 déc) / formatAnnualized (entier, ≈)", () => {
    expect(formatCumulative(s({ return_cumulative: 5.83 }))).toBe("+5,8 %");
    expect(formatCumulative(s({ return_cumulative: null, gain_pct: 9 }))).toBe("+9,0 %"); // repli
    expect(formatCumulative(s({ return_cumulative: null, gain_pct: null }))).toBeUndefined();
    expect(formatAnnualized(s({ return_annualized: 8.4 }))).toBe("≈ +8 %/an");
  });
  it("returnSpanLabel", () => {
    expect(returnSpanLabel(s({ return_span_days: 62 }))).toBe("2 mois");
    expect(returnSpanLabel(s({ return_span_days: 730 }))).toBe("2 ans");
    expect(returnSpanLabel(s({ return_span_days: null }))).toBeUndefined();
  });
  it("clampedPeriods marque 1M/3M/1A ramenés au span de Tout", () => {
    const pp = { m1: s({ return_span_days: 62 }), m3: s({ return_span_days: 62 }),
                 y1: s({ return_span_days: 62 }), ytd: null, all: s({ return_span_days: 62 }) };
    const c = clampedPeriods(pp as any);
    expect(c.has("1M")).toBe(true); expect(c.has("1A")).toBe(true);
  });

  it("buildChartPoints pose t = minuit local en ms", () => {
    const pts = buildChartPoints([{ date: "2026-06-12", total: 1 }]);
    expect(pts[0].t).toBe(new Date(2026, 5, 12).getTime());
  });

  describe("withProjection", () => {
    const past = buildChartPoints([
      { date: "2026-06-11", total: 100 },
      { date: "2026-06-12", total: 110 },
    ]);
    it("sans projection : passé inchangé, sans projected", () => {
      const out = withProjection(past, null);
      expect(out).toHaveLength(2);
      expect(out.every((p) => p.projected === undefined)).toBe(true);
      expect(out[1]).toMatchObject({ t: past[1].t, label: past[1].label, value: 110 });
    });
    it("jonction : le dernier point passé porte aussi projected, sans doublon", () => {
      const out = withProjection(past, [
        { date: "2026-06-12", total: 110 },
        { date: "2026-07-12", total: 120 },
        { date: "2026-08-12", total: 130 },
      ]);
      expect(out).toHaveLength(4);
      expect(out[0].projected).toBeUndefined();
      expect(out[1]).toMatchObject({ value: 110, projected: 110 });
      expect(out[2]).toEqual({ t: new Date(2026, 6, 12).getTime(), label: "juillet 2026", projected: 120 });
      expect(out[3].value).toBeUndefined();
      expect(out[3].label).toBe("août 2026");
    });
    it("projection vide ou passé vide : passé inchangé", () => {
      expect(withProjection(past, [])).toHaveLength(2);
      expect(withProjection([], [{ date: "2026-07-12", total: 1 }])).toHaveLength(1);
    });
  });
});
