import { describe, it, expect } from "vitest";
import type { DashboardLoan } from "../../../types";
import { localLoan } from "../LoansSection";

// Vue foyer : les ids d'un prêt portent le profil (mergeProfiles) ; une
// écriture se fait chez le titulaire, avec ses ids à lui.
const scoped = {
  loan: { id: "sam:l1", property_id: "sam:p1", label: "Prêt" },
  adjustments: [{ id: "sam:a1", loan_id: "sam:l1", date: "2026-01-05", outstanding: 1000 }],
  insurance_periods: [{ id: "sam:i1", loan_id: "sam:l1", start_date: "2025-01-05", label: "Banque", mode: "fixed", monthly: 20 }],
  view: { loan_id: "sam:l1" },
} as unknown as DashboardLoan;

describe("localLoan", () => {
  it("rend au titulaire ses ids : prêt, bien, corrections, assurances", () => {
    const l = localLoan(scoped, "sam");
    expect(l.loan.id).toBe("l1");
    expect(l.loan.property_id).toBe("p1");
    expect(l.adjustments[0]).toMatchObject({ id: "a1", loan_id: "l1" });
    expect(l.insurance_periods[0]).toMatchObject({ id: "i1", loan_id: "l1" });
    expect(l.view.loan_id).toBe("l1");
  });

  it("vue profil (ids sans préfixe) ou autre titulaire : inchangé", () => {
    const own = { ...scoped, loan: { ...scoped.loan, id: "l1" } } as DashboardLoan;
    expect(localLoan(own, "sam")).toBe(own);
    expect(localLoan(scoped, "camille")).toBe(scoped);
  });
});
