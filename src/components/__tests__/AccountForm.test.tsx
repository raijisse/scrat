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

  it("Créer is disabled while the label is empty", () => {
    // S5 : le libellé part prérempli du type ; le vider bloque toujours la création.
    render(<AccountForm section="livrets" onClose={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^Créer$/i }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "" } });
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
    // form reset so the user can add another (S5 : libellé reprérempli du type)
    expect((screen.getByLabelText("Libellé") as HTMLInputElement).value).toBe("Livret A");
  });

  describe("S5 : le type d'abord", () => {
    it("le type précède le libellé, prérempli du type tant qu'on n'y touche pas", () => {
      render(<AccountForm onClose={vi.fn()} />);
      const type = screen.getByLabelText("Type") as HTMLSelectElement;
      const label = screen.getByLabelText("Libellé") as HTMLInputElement;
      expect(type.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(label.value).toBe("Livret A");
      expect(label.placeholder).toBe("");
      fireEvent.change(type, { target: { value: "pea" } });
      expect(label.value).toBe("PEA");
      fireEvent.change(label, { target: { value: "PEA Fortuneo" } });
      fireEvent.change(type, { target: { value: "cto" } });
      expect(label.value).toBe("PEA Fortuneo");
    });

    it.each(["assurance_vie", "per", "pee"])("%s : « Solde actuel » à la création", async (t) => {
      render(<AccountForm section="investissements" onClose={vi.fn()} />);
      fireEvent.change(screen.getByLabelText("Type"), { target: { value: t } });
      fireEvent.change(screen.getByLabelText("Solde actuel"), { target: { value: "12 500,50" } });
      fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ envelopeType: t, initialBalance: 12500.5 })));
    });

    it("PEA, CTO, crypto : des lignes, pas de solde", () => {
      render(<AccountForm onClose={vi.fn()} />);
      for (const t of ["pea", "pea_pme", "cto", "crypto"]) {
        fireEvent.change(screen.getByLabelText("Type"), { target: { value: t } });
        expect(screen.queryByLabelText("Solde actuel")).toBeNull();
      }
    });

    it("Entrée dans le libellé passe au champ suivant, sans créer", () => {
      render(<AccountForm section="livrets" onClose={vi.fn()} />);
      const label = screen.getByLabelText("Libellé");
      label.focus();
      fireEvent.keyDown(label, { key: "Enter" });
      expect(invokeMock).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Solde actuel")).toHaveFocus();
    });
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
