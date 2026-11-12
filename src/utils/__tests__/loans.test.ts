import { describe, expect, it } from "vitest";
import golden from "./fixtures/loans.golden.json";
import type { LoanAdjustment, LoanFields, LoanInsurancePeriod, LoanView } from "../../types";
import {
  addMonths, effectiveCrd, installmentDate, loanView, previewInsurance, previewPayment, roundCents, schedule,
  validateAdjustment, validateInsurance, validateLoan,
} from "../loans";

interface Case {
  name: string;
  loan: LoanFields & { id: string };
  adjustments: LoanAdjustment[];
  insurance: LoanInsurancePeriod[];
  today: string;
  view: LoanView;
}

const cases = (golden as unknown as { cases: Case[] }).cases;

const fields = (over: Partial<LoanFields> = {}): LoanFields => ({
  label: "Prêt", kind: "amortissable", principal: 200_000, annual_rate: 0.035, duration_months: 300,
  start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel", ...over,
});

describe("prêts — parité avec le serveur (loans.golden.json, écrit par src-tauri/tests/loan_golden.rs)", () => {
  it("couvre chaque branche", () => {
    expect(cases.length).toBeGreaterThanOrEqual(10);
  });

  it.each(cases.map((c) => [c.name, c] as const))("%s : même LoanView au centime", (_name, c) => {
    expect(loanView(c.loan, c.adjustments, c.insurance, c.today)).toEqual(c.view);
  });
});

describe("prêts — repères", () => {
  it("200 000 € à 3,5 % sur 25 ans : 1 001,25 €/mois (plan §6)", () => {
    expect(previewPayment(fields())).toBe(1001.25);
  });

  it("PTZ : le capital divisé par la durée hors différé", () => {
    expect(previewPayment(fields({ principal: 40_000, annual_rate: 0, duration_months: 240, deferral_months: 60 }))).toBe(222.22);
  });

  it("arrondit la moitié loin de zéro, comme le serveur", () => {
    expect(roundCents(0.125)).toBe(0.13);
    expect(roundCents(-583.335)).toBe(-583.34);
    expect(Object.is(roundCents(-0.001), 0)).toBe(true);
  });

  it("échéances : décalées depuis la première, fin de mois si besoin", () => {
    const loan = { first_payment_date: "2024-01-31" };
    expect([1, 2, 3, 4].map((k) => installmentDate(loan, k))).toEqual(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30"]);
    expect(addMonths("2025-11-30", 3)).toBe("2026-02-28");
  });

  it("assurance : aperçu de la première échéance couverte", () => {
    expect(previewInsurance(fields(), { start_date: "2024-01-10", label: "Banque", mode: "fixed", monthly: 45 })).toBe(45);
    expect(previewInsurance(fields(), { start_date: "2024-01-10", label: "Délégation", mode: "rate_on_crd", annual_rate: 0.0036 })).toBe(60);
  });

  it("assurance : l'aperçu d'un prêt enregistré (avec son id) n'est pas nul", () => {
    const demo = fields({ principal: 244_000, annual_rate: 0.015, start_date: "2021-05-20", first_payment_date: "2021-06-05" });
    const saved = { id: "demo-pret-appartement", property_id: "bien", ...demo };
    const period = { start_date: "2026-11-12", label: "Nouvel assureur", mode: "rate_on_crd" as const, annual_rate: 0.0008 };
    // 0,08 %/an sur les 197 876,96 € dus avant l'échéance du 5 déc. 2026.
    expect(previewInsurance(saved, period)).toBe(13.19);
    expect(previewPayment(saved)).toBe(previewPayment(demo));
  });

  it("correction : le ratio de la dernière correction s'applique ensuite", () => {
    const loan = { id: "L", ...fields() };
    const rows = schedule(loan);
    const adj: LoanAdjustment = { id: "a", loan_id: "L", date: "2025-02-05", outstanding: 180_000 };
    const at = effectiveCrd(loan, rows, [], "2025-02-05");
    expect(effectiveCrd(loan, rows, [adj], "2025-02-05")).toBe(180_000);
    const later = effectiveCrd(loan, rows, [], "2026-02-05");
    expect(effectiveCrd(loan, rows, [adj], "2026-02-05")).toBe(roundCents(later * (180_000 / at)));
    expect(effectiveCrd(loan, rows, [adj], "2025-01-05")).toBe(effectiveCrd(loan, rows, [], "2025-01-05"));
  });
});

describe("prêts — validations (phrases du serveur)", () => {
  it("prêt", () => {
    expect(validateLoan(fields())).toBeNull();
    expect(validateLoan(fields({ annual_rate: 0 }))).toBeNull();
    expect(validateLoan(fields({ principal: 0 }))).toMatch(/supérieur à 0/);
    expect(validateLoan(fields({ annual_rate: 3.5 }))).toMatch(/entre 0/);
    expect(validateLoan(fields({ duration_months: 481 }))).toMatch(/480 mois/);
    expect(validateLoan(fields({ duration_months: 12.5 }))).toMatch(/480 mois/);
    expect(validateLoan(fields({ deferral_months: 300 }))).toMatch(/différé/);
    expect(validateLoan(fields({ first_payment_date: "2024-01-01" }))).toMatch(/précéder le déblocage/);
  });

  it("assurance", () => {
    expect(validateInsurance({ start_date: "2024-01-10", label: "B", mode: "fixed", monthly: 30 })).toBeNull();
    expect(validateInsurance({ start_date: "2024-01-10", label: "B", mode: "fixed" })).toMatch(/montant mensuel/);
    expect(validateInsurance({ start_date: "2024-01-10", label: "B", mode: "rate_on_crd", annual_rate: 0.36 })).toMatch(/entre 0/);
  });

  it("correction", () => {
    expect(validateAdjustment({ start_date: "2024-01-10" }, { date: "2024-06-01", outstanding: 1 })).toBeNull();
    expect(validateAdjustment({ start_date: "2024-01-10" }, { date: "2023-06-01", outstanding: 1 })).toMatch(/précéder/);
    expect(validateAdjustment({ start_date: "2024-01-10" }, { date: "2024-06-01", outstanding: -1 })).toMatch(/négatif/);
  });
});
