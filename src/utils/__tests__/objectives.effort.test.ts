import { describe, it, expect } from "vitest";
import type { DashboardData, Projection } from "../../types";
import { effortParts, goalModel, goalStreams, type GoalInput } from "../objectives";
import { jointMonthsToTarget, monthlyGap, streamTotals } from "../projections";
import { livretStreams } from "../livrets";
import { withPlans } from "../plans";
import { richToText } from "../richText";
import sam from "../../demo/fixtures/sam.json";

const money = (n: number) => `${Math.round(n)} €`;
const text = (parts: Parameters<typeof richToText>[0]) => richToText(parts, (v) => money(v));

const projection = (monthly: number, balance = 10_000): Projection => ({
  per_account: [{
    account_id: "pea", current_balance: balance, target: 0, monthly_avg_contribution: monthly, monthly_avg_gain: 0,
    estimated_target_date: null, on_track: false, pace_months: [],
  }],
  total_current: balance, total_target: 0, estimated_target_date: null,
});

const input = (over: Partial<GoalInput> = {}): GoalInput => ({
  target: { amount: 100_000, target_date: "2031-11-30" },
  netWorth: { total: 10_000, total_savings: 10_000, total_equity: 0 },
  projection: projection(500),
  properties: [], propertyUpdates: [], rate: 0.04, now: new Date(2026, 10, 25),
  ...over,
});

describe("effort qui tient l'échéance (lot D, P1)", () => {
  it("inverse le modèle : avec l'effort trouvé, l'objectif tombe pile à l'échéance", () => {
    for (const rate of [0.04, null]) {
      const model = goalModel(input({ rate }));
      const months = model.deadlineMonths!;
      const effort = model.effort!;
      const streams = { ...model.streams, savingsMonthly: model.streams.savingsMonthly + effort.needed - effort.current };
      expect(streamTotals(streams, months)[months - 1]).toBeCloseTo(100_000, 4);
      expect(monthlyGap(streams, months)).toBeCloseTo(0, 6);
    }
  });

  it("sans taux, l'effort est linéaire : reste ÷ mois", () => {
    const model = goalModel(input({ rate: null }));
    const months = model.deadlineMonths!;
    expect(model.effort!.needed).toBeCloseTo(90_000 / months, 6);
    expect(model.effort!.current).toBe(500);
  });

  it("rien sans échéance, ni une fois atteint, ni échéance passée", () => {
    expect(goalModel(input({ target: { amount: 100_000, target_date: null } })).effort).toBeNull();
    expect(goalModel(input({ target: { amount: 5_000, target_date: "2031-11-30" } })).effort).toBeNull();
    expect(goalModel(input({ target: { amount: 100_000, target_date: "2025-12-31" } })).effort).toBeNull();
  });

  it("la phrase : ce qui suffit et ce qu'on verse, ou ce qui manque", () => {
    expect(text(effortParts({ needed: 482.3, current: 755 }))).toBe("490 €/mois suffisent · tu verses 755 €");
    expect(text(effortParts({ needed: 965, current: 755 }))).toBe("Il manque 210 €/mois");
    expect(text(effortParts({ needed: 482.3, current: 755 }, "Sam"))).toBe("490 €/mois suffisent · Sam verse 755 €");
    expect(text(effortParts({ needed: -20, current: 300 }))).toBe("Aucun versement nécessaire · tu verses 300 €");
    // L'arrondi à la dizaine ne dépasse jamais ce qu'on verse déjà.
    expect(text(effortParts({ needed: 753, current: 755 }))).toBe("755 €/mois suffisent · tu verses 755 €");
    // Profil, page Objectifs : ce qu'on verse est déjà dans la ligne Hypothèses.
    expect(text(effortParts({ needed: 482.3, current: 755 }, null))).toBe("490 €/mois suffisent");
    expect(text(effortParts({ needed: -20, current: 300 }, null))).toBe("Aucun versement nécessaire");
  });

  it("démo, Sam : 200 000 € fin 2033 à 4 %/an tiennent avec moins que ses 755 €/mois", () => {
    const d = sam as unknown as DashboardData;
    const today = "2026-11-25";
    const p = withPlans(d.projection, [], today, d.positions).projection;
    const model = goalModel({
      target: { amount: 200_000, target_date: "2033-12-31" }, netWorth: d.net_worth, projection: p, properties: d.properties,
      propertyUpdates: d.property_updates, rate: 0.04, livrets: livretStreams(d.accounts, p, d.envelope_summaries, today), now: new Date(2026, 10, 25),
    });
    expect(Math.round(model.effort!.current)).toBe(755);
    expect(model.effort!.needed).toBeGreaterThan(400);
    expect(model.effort!.needed).toBeLessThan(755);
  });
});

describe("ensemble (lot D, P2)", () => {
  it("la somme atteint la somme des cibles quand l'avance de l'un couvre le retard de l'autre", () => {
    const fast = goalStreams(input({ projection: projection(2_000), target: { amount: 50_000, target_date: null } }));
    const slow = goalStreams(input({ projection: projection(100), target: { amount: 100_000, target_date: null } }));
    const m = jointMonthsToTarget([fast, slow], 150_000)!;
    const total = (k: number) => streamTotals(fast, k)[k - 1] + streamTotals(slow, k)[k - 1];
    expect(total(m)).toBeGreaterThanOrEqual(150_000);
    expect(total(m - 1)).toBeLessThan(150_000);
    expect(jointMonthsToTarget([fast, slow], 15_000)).toBe(0);
  });
});
