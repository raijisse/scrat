import { describe, it, expect } from "vitest";
import { computeYearlyCheckpoints, monthsToTargetWithInterest, projectCompound } from "../projections";
import { goalModel } from "../objectives";
import type { LivretStream } from "../livrets";
import type { DailyPoint, Projection } from "../../types";

const rm = (r: number) => Math.pow(1 + r, 1 / 12) - 1;
const full: LivretStream = { balance: 22950, monthly: 300, rate: 0.017, ceiling: 22950 };

describe("projection : les livrets à leur taux réglementé, plafond compris", () => {
  it("un livret plein ne grossit plus que par ses intérêts ; le versement reste de l'épargne, sans rendement", () => {
    const now = new Date(2026, 0, 15); // janvier : 12 mois dans l'année
    const cps = computeYearlyCheckpoints(
      { financialStart: 0, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 1e9, annualRate: 0.05, livrets: [full] },
      now,
    );
    // 12 mois : 22 950 × 1,017 au taux du livret (pas 5 %), + 12 × 300 € gardés sans rendement.
    expect(cps[0].projected).toBeCloseTo(22950 * 1.017 + 3600, 6);
  });

  it("un livret qui a de la place reçoit ses versements jusqu'au plafond, pas au-delà", () => {
    const l: LivretStream = { balance: 22000, monthly: 300, rate: 0.017, ceiling: 22950 };
    const now = new Date(2026, 0, 15);
    const cps = computeYearlyCheckpoints(
      { financialStart: 0, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 1e9, annualRate: 0.05, livrets: [l] },
      now,
    );
    let b = 22000;
    let idle = 0;
    for (let k = 0; k < 12; k++) {
      b *= 1 + rm(0.017);
      const dep = Math.min(300, Math.max(0, 22950 - b));
      b += dep;
      idle += 300 - dep;
    }
    expect(idle).toBeGreaterThan(0);
    expect(cps[0].projected).toBeCloseTo(b + idle, 6);
  });

  it("les placements gardent le taux du curseur", () => {
    const now = new Date(2026, 0, 15);
    const cps = computeYearlyCheckpoints(
      { financialStart: 10000, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 1e9, annualRate: 0.05, livrets: [full] },
      now,
    );
    expect(cps[0].projected).toBeCloseTo(10000 * 1.05 + 22950 * 1.017 + 3600, 6);
  });

  it("monthsToTargetWithInterest : un livret seul atteint la cible à son taux", () => {
    const l: LivretStream = { balance: 10000, monthly: 0, rate: 0.025, ceiling: 10000 };
    const target = 10000 * Math.pow(1.025, 2); // deux ans à 2,5 %
    expect(monthsToTargetWithInterest({ financialStart: 0, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: target - 0.01, annualRate: 0.08, livrets: [l] })).toBe(24);
    expect(monthsToTargetWithInterest({ financialStart: 0, savingsMonthly: 0, realEstateStart: 0, realEstateMonthly: 0, target: 9000, annualRate: 0.08, livrets: [l] })).toBe(0);
  });

  it("projectCompound : le livret sort du financier capitalisé au taux supposé", () => {
    const hist: DailyPoint[] = [{ date: "2026-10-15", total: 32950 }];
    const r = projectCompound(hist, 12, { realEstateStart: 0, realEstateMonthly: 0, monthlyContribution: 500, annualRate: 0.05, livrets: [full] })!;
    let f = 10000;
    for (let k = 0; k < 12; k++) f = f * (1 + rm(0.05)) + 200; // 500 € dont 300 vers le livret plein
    expect(r.points[12].total).toBeCloseTo(f + 22950 * 1.017 + 3600, 6);
    expect(r.points[12].contributed).toBeCloseTo(32950 + 12 * 500, 6);
    expect(r.monthlyContribution).toBe(500);
  });
});

describe("goalModel avec les livrets", () => {
  const projection: Projection = {
    per_account: [
      { account_id: "la", current_balance: 22950, target: 0, monthly_avg_contribution: 300, monthly_avg_gain: 0, estimated_target_date: null, on_track: true },
      { account_id: "pea", current_balance: 20000, target: 0, monthly_avg_contribution: 500, monthly_avg_gain: 0, estimated_target_date: null, on_track: true },
    ],
    total_current: 42950, total_target: 0, estimated_target_date: null,
  };
  const base = {
    target: { amount: 100000, target_date: null },
    netWorth: { total: 42950, total_savings: 42950, total_equity: 0 },
    projection, properties: [], propertyUpdates: [], rate: 0.06, now: new Date(2026, 10, 12),
  };
  it("un livret plein à 1,7 % ne compte plus au taux du curseur : l'objectif recule", () => {
    const flat = goalModel(base);
    const withLivret = goalModel({ ...base, livrets: [full] });
    expect(withLivret.paceMonths!).toBeGreaterThan(flat.paceMonths!);
    expect(withLivret.current).toBe(flat.current);
  });
  it("sans taux (rythme actuel) : les livrets ne changent rien", () => {
    expect(goalModel({ ...base, rate: null, livrets: [full] })).toEqual(goalModel({ ...base, rate: null }));
  });
});
