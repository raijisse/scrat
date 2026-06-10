import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { EnvelopeTypingBanner } from "../EnvelopeTypingBanner";
import type { Account } from "../../types";

const acc = (id: string, label: string): Account =>
  ({ id, label, needs_typing: true, color: "00ff9f", target: 1000, initial_balance: 0, target_history: {} } as unknown as Account);

describe("EnvelopeTypingBanner", () => {
  it("renders nothing when no untyped accounts", () => {
    const { container } = render(
      <EnvelopeTypingBanner accounts={[]} onChanged={() => {}} canEdit />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows edit buttons when canEdit=true (desktop)", () => {
    render(
      <EnvelopeTypingBanner
        accounts={[acc("a1", "PEA"), acc("a2", "PER")]}
        onChanged={vi.fn()}
        canEdit
      />,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PEA" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PER" })).toBeInTheDocument();
    expect(screen.queryByText(/app desktop/)).not.toBeInTheDocument();
  });

  it("shows hint and no edit buttons when canEdit=false (web)", () => {
    render(
      <EnvelopeTypingBanner
        accounts={[acc("a1", "PEA"), acc("a2", "PER")]}
        onChanged={vi.fn()}
        canEdit={false}
      />,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "PEA" })).not.toBeInTheDocument();
    expect(screen.getByText(/app desktop/)).toBeInTheDocument();
  });
});
