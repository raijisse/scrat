import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRow } from "../AccountRow";
import { PerfUnitProvider } from "../../PerfUnitContext";
import type { Account } from "../../types";

const account = { id: "a1", label: "PEA", color: "00d4ff", envelope_type: "pea", initial_balance: 0, target: 10000 } as unknown as Account;

function row(mode: "progression" | "perf", extra: object = {}) {
  return render(
    <MemoryRouter>
      <PerfUnitProvider>
        <AccountRow
          account={account}
          currentBalance={5000}
          progressPct={50}
          gainEur={320}
          lifetimeVersed={5000}
          ownerName="Régis"
          currency="EUR"
          mode={mode}
          {...extra}
        />
      </PerfUnitProvider>
    </MemoryRouter>,
  );
}

describe("AccountRow", () => {
  beforeEach(() => { localStorage.clear(); });

  it("shows name, value and the objective % in progression mode", () => {
    row("progression");
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText(/50\s?%/)).toBeInTheDocument();
  });

  it("shows the perf % in perf mode by default", () => {
    row("perf");
    // 320/5000*100 = 6.4%
    expect(screen.getByText(/6[.,]4\s?%/)).toBeInTheDocument();
  });

  it("renders — for perf when lifetimeVersed is 0", () => {
    row("perf", { gainEur: 0, lifetimeVersed: 0 });
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("clicking the perf element toggles to € and does not navigate", () => {
    row("perf");
    const perfEl = screen.getByTitle("Cliquer pour basculer % / €");
    fireEvent.click(perfEl);
    // After toggle to eur, should show a € formatted value, not a % anymore
    expect(screen.queryByText(/6[.,]4\s?%/)).not.toBeInTheDocument();
    // The localStorage should have been updated
    expect(localStorage.getItem("scrat.perf.unit")).toBe("eur");
  });

  it("calls rowRef with the row element when mounted", () => {
    let captured: HTMLElement | null = null;
    render(
      <MemoryRouter>
        <PerfUnitProvider>
          <AccountRow
            account={account}
            currentBalance={5000}
            progressPct={50}
            gainEur={320}
            lifetimeVersed={5000}
            ownerName="Régis"
            currency="EUR"
            mode="progression"
            rowRef={(el) => { captured = el; }}
          />
        </PerfUnitProvider>
      </MemoryRouter>,
    );
    expect(captured).not.toBeNull();
    expect((captured! as HTMLElement).classList.contains("account-row")).toBe(true);
  });
});
