import { describe, expect, it } from "vitest";
import { earmarkCurve, idleStreams, measureCurve, planProgress, projectPlan, type PlanInput } from "../projectPlan";

const today = "2026-12-10";
const loan = { rate: 0.04, months: 300, payment: 2000, principal: null };
const flat = (v: number) => Array(1201).fill(v);
const base: PlanInput = { price: null, month: null, notaryRate: 0.075, loan, savings: flat(200_000), resale: flat(50_000), today };

describe("projectPlan", () => {
  it("budget_at_date", () => {
    const p = projectPlan({ ...base, month: "2029-06" });
    const h = p.head!;
    if (h.kind !== "budget") throw new Error("kind");
    expect(Math.round(h.value / 1000)).toBe(585);
    expect({ low: Math.round(h.range!.low / 1000), high: Math.round(h.range!.high / 1000) }).toEqual({ low: 551, high: 625 });
    expect(p.rates).toEqual({ down: 0.03, up: 0.05 });
  });

  it("possible_date", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
    const h = projectPlan({ ...base, price: 600_000, savings }).head!;
    if (h.kind !== "date") throw new Error("kind");
    expect(h.month).toBe("2029-10");
    expect(h.early! <= h.month!).toBe(true);
    expect(h.late! >= h.month!).toBe(true);
  });

  it("gap_and_levers", () => {
    const p = projectPlan({ ...base, price: 600_000, month: "2029-06" });
    const h = p.head!;
    if (h.kind !== "gap") throw new Error("kind");
    expect(Math.round(h.value / 1000)).toBe(-15);
    expect(h.levers).not.toHaveProperty("monthly");
    expect(h.levers!.payment).toBe(2090);
    expect(h.levers!.principal).toBeNull();
    expect(h.levers!.month).toBeNull();
  });

  it("passes", () => {
    const h = projectPlan({ ...base, price: 575_000, month: "2029-06" }).head!;
    if (h.kind !== "gap") throw new Error("kind");
    expect(h.value).toBeGreaterThan(0);
    expect(h.levers).toBeNull();
  });

  it("past_month_clamps", () => {
    const p = projectPlan({ ...base, price: 600_000, month: "2020-01" });
    const h = p.head!;
    if (h.kind !== "gap") throw new Error("kind");
    expect(h.value).toBeCloseTo(p.budget(0) - 600_000, 6);
    expect(h.levers).not.toBeNull();
    expect(p.refMonth).toBe("2026-12");
  });

  it("principal_mode", () => {
    const p = projectPlan({ ...base, price: 600_000, month: "2029-06", loan: { rate: 0.04, months: 300, payment: null, principal: 380_000 } });
    expect(p.payment).toBeCloseTo(2005.8, 1);
    expect(p.paymentRange).not.toBeNull();
    expect(p.paymentRange!.low).toBeLessThan(p.payment);
    expect(p.paymentRange!.high).toBeGreaterThan(p.payment);
    expect(p.band(10)).toBeNull();
    const h = p.head!;
    if (h.kind !== "gap") throw new Error("kind");
    expect(h.range).toBeNull();
    expect(h.levers!.payment).toBeNull();
    expect(h.levers!.principal! % 10).toBe(0);
    expect(h.levers!.principal!).toBeGreaterThan(380_000);
  });

  it("no_loan_no_notary", () => {
    const savings = Array.from({ length: 50 }, (_, k) => 100_000 + k);
    const p = projectPlan({ ...base, loan: null, notaryRate: 0, savings, resale: flat(7) });
    expect(p.budget(3)).toBe(100_003 + 7);
    expect(p.budget(500)).toBe(100_049 + 7);
    expect(p.principal).toBe(0);
    expect(p.payment).toBe(0);
    expect(p.rates).toBeNull();
    expect(p.band(3)).toBeNull();
  });

  it("never_reached", () => {
    const h = projectPlan({ ...base, price: 10_000_000 }).head!;
    expect(h.kind).toBe("date");
    if (h.kind === "date") {
      expect(h.month).toBeNull();
      expect(h.late).toBeNull();
    }
  });

  it("zero_rate_floor", () => {
    const p = projectPlan({ ...base, price: 600_000, loan: { ...loan, rate: 0.005 } });
    expect(p.rates!.down).toBe(0);
    const d = p.head!;
    if (d.kind !== "date") throw new Error("kind");
    expect(typeof d.month).toBe("string");
    expect(typeof d.early).toBe("string");
    expect(typeof d.late).toBe("string");
    const g = projectPlan({ ...base, price: 600_000, month: "2029-06", loan: { ...loan, rate: 0.005 } });
    const h = g.head!;
    if (h.kind !== "gap") throw new Error("kind");
    const nums = [h.value, h.range!.low, h.range!.high, g.band(30)!.low, g.band(30)!.high, g.budget(30), g.payment, g.principal];
    nums.forEach((n) => expect(Number.isFinite(n)).toBe(true));
    const z = projectPlan({ ...base, month: "2029-06", loan: { ...loan, rate: 0 } });
    const zh = z.head!;
    if (zh.kind !== "budget") throw new Error("kind");
    [zh.value, zh.range!.low, zh.range!.high, z.band(30)!.low, z.band(30)!.high, z.budget(30), z.payment, z.principal].forEach((n) =>
      expect(Number.isFinite(n)).toBe(true),
    );
  });

  it("no_price_no_month", () => {
    const p = projectPlan(base);
    expect(p.head).toBeNull();
    expect(p.refMonth).toBe("2026-12");
  });

  it("progress_today_over_what_is_needed", () => {
    // Aujourd'hui : épargne + revente du mois 0, même si la date est loin et la courbe monte.
    const savings = Array.from({ length: 1201 }, (_, k) => 200_000 + 1_000 * k);
    const p = projectPlan({ ...base, price: 600_000, month: "2029-06", savings });
    expect(p.now).toBe(250_000);
    // Il faut réunir le prix et les frais, moins l'emprunt : 645 000 − 378 905.
    expect(Math.round(p.need!)).toBe(266_095);
    expect(Math.round(planProgress(p)!)).toBe(94);
  });

  it("progress_without_price_or_covered_by_the_loan", () => {
    const noPrice = projectPlan({ ...base, month: "2029-06" });
    expect(noPrice.need).toBeNull();
    expect(planProgress(noPrice)).toBeNull();
    const covered = projectPlan({ ...base, price: 300_000, savings: flat(0), resale: [] });
    expect(covered.need).toBe(0);
    expect(planProgress(covered)).toBe(100);
  });

  it("progress_of_a_wealth_goal_is_the_measure_over_the_amount", () => {
    const p = projectPlan({ ...base, price: 250_000, loan: null, notaryRate: 0, savings: flat(100_000), resale: [] });
    expect(p.now).toBe(100_000);
    expect(p.need).toBe(250_000);
    expect(planProgress(p)).toBe(40);
  });
});


