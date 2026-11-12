import { describe, it, expect } from "vitest";
import type { DashboardLoan, Loan } from "../../../types";
import { loanView } from "../../../utils/loans";
import {
  coOwnerTargets, durationLabel, emptyLoanDraft, insuranceDraftOf, loanDraftOf, readInsuranceDraft, readLoanDraft, scheduleByYear,
} from "../loanModel";

const loan: Loan = {
  id: "L", property_id: "p", label: "Prêt", kind: "amortissable", principal: 200_000, annual_rate: 0.035, duration_months: 300,
  start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
};

describe("formulaire de prêt", () => {
  it("lit le taux en % et la durée en années ou en mois", () => {
    const d = { ...emptyLoanDraft("2024-01-10"), principal: "200 000", rate: "3,45", duration: "25", first: "2024-02-05" };
    expect(readLoanDraft(d).fields).toMatchObject({ principal: 200000, annual_rate: 0.0345, duration_months: 300 });
    expect(readLoanDraft({ ...d, duration: "18", unit: "mois" }).fields?.duration_months).toBe(18);
    expect(readLoanDraft({ ...d, rate: "0" }).fields?.annual_rate).toBe(0);
  });
  it("la première échéance suit le déblocage d'un mois par défaut", () => {
    expect(emptyLoanDraft("2025-01-31").first).toBe("2025-02-28");
  });
  it("refuse avec la phrase du serveur ; incomplet : pas d'erreur affichée", () => {
    const d = { ...emptyLoanDraft("2024-01-10"), principal: "200 000", rate: "35", duration: "25" };
    expect(readLoanDraft(d)).toEqual({ fields: null, error: "Le taux doit être compris entre 0 % et 20 %." });
    expect(readLoanDraft({ ...d, rate: "" })).toEqual({ fields: null, error: null });
    expect(readLoanDraft({ ...d, rate: "3", deferral: "1,5" }).error).toMatch(/mois entiers/);
  });
  it("modifier : le formulaire repart du prêt enregistré", () => {
    expect(readLoanDraft(loanDraftOf(loan)).fields).toEqual({
      label: "Prêt", kind: "amortissable", principal: 200000, annual_rate: 0.035, duration_months: 300,
      start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
    });
    expect(loanDraftOf({ ...loan, duration_months: 30 })).toMatchObject({ duration: "30", unit: "mois" });
  });
  it("durées en clair", () => {
    expect([300, 18, 126, 12, 7].map(durationLabel)).toEqual(["25 ans", "1 an et 6 mois", "10 ans et 6 mois", "1 an", "7 mois"]);
  });
});

describe("formulaire d'assurance", () => {
  it("montant fixe ou taux annuel sur le restant dû", () => {
    expect(readInsuranceDraft({ label: "Banque", start: "2024-01-10", mode: "fixed", amount: "45,50" }).period)
      .toEqual({ start_date: "2024-01-10", label: "Banque", mode: "fixed", monthly: 45.5 });
    expect(readInsuranceDraft({ label: "Délégation", start: "2025-03-05", mode: "rate_on_crd", amount: "0,1" }).period)
      .toEqual({ start_date: "2025-03-05", label: "Délégation", mode: "rate_on_crd", annual_rate: 0.001 });
    expect(insuranceDraftOf({ start_date: "2025-03-05", label: "D", mode: "rate_on_crd", annual_rate: 0.001 }).amount).toBe("0,1");
  });
  it("facultative à la création ; sans assureur, refusée", () => {
    expect(readInsuranceDraft({ label: "", start: "2024-01-10", mode: "fixed", amount: "" }, true)).toEqual({ period: null, error: null });
    expect(readInsuranceDraft({ label: "", start: "2024-01-10", mode: "fixed", amount: "30" }).error).toBe("Indique l'assureur.");
  });
});

describe("échéancier par année", () => {
  it("sommes de l'année et restant dû effectif (recalé par une correction)", () => {
    const adjustments = [{ id: "a", loan_id: "L", date: "2025-02-05", outstanding: 180_000 }];
    const dl: DashboardLoan = { loan, adjustments, insurance_periods: [], view: loanView(loan, adjustments, [], "2026-11-12") };
    const years = scheduleByYear(dl);
    expect(years.map((y) => y.year)).toEqual(Array.from({ length: 26 }, (_, i) => 2024 + i));
    expect(years[0].rows).toHaveLength(11);
    expect(years[1].paid).toBeCloseTo(12 * 1001.25, 2);
    const feb = years[1].rows.find((r) => r.date === "2025-02-05")!;
    expect(feb.crd).toBe(180_000);
    expect(feb.crd_after).not.toBe(180_000);
    expect(years[years.length - 1].crdEnd).toBe(0);
  });
});

describe("bien commun", () => {
  it("vise la copie de même libellé chez chaque co-déclarant", () => {
    expect(coOwnerTargets("Appartement Lyon 7e", {
      sam: { properties: [{ id: "x", label: "appartement lyon 7E ", purchase_price: 1, share: 0.5 }] },
      bob: { properties: [{ id: "y", label: "Studio", purchase_price: 1, share: 1 }] },
    })).toEqual([{ profile_id: "sam", property_id: "x" }]);
  });
});
