import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account, Entry } from "../../types";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { MASK } from "../../utils/money";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

// Per-test overridable entries so lastCash("pea") returns the cash we want.
let mockEntries: Entry[] = [];
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ entries: mockEntries, accounts: [], currency: "EUR" }),
}));

import { PositionForm } from "../PositionForm";

const accounts = [
  { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
] as unknown as Account[];

// Generic "Other" account — the only account type the crypto auto-flag is
// allowed to reclassify (cf. PositionForm's account-level guard).
const otherAccounts = [
  { id: "other-1", label: "Autre", envelope_type: "other", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
] as unknown as Account[];

function entriesWithCash(balance: number, accountId = "pea"): Entry[] {
  return [
    { id: "e1", account_id: accountId, date: "2026-06-01", contribution: 0, balance, deductible: false },
  ] as unknown as Entry[];
}

/** Fill the add form (ticker search + shares + PRU), click AJOUTER to reach the
 *  funding step, optionally fill the "Versement préalable" field, then CONFIRMER. */
async function fillAndConfirm({ shares, pru, deposit }: { shares: string; pru: string; deposit?: string }) {
  fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "amundi" } });
  const result = await waitFor(() => screen.getByText("CW8.PA"));
  fireEvent.click(result);
  fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: shares } });
  fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: pru } });
  fireEvent.click(screen.getByText("AJOUTER"));
  if (deposit !== undefined) {
    fireEvent.change(screen.getByLabelText(/versement préalable/i), { target: { value: deposit } });
  }
  fireEvent.click(screen.getByText("Confirmer"));
}

