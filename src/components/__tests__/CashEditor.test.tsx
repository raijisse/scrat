import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CashEditor } from "../CashEditor";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../platform", () => ({ isTauri: true }));

const positions = [{ id: "p1", ticker: "BNP.PA", label: "BNP", shares: 4, avgCost: 80, currentPrice: 100 }];
beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); });

function open(action: RegExp) {
  render(<CashEditor accountId="pea" currentCash={500} positions={positions} onDone={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: action }));
}

describe("CashEditor", () => {
  it("versement adds cash and counts as versé (contribution +)", async () => {
    open(/^Versement$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, balance: 1500 })));
  });

  it("retrait lowers cash with a negative contribution", async () => {
    open(/^Retrait$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: -200, balance: 300 })));
  });

  it("dividende cash adds cash with contribution 0 (gain, not versé)", async () => {
    open(/^Dividende$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "161" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 661 })));
    expect(invokeMock).not.toHaveBeenCalledWith("update_position", expect.anything());
  });

  it("dividende réinvesti adds shares with weighted PRU, no entry", async () => {
    open(/^Dividende$/i);
    fireEvent.click(screen.getByLabelText(/réinvesti/i));
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 6, avgCost: 86.67 }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });

  it("corriger sets the cash absolutely with contribution 0", async () => {
    open(/Corriger/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "750" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 750 })));
  });

  it("versement on a non-PER account is never deductible (no checkbox)", async () => {
    open(/^Versement$/i);
    expect(screen.queryByLabelText(/déductible/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, deductible: false })));
  });

  it("versement on a PER shows a déductible checkbox (default on) and sends deductible: true", async () => {
    render(<CashEditor accountId="per" currentCash={500} positions={[]} isPer onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Versement$/i }));
    const cb = screen.getByLabelText(/déductible/i) as HTMLInputElement;
    expect(cb.checked).toBe(true);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, deductible: true })));
  });

  it("versement on a PER can be marked non-deductible", async () => {
    render(<CashEditor accountId="per" currentCash={500} positions={[]} isPer onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Versement$/i }));
    fireEvent.click(screen.getByLabelText(/déductible/i)); // uncheck
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, deductible: false })));
  });

  it("isInterest relabels the action 'Intérêts', hides the cash/réinvesti choice, and credits the balance", async () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} isInterest onDone={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^Dividende$/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Intérêts$/i }));
    expect(screen.queryByLabelText(/réinvesti/i)).toBeNull(); // no reinvest choice for a livret
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "42" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 9242 })));
  });

  it("prefills the Corriger field with initialCorrectBalance", () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} initialCorrectBalance={9200} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Corriger/i }));
    expect((screen.getByLabelText(/montant/i) as HTMLInputElement).value).toBe("9200");
  });

  it("leaves the Corriger field empty without initialCorrectBalance (regression)", () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Corriger/i }));
    expect((screen.getByLabelText(/montant/i) as HTMLInputElement).value).toBe("");
  });
});
