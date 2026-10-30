import { describe, it, expect } from "vitest";
import { computeMonthlyContributions, projectCompound } from "../projections";
import type { DailyPoint, Projection } from "../../types";

const hist: DailyPoint[] = [{ date: "2026-09-30", total: 1000 }, { date: "2026-10-15", total: 1200 }];

describe("projectCompound", () => {
  it("capitalise le financier au taux mensuel équivalent et ajoute les versements", () => {
    const r = projectCompound(hist, 12, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 100, annualRate: 0.05 })!;
    expect(r.points).toHaveLength(13);
    expect(r.points[0]).toEqual({ date: "2026-10-15", total: 1200, contributed: 1200 });
    const rm = Math.pow(1.05, 1 / 12) - 1;
    let f = 1200;
    for (let k = 0; k < 12; k++) f = f * (1 + rm) + 100;
    expect(r.points[12].date).toBe("2027-10-15");
    expect(r.points[12].total).toBeCloseTo(f, 6);
    // sans versement, 12 mois = exactement le taux annuel
    const pure = projectCompound(hist, 12, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 0, annualRate: 0.05 })!;
    expect(pure.points[12].total).toBeCloseTo(1260, 6);
  });

  it("l'immo ne capitalise pas : il croît du seul remboursement de CRD", () => {
    const r = projectCompound(hist, 12, { realEstateStart: 1000, realEstateMonthly: 50, monthlyContribution: 0, annualRate: 0.1 })!;
    // financier = 1200 - 1000 = 200 → 220 ; immo 1000 + 12 × 50 = 1600
    expect(r.points[12].total).toBeCloseTo(1820, 6);
  });

  it("sépare le versé (sans intérêt) du total, l'écart = intérêts cumulés", () => {
    const r = projectCompound(hist, 12, { realEstateStart: 1000, realEstateMonthly: 50, monthlyContribution: 100, annualRate: 0.05 })!;
    expect(r.points[0].contributed).toBe(1200);
    expect(r.points[12].contributed).toBeCloseTo(1200 + 12 * 100 + 12 * 50, 6);
    expect(r.points[12].total).toBeGreaterThan(r.points[12].contributed);
    const flat = projectCompound(hist, 12, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 100, annualRate: 0 })!;
    expect(flat.points[12].total).toBeCloseTo(flat.points[12].contributed, 6);
  });

  it("plancher à 0 et null sans horizon ni historique", () => {
    const r = projectCompound(hist, 24, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: -500, annualRate: 0.03 })!;
    expect(r.points.every((p) => p.total >= 0)).toBe(true);
    expect(projectCompound(hist, 0, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 1, annualRate: 0.05 })).toBeNull();
    expect(projectCompound([], 12, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 1, annualRate: 0.05 })).toBeNull();
  });
});

describe("computeMonthlyContributions", () => {
  it("somme les seuls versements moyens (pas les gains)", () => {
    const projection = { per_account: [
      { monthly_avg_contribution: 300, monthly_avg_gain: 20 },
      { monthly_avg_contribution: 150, monthly_avg_gain: 5 },
    ] } as unknown as Projection;
    expect(computeMonthlyContributions(projection)).toBe(450);
    expect(computeMonthlyContributions(null)).toBe(0);
  });
});
