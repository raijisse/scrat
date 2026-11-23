import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Account, PortfolioLine } from "../../../types";

// « Opération » (données FICTIVES) : libellés et onglets (audit du 23/11/2026).
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { OperationSheet } from "../OperationSheet";

const pea: Account = { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0, target: 0, color: "", target_history: {} };
const line: PortfolioLine = {
  position: { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "MSCI World", shares: 10, avg_cost: 400, shares_history: [{ date: "2026-01-02", shares: 10 }] },
  current_price: 500, change_pct: null, market_value: 5000, unrealized_gain: 1000, unrealized_gain_pct: 25,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
});

const sheet = (lines: PortfolioLine[], initialTab?: "correction" | "versement") =>
  render(<OperationSheet account={pea} cash={500} lastDate="2026-10-03" lines={lines} initialTab={initialTab} currency="EUR" onClose={() => {}} onDone={() => {}} />);

describe("« Opération » : « Liquidités » seulement quand le compte a des lignes (S2)", () => {
  it("PEA sans ligne : « Nouveau solde », « Solde après »", () => {
    sheet([], "correction");
    expect(screen.getByLabelText(/^Nouveau solde/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Versement" }));
    fireEvent.change(screen.getByLabelText("Montant versé"), { target: { value: "10" } });
    expect(screen.getByText("Solde après")).toBeInTheDocument();
  });

  it("PEA avec une ligne : « Liquidités réelles », « Liquidités après »", () => {
    sheet([line], "correction");
    expect(screen.getByLabelText(/^Liquidités réelles/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Versement" }));
    fireEvent.change(screen.getByLabelText("Montant versé"), { target: { value: "10" } });
    expect(screen.getByText("Liquidités après")).toBeInTheDocument();
  });
});
