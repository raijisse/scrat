import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Account, DashboardLoan, Loan, LoanInsurancePeriod, PortfolioLine, RecurringPlan } from "../../../types";
import { loanView } from "../../../utils/loans";
import { ToastProvider } from "../../ui";

// Écritures qui fermaient leur feuille sans rien dire (audit du 23/11/2026,
// S4 ; règle du 12/11 : ce qu'un bouton a enregistré se voit et se défait).
// Données FICTIVES.
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { GoalSheet } from "../AccountSheets";
import { PlanSheet } from "../PlanSheet";
import { PlansCard } from "../PlansCard";
import { AdjustmentSheet, InsuranceSheet, LoanFormSheet } from "../LoanSheets";

const pea: Account = { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0, target: 0, color: "", target_history: {} };
const line: PortfolioLine = {
  position: { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
  current_price: 500, change_pct: null, market_value: 5000, unrealized_gain: 1000, unrealized_gain_pct: 25,
};
const plan: RecurringPlan = {
  id: "p1", account_id: "pea", kind: "deposit", amount: 150, day_of_month: 5, start_date: "2026-11-05", paused: false,
  fees: { fixed: 0, pct: 0, min: 0 }, label: "", modified_at: "2026-11-01T00:00:00Z",
};
const loan: Loan = {
  id: "pret", property_id: "bien", label: "Prêt immobilier", kind: "amortissable", principal: 200_000, annual_rate: 0.02,
  duration_months: 240, start_date: "2022-05-20", first_payment_date: "2022-06-05", deferral_months: 0, deferral_kind: "partiel",
};
const period: LoanInsurancePeriod = { id: "ass", loan_id: "pret", start_date: "2022-05-20", label: "Contrat de la banque", mode: "fixed", monthly: 30 };
const dl: DashboardLoan = { loan, adjustments: [], insurance_periods: [period], view: loanView(loan, [], [period], "2026-11-12") };
const onSaved = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) =>
    cmd.startsWith("add_") ? { id: `${cmd}-new` } : cmd.startsWith("update_") ? { id: "x" } : true,
  );
  onSaved.mockReset().mockResolvedValue(undefined);
});

const withToasts = (ui: React.ReactNode) => render(<ToastProvider>{ui}</ToastProvider>);
async function submit(form: string) {
  await act(async () => {
    fireEvent.submit(document.getElementById(form)!);
  });
}
/** Le toast dit `message` ; « Annuler » envoie une requête, rend la liste des appels. */
async function undo(message: string) {
  const toast = screen.getByRole("status");
  expect(toast).toHaveTextContent(message);
  invokeMock.mockClear();
  onSaved.mockClear();
  await act(async () => {
    fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
  });
  expect(toast).toHaveTextContent("Annulé");
  expect(onSaved).toHaveBeenCalled();
  return invokeMock.mock.calls;
}

describe("programmes", () => {
  it("un nouveau programme se confirme, et Annuler le supprime", async () => {
    withToasts(<PlanSheet account={pea} lines={[]} currency="EUR" profileId="sam" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Montant par mois"), { target: { value: "200" } });
    await submit("plan-form");
    expect(await undo("Programme enregistré")).toEqual([["delete_plan", { profileId: "sam", planId: "add_plan-new" }]]);
  });

  it("un programme modifié se confirme, et Annuler remet l'ancien", async () => {
    withToasts(<PlanSheet account={pea} lines={[]} plan={plan} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Montant par mois"), { target: { value: "200" } });
    await submit("plan-form");
    const calls = await undo("Programme modifié");
    expect(calls).toEqual([["update_plan", { planId: "p1", plan: expect.objectContaining({ amount: 150, day_of_month: 5 }) }]]);
  });

  it("mettre en pause se confirme, et Annuler le reprend", async () => {
    withToasts(<PlansCard account={pea} plans={[plan]} lines={[line]} currency="EUR" canWrite onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: /Versement/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Mettre en pause" }));
    });
    const calls = await undo("Programme mis en pause");
    expect(calls).toEqual([["update_plan", { planId: "p1", plan: expect.objectContaining({ paused: false }) }]]);
  });
});

describe("prêts", () => {
  it("un prêt ajouté se confirme, et Annuler le supprime", async () => {
    withToasts(<LoanFormSheet profileId="camille" propertyId="bien" propertyLabel="Studio" coOwnerIds={[]} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Montant emprunté"), { target: { value: "150 000" } });
    fireEvent.change(screen.getByLabelText("Taux annuel (%)"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Durée"), { target: { value: "20" } });
    await submit("loan-form");
    expect(await undo("Prêt ajouté")).toEqual([["delete_loan", { profileId: "camille", loanId: "add_loan-new" }]]);
  });

  it("un prêt modifié se confirme, et Annuler remet ses conditions d'avant", async () => {
    withToasts(<LoanFormSheet profileId="camille" propertyId="bien" propertyLabel="Studio" loan={dl} coOwnerIds={[]} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Taux annuel (%)"), { target: { value: "2,5" } });
    await submit("loan-form");
    const calls = await undo("Prêt modifié");
    const { id: _id, property_id: _p, ...fields } = loan;
    expect(calls).toEqual([["update_loan", { profileId: "camille", loanId: "pret", loan: fields }]]);
  });

  it("une correction du restant dû se confirme, et Annuler la retire", async () => {
    withToasts(<AdjustmentSheet profileId="camille" loan={dl} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Restant dû"), { target: { value: "150 000" } });
    await submit("loan-adjust");
    expect(await undo("Restant dû du 12 nov. 2026 enregistré")).toEqual([
      ["delete_loan_adjustment", { profileId: "camille", adjustmentId: "add_loan_adjustment-new" }],
    ]);
  });

  it("un changement d'assurance se confirme, et Annuler le retire", async () => {
    withToasts(<InsuranceSheet profileId="camille" loan={dl} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Assureur"), { target: { value: "Délégation" } });
    fireEvent.change(screen.getByLabelText("Montant par mois (€)"), { target: { value: "20" } });
    await submit("loan-insurance");
    expect(await undo("Assurance enregistrée")).toEqual([
      ["delete_loan_insurance", { profileId: "camille", periodId: "add_loan_insurance-new" }],
    ]);
  });

  it("une assurance modifiée se confirme, et Annuler remet l'ancienne", async () => {
    withToasts(<InsuranceSheet profileId="camille" loan={dl} period={period} currency="EUR" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Montant par mois (€)"), { target: { value: "25" } });
    await submit("loan-insurance");
    const { id: _id, loan_id: _l, ...fields } = period;
    expect(await undo("Assurance modifiée")).toEqual([["update_loan_insurance", { profileId: "camille", periodId: "ass", period: fields }]]);
  });
});

describe("objectif du compte", () => {
  it("un objectif enregistré se confirme, et Annuler remet l'ancien", async () => {
    withToasts(<GoalSheet account={{ ...pea, target: 40000 }} onClose={() => {}} onDone={onSaved} />);
    fireEvent.change(screen.getByLabelText("Solde à atteindre"), { target: { value: "50 000" } });
    await submit("goal-form");
    expect(await undo("Objectif enregistré")).toEqual([["set_account_target", { accountId: "pea", target: 40000 }]]);
  });

  it("un objectif retiré se confirme, et Annuler le remet", async () => {
    withToasts(<GoalSheet account={{ ...pea, target: 40000 }} onClose={() => {}} onDone={onSaved} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirer l'objectif" }));
    });
    expect(await undo("Objectif retiré")).toEqual([["set_account_target", { accountId: "pea", target: 40000 }]]);
  });
});
