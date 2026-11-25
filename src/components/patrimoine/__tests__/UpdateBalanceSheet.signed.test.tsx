import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Account } from "../../../types";
import { ToastProvider } from "../../ui";

// « Dont versé » d'un relevé (données FICTIVES) : un retrait se saisit en
// négatif, et le clavier décimal d'iOS n'a pas de touche moins → bouton ±.
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { UpdateBalanceSheet } from "../AccountSheets";

const livret: Account = { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
  invokeMock.mockResolvedValue([{ id: "op-new" }]);
});

describe("Mettre à jour le solde : un retrait au bouton ±", () => {
  it("± passe « Dont versé » en négatif ; le relevé part avec un versement négatif", async () => {
    render(
      <ToastProvider>
        <UpdateBalanceSheet account={livret} cash={1000} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />
      </ToastProvider>,
    );
    expect(screen.queryByText("Retrait en négatif.")).toBeNull();
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "800" } });
    fireEvent.change(screen.getByLabelText(/^Dont versé/), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Montant négatif" }));
    expect(screen.getByLabelText(/^Dont versé/)).toHaveValue("-200");
    await act(async () => {
      fireEvent.submit(document.getElementById("update-form")!);
    });
    expect(invokeMock).toHaveBeenCalledWith("apply_operation", {
      ops: [{ kind: "releve", account_id: "livret", date: "2026-11-12", balance: 800, contribution: -200, deductible: false }],
      expectedCash: 1000,
    });
  });
});
