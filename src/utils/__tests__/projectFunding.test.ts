import { describe, expect, it } from "vitest";
import { fundingOf } from "../projectFunding";
import { projectPlan, type PlanInput } from "../projectPlan";

const flat = (v: number) => Array(1201).fill(v);
const loan = { rate: 0.04, months: 300, payment: 2000, principal: null };
const base: PlanInput = { price: null, month: null, notaryRate: 0.075, loan, savings: flat(200_000), resale: flat(50_000), today: "2026-12-10" };

describe("fundingOf", () => {
  it("price and date: what to gather, the three sources and what is missing", () => {
    const f = fundingOf(projectPlan({ ...base, price: 600_000, month: "2029-06" }), 600_000);
    expect(f.price).toBe(600_000);
    expect(f.notary).toBeCloseTo(45_000, 6);
    expect(f.total).toBeCloseTo(645_000, 6);
    expect(Math.round(f.loan)).toBe(378_905);
    expect(f.resale).toBe(50_000);
    expect(f.savings).toBe(200_000);
    // 645 000 − (378 905 + 50 000 + 200 000)
    expect(Math.round(f.gap!)).toBe(16_095);
  });

  it("the gap in money is the verdict in price times (1 + fees)", () => {
    const plan = projectPlan({ ...base, price: 600_000, month: "2029-06" });
    const head = plan.head!;
    if (head.kind !== "gap") throw new Error("kind");
    const f = fundingOf(plan, 600_000);
    expect(f.gap!).toBeCloseTo(-head.value * 1.075, 6);
    // La fourchette en argent, signée comme le verdict (positif : ça passe).
    expect(f.range!.low).toBeCloseTo(head.range!.low * 1.075, 6);
    expect(f.range!.high).toBeCloseTo(head.range!.high * 1.075, 6);
  });

  it("what savings must gather at the date, and what is saved today", () => {
    const f = fundingOf(projectPlan({ ...base, price: 600_000, month: "2029-06" }), 600_000);
    // 645 000 − 378 905 − 50 000
    expect(Math.round(f.toSave!)).toBe(216_095);
    expect(f.saved).toBe(200_000);
    // Le crédit et la revente couvrent tout : rien à réunir par l'épargne.
    expect(fundingOf(projectPlan({ ...base, price: 300_000, month: "2029-06" }), 300_000).toSave).toBe(0);
    expect(fundingOf(projectPlan({ ...base, month: "2029-06" }), null).toSave).toBeNull();
  });

  it("a surplus is a negative gap", () => {
    const f = fundingOf(projectPlan({ ...base, price: 500_000, month: "2029-06" }), 500_000);
    expect(f.gap!).toBeLessThan(0);
  });

  it("no price: nothing to gather, no gap; fees on the budget", () => {
    const plan = projectPlan({ ...base, month: "2029-06" });
    const f = fundingOf(plan, null);
    expect(f.total).toBeNull();
    expect(f.gap).toBeNull();
    expect(f.range).toBeNull();
    expect(f.notary).toBeCloseTo(plan.notary, 6);
  });

  it("no loan: the loan source is 0", () => {
    const f = fundingOf(projectPlan({ ...base, loan: null, price: 300_000, month: "2029-06" }), 300_000);
    expect(f.loan).toBe(0);
    expect(f.range).toBeNull();
  });
});
