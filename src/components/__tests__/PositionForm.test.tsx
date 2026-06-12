import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    entries: [
      { id: "e1", account_id: "pea", date: "2026-06-01", contribution: 0, balance: 2000, deductible: false },
    ],
  }),
}));

import { PositionForm } from "../PositionForm";

const accounts = [
  { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
] as unknown as Account[];

const today = new Date().toISOString().slice(0, 10);

async function fillAndSubmitAddForm() {
  fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "amundi" } });
  const result = await waitFor(() => screen.getByText("CW8.PA"));
  fireEvent.click(result);
  fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "10" } });
  fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "50" } });
  fireEvent.click(screen.getByText("AJOUTER"));
}

describe("PositionForm funding nudge", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "CW8.PA", name: "Amundi MSCI World", exchange: "PAR" }];
      }
      return undefined;
    });
  });

  it("shows the funding question on submit without calling add_position yet", async () => {
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={() => {}} />);
    await fillAndSubmitAddForm();
    expect(screen.getByText(/Financé comment/)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("add_position", expect.anything());
  });

  it("versement: confirms add_position then add_entry with contribution=cost and unchanged balance", async () => {
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndSubmitAddForm();
    // "Nouveau versement" is the default option
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("add_position", {
      accountId: "pea",
      ticker: "CW8.PA",
      label: "Amundi MSCI World",
      shares: 10,
      avgCost: 50,
    });
    expect(invokeMock).toHaveBeenCalledWith("add_entry", {
      accountId: "pea",
      date: today,
      contribution: 500,
      balance: 2000,
      deductible: false,
    });
  });

  it("cash: confirms add_position then add_entry with contribution=0 and balance minus cost", async () => {
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndSubmitAddForm();
    fireEvent.click(screen.getByLabelText(/Cash déjà sur le compte/));
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", {
      accountId: "pea",
      date: today,
      contribution: 0,
      balance: 1500,
      deductible: false,
    });
  });

  it("rien: confirms add_position without creating any entry", async () => {
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndSubmitAddForm();
    fireEvent.click(screen.getByLabelText(/Dividendes réinvestis/));
    fireEvent.click(screen.getByText("CONFIRMER"));
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("add_position", expect.objectContaining({ ticker: "CW8.PA" }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });
});
