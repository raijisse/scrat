import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EnvelopeEditModal } from "../EnvelopeEditModal";
import type { Account } from "../../types";

const account = {
  id: "a1", label: "Compte mystère", envelope_type: "other", needs_typing: true,
} as unknown as Account;

describe("EnvelopeEditModal", () => {
  it("shows the 11 envelope options", () => {
    render(<EnvelopeEditModal account={account} onClose={() => {}} onSaved={() => {}} />);
    const select = screen.getByLabelText(/Type d'enveloppe/);
    expect(select.querySelectorAll("option")).toHaveLength(11);
  });

  it("shows the opening date field only for dated envelopes", () => {
    render(<EnvelopeEditModal account={account} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByLabelText(/Date d'ouverture/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Type d'enveloppe/), { target: { value: "pea" } });
    expect(screen.getByLabelText(/Date d'ouverture/)).toBeInTheDocument();
  });
});
