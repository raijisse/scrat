import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountCard } from "../AccountCard";
import type { Account, AccountProjection } from "../../types";

const account = {
  id: "a1",
  label: "PEA",
  color: "00ff9f",
  target: 10000,
  initial_balance: 0,
  monthly_savings: 0,
} as unknown as Account;

const projection = {
  account_id: "a1",
  current_balance: 3400,
  target: 10000,
  target_date: null,
  progress_pct: 34,
} as unknown as AccountProjection;

describe("AccountCard", () => {
  it("renders the account name, percentage, balance, and target", () => {
    render(
      <MemoryRouter>
        <AccountCard
          account={account}
          projection={projection}
          snapshots={[]}
          portfolio={null}
          currency="EUR"
          onTargetChanged={() => {}}
          portfolioSnapshots={{}}
          positions={[]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText(/34/)).toBeInTheDocument();
    // Balance shows up in formatted form
    expect(screen.getAllByText(/3\s*400/).length).toBeGreaterThan(0);
  });

  it("renders the colored identification dot", () => {
    const { container } = render(
      <MemoryRouter>
        <AccountCard
          account={account}
          projection={projection}
          snapshots={[]}
          portfolio={null}
          currency="EUR"
          onTargetChanged={() => {}}
          portfolioSnapshots={{}}
          positions={[]}
        />
      </MemoryRouter>,
    );
    const dot = container.querySelector(".account-dot");
    expect(dot).toBeInTheDocument();
  });
});
