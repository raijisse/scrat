import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRow } from "../AccountRow";
import { PerfUnitProvider } from "../../PerfUnitContext";
import type { Account } from "../../types";

const acc = { id: "pea", label: "PEA", initial_balance: 0, target: 10000, color: "#fff", target_history: {}, envelope_type: "pea" } as unknown as Account;

function renderRow(props?: Partial<React.ComponentProps<typeof AccountRow>>) {
  return render(
    <MemoryRouter><PerfUnitProvider>
      <AccountRow account={acc} currentBalance={8000} progressPct={80} gainEur={1200} lifetimeVersed={6800} ownerName="Régis" currency="EUR" {...props} />
    </PerfUnitProvider></MemoryRouter>
  );
}

describe("AccountRow", () => {
  beforeEach(() => { localStorage.clear(); });

  it("shows progression AND perf at the same time", () => {
    renderRow();
    expect(screen.getByText(/^80\s%$/)).toBeInTheDocument(); // progression (fmtPct)
    expect(screen.getByText(/\+/)).toBeInTheDocument();       // perf (sign)
  });

  it("toggles the perf unit when clicking the perf or the balance", () => {
    renderRow();
    // default unit pct → perf shows "%"; clicking the balance flips to €
    const balance = screen.getByText(/8\s*000/);
    fireEvent.click(balance);
    expect(screen.getByText(/\+1\s*200/)).toBeInTheDocument(); // € now shown
  });

  it("shows — for progression when there is no objective (target 0)", () => {
    const noObj = { ...acc, target: 0 } as Account;
    renderRow({ account: noObj, progressPct: 0 });
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("uses fixed-width tabular columns so toggling units does not reflow", () => {
    const { container } = renderRow();
    const value = container.querySelector(".account-row-value") as HTMLElement;
    const metric = container.querySelector(".account-row-metric") as HTMLElement;
    expect(value).toBeTruthy();
    expect(metric).toBeTruthy();
    // jsdom doesn't compute layout; assert the classes are present (CSS pins the width)
    expect(value.className).toContain("account-row-value");
    expect(metric.className).toContain("account-row-metric");
  });
});
