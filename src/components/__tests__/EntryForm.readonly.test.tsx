import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { EntryForm } from "../EntryForm";
import { setOffline } from "../../utils/offline";
import type { Account } from "../../types";

vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue({}) }));

const accounts = [{ id: "pea", label: "PEA", envelope_type: "pea" } as unknown as Account];

beforeEach(() => setOffline(false));

describe("EntryForm en lecture seule", () => {
  it("submit actif en ligne", () => {
    render(<EntryForm accounts={accounts} onEntryAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: /enregistrer/i })).not.toBeDisabled();
  });

  it("submit désactivé hors-ligne", () => {
    setOffline(true);
    render(<EntryForm accounts={accounts} onEntryAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: /enregistrer/i })).toBeDisabled();
  });
});
