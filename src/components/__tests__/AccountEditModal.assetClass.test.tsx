import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountEditModal } from "../AccountEditModal";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const per = { id: "per1", label: "PER", initial_balance: 4000, target: 6000, color: "#fff", target_history: {}, envelope_type: "per" } as unknown as Account;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("AccountEditModal — classe d'actif", () => {
  it("pose l'override quand on choisit une classe", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif (part cash)"), { target: { value: "funds_euro" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "per1", assetClass: "funds_euro" }),
    );
  });

  it("n'appelle pas le setter quand la classe n'a pas changé", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.anything()));
    expect(invokeMock).not.toHaveBeenCalledWith("set_account_asset_class", expect.anything());
  });

  it("efface l'override en repassant sur Automatique", async () => {
    const crypto = { ...per, id: "cb1", label: "Coinbase", envelope_type: "other", asset_class: "crypto" } as unknown as Account;
    render(<AccountEditModal account={crypto} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Classe d'actif (part cash)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "cb1", assetClass: null }),
    );
  });
});
