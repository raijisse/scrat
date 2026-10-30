import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PerfUnitProvider } from "../../PerfUnitContext";

const data = {
  profiles: [{ id: "regis", name: "Régis" }, { id: "anna", name: "Anna" }],
  currentProfile: "regis",
  isCumul: true,
  accounts: [
    {
      id: "regis:pea", label: "PEA", initial_balance: 0, target: 0, color: "#000", target_history: {},
      category: "market", envelope_type: "pea" as const, needs_typing: true,
    },
  ],
  entries: [],
  projection: {
    total_current: 1000, total_target: 91200,
    per_account: [{
      account_id: "regis:pea", current_balance: 1000, target: 0, progress_pct: 0,
      monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true,
    }],
    estimated_target_date: null,
  },
  snapshots: [],
  portfolioSnapshots: {},
  allPositions: [],
  properties: [],
  propertyUpdates: [],
  netWorth: { total: 1000, total_savings: 1000, total_equity: 0, properties: [] },
  ultimateTarget: { amount: 500000, target_date: null },
  history: [],
  periodPerf: null,
  allocation: null,
  currency: "EUR",
  reload: vi.fn(),
};

vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../components/MonthlyReviewNudge", () => ({ MonthlyReviewNudge: () => <p>NUDGE</p> }));
vi.mock("../../components/EnvelopeTypingBanner", () => ({ EnvelopeTypingBanner: () => <p>TYPAGE</p> }));
vi.mock("../../components/UltimateTargetCard", () => ({ UltimateTargetCard: () => <p>CARTE-LT</p> }));

import { DashboardPage } from "../DashboardPage";

describe("DashboardPage en cumul", () => {
  it("masque les blocs propres à une personne", () => {
    render(
      <MemoryRouter>
        <PerfUnitProvider>
          <DashboardPage />
        </PerfUnitProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText("Patrimoine net")).toBeInTheDocument();
    expect(screen.queryByText("CARTE-LT")).toBeNull();
    expect(screen.queryByText(/Objectif long.terme/i)).toBeNull();
    expect(screen.queryByText("TYPAGE")).toBeNull();
    expect(screen.queryByText("NUDGE")).toBeNull();
  });

  it("garde l'objectif annuel : somme des objectifs des profils cumulés", () => {
    render(
      <MemoryRouter>
        <PerfUnitProvider>
          <DashboardPage />
        </PerfUnitProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText("Vers l'objectif annuel")).toBeInTheDocument();
  });
});
