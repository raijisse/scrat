import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EntryForm } from "../EntryForm";
import type { Account } from "../../types";

const per = { id: "per1", label: "PER", envelope_type: "per" } as unknown as Account;
const livret = { id: "la", label: "Livret A", envelope_type: "livret_a" } as unknown as Account;

describe("EntryForm deductible checkbox", () => {
  it("shows a checked deductible checkbox when the selected account is a PER", () => {
    render(<EntryForm accounts={[per]} onEntryAdded={() => {}} />);
    const cb = screen.getByLabelText(/déductible/i) as HTMLInputElement;
    expect(cb).toBeInTheDocument();
    expect(cb.checked).toBe(true);
  });

  it("hides the deductible checkbox for non-PER accounts", () => {
    render(<EntryForm accounts={[livret]} onEntryAdded={() => {}} />);
    expect(screen.queryByLabelText(/déductible/i)).not.toBeInTheDocument();
  });
});
