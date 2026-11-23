import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

describe("« Opération » : les onglets au téléphone (S6)", () => {
  it("un onglet choisi met le focus sur son montant, plus sur l'onglet", () => {
    sheet([line]);
    fireEvent.click(screen.getByRole("tab", { name: "Vente" }));
    expect(document.activeElement).toBe(screen.getByLabelText(/^Parts vendues/));
    fireEvent.click(screen.getByRole("tab", { name: "Dividende" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Montant du dividende"));
    fireEvent.click(screen.getByRole("tab", { name: "Correction" }));
    expect(document.activeElement).toBe(screen.getByLabelText(/^Liquidités réelles/));
  });

  it("au clavier, les flèches restent dans les onglets", () => {
    sheet([line]);
    const first = screen.getByRole("tab", { name: "Versement" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Retrait" }));
  });

  it("six onglets se rangent en grille (3 × 2 sous 600 px) ; quatre restent sur une ligne", () => {
    sheet([line]);
    expect(screen.getByRole("tablist")).toHaveClass("pat-op-tabs--grid");
    expect(screen.getAllByRole("tab")).toHaveLength(6);
    cleanup();
    sheet([]);
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.getByRole("tablist")).not.toHaveClass("pat-op-tabs--grid");
  });
});
