import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PositionEditor } from "../PositionEditor";
import type { Position } from "../../types";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { MASK } from "../../utils/money";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const pos: Position = { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] };

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); localStorage.clear(); });

describe("PositionEditor", () => {
  it("buy with enough cash spends cash, no versement", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } }); // cost 600 ≤ 2000
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 10, avgCost: 92 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 1400 })); // 2000 − 600
    // exactly one add_entry (the buy), no separate versement
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_entry").length).toBe(1);
  });

  it("buy short on cash shows a versement préalable field and deposits first, residual to cash", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={100} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } }); // cost 600 > cash 100
    const dep = screen.getByLabelText(/versement préalable/i);
    expect((dep as HTMLInputElement).value).toBe("500"); // default = shortfall 600 − 100
    fireEvent.change(dep, { target: { value: "1000" } }); // deposit a round amount
    fireEvent.click(screen.getByText(/confirmer/i));
    // versement first: contribution 1000, balance 1100 (100 + 1000)
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, balance: 1100 })));
    // then buy: contribution 0, balance 500 (1100 − 600) → residual 500
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 500 }));
  });

  it("sell credits the cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "1" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 3, avgCost: 80 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2100 })); // 2000 + 100
  });

  it("sell all deletes the position and still credits cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "4" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_position", { positionId: "p1" }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2400 }));
  });

  it("correct updates shares + PRU, never an add_entry", async () => {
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
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(screen.getByText(/écriture du cash a échoué/i)).toBeTruthy());
    expect(onDone).toHaveBeenCalled();
  });

  it("sell: disables confirm and warns when selling more than held", () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "10" } }); // holds 4
    expect(screen.getByText(/ne détiens que 4 parts/i)).toBeTruthy();
    expect((screen.getByText(/confirmer/i) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows real Coût/cash-insuffisant amounts when privacy is off, masks them when privacy is on", () => {
    const renderShort = () => render(
      <PrivacyProvider>
        <PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={100} onDone={vi.fn()} onClose={vi.fn()} />
      </PrivacyProvider>,
    );

    localStorage.setItem(PRIVACY_KEY, "visible");
    const visible = renderShort();
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } }); // cost 600 > cash 100
    expect(visible.container.querySelector(".pe-amount")?.textContent).toMatch(/600/);
    expect(visible.container.querySelector(".pe-hint")?.textContent).toMatch(/100/);
    visible.unmount();

    localStorage.setItem(PRIVACY_KEY, "hidden");
    const hidden = renderShort();
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    expect(hidden.container.querySelector(".pe-amount")?.textContent).toContain(MASK);
    expect(hidden.container.querySelector(".pe-amount")?.textContent).not.toMatch(/600/);
    expect(hidden.container.querySelector(".pe-hint")?.textContent).toContain(MASK);
    expect(hidden.container.querySelector(".pe-hint")?.textContent).not.toMatch(/500/);
  });
});
