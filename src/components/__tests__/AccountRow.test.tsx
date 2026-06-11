import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRow } from "../AccountRow";
import type { Account } from "../../types";

const account = { id: "a1", label: "PEA", color: "00d4ff", envelope_type: "pea", initial_balance: 0, target: 10000 } as unknown as Account;

function row(mode: "progression" | "perf", extra: object = {}) {
  return render(
    <MemoryRouter>
      <AccountRow account={account} currentBalance={5000} progressPct={50}
        perfPct={6.4} ownerName="Régis" currency="EUR" mode={mode} {...extra} />
    </MemoryRouter>,
  );
}

describe("AccountRow", () => {
  it("shows name, value and the objective % in progression mode", () => {
    row("progression");
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText(/50\s?%/)).toBeInTheDocument();
  });
  it("shows the perf % in perf mode", () => {
    row("perf");
    expect(screen.getByText(/6[.,]4\s?%/)).toBeInTheDocument();
  });
  it("renders — for perf when perfPct is null", () => {
    row("perf", { perfPct: null });
    expect(screen.getByText("—")).toBeInTheDocument();
  });
  it("calls rowRef with the row element when mounted", () => {
    let captured: HTMLElement | null = null;
    render(
      <MemoryRouter>
        <AccountRow account={account} currentBalance={5000} progressPct={50}
          perfPct={6.4} ownerName="Régis" currency="EUR" mode="progression"
          rowRef={(el) => { captured = el; }} />
      </MemoryRouter>,
    );
    expect(captured).not.toBeNull();
    expect((captured! as HTMLElement).classList.contains("account-row")).toBe(true);
  });
});
