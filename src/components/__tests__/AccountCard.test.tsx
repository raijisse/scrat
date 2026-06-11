import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountCard } from "../AccountCard";
import type { Account, AccountProjection, EnvelopeSummary } from "../../types";

const account = {
  id: "a1",
  label: "Mon compte",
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

const livretSummary = {
  account_id: "a1",
  envelope_type: "livret_a",
  label: "Livret A",
  plafond: 22950,
  basis: "balance",
  basis_amount: 20655,
  remaining: 2295,
  pct: 90,
  near_limit: true,
} as unknown as EnvelopeSummary;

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
    expect(screen.getByText("Mon compte")).toBeInTheDocument();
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

  it("renders the envelope badge and plafond gauge", () => {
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
          envelopeSummary={livretSummary}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Livret A")).toBeInTheDocument();
    expect(screen.getByText(/Plafond légal/)).toBeInTheDocument();
    expect(screen.getByText(/Reste/)).toBeInTheDocument();
  });

  it("shows the amber pill when near the plafond", () => {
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
          envelopeSummary={livretSummary}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Plafond à 90%/)).toBeInTheDocument();
  });

  it("renders badge only for envelopes without plafond", () => {
    const perSummary = {
      account_id: "a1",
      envelope_type: "per",
      label: "PER",
      plafond: null,
      basis: null,
      basis_amount: 0,
      remaining: 0,
      pct: 0,
      near_limit: false,
    } as unknown as EnvelopeSummary;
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
          envelopeSummary={perSummary}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("PER")).toBeInTheDocument();
    expect(screen.queryByText(/Plafond légal/)).not.toBeInTheDocument();
  });

  it("renders no envelope UI when type is other", () => {
    const otherSummary = {
      account_id: "a1",
      envelope_type: "other",
      label: "Autre",
      plafond: null,
      basis: null,
      basis_amount: 0,
      remaining: 0,
      pct: 0,
      near_limit: false,
    } as unknown as EnvelopeSummary;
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
          envelopeSummary={otherSummary}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByText("Autre")).not.toBeInTheDocument();
  });

  it("shows the deductible tax-saving line on a PER card", () => {
    const perAccount = { ...account, envelope_type: "per" } as unknown as Account;
    render(
      <MemoryRouter>
        <AccountCard
          account={perAccount}
          projection={projection}
          snapshots={[]}
          portfolio={null}
          currency="EUR"
          onTargetChanged={() => {}}
          portfolioSnapshots={{}}
          positions={[]}
          perSaving={{ deductible: 1800, saving: 540 }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/déductible/i)).toBeInTheDocument();
    expect(screen.getByText(/540/)).toBeInTheDocument();
  });
});