describe("curves", () => {
  it("earmark_caps", () => {
    const c = earmarkCurve({ cap: 5000, parts: [{ base_amount: 1000, base_month: "2026-12", monthly: 200 }], until: null }, 30, today);
    expect(c[0]).toBe(1000);
    expect(c[10]).toBe(3000);
    expect(c[30]).toBe(5000);
  });

  it("earmark_until_freezes", () => {
    const c = earmarkCurve({ cap: 99_999, parts: [{ base_amount: 1000, base_month: "2026-12", monthly: 200 }], until: "2027-02" }, 30, today);
    expect(c[2]).toBe(1400);
    expect(c[30]).toBe(1400);
  });

  it("measure_floor", () => {
    const streams = { financialStart: 1000, savingsMonthly: 10, realEstateStart: 0, realEstateMonthly: 0 };
    const c = measureCurve({ start: 1000, streams, minus: 1_000_000, earmarks: [], months: 12, today });
    expect(c).toHaveLength(13);
    expect(c.every((v) => v === 0)).toBe(true);
  });

  it("measure_values", () => {
    const streams = { financialStart: 1000, savingsMonthly: 10, realEstateStart: 0, realEstateMonthly: 0 };
    const e = { cap: 100, parts: [{ base_amount: 100, base_month: "2026-12", monthly: 0 }], until: null };
    const c = measureCurve({ start: 1000, streams, minus: 50, earmarks: [e], months: 3, today });
    expect(c).toEqual([850, 860, 870, 880]);
  });

  it("monthly_needed_from_idle_and_resale_at_date", () => {
    const p = projectPlan({ ...base, price: 600_000, month: "2029-06", idle: flat(200_000) });
    expect(p.monthlyNeeded).toBe(540);
  });
  it("monthly_needed_places_new_savings_at_the_rate", () => {
    const p = projectPlan({ ...base, price: 600_000, month: "2029-06", idle: flat(200_000), annualRate: 0.04 });
    expect(p.monthlyNeeded).toBe(520);
  });
  it("monthly_needed_without_idle_holds_today_flat", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 200_000 + 1_000 * k);
    expect(projectPlan({ ...base, price: 600_000, month: "2029-06", savings }).monthlyNeeded).toBe(540);
  });
  it("monthly_needed_past_date", () => {
    expect(projectPlan({ ...base, price: 600_000, month: "2026-06" }).monthlyNeeded).toBe(16_100);
  });
  it("monthly_needed_null_when_nothing_missing", () => {
    expect(projectPlan({ ...base, price: 300_000, month: "2029-06" }).monthlyNeeded).toBeNull();
    expect(projectPlan({ ...base, price: 600_000 }).monthlyNeeded).toBeNull();
    expect(projectPlan({ ...base, month: "2029-06" }).monthlyNeeded).toBeNull();
  });
  it("monthly_needed_of_a_wealth_goal", () => {
    const p = projectPlan({ ...base, price: 250_000, month: "2033-12", loan: null, notaryRate: 0, savings: flat(100_000), idle: flat(100_000), resale: [] });
    expect(p.monthlyNeeded).toBe(1_790);
  });
  it("possible_and_rhythm", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
    const p = projectPlan({ ...base, price: 600_000, savings });
    expect(p.possible).toBe("2029-10");
    expect(p.monthly).toBe(2_000);
    expect(projectPlan({ ...base, month: "2029-06" }).possible).toBeNull();
  });
  it("rhythm_is_the_new_savings_per_month_not_the_interest", () => {
    // 500 €/mois versés à 4 %, par-dessus 100 000 € qui rapportent aussi : le rythme est 500, pas la pente.
    const rm = Math.pow(1.04, 1 / 12) - 1;
    const idle = Array.from({ length: 1201 }, (_, k) => 100_000 * Math.pow(1 + rm, k));
    const savings = idle.map((v, k) => v + (500 * (Math.pow(1 + rm, k) - 1)) / rm);
    expect(projectPlan({ ...base, savings, idle, annualRate: 0.04 }).monthly).toBeCloseTo(500, 6);
  });
  it("shares_each_person_at_their_own_rate_the_rhythm_is_the_sum", () => {
    // Régis : 1 000 €/mois placés à 5 % sur 30 000 € ; Eva : des parts de 350 €/mois, sans rendement, sur 20 000 €.
    const rm = Math.pow(1.05, 1 / 12) - 1;
    const regisIdle = Array.from({ length: 1201 }, (_, k) => 30_000 * Math.pow(1 + rm, k));
    const regis = { id: "regis", idle: regisIdle, savings: regisIdle.map((v, k) => v + (1_000 * (Math.pow(1 + rm, k) - 1)) / rm), annualRate: 0.05 };
    const eva = { id: "eva", idle: flat(20_000), savings: Array.from({ length: 1201 }, (_, k) => 20_000 + 350 * k), annualRate: 0 };
    const add = (a: number[], b: number[]) => a.map((v, k) => v + b[k]);
    const p = projectPlan({ ...base, savings: add(regis.savings, eva.savings), idle: add(regis.idle, eva.idle), annualRate: 0.05, shares: [regis, eva] });
    expect(p.by.map((b) => b.id)).toEqual(["regis", "eva"]);
    expect(p.by[0].now).toBeCloseTo(30_000, 6);
    expect(p.by[0].monthly).toBeCloseTo(1_000, 6);
    expect(p.by[1]).toEqual({ id: "eva", now: 20_000, monthly: 350 });
    expect(p.monthly).toBeCloseTo(1_350, 6);
    expect(p.savingsNow).toBeCloseTo(50_000, 6);
    // Sans parts par personne : personne, et l'épargne d'aujourd'hui quand même.
    const q = projectPlan(base);
    expect(q.by).toEqual([]);
    expect(q.savingsNow).toBe(200_000);
  });
  it("idle_streams_floor_the_net_flow", () => {
    const l = (monthly: number) => ({ balance: 10, monthly, rate: 0.02, ceiling: null });
    const s = (savingsMonthly: number, livrets?: ReturnType<typeof l>[]) => ({ financialStart: 1, savingsMonthly, realEstateStart: 2, realEstateMonthly: 5, annualRate: 0.03, ...(livrets ? { livrets } : {}) });
    // deposits only: nothing left
    const a = s(300, [l(100)]);
    expect(idleStreams(a)).toEqual({ ...a, savingsMonthly: 0, livrets: [l(0)] });
    // transfer livret -> savings: net +200, a saving, all flows 0
    const t = s(500, [l(-300)]);
    expect(idleStreams(t)).toEqual({ ...t, savingsMonthly: 0, livrets: [l(0)] });
    // net withdrawal: kept on the savings bucket, livrets 0
    const w = s(100, [l(-300), l(0)]);
    expect(idleStreams(w)).toEqual({ ...w, savingsMonthly: -200, livrets: [l(0), l(0)] });
    // no livrets key emitted
    const n = s(300);
    expect("livrets" in idleStreams(n)).toBe(false);
    expect(idleStreams(s(-80)).savingsMonthly).toBe(-80);
  });
});
