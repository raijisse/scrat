import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountEditModal } from "../AccountEditModal";
import type { Account } from "../../types";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const livret = { id: "l1", label: "Livret A", initial_balance: 5000, target: 10000, color: "#fff", target_history: {}, envelope_type: "livret_a" } as unknown as Account;
const pea = { id: "p1", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea", opening_date: "2021-03-01" } as unknown as Account;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("AccountEditModal", () => {
  it("prefills and updates a livret (label + balance) via update_account", async () => {
    const onSaved = vi.fn();
    render(<AccountEditModal account={livret} onClose={vi.fn()} onSaved={onSaved} />);
    const labelInput = screen.getByLabelText("Libellé") as HTMLInputElement;
    expect(labelInput.value).toBe("Livret A");
    expect((screen.getByLabelText("Solde à l'ouverture") as HTMLInputElement).value).toBe("5000");
    fireEvent.change(labelInput, { target: { value: "Livret A — Eva" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.objectContaining({ accountId: "l1", label: "Livret A — Eva", initialBalance: 5000 })));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("mode confidentialité : solde et total versé pré-remplis masqués tant qu'on ne les retape pas", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      const { unmount } = render(<PrivacyProvider><AccountEditModal account={livret} onClose={vi.fn()} onSaved={vi.fn()} /></PrivacyProvider>);
      const balance = screen.getByLabelText("Solde à l'ouverture");
      expect(balance).toHaveClass("amount-input--masked");
      fireEvent.change(balance, { target: { value: "5100" } });
      expect(balance).not.toHaveClass("amount-input--masked");
      unmount();
      render(<PrivacyProvider><AccountEditModal account={{ ...pea, total_deposits: 12000 } as Account} onClose={vi.fn()} onSaved={vi.fn()} /></PrivacyProvider>);
      expect(screen.getByLabelText("Total versé (optionnel)")).toHaveClass("amount-input--masked");
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("le champ dit ce qu'il écrit (initial_balance) ; « Corriger le solde actuel » ouvre la correction", () => {
    // Régression : libellé « Solde actuel », mais c'est initial_balance qui
    // s'écrit — le dernier relevé l'emporte, la saisie semblait ignorée.
    const onCorrect = vi.fn();
    const onClose = vi.fn();
    render(<AccountEditModal account={livret} onClose={onClose} onSaved={vi.fn()} onCorrectBalance={onCorrect} />);
    expect(screen.getByText(/le solde actuel vient du dernier relevé/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Corriger le solde actuel" }));
    expect(onCorrect).toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("hides the balance field for an investment account and keeps its initial_balance unchanged", async () => {
    render(<AccountEditModal account={pea} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByLabelText("Solde à l'ouverture")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.objectContaining({ accountId: "p1", initialBalance: 0 })));
  });
});
