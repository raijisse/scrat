import { describe, it, expect } from "vitest";
import { projectLinear } from "../projections";
import type { DailyPoint } from "../../types";

const TODAY = new Date(2026, 9, 29);
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** `count` points mensuels, le dernier au 2026-10-29, valeur start + step × i. */
function monthly(count: number, start: number, step: number): DailyPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i;
    const total = 2026 * 12 + 9 - back;
    const y = Math.floor(total / 12);
    return { date: iso(y, (total % 12) + 1, 29), total: start + step * i };
  });
}

describe("projectLinear", () => {
  it("pente exacte sur une droite", () => {
    const h = monthly(13, 10_000, 1000);
    const r = projectLinear(h, 12, TODAY)!;
    expect(r.monthlyRate).toBeCloseTo(1000, -1);
    expect(r.points).toHaveLength(13);
    expect(r.points[12].total).toBeCloseTo(22_000 + 12_000, -2);
  });

  it("versements programmés : l'écart mensuel s'ajoute à la pente", () => {
    const h = monthly(13, 10_000, 1000);
    const r = projectLinear(h, 12, TODAY, 250)!;
    expect(r.monthlyRate).toBeCloseTo(1250, -1);
    expect(r.points[12].total).toBeCloseTo(22_000 + 12 * 1250, -2);
  });

  it("ignore les points de plus de 12 mois", () => {
    const h: DailyPoint[] = [
      { date: "2024-01-29", total: 1_000_000 },
      ...monthly(13, 10_000, 1000),
    ];
    const r = projectLinear(h, 6, TODAY)!;
    expect(r.monthlyRate).toBeCloseTo(1000, -1);
  });

  it("renvoie null si l'étendue < 3 mois même avec beaucoup de points", () => {
    const h: DailyPoint[] = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 7, 29 + i)).toISOString().slice(0, 10),
      total: 1000 + i,
    }));
    expect(projectLinear(h, 12, TODAY)).toBeNull();
  });

  it("historique entre 3 et 12 mois utilisé tel quel", () => {
    const h = monthly(5, 5000, 500); // 4 mois d'étendue
    const r = projectLinear(h, 3, TODAY)!;
    expect(r).not.toBeNull();
    expect(r.monthlyRate).toBeCloseTo(500, -1);
  });

  it("rythme négatif → courbe descend, plancher 0", () => {
    const h = monthly(13, 12_000, -1000); // finit à 0... puis plus bas
    const r = projectLinear(h, 6, TODAY)!;
    expect(r.monthlyRate).toBeLessThan(0);
    expect(r.points[1].total).toBeLessThanOrEqual(r.points[0].total);
    expect(r.points.every((p) => p.total >= 0)).toBe(true);
    expect(r.points[6].total).toBe(0);
  });

  it("horizon 0 → null", () => {
    expect(projectLinear(monthly(13, 10_000, 1000), 0, TODAY)).toBeNull();
  });

  it("démarre exactement sur le dernier point", () => {
    const h = monthly(13, 10_000, 1000);
    const r = projectLinear(h, 3, TODAY)!;
    expect(r.points[0]).toEqual(h[h.length - 1]);
    expect(r.points[1].date).toBe("2026-11-29");
  });

  it("même jour du mois, borné à la fin de mois", () => {
    const h: DailyPoint[] = [
      { date: "2026-01-01", total: 1000 },
      { date: "2026-10-31", total: 2000 },
    ];
    const r = projectLinear(h, 4, new Date(2026, 9, 31))!;
    expect(r.points.map((p) => p.date)).toEqual([
      "2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28",
    ]);
  });
});
