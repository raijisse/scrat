import { describe, it, expect } from "vitest";
import { computeYearlyCheckpoints, monthsToTargetWithInterest } from "../projections";

describe("computeYearlyCheckpoints — intérêts composés", () => {
  it("taux 0 => identique au linéaire (non-régression)", () => {
    const now = new Date();
    const monthsFirstYear = 12 - now.getMonth();
    const cps = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0);
    // première année : accumulé = 10000 + 1000 * (mois restants dans l'année)
    expect(cps[0].projected).toBeCloseTo(10000 + 1000 * monthsFirstYear, 2);
  });

  it("un taux positif projette au-dessus du linéaire", () => {
    const linear = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0);
    const withRate = computeYearlyCheckpoints(10000, 1000, 1_000_000, 0.05);
    // au 3e checkpoint disponible, la courbe composée dépasse la linéaire
    const i = Math.min(2, linear.length - 1, withRate.length - 1);
    expect(withRate[i].projected).toBeGreaterThan(linear[i].projected);
  });

  it("monthlyAvg<=0 et taux 0 => aucun checkpoint", () => {
    expect(computeYearlyCheckpoints(10000, 0, 50000, 0)).toEqual([]);
  });
});

describe("monthsToTargetWithInterest", () => {
  it("cible déjà atteinte => 0", () => {
    expect(monthsToTargetWithInterest(60000, 500, 50000, 0)).toBe(0);
  });

  it("taux 0 => division linéaire arrondie au mois sup", () => {
    // (50000 - 10000) / 1000 = 40 mois
    expect(monthsToTargetWithInterest(10000, 1000, 50000, 0)).toBe(40);
  });

  it("un taux positif atteint la cible plus tôt", () => {
    const linear = monthsToTargetWithInterest(10000, 1000, 50000, 0)!;
    const withRate = monthsToTargetWithInterest(10000, 1000, 50000, 0.06)!;
    expect(withRate).toBeLessThan(linear);
  });

  it("pace nul et taux nul => null", () => {
    expect(monthsToTargetWithInterest(10000, 0, 50000, 0)).toBeNull();
  });
});
