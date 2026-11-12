import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Account, OperationRecord, PortfolioLine } from "../../../types";
import { ToastProvider } from "../../ui";

// Feuilles d'un compte (données FICTIVES) : ce qu'« Enregistrer » a écrit se
// confirme dans un toast, et « Annuler » le défait en une requête.
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { PositionSheet, UpdateBalanceSheet } from "../AccountSheets";
import { OperationSheet } from "../OperationSheet";

const livret: Account = { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} };
const pea: Account = { ...livret, id: "pea", label: "PEA", envelope_type: "pea" };
const onDone = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) =>
    cmd === "apply_operation" ? [{ id: "op-new" }] : cmd === "update_operation" ? { id: "op-old" } : true,
  );
  onDone.mockReset().mockResolvedValue(undefined);
});

const withToasts = (ui: React.ReactNode) => render(<ToastProvider>{ui}</ToastProvider>);

async function cancel() {
  const toast = screen.getByRole("status");
  invokeMock.mockClear();
  onDone.mockClear();
  await act(async () => {
    fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
  });
  expect(toast).toHaveTextContent("Annulé");
  expect(onDone).toHaveBeenCalled();
}

describe("toasts des feuilles de compte", () => {
  it("« Mettre à jour le solde » : « Relevé du … enregistré », Annuler supprime l'opération", async () => {
    withToasts(<UpdateBalanceSheet account={livret} cash={1000} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={onDone} profileId="sam" />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "1 300" } });
    await act(async () => {
      fireEvent.submit(document.getElementById("update-form")!);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Relevé du 12 nov. 2026 enregistré");
    await cancel();
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { profileId: "sam", operationId: "op-new" }]]);
  });

  it("modifier un relevé : « Relevé du … modifié », Annuler rejoue la version d'avant", async () => {
    const record: OperationRecord = {
      id: "op-old", kind: "releve", date: "2026-11-02", account_id: "livret",
      request: { kind: "releve", account_id: "livret", date: "2026-11-02", balance: 1200, contribution: 200, deductible: false },
      effects: [], created_at: "", modified_at: "",
    };
    withToasts(
      <UpdateBalanceSheet account={livret} cash={1200} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={onDone} editing={{ record, cashDelta: 200 }} />,
    );
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "1 250" } });
    await act(async () => {
      fireEvent.submit(document.getElementById("update-form")!);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Relevé du 2 nov. 2026 modifié");
    await cancel();
    expect(invokeMock.mock.calls).toEqual([["update_operation", { operationId: "op-old", op: record.request }]]);
  });

  it("« Opération » (versement) : confirmée, et Annuler la supprime", async () => {
    withToasts(<OperationSheet account={livret} cash={1000} lastDate="2026-10-03" lines={[]} currency="EUR" onClose={() => {}} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Montant versé"), { target: { value: "150" } });
    await act(async () => {
      fireEvent.submit(document.getElementById("op-form")!);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Versement du 12 nov. 2026 enregistré");
    await cancel();
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { operationId: "op-new" }]]);
  });

  it("« Corriger » une ligne : confirmée, et Annuler la supprime", async () => {
    const line: PortfolioLine = {
      position: { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
      current_price: 500, change_pct: null, market_value: 5000, unrealized_gain: 1000, unrealized_gain_pct: 25,
    };
    withToasts(<PositionSheet line={line} currency="EUR" canWrite writeBlock={null} onClose={() => {}} onAction={() => {}} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Corriger" }));
    fireEvent.change(screen.getByLabelText("Parts"), { target: { value: "11" } });
    await act(async () => {
      fireEvent.submit(document.getElementById("position-form")!);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Ligne CW8.PA corrigée");
    await cancel();
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { operationId: "op-new" }]]);
    void pea;
  });
});
