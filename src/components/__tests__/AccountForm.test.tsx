import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountForm } from "../AccountForm";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ reload }) }));
const navigate = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigate }));

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue({ id: "new-id" }); reload.mockReset(); navigate.mockReset(); });

describe("AccountForm", () => {
  it("investment: no balance field, creates with initialBalance 0 then navigates", async () => {
    render(<AccountForm section="investissements" onClose={vi.fn()} />);
    expect(screen.queryByLabelText("Solde actuel")).toBeNull();
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon PEA" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Mon PEA", initialBalance: 0 })));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/patrimoine/new-id"));
  });

  it("livret: shows a Solde actuel field and sends it", async () => {
    render(<AccountForm section="livrets" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon Livret" } });
    fireEvent.change(screen.getByLabelText("Solde actuel"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Mon Livret", initialBalance: 5000 })));
  });

  it("crypto: creates with envelope 'other' then marks the account asset_class=crypto", async () => {
    render(<AccountForm section="crypto" onClose={vi.fn()} />);
    expect(screen.queryByRole("option", { name: "Livret A" })).toBeNull();
    expect(screen.getByRole("option", { name: "Autre" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon Coinbase" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Mon Coinbase", envelopeType: "other", initialBalance: 0 })));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "new-id", assetClass: "crypto" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/patrimoine/new-id"));
  });

  it("livret type list excludes PEA; investment type list includes PEA", () => {
    const { unmount } = render(<AccountForm section="livrets" onClose={vi.fn()} />);
    expect(screen.queryByRole("option", { name: "PEA" })).toBeNull();
    expect(screen.getByRole("option", { name: "Livret A" })).toBeInTheDocument();
    unmount();
    render(<AccountForm section="investissements" onClose={vi.fn()} />);
    expect(screen.getByRole("option", { name: "PEA" })).toBeInTheDocument();
  });

  it("Créer is disabled until a label is entered", () => {
    render(<AccountForm section="livrets" onClose={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^Créer$/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "X" } });
    expect(btn.disabled).toBe(false);
  });

  it("when onCreated is provided, calls it and does NOT navigate (stays put)", async () => {
    const onCreated = vi.fn();
    render(<AccountForm section="livrets" onClose={vi.fn()} onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon Livret" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "new-id" })));
    expect(navigate).not.toHaveBeenCalled();
    // form reset so the user can add another
    expect((screen.getByLabelText("Libellé") as HTMLInputElement).value).toBe("");
  });

  it("sans section : tous les types, rangés comme la page Patrimoine (dont Crypto)", async () => {
    render(<AccountForm onClose={vi.fn()} />);
    for (const name of ["Livret A", "PEA", "Assurance-vie", "PER", "Crypto"]) {
      expect(screen.getByRole("option", { name })).toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "crypto" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Ledger" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "new-id", assetClass: "crypto" }));
  });
});
