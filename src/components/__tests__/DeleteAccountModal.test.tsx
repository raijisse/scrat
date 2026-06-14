import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeleteAccountModal } from "../DeleteAccountModal";

beforeEach(() => vi.clearAllMocks());

describe("DeleteAccountModal", () => {
  it("disables delete until the word 'supprimer' is typed", () => {
    const onConfirm = vi.fn();
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={onConfirm} onClose={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^Supprimer$/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/tape/i), { target: { value: "supprimer" } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onConfirm).toHaveBeenCalled();
  });

  it("accepts the word case-insensitively and trimmed", () => {
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/tape/i), { target: { value: "  SUPPRIMER " } });
    expect((screen.getByRole("button", { name: /^Supprimer$/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Annuler closes without confirming", () => {
    const onClose = vi.fn(); const onConfirm = vi.fn();
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={onConfirm} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Annuler/i }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
