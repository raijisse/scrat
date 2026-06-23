import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account } from "../../types";

const invoke = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AccountEditModal } from "../AccountEditModal";

const per = { id: "per", label: "PER", envelope_type: "per", initial_balance: 3750, target: 6000, color: "#fff", target_history: {}, total_deposits: 3905 } as unknown as Account;

beforeEach(() => invoke.mockClear());

describe("AccountEditModal — Total versé", () => {
  it("pré-remplit et renvoie totalDeposits", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    const field = screen.getByLabelText(/Total versé/i) as HTMLInputElement;
    expect(field.value).toBe("3905");
    fireEvent.change(field, { target: { value: "3405" } });
    fireEvent.click(screen.getByRole("button", { name: /enregistrer/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("update_account", expect.objectContaining({ totalDeposits: 3405 })));
  });
});
