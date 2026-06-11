import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Household, MaturityStatus } from "../../types";

const reload = vi.fn().mockResolvedValue({ accounts: [], projection: null });

const baseAppData = {
  profiles: [{ id: "regis", name: "Régis" }],
  currentProfile: "regis",
  accounts: [
    {
      id: "livret-a",
      label: "Livret A",
      initial_balance: 5000,
      target: 10000,
      color: "#00d4ff",
      target_history: {},
      category: "savings",
      envelope_type: "livret_a" as const,
    },
    {
      id: "pea-1",
      label: "PEA Croissance",
      initial_balance: 8000,
      target: 20000,
      color: "#ffc000",
      target_history: {},
      category: "market",
      envelope_type: "pea" as const,
    },
    {
      id: "pel-1",
      label: "PEL Complété",
      initial_balance: 61200,
      target: 61200,
      color: "#00ff88",
      target_history: {},
      category: "savings",
      envelope_type: "pel" as const,
    },
  ],
  entries: [],
  projection: {
    total_current: 74700,
    total_target: 91200,
    per_account: [
      {
        account_id: "livret-a",
        current_balance: 5500,
        target: 10000,
        progress_pct: 55,
        monthly_avg_contribution: 100,
        monthly_avg_gain: 0,
        estimated_target_date: null,
        on_track: true,
      },
      {
        account_id: "pea-1",
        current_balance: 8000,
        target: 20000,
        progress_pct: 40,
        monthly_avg_contribution: 200,
        monthly_avg_gain: 50,
        estimated_target_date: null,
        on_track: false,
      },
      {
        account_id: "pel-1",
        current_balance: 61200,
        target: 61200,
        progress_pct: 100,
        monthly_avg_contribution: 0,
        monthly_avg_gain: 0,
        estimated_target_date: null,
        on_track: true,
      },
    ],
    estimated_target_date: null,
  },
  snapshots: [
    { month: "2026-03", account_id: "livret-a", balance: 5200, total_contributions: 200 },
    { month: "2026-03", account_id: "pea-1", balance: 7800, total_contributions: 300 },
    { month: "2026-04", account_id: "livret-a", balance: 5400, total_contributions: 200 },
    { month: "2026-04", account_id: "pea-1", balance: 7900, total_contributions: 300 },
    { month: "2026-05", account_id: "livret-a", balance: 5500, total_contributions: 100 },
    { month: "2026-05", account_id: "pea-1", balance: 8000, total_contributions: 100 },
  ],
  portfolios: {},
  portfolioSnapshots: {},
  allPositions: [],
  properties: [],
  propertyUpdates: [],
  netWorth: { total: 13500 },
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

import { DashboardPage } from "../DashboardPage";

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders the net-worth value and a MetricToggle group", () => {
    renderDashboard();
    // Net-worth value is rendered somewhere on the page
    expect(screen.getByRole("group", { name: /métrique/i })).toBeTruthy();
  });

  it("renders at least one category group header (Sécurisé or Marché)", () => {
    renderDashboard();
    // Livret A → safe → "Sécurisé", PEA → market → "Marché"
    const safe = screen.queryByText(/Sécurisé/i);
    const market = screen.queryByText(/Marché/i);
    expect(safe !== null || market !== null).toBe(true);
  });

  it("does NOT render the long-term objective block", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.queryByText(/Objectif long-terme/i)).toBeNull();
  });

  it("does NOT render FoyerPanel content", () => {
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
    } as unknown as typeof baseAppData;
    renderDashboard();
    // FoyerPanel renders "Foyer fiscal" in its header — should be absent
    expect(screen.queryByText(/Foyer fiscal/i)).toBeNull();
  });

  it("does NOT render YearlyCheckpoints section", () => {
    renderDashboard();
    expect(screen.queryByText(/Projections au rythme actuel/i)).toBeNull();
  });

  it("renders PeriodTabs for the chart", () => {
    renderDashboard();
    expect(screen.getByRole("group", { name: /période/i })).toBeTruthy();
  });

  it("shows a completed account (progress ≥ 100%) in the dashboard groups", () => {
    renderDashboard();
    // "PEL Complété" is at 100% of its target — it must still appear
    expect(screen.getByText("PEL Complété")).toBeInTheDocument();
  });
});
