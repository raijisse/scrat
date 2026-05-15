import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { CollapsedAccountsBanner } from "../CollapsedAccountsBanner";
import type { Account } from "../../types";

const acc = (id: string, label: string): Account =>
  ({ id, label, color: "00ff9f", target: 1000, initial_balance: 0, monthly_savings: 0, target_history: {} } as Account);

function Harness({ accounts }: { accounts: Account[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <CollapsedAccountsBanner
      accounts={accounts}
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
    />
  );
}

describe("CollapsedAccountsBanner", () => {
  it("renders the count badge and joined names", () => {
    render(<Harness accounts={[acc("a", "PER"), acc("b", "LJ")]} />);
    expect(screen.getByText("2 ✓")).toBeInTheDocument();
    expect(screen.getByText(/PER/)).toBeInTheDocument();
    expect(screen.getByText(/LJ/)).toBeInTheDocument();
  });

  it("clicking toggles the expansion label", () => {
    render(<Harness accounts={[acc("a", "PER")]} />);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent(/déplier/i);
    fireEvent.click(button);
    expect(button).toHaveTextContent(/replier/i);
  });

  it("renders nothing when no accounts are passed", () => {
    const { container } = render(<Harness accounts={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
