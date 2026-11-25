import { describe, it, expect } from "vitest";
import type { AccountProjection, DashboardData } from "../../types";
import { choosePace, respot } from "../demoPace";
import sam from "../fixtures/sam.json";
import camille from "../fixtures/camille.json";

const accountOf = (raw: unknown, id: string): { p: AccountProjection; d: DashboardData } => {
  const d = structuredClone(raw) as DashboardData;
  return { p: d.projection.per_account.find((x) => x.account_id === id)!, d };
};

describe("démo : règle des mois hors rythme (miroir de projection.rs, lot D)", () => {
  it("la prime PEE de Sam, versée chaque avril, compte une fois l'an", () => {
    const { p, d } = accountOf(sam, "pee");
    respot(p, d.entries);
    const april = p.pace_months!.find((m) => m.month === "2026-04")!;
    expect(april).toMatchObject({ auto: true, guess: "yearly", rule: "yearly", excluded: true });
    expect(p.monthly_avg_contribution).toBeCloseTo(150, 9);
    choosePace(p, "2026-04", "once");
    expect(p.monthly_avg_contribution).toBe(0);
    expect(p.pace_months!.find((m) => m.month === "2026-04")).toMatchObject({ manual: true, rule: "once" });
  });

  it("un rythme régulier ou trimestriel n'est pas repéré", () => {
    for (const [raw, id] of [[camille, "per"], [camille, "av"], [sam, "cto"], [sam, "crypto"]] as const) {
      const { p, d } = accountOf(raw, id);
      const before = p.monthly_avg_contribution;
      respot(p, d.entries);
      expect(p.pace_months!.every((m) => !m.auto && m.rule === "monthly")).toBe(true);
      expect(p.monthly_avg_contribution).toBeCloseTo(before, 9);
    }
  });
});
