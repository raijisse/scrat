import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const invoke = vi.fn().mockResolvedValue({ id: "a1" });
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ reload: vi.fn() }) }));

import { AccountForm } from "../AccountForm";

beforeEach(() => invoke.mockClear());

describe("AccountForm — Total versé (investissement)", () => {
  it("envoie totalDeposits à add_account", async () => {
    render(<MemoryRouter><AccountForm section="investissements" onClose={vi.fn()} onCreated={vi.fn()} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(/Libellé/i), { target: { value: "PER" } });
    fireEvent.change(screen.getByLabelText(/Total versé/i), { target: { value: "3405" } });
    fireEvent.click(screen.getByRole("button", { name: /créer/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("add_account", expect.objectContaining({ totalDeposits: 3405 })));
  });
});
