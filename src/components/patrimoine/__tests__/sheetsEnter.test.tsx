import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Account, DashboardLoan, Loan, PortfolioLine } from "../../../types";
import { loanView } from "../../../utils/loans";

// Feuilles d'un compte et d'un prêt (données FICTIVES) : Entrée passe au champ
// suivant, seul le dernier enregistre (audit du 23/11/2026, F1). « Suivant »
// enregistrait un achat et son versement préalable pré-rempli, jamais vu.
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { UpdateBalanceSheet } from "../AccountSheets";
import { OperationSheet } from "../OperationSheet";
import { PlanSheet } from "../PlanSheet";
import { AdjustmentSheet, LoanFormSheet } from "../LoanSheets";

const livret: Account = { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} };
const pea: Account = { ...livret, id: "pea", label: "PEA", envelope_type: "pea" };
const line: PortfolioLine = {
  position: { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "MSCI World", shares: 10, avg_cost: 400, shares_history: [{ date: "2026-01-02", shares: 10 }] },
  current_price: 500, change_pct: null, market_value: 5000, unrealized_gain: 1000, unrealized_gain_pct: 25,
};
const loan: Loan = {
  id: "pret", property_id: "bien", label: "Prêt immobilier", kind: "amortissable", principal: 200_000, annual_rate: 0.02,
  duration_months: 240, start_date: "2022-05-20", first_payment_date: "2022-06-05", deferral_months: 0, deferral_kind: "partiel",
};
const dl: DashboardLoan = { loan, adjustments: [], insurance_periods: [], view: loanView(loan, [], [], "2026-11-12") };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : {}));
});

/** Ce que fait le navigateur sur Entrée : keydown, puis (non empêché) soumission implicite. */
async function enter(el: HTMLElement) {
  await act(async () => {
    if (fireEvent.keyDown(el, { key: "Enter", code: "Enter" })) fireEvent.submit(el.closest("form")!);
  });
}
const writes = () => invokeMock.mock.calls.filter(([c]) => c !== "get_all_data");

describe("Entrée dans les feuilles : champ suivant, seul le dernier enregistre", () => {
  it("achat : Entrée dans « Parts » n'envoie rien (ni l'achat ni le versement préalable) et passe au cours", async () => {
    render(<OperationSheet account={pea} cash={0} lastDate="2026-10-03" lines={[line]} initialTab="achat" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    const parts = screen.getByLabelText("Parts");
    fireEvent.change(parts, { target: { value: "2" } });
    // Liquidités à 0 : un versement préalable est pré-rempli plus bas.
    expect(screen.getByLabelText(/^Versement préalable/)).toHaveValue("1000");
    await enter(parts);
    expect(writes()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText("Cours d'achat"));
  });

  it("vente : Entrée dans « Parts vendues » n'envoie rien ; la date, dernier champ, enregistre", async () => {
    render(<OperationSheet account={pea} cash={0} lastDate="2026-10-03" lines={[line]} initialTab="vente" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    const parts = screen.getByLabelText(/^Parts vendues/);
    fireEvent.change(parts, { target: { value: "2" } });
    await enter(parts);
    expect(writes()).toEqual([]);
    const price = screen.getByLabelText("Cours de vente");
    expect(document.activeElement).toBe(price);
    await enter(price);
    expect(writes()).toEqual([]);
    const date = screen.getByLabelText(/^Date/);
    expect(document.activeElement).toBe(date);
    await enter(date);
    expect(writes().map(([c]) => c)).toEqual(["apply_operation"]);
  });

  it("dividende : les boutons radio ne retiennent pas Entrée, le montant mène à la date", async () => {
    render(<OperationSheet account={pea} cash={0} lastDate="2026-10-03" lines={[line]} initialTab="dividende" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    const amount = screen.getByLabelText("Montant du dividende");
    expect(amount).toHaveAttribute("enterkeyhint", "next");
    fireEvent.change(amount, { target: { value: "12" } });
    await enter(amount);
    expect(writes()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Date/));
  });

  it("« Mettre à jour » : Entrée dans « Solde » mène à « Dont versé » sans rien envoyer", async () => {
    render(<UpdateBalanceSheet account={livret} cash={1000} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    const balance = screen.getByLabelText(/Solde au/);
    fireEvent.change(balance, { target: { value: "1 300" } });
    await enter(balance);
    expect(writes()).toEqual([]);
    const versed = screen.getByLabelText(/Dont versé/);
    expect(document.activeElement).toBe(versed);
    await enter(versed);
    expect(writes()).toEqual([]);
    await enter(screen.getByLabelText("Date du relevé"));
    expect(writes().map(([c]) => c)).toEqual(["apply_operation"]);
  });

  it("programme : Entrée dans le montant passe à la fréquence, puis au jour ; la liste, dernier champ, enregistre", async () => {
    render(<PlanSheet account={pea} lines={[line]} currency="EUR" onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Versement" }));
    const amount = screen.getByLabelText("Montant par mois");
    fireEvent.change(amount, { target: { value: "200" } });
    await enter(amount);
    expect(writes()).toEqual([]);
    // S1 : la fréquence (tous les 1, 2, 3, 6 ou 12 mois) vient avant le jour.
    const every = screen.getByLabelText("Fréquence");
    expect(document.activeElement).toBe(every);
    await enter(every);
    expect(writes()).toEqual([]);
    const day = screen.getByLabelText("Jour");
    expect(document.activeElement).toBe(day);
    // Une liste ne soumet pas d'elle-même : dernière, elle enregistre.
    await enter(day);
    expect(writes().map(([c]) => c)).toEqual(["add_plan"]);
  });

  it("prêt : Entrée dans le montant emprunté passe au taux, sans ajouter le prêt", async () => {
    render(
      <LoanFormSheet profileId="camille" propertyId="bien" propertyLabel="Studio" coOwnerIds={[]} currency="EUR" onClose={() => {}} onSaved={() => {}} />,
    );
    const principal = screen.getByLabelText("Montant emprunté");
    fireEvent.change(principal, { target: { value: "150 000" } });
    await enter(principal);
    expect(writes()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText("Taux annuel (%)"));
  });

  it("restant dû : Entrée dans la date passe au montant, sans enregistrer", async () => {
    render(<AdjustmentSheet profileId="camille" loan={dl} currency="EUR" onClose={() => {}} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText("Restant dû"), { target: { value: "150 000" } });
    const date = screen.getByLabelText("Date du relevé de la banque");
    date.focus();
    await enter(date);
    expect(writes()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText("Restant dû"));
  });
});
