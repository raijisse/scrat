import { describe, it, expect } from "vitest";
import { computeYearlyCheckpoints, monthsToTargetWithInterest } from "../projections";

describe("computeYearlyCheckpoints — deux flux (financier vs immo)", () => {
  it("taux 0 => somme linéaire des deux flux (non-régression)", () => {
    const now = new Date();
    const monthsFirstYear = 12 - now.getMonth();
    const cps = computeYearlyCheckpoints({
      financialStart: 10000, savingsMonthly: 1000,
      realEstateStart: 0, realEstateMonthly: 0,
      target: 1_000_000, annualRate: 0,
    });
    expect(cps[0].projected).toBeCloseTo(10000 + 1000 * monthsFirstYear, 2);
  });

  it("un taux positif projette au-dessus du linéaire (capital financier)", () => {
    const base = { financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 1_000_000 };
    const linear = computeYearlyCheckpoints({ ...base, annualRate: 0 });
    const withRate = computeYearlyCheckpoints({ ...base, annualRate: 0.05 });
    const i = Math.min(2, linear.length - 1, withRate.length - 1);
    expect(withRate[i].projected).toBeGreaterThan(linear[i].projected);
  });

  it("le taux n'affecte QUE le financier, pas l'immo", () => {
    // Tout en immo, zéro financier : un taux élevé ne doit RIEN changer.
    const immoOnly = { financialStart: 0, savingsMonthly: 0, realEstateStart: 100000, realEstateMonthly: 0, target: 1_000_000 };
    const r0 = computeYearlyCheckpoints({ ...immoOnly, annualRate: 0 });
    const r10 = computeYearlyCheckpoints({ ...immoOnly, annualRate: 0.10 });
    // Aucune croissance dans les deux cas (immo plat, financier nul) → projections identiques.
    expect(r10).toEqual(r0);
    // Même capital placé en financier, lui, croît.
    const finGrows = computeYearlyCheckpoints({ financialStart: 100000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 1_000_000, annualRate: 0.10 });
    expect(finGrows.length).toBeGreaterThan(0);
    expect(finGrows[0].projected).toBeGreaterThan(100000);
  });

  it("monthlyAvg total<=0 et taux 0 => aucun checkpoint", () => {
    expect(computeYearlyCheckpoints({ financialStart: 10000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toEqual([]);
  });
});

describe("monthsToTargetWithInterest — deux flux", () => {
  it("cible déjà atteinte => 0", () => {
    expect(monthsToTargetWithInterest({ financialStart: 40000, savingsMonthly: 500, realEstateStart: 20000, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBe(0);
  });

  it("taux 0 => équivaut à la progression linéaire cumulée", () => {
    // (50000 - 10000) / 1000 = 40 mois
    expect(monthsToTargetWithInterest({ financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBe(40);
  });

  it("un taux positif atteint la cible plus tôt (via le financier)", () => {
    const base = { financialStart: 10000, savingsMonthly: 1000, realEstateStart: 0, realEstateMonthly: 0, target: 50000 };
    const linear = monthsToTargetWithInterest({ ...base, annualRate: 0 })!;
    const withRate = monthsToTargetWithInterest({ ...base, annualRate: 0.06 })!;
    expect(withRate).toBeLessThan(linear);
  });

  it("tout nul => null", () => {
    expect(monthsToTargetWithInterest({ financialStart: 10000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 50000, annualRate: 0 })).toBeNull();
  });
});

describe("projets dans l'objectif (adjust)", () => {
  // 100 000 € placés, 1 000 €/mois, sans rendement : 100 000 € de plus en 100 mois.
  const base = { financialStart: 100_000, savingsMonthly: 1_000, realEstateStart: 0, realEstateMonthly: 0, target: 200_000 };

  it("un projet qui sort 20 000 € au mois 10 retarde l'objectif de 20 mois", () => {
    const adjust = Array.from({ length: 11 }, (_, k) => (k >= 10 ? -20_000 : 0));
    expect(monthsToTargetWithInterest(base)).toBe(100);
    expect(monthsToTargetWithInterest({ ...base, adjust })).toBe(120);
  });

  it("les jalons et l'effort mensuel en tiennent compte", async () => {
    const { monthlyGap } = await import("../projections");
    const adjust = [0, -12_000];
    const now = new Date(2026, 0, 15);
    const plain = computeYearlyCheckpoints(base, now)[0].projected;
    const withProject = computeYearlyCheckpoints({ ...base, adjust }, now)[0].projected;
    expect(plain - withProject).toBeCloseTo(12_000, 6);
    // 12 000 € de plus à combler en 60 mois sans rendement : 200 €/mois de plus.
    expect(monthlyGap({ ...base, adjust }, 60)! - monthlyGap(base, 60)!).toBeCloseTo(200, 6);
  });
});

describe("projets dans l'objectif du foyer (jointMonthsToTarget)", () => {
  it("l'effet de chacun s'ajoute à la somme", async () => {
    const { jointMonthsToTarget } = await import("../projections");
    const a = { financialStart: 50_000, savingsMonthly: 500, realEstateStart: 0, realEstateMonthly: 0 };
    const b = { financialStart: 50_000, savingsMonthly: 500, realEstateStart: 0, realEstateMonthly: 0 };
    expect(jointMonthsToTarget([a, b], 200_000)).toBe(100);
    expect(jointMonthsToTarget([{ ...a, adjust: [-10_000] }, { ...b, adjust: [0, -10_000] }], 200_000)).toBe(120);
  });
});
