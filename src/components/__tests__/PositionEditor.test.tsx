import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PositionEditor } from "../PositionEditor";
import type { Position } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const pos: Position = { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] };

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); });

describe("PositionEditor", () => {
  it("buy: weighted-average PRU + cash funding lowers the balance", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    // cours pre-filled to 100 (livePrice); cost = 600
    fireEvent.click(screen.getByLabelText(/cash du compte/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    // new shares = 10; new PRU = (4*80 + 6*100)/10 = 92
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 10, avgCost: 92 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ accountId: "pea", contribution: 0, balance: 1400 }));
  });

  it("buy: versement funding creates a contribution entry at unchanged cash", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    fireEvent.click(screen.getByLabelText(/versement/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 600, balance: 2000 })));
  });

  it("sell: reduces shares, keeps PRU, proceeds to cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText(/vers le cash/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 3, avgCost: 80 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2100 })); // 2000 + 1*100
  });

  it("sell all: deletes the position", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "4" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_position", { positionId: "p1" }));
  });

  it("correct: updates shares + PRU, never touches cash", async () => {
    render(<PositionEditor accountId="pea" mode="correct" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/pru/i), { target: { value: "81" } });
    fireEvent.click(screen.getByText(/enregistrer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 5, avgCost: 81 }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });

  it("buy: position-update success but add_entry failure shows recovery message and reloads", async () => {
    const onDone = vi.fn();
    invokeMock.mockImplementation((cmd: string) => cmd === "add_entry" ? Promise.reject(new Error("x")) : Promise.resolve(undefined));
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={onDone} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    fireEvent.click(screen.getByLabelText(/cash du compte/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(screen.getByText(/financement a échoué/i)).toBeTruthy());
    expect(onDone).toHaveBeenCalled();
  });

  it("sell: disables confirm and warns when selling more than held", () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "10" } }); // holds 4
    expect(screen.getByText(/ne détiens que 4 parts/i)).toBeTruthy();
    expect((screen.getByText(/confirmer/i) as HTMLButtonElement).disabled).toBe(true);
  });
});
