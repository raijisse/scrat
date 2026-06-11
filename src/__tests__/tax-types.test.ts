import { describe, it, expect } from "vitest";
import type { Household, TaxSaving, CeilingStatus, MaturityStatus } from "../types";
import { ENVELOPE_LABELS } from "../utils";

describe("tax types", () => {
  it("shapes a household and a saving", () => {
    const h: Household = {
      id: "f1", label: "Foyer", parts: 2,
      declarants: [{ profile_id: "regis", taxable_income: 45000 }],
    };
    const s: TaxSaving = {
      household_id: "f1", total_deductible: 2000, total_saving: 600,
      per_declarant: [{ profile_id: "regis", deductible: 2000, saving: 600 }],
      marginal_rate: 0.3, complete: true,
    };
    expect(h.declarants[0].profile_id).toBe("regis");
    expect(s.total_saving).toBe(600);
  });

  it("shapes a ceiling status and ceiling fields", () => {
    const h: Household = {
      id: "f1", label: "Foyer", parts: 2, mutualize_ceilings: true,
      declarants: [{ profile_id: "regis", taxable_income: 45000, ceiling_mode: "exact", ceiling_amount: 8000 }],
    };
    const c: CeilingStatus = {
      household_id: "f1", mutualized: true,
      per_declarant: [{ profile_id: "regis", mode: "exact", ceiling: 8000, used: 3000, remaining: 5000, estimated: false }],
      pool_ceiling: 8000, pool_remaining: 5000,
    };
    expect(h.declarants[0].ceiling_mode).toBe("exact");
    expect(c.pool_remaining).toBe(5000);
  });

  it("has the assurance_vie label and a MaturityStatus shape", () => {
    expect(ENVELOPE_LABELS.assurance_vie).toBe("Assurance-vie");
    const m: MaturityStatus = {
      account_id: "a", envelope_type: "assurance_vie", maturity_years: 8,
      matured: false, maturity_date: "2032-01-01", months_remaining: 72,
      opening_year: 2024, needs_opening_date: false,
    };
    expect(m.maturity_years).toBe(8);
  });
});