describe("PositionForm new-position add (wallet semantics)", () => {
  beforeEach(() => {
    mockEntries = entriesWithCash(2000);
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "CW8.PA", name: "Amundi MSCI World", exchange: "PAR" }];
      }
      return undefined;
    });
    localStorage.clear();
  });

  it("new position with enough cash: add_position then one buy entry (contribution 0)", async () => {
    // lastCash("pea") = 2000; 6 shares × PRU 100 → cost 600 ≤ 2000
    mockEntries = entriesWithCash(2000);
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndConfirm({ shares: "6", pru: "100" });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("add_position", expect.objectContaining({ shares: 6, avgCost: 100 }))
    );
    expect(invokeMock).toHaveBeenCalledWith(
      "add_entry",
      expect.objectContaining({ contribution: 0, balance: 1400 }) // 2000 − 600
    );
    // exactly one add_entry (the buy), no separate versement
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_entry").length).toBe(1);
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
  });

  it("new position short on cash: versement préalable deposits first", async () => {
    // lastCash("pea") = 100; cost 600 → shortfall 500 (default); deposit 1000
    mockEntries = entriesWithCash(100);
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndConfirm({ shares: "6", pru: "100", deposit: "1000" });
    // versement first: contribution 1000, balance 1100 (100 + 1000)
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "add_entry",
        expect.objectContaining({ contribution: 1000, balance: 1100 })
      )
    );
    // then buy: contribution 0, balance 500 (1100 − 600)
    expect(invokeMock).toHaveBeenCalledWith(
      "add_entry",
      expect.objectContaining({ contribution: 0, balance: 500 })
    );
  });

  it("versement préalable field is absent when cash is sufficient", async () => {
    mockEntries = entriesWithCash(2000);
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "amundi" } });
    const result = await waitFor(() => screen.getByText("CW8.PA"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "6" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));
    expect(screen.queryByLabelText(/versement préalable/i)).not.toBeInTheDocument();
  });

  it("double-submit: clicking CONFIRMER twice calls add_position exactly once", async () => {
    mockEntries = entriesWithCash(2000);
    let resolve!: (value: unknown) => void;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "CW8.PA", name: "Amundi MSCI World", exchange: "PAR" }];
      }
      if (cmd === "add_position") {
        return new Promise((r) => { resolve = r; });
      }
      return undefined;
    });
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "amundi" } });
    const result = await waitFor(() => screen.getByText("CW8.PA"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "6" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));
    const confirmer = screen.getByText("Confirmer");
    fireEvent.click(confirmer);
    fireEvent.click(confirmer);
    expect(invokeMock).toHaveBeenCalledTimes(2); // search_ticker + 1 add_position
    expect(invokeMock).toHaveBeenNthCalledWith(2, "add_position", expect.anything());
    // Resolve the pending add_position promise to clean up
    resolve(undefined);
    await waitFor(() => expect(screen.queryByText("Confirmer")).not.toBeInTheDocument());
  });

  it("add_entry failure shows partial error and still calls onPositionAdded", async () => {
    mockEntries = entriesWithCash(2000);
    const onPositionAdded = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "CW8.PA", name: "Amundi MSCI World", exchange: "PAR" }];
      }
      if (cmd === "add_position") return undefined;
      if (cmd === "add_entry") throw new Error("DB error");
      return undefined;
    });
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndConfirm({ shares: "6", pru: "100" });
    await waitFor(() =>
      expect(screen.getByText(/Position créée, mais l'écriture de financement a échoué/)).toBeInTheDocument()
    );
    expect(onPositionAdded).toHaveBeenCalledTimes(1);
  });

  it("crypto add to an \"other\" account: auto-classifies both the position and the account as crypto", async () => {
    mockEntries = entriesWithCash(2000, "other-1");
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "BTC-EUR", name: "Bitcoin EUR", exchange: "CCC", quote_type: "CRYPTOCURRENCY" }];
      }
      if (cmd === "add_position") return { id: "pos-1" };
      return undefined;
    });
    render(<PositionForm accounts={otherAccounts} portfolios={{}} onPositionAdded={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "bitcoin" } });
    const result = await waitFor(() => screen.getByText("BTC-EUR"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "1" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));
    fireEvent.click(screen.getByText("Confirmer"));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", { positionId: "pos-1", assetClass: "crypto" })
    );
    expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "other-1", assetClass: "crypto" });
  });

  it("crypto add to a \"pea\" account: classifies the position only, the account keeps its type", async () => {
    mockEntries = entriesWithCash(2000);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "BTC-EUR", name: "Bitcoin EUR", exchange: "CCC", quote_type: "CRYPTOCURRENCY" }];
      }
      if (cmd === "add_position") return { id: "pos-1" };
      return undefined;
    });
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "bitcoin" } });
    const result = await waitFor(() => screen.getByText("BTC-EUR"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "1" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));
    fireEvent.click(screen.getByText("Confirmer"));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_position_asset_class", { positionId: "pos-1", assetClass: "crypto" })
    );
    // The PEA keeps its own envelope type — only the position is flagged crypto.
    expect(invokeMock).not.toHaveBeenCalledWith("set_account_asset_class", expect.anything());
  });

  it("crypto auto-classify failure: position add still completes (best-effort)", async () => {
    mockEntries = entriesWithCash(2000);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "BTC-EUR", name: "Bitcoin EUR", exchange: "CCC", quote_type: "CRYPTOCURRENCY" }];
      }
      if (cmd === "add_position") return { id: "pos-1" };
      if (cmd === "set_position_asset_class") throw new Error("boom");
      return undefined;
    });
    const onPositionAdded = vi.fn();
    const { container } = render(
      <PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />
    );
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "bitcoin" } });
    const result = await waitFor(() => screen.getByText("BTC-EUR"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "1" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));
    fireEvent.click(screen.getByText("Confirmer"));
    // The rejected auto-classify setter must not block the buy entry nor the completion callback.
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "add_entry",
        expect.objectContaining({ contribution: 0, balance: 1900 }) // 2000 − (1 × 100)
      )
    );
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
    expect(container.querySelector(".pf-funding-error")).not.toBeInTheDocument();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("non-crypto search result: does not auto-classify position nor account", async () => {
    mockEntries = entriesWithCash(2000);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "search_ticker") {
        return [{ symbol: "CW8.PA", name: "Amundi MSCI World", exchange: "PAR", quote_type: "EQUITY" }];
      }
      if (cmd === "add_position") return { id: "pos-2" };
      return undefined;
    });
    const onPositionAdded = vi.fn();
    render(<PositionForm accounts={accounts} portfolios={{}} onPositionAdded={onPositionAdded} />);
    await fillAndConfirm({ shares: "6", pru: "100" });
    await waitFor(() => expect(onPositionAdded).toHaveBeenCalledTimes(1));
    expect(invokeMock).not.toHaveBeenCalledWith("set_position_asset_class", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("set_account_asset_class", expect.anything());
  });

  it("masks the funding cost/cash-insuffisant amounts in privacy mode", async () => {
    // lastCash("pea") = 100; cost 600 → shortfall 500
    mockEntries = entriesWithCash(100);
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { container } = render(
      <PrivacyProvider>
        <PositionForm accounts={accounts} portfolios={{}} onPositionAdded={vi.fn()} />
      </PrivacyProvider>,
    );
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/), { target: { value: "amundi" } });
    const result = await waitFor(() => screen.getByText("CW8.PA"));
    fireEvent.click(result);
    fireEvent.change(screen.getByPlaceholderText("12.5"), { target: { value: "6" } });
    fireEvent.change(screen.getByPlaceholderText("450.00"), { target: { value: "100" } });
    fireEvent.click(screen.getByText("AJOUTER"));

    expect(container.querySelector(".pf-funding-title")?.textContent).toContain(MASK);
    expect(container.querySelector(".pf-funding-title")?.textContent).not.toMatch(/600/);
    expect(container.querySelector(".pf-funding-warning")?.textContent).toContain(MASK);
    expect(container.querySelector(".pf-funding-warning")?.textContent).not.toMatch(/500/);
  });
});
