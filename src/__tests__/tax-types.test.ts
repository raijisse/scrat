import { describe, it, expect } from "vitest";
import type { Household, TaxSaving } from "../types";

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
});
