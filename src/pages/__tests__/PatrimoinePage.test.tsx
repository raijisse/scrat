import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Household, MaturityStatus } from "../../types";

const reload = vi.fn().mockResolvedValue({ accounts: [], projection: null });

const baseAppData = {
  profiles: [{ id: "regis", name: "Régis" }],
  currentProfile: "regis",
  accounts: [],
  entries: [],
  projection: {
    total_current: 74700,
    total_target: 91200,
    per_account: [],
    estimated_target_date: null,
  },
  snapshots: [],
  portfolios: {},
  portfolioSnapshots: {},
  allPositions: [],
  properties: [],
  propertyUpdates: [],
  netWorth: { total: 74700, total_savings: 70000, total_equity: 4700, properties: [] },
  ultimateTarget: null,
  envelopeSummaries: [],
  households: [] as Household[],
  taxSavings: [],
  ceilingStatus: [],
  maturities: [] as MaturityStatus[],
  currency: "EUR",
  loading: false,
  showNewYear: false,
  setShowNewYear: vi.fn(),
  lastChangedAccountId: null,
  clearLastChanged: vi.fn(),
  switchProfile: vi.fn().mockResolvedValue(undefined),
  reload,
  deleteEntry: vi.fn().mockResolvedValue(undefined),
};

let mockAppData = { ...baseAppData };

vi.mock("../../AppDataContext", () => ({
  useAppData: () => mockAppData,
}));

import { PatrimoinePage } from "../PatrimoinePage";

function renderPatrimoine() {
  return render(
    <MemoryRouter>
      <PatrimoinePage />
    </MemoryRouter>
  );
}

describe("PatrimoinePage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders the long-term objective section", () => {
    renderPatrimoine();
    // Use getAllByText since the text may appear in the section header and inside UltimateTargetCard
    expect(screen.getAllByText(/Objectif long terme/i).length).toBeGreaterThan(0);
  });

  it("renders a FoyerPanel / économie d'impôt section when a household exists with a taxSaving", () => {
    mockAppData = {
      ...baseAppData,
      households: [
        {
          id: "f1",
          label: "Foyer Rauzy",
          parts: 2,
          mutualize_ceilings: false,
          declarants: [{ profile_id: "regis", taxable_income: 50000 }],
        },
      ],
      taxSavings: [
        {
          household_id: "f1",
          total_deductible: 3000,
          total_saving: 900,
          per_declarant: [{ profile_id: "regis", deductible: 3000, saving: 900, ceiling: 10000 }],
          marginal_rate: 30,
          complete: true,
        },
      ],
      ceilingStatus: [],
    } as unknown as typeof baseAppData;
    renderPatrimoine();
    // The section header should contain "Foyer fiscal" or "économie d'impôt"
    expect(
      screen.queryByText(/Foyer fiscal/i) !== null ||
        screen.queryByText(/économie d'impôt/i) !== null,
    ).toBe(true);
  });

  it("renders the YearlyCheckpoints / jalons section when ultimateTarget + projection are provided", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
      projection: {
        total_current: 74700,
        total_target: 91200,
        // per_account with non-zero monthly_avg_contribution + monthly_avg_gain
        // so that computeUltimateMonthlyGrowth returns > 0
        per_account: [
          {
            account_id: "livret-a",
            current_balance: 74700,
            target: 91200,
            progress_pct: 82,
            monthly_avg_contribution: 500,
            monthly_avg_gain: 300,
            estimated_target_date: null,
            on_track: true,
          },
        ],
        estimated_target_date: null,
      },
      netWorth: { total: 74700, total_savings: 70000, total_equity: 4700, properties: [] },
    } as unknown as typeof baseAppData;
    renderPatrimoine();
    // YearlyCheckpoints renders "Projections au rythme actuel" header
    expect(screen.queryByText(/Projections au rythme actuel/i)).not.toBeNull();
  });
});
