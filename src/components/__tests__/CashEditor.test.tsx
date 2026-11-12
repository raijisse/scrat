import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CashEditor } from "../CashEditor";
import { ApiError } from "../../api-error";
import { todayLocalIso } from "../../utils/dates";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../platform", () => ({ isTauri: true }));

const positions = [{ id: "p1", ticker: "BNP.PA", label: "BNP", shares: 4, avgCost: 80, currentPrice: 100 }];
beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue([]); });

function open(action: RegExp) {
  render(<CashEditor accountId="pea" currentCash={500} positions={positions} onDone={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: action }));
}

/** Le geste part en UNE requête : l'opération envoyée, et les espèces vues. */
async function sent(): Promise<{ ops: unknown[]; expectedCash: number }> {
  await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
  expect(invokeMock.mock.calls[0][0]).toBe("apply_operation");
  return invokeMock.mock.calls[0][1];
}

const today = todayLocalIso();

describe("CashEditor", () => {
  it("versement : une opération versement, le serveur calcule le solde", async () => {
    open(/^Versement$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect(await sent()).toEqual({ ops: [{ kind: "deposit", account_id: "pea", date: today, amount: 1000, deductible: false }], expectedCash: 500 });
  });

  it("retrait", async () => {
    open(/^Retrait$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([{ kind: "withdrawal", account_id: "pea", date: today, amount: 200 }]);
  });

  it("dividende en espèces : un gain, pas un versement", async () => {
    open(/^Dividende$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "161" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([{ kind: "dividend", account_id: "pea", date: today, amount: 161 }]);
  });

  it("dividende réinvesti : la ligne et son cours, en une requête", async () => {
    open(/^Dividende$/i);
    fireEvent.click(screen.getByLabelText(/réinvesti/i));
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([{ kind: "dividend", account_id: "pea", date: today, amount: 200, reinvest: { position_id: "p1", price: 100 } }]);
  });

  it("corriger : le nouveau solde, tel quel", async () => {
    open(/Corriger/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "750" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([{ kind: "correction", account_id: "pea", date: today, balance: 750 }]);
  });

  it("versement on a non-PER account is never deductible (no checkbox)", async () => {
    open(/^Versement$/i);
    expect(screen.queryByLabelText(/déductible/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([expect.objectContaining({ amount: 1000, deductible: false })]);
  });

  it("versement on a PER shows a déductible checkbox (default on) and sends deductible: true", async () => {
    render(<CashEditor accountId="per" currentCash={500} positions={[]} isPer onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Versement$/i }));
    const cb = screen.getByLabelText(/déductible/i) as HTMLInputElement;
    expect(cb.checked).toBe(true);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([expect.objectContaining({ amount: 1000, deductible: true })]);
  });

  it("versement on a PER can be marked non-deductible", async () => {
    render(<CashEditor accountId="per" currentCash={500} positions={[]} isPer onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Versement$/i }));
    fireEvent.click(screen.getByLabelText(/déductible/i)); // uncheck
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect((await sent()).ops).toEqual([expect.objectContaining({ amount: 1000, deductible: false })]);
  });

  it("isInterest relabels the action 'Intérêts', hides the cash/réinvesti choice, and credits interest", async () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} isInterest onDone={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^Dividende$/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Intérêts$/i }));
    expect(screen.queryByLabelText(/réinvesti/i)).toBeNull(); // no reinvest choice for a livret
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "42" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect(await sent()).toEqual({ ops: [{ kind: "interest", account_id: "la", date: today, amount: 42 }], expectedCash: 9200 });
  });

  it("un refus du serveur est dit", async () => {
    invokeMock.mockRejectedValueOnce(new ApiError(409, "Espèces insuffisantes le 12/11/2026 : ajoute un versement"));
    open(/^Retrait$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "900" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    expect(await screen.findByRole("alert")).toHaveTextContent("Espèces insuffisantes le 12/11/2026");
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
