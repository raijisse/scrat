import { describe, it, expect, vi, beforeEach } from "vitest";
import type { DueOccurrence, PlanOccurrence, Projection, RecurringPlan } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import {
  affordableShares, brokerOf, cadenceLabel, confirmAllDue, confirmDue, deletePlan, dueDates, feeFor, FEE_PRESETS, nextPlanDate, planDate,
  presetsFor, propose, plannedMonthly, savePlan, skipDue, withPlans,
} from "../plans";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
});

function plan(day: number, start: string, extra: Partial<RecurringPlan> = {}): RecurringPlan {
  return {
    id: "p", account_id: "pea", kind: "buy", amount: 200, day_of_month: day, start_date: start, paused: false,
    position_id: "cw8", fees: { fixed: 0, pct: 0, min: 0 }, label: "", modified_at: "1970-01-01T00:00:00Z", ...extra,
  };
}
const occ = (date: string, status: PlanOccurrence["status"] = "confirmed", plan_id = "p"): PlanOccurrence => ({ plan_id, date, status });

// Les mêmes cas que src-tauri/src/plans.rs : le front et la démo calculent comme le serveur.
describe("plans : échéances, comme plans.rs", () => {
  it("dernier jour du mois, février et années bissextiles", () => {
    expect(dueDates(plan(0, "2025-12-01"), [], "2026-04-30")).toEqual(["2025-12-31", "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(dueDates(plan(0, "2028-02-01"), [], "2028-03-01")).toEqual(["2028-02-29"]);
    expect(planDate(28, 2026, 2)).toBe("2026-02-28");
    expect(planDate(31, 2026, 4)).toBe("2026-04-30");
  });

  it("du début à aujourd'hui, plusieurs mois rattrapés", () => {
    expect(dueDates(plan(5, "2026-07-10"), [], "2026-11-05")).toEqual(["2026-08-05", "2026-09-05", "2026-10-05", "2026-11-05"]);
    expect(dueDates(plan(5, "2026-07-10"), [], "2026-08-04")).toEqual([]);
    expect(dueDates(plan(10, "2026-07-10"), [], "2026-07-10")).toEqual(["2026-07-10"]);
  });

  it("mois réglés, pause et fin", () => {
    const p = plan(5, "2026-08-01");
    const recorded = [occ("2026-08-05"), occ("2026-10-05", "skipped")];
    expect(dueDates(p, recorded, "2026-11-12")).toEqual(["2026-09-05", "2026-11-05"]);
    expect(dueDates({ ...p, day_of_month: 20 }, recorded, "2026-11-12")).toEqual(["2026-09-20"]);
    expect(dueDates(p, [occ("2026-09-05", "confirmed", "autre")], "2026-09-30")).toEqual(["2026-08-05", "2026-09-05"]);
    expect(dueDates({ ...p, paused: true }, [], "2026-11-12")).toEqual([]);
    expect(dueDates({ ...p, end_date: "2026-09-30" }, [], "2026-11-12")).toEqual(["2026-08-05", "2026-09-05"]);
    expect(dueDates({ ...p, end_date: "2026-09-05" }, [], "2026-11-12")).toEqual(["2026-08-05", "2026-09-05"]);
  });
});

describe("S1 — cadence : tous les 1, 2, 3, 6 ou 12 mois", () => {
  it("un versement trimestriel ou annuel, à partir du mois du début (comme plans.rs)", () => {
    expect(dueDates(plan(3, "2025-12-01", { every_months: 3 }), [], "2026-11-25")).toEqual(["2025-12-03", "2026-03-03", "2026-06-03", "2026-09-03"]);
    expect(dueDates(plan(0, "2025-04-01", { every_months: 12 }), [], "2027-04-29")).toEqual(["2025-04-30", "2026-04-30"]);
    expect(cadenceLabel(1)).toBe("chaque mois");
    expect(cadenceLabel(3)).toBe("chaque trimestre");
    expect(cadenceLabel(12)).toBe("chaque année");
  });

  it("la projection lit le montant ÷ la cadence par mois, fin comprise", () => {
    expect(plannedMonthly(plan(3, "2025-12-01", { amount: 600, every_months: 3 }), "2026-11-25")).toBe(200);
    expect(plannedMonthly(plan(30, "2025-04-01", { amount: 1800, every_months: 12 }), "2026-11-25")).toBe(150);
    // Fin au 31 mars 2027 : une échéance trimestrielle (déc.) sur les 12 prochains mois, la suivante (mars) le 3.
    expect(plannedMonthly(plan(3, "2025-12-01", { amount: 600, every_months: 3, end_date: "2027-03-31" }), "2026-11-25")).toBe(100);
  });

  it("la première date : ce mois-ci si son jour n'est pas passé, sinon le mois suivant", () => {
    expect(nextPlanDate(3, "2026-11-25")).toBe("2026-12-03");
    expect(nextPlanDate(28, "2026-11-25")).toBe("2026-11-28");
    expect(nextPlanDate(0, "2026-12-31")).toBe("2026-12-31");
  });
});

describe("plans : frais et proposition, comme plans.rs", () => {
  it("saisie libre : le minimum, ou fixe + pourcentage", () => {
    const fees = { fixed: 0.5, pct: 0.004, min: 1.99 };
    expect(feeFor(fees, 100)).toBe(1.99);
    expect(feeFor(fees, 1000)).toBe(4.5);
    expect(feeFor({ fixed: 0, pct: 0, min: 0 }, 500)).toBe(0);
  });

  it("barèmes BoursoBank par tranches, plafond PEA", () => {
    const fee = (id: string, amount: number) => feeFor({ preset: id, fixed: 0, pct: 0, min: 0 }, amount);
    expect(fee("boursobank-decouverte-cto", 100)).toBe(1.99);
    expect(fee("boursobank-decouverte-cto", 500)).toBe(1.99);
    expect(fee("boursobank-decouverte-cto", 1000)).toBe(6);
    expect(fee("boursobank-decouverte-pea", 100)).toBe(0.5);
    expect(fee("boursobank-decouverte-pea", 450)).toBe(1.99);
    expect(fee("boursobank-decouverte-pea", 1000)).toBe(5);
    expect(fee("boursobank-classic-cto", 800)).toBe(5.5);
    expect(fee("boursobank-classic-cto", 1500)).toBe(8.95);
    expect(fee("boursobank-classic-cto", 3000)).toBe(14.4);
    expect(fee("boursobank-etf-boursomarkets", 300)).toBe(0);
    expect(fee("linxea-spirit-2-etf", 1000)).toBe(0.6);
    expect(fee("lucya-cardif", 1000)).toBe(0);
  });

  it("parts entières sur PEA et CTO, fractionnaires ailleurs ; le reste en espèces", () => {
    const p = plan(5, "2026-01-01", { amount: 250, fees: { fixed: 0, pct: 0, min: 1.99 } });
    const close = { date: "2026-11-04", price: 48 };
    expect(propose(p, "pea", close)).toMatchObject({ shares: 5, fees: 1.99, cost: 241.99, remainder: 8.01, price: 48, price_date: "2026-11-04" });
    expect(propose(p, "assurance_vie", close)).toMatchObject({ shares: 5.166875, cost: 250, remainder: 0 });
    expect(propose(p, "per", { date: "2026-11-04", price: 3 }).shares).toBe(82.67);
    expect(propose(p, "cto", { date: "2026-11-04", price: 600 })).toMatchObject({ shares: 0, fees: 0, cost: 0, remainder: 250 });
    expect(propose(p, "pea", null)).toMatchObject({ price: null, shares: null });
  });

  it("le minimum avant la division ; une correction recalcule les parts", () => {
    const p = plan(5, "2026-01-01", { amount: 100, fees: { preset: "boursobank-decouverte-cto", fixed: 0, pct: 0, min: 0 } });
    const close = { date: "2026-11-05", price: 24.5 };
    expect(propose(p, "cto", close)).toMatchObject({ shares: 4, fees: 1.99, cost: 99.99 });
    expect(propose(p, "cto", close, { price: 25 })).toMatchObject({ price: 25, price_date: null, shares: 3 });
    expect(propose(p, "cto", close, { price: 20, shares: 4, fees: 1 })).toMatchObject({ shares: 4, fees: 1, cost: 81, remainder: 19 });
    expect(() => propose(p, "cto", close, { shares: 1.5 })).toThrow();
    expect(() => propose(p, "cto", close, { price: 0 })).toThrow();
    expect(() => propose(p, "cto", close, { fees: Number.NaN })).toThrow();
    const deposit = { ...p, kind: "deposit" as const, position_id: undefined };
    expect(propose(deposit, "assurance_vie", null)).toMatchObject({ shares: null, fees: 0, remainder: 100 });
    expect(() => propose(deposit, "assurance_vie", null, { price: 20 })).toThrow();
  });

  // Revue lot 5 : le barème et le plafond PEA (0,5 % de l'ordre) valent pour l'ordre exécuté.
  it("frais du barème sur l'ordre exécuté, pas sur le montant de l'échéance", () => {
    const pea = (amount: number) => plan(5, "2026-11-01", { amount, fees: { preset: "boursobank-decouverte-pea", fixed: 0, pct: 0, min: 0 } });
    const at = (price: number) => ({ date: "2026-11-05", price });
    expect(propose(pea(600), "pea", at(350))).toMatchObject({ shares: 1, fees: 1.75, cost: 351.75, remainder: 248.25 });
    expect(propose(pea(1000), "pea", at(550))).toMatchObject({ shares: 1, fees: 2.75 });
    expect(propose(pea(1000), "pea", at(100), { shares: 3 })).toMatchObject({ shares: 3, fees: 1.5 });
    expect(propose(pea(1000), "pea", at(100), { fees: 4 })).toMatchObject({ shares: 9, fees: 4 });
    for (const [amount, price, shares, fees] of [[200, 40, 4, 0.8], [500, 99, 5, 1.99], [1200, 110, 10, 5.5]]) {
      expect(propose(pea(amount), "pea", at(price)), `${amount} à ${price}`).toMatchObject({ shares, fees });
    }
    // Les frais d'un ordre plus petit laissent de quoi acheter une part de plus.
    const cto = plan(5, "2026-11-01", { amount: 503, fees: { preset: "boursobank-decouverte-cto", fixed: 0, pct: 0, min: 0 } });
    expect(propose(cto, "cto", at(250))).toMatchObject({ shares: 2, fees: 1.99, cost: 501.99, remainder: 1.01 });
  });

  it("jamais plus que le budget", () => {
    expect(affordableShares(0.3, 0.1, true)).toBe(3);
    expect(affordableShares(0.3, 0.1, false)).toBe(3);
    expect(affordableShares(0, 10, true)).toBe(0);
  });
});

describe("plans : préréglages selon le courtier du compte", () => {
  it("le courtier se lit dans le nom du compte ; inconnu : saisie libre", () => {
    expect(brokerOf("PEA BoursoBank")).toBe("boursobank");
    expect(brokerOf("Assurance-vie Linxea")).toBe("linxea");
    expect(brokerOf("PER Lucya Cardif")).toBe("lucya");
    expect(brokerOf("PEA Bourse Direct")).toBeNull();
    expect(presetsFor({ label: "PEA Bourse Direct", envelope_type: "pea" }, "buy")).toEqual([]);
  });

  it("seulement ceux de l'enveloppe et du geste", () => {
    const ids = (label: string, env: Parameters<typeof presetsFor>[0]["envelope_type"], kind: "buy" | "deposit") =>
      presetsFor({ label, envelope_type: env }, kind).map((p) => p.id);
    expect(ids("PEA Boursorama", "pea", "buy")).toEqual([
      "boursobank-decouverte-pea", "boursobank-trader-pea", "boursobank-ultimate-trader-pea", "boursobank-etf-boursomarkets",
      "boursobank-plan-epargne",
    ]);
    expect(ids("PEA Boursorama", "pea", "deposit")).toEqual([]);
    expect(ids("AV Linxea", "assurance_vie", "deposit")).toEqual(["linxea-spirit-2", "linxea-avenir-2"]);
    expect(ids("PER Linxea", "per", "buy")).toEqual(["linxea-spirit-per", "linxea-spirit-per-etf"]);
    expect(FEE_PRESETS.every((p) => p.brackets.length > 0)).toBe(true);
  });
});

describe("plans : apports mensuels de la projection", () => {
  const projection = (rows: [string, number][]): Projection => ({
    per_account: rows.map(([account_id, c]) => ({
      account_id, current_balance: 0, target: 0, monthly_avg_contribution: c, monthly_avg_gain: 10, estimated_target_date: null, on_track: false,
    })),
    total_current: 0, total_target: 0, estimated_target_date: null,
  });

  const lines = [{ id: "cw8" }];

  it("sans plan actif : le rythme moyen", () => {
    const p = projection([["pea", 355]]);
    expect(withPlans(p, [], "2026-11-12", lines)).toEqual({ projection: p, source: "pace", delta: 0 });
    expect(withPlans(p, [plan(5, "2026-01-01", { paused: true })], "2026-11-12", lines).source).toBe("pace");
    expect(withPlans(p, [plan(5, "2026-01-01", { end_date: "2026-10-31" })], "2026-11-12", lines).source).toBe("pace");
  });

  it("les plans d'un compte remplacent son rythme ; les autres gardent le leur", () => {
    const plans = [plan(5, "2026-01-01", { amount: 750 }), plan(10, "2026-01-01", { id: "q", account_id: "av", kind: "deposit", amount: 150 })];
    const only = withPlans(projection([["pea", 355], ["av", 100], ["ldds", 0]]), plans, "2026-11-12", lines);
    expect(only.source).toBe("plans");
    expect(only.delta).toBe(750 - 355 + 150 - 100);
    expect(only.projection!.per_account.map((a) => a.monthly_avg_contribution)).toEqual([750, 150, 0]);
    expect(only.projection!.per_account[0].monthly_avg_gain).toBe(10);
    const mixed = withPlans(projection([["pea", 355], ["livret-a", 145.83]]), plans, "2026-11-12", lines);
    expect(mixed.source).toBe("mixed");
    expect(mixed.projection!.per_account[1].monthly_avg_contribution).toBe(145.83);
  });

  // Revue lot 5 : un achat sans sa ligne ne compte plus ; une fin proche réduit l'apport.
  it("un achat dont la ligne a disparu ne compte pas", () => {
    const p = projection([["pea", 355]]);
    expect(withPlans(p, [plan(5, "2026-01-01", { amount: 750 })], "2026-11-12", [])).toEqual({ projection: p, source: "pace", delta: 0 });
  });

  it("une date de fin : l'apport moyen des 12 prochaines échéances", () => {
    // Échéances du 5 : déc. 2026 → nov. 2027 ; la fin au 31 mars 2027 en garde 4 sur 12.
    const ending = plan(5, "2026-01-01", { amount: 600, end_date: "2027-03-31" });
    expect(plannedMonthly(ending, "2026-11-12")).toBe(200);
    expect(plannedMonthly(plan(5, "2026-01-01", { amount: 600 }), "2026-11-12")).toBe(600);
    expect(withPlans(projection([["pea", 355]]), [ending], "2026-11-12", lines).projection!.per_account[0].monthly_avg_contribution).toBe(200);
  });

  it("la date d'objectif suit le rythme des plans", () => {
    const p: Projection = {
      ...projection([["pea", 100]]),
      per_account: [{ ...projection([["pea", 100]]).per_account[0], current_balance: 1000, target: 4000, estimated_target_date: "2028-11-12" }],
    };
    // (4 000 − 1 000) / (290 + 10) = 10 mois.
    const got = withPlans(p, [plan(5, "2026-01-01", { amount: 290 })], "2026-11-12", lines).projection!.per_account[0];
    expect(got.estimated_target_date).toBe("2027-09-12");
  });
});

describe("plans : un geste = une requête, ids du titulaire", () => {
  const due: DueOccurrence = {
    plan_id: "camille:p1", account_id: "camille:pea", kind: "buy", date: "2026-11-05", amount: 750,
    proposal: { position_id: "camille:cw8", price: 711.81, price_date: "2026-11-05", shares: 1, fees: 1.9, cost: 713.71, remainder: 36.29 },
  };

  it("créer, modifier, supprimer un plan", async () => {
    const fields = { account_id: "camille:pea", kind: "buy" as const, amount: 750, day_of_month: 5, start_date: "2026-11-05", position_id: "camille:cw8", fees: { fixed: 1.9, pct: 0, min: 0 } };
    await savePlan(fields, { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("add_plan", { profileId: "camille", plan: { ...fields, account_id: "pea", position_id: "cw8" } });
    await savePlan({ ...fields, account_id: "pea", position_id: "cw8" }, { planId: "p1" });
    expect(invokeMock).toHaveBeenLastCalledWith("update_plan", { planId: "p1", plan: { ...fields, account_id: "pea", position_id: "cw8" } });
    await deletePlan("camille:p1", { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("delete_plan", { profileId: "camille", planId: "p1" });
    expect(invokeMock).toHaveBeenCalledTimes(3);
  });

  it("confirmer (avec ou sans correction), passer, tout confirmer", async () => {
    await confirmDue(due, {}, { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("confirm_plan_occurrence", { profileId: "camille", planId: "p1", date: "2026-11-05" });
    await confirmDue(due, { price: 700, shares: 1 }, { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("confirm_plan_occurrence", {
      profileId: "camille", planId: "p1", date: "2026-11-05", overrides: { price: 700, shares: 1 },
    });
    await skipDue(due, { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("skip_plan_occurrence", { profileId: "camille", planId: "p1", date: "2026-11-05" });
    const sams: DueOccurrence = { ...due, plan_id: "sam:p9", account_id: "sam:av" };
    await confirmAllDue([{ due, profileId: "camille" }, { due: sams, profileId: "sam", overrides: { fees: 0 } }]);
    expect(invokeMock).toHaveBeenLastCalledWith("confirm_plan_occurrences", {
      profileId: "camille",
      items: [
        { profile_id: "camille", plan_id: "p1", date: "2026-11-05" },
        { profile_id: "sam", plan_id: "p9", date: "2026-11-05", overrides: { fees: 0 } },
      ],
    });
    expect(invokeMock).toHaveBeenCalledTimes(4);
  });
});
