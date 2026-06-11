import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Household, MaturityStatus } from "../../types";

const reload = vi.fn().mockResolvedValue({ accounts: [], projection: null });

const baseAppData = {
  profiles: [{ id: "regis", name: "Régis", color: "#00d4ff" }],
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
  ],
  entries: [],
  projection: {
    total_current: 13500,
    total_target: 30000,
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
    ],
    estimated_target_date: null,
  },
  snapshots: [
    { month: "2026-03", account_id: "livret-a", balance: 5200, total_contributions: 200 },
    { month: "2026-04", account_id: "livret-a", balance: 5400, total_contributions: 200 },
    { month: "2026-05", account_id: "livret-a", balance: 5500, total_contributions: 100 },
    { month: "2026-03", account_id: "pea-1", balance: 7800, total_contributions: 300 },
    { month: "2026-04", account_id: "pea-1", balance: 7900, total_contributions: 300 },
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

import { ComptesPage } from "../ComptesPage";

function renderComptes() {
  return render(
    <MemoryRouter>
      <ComptesPage />
    </MemoryRouter>
  );
}

describe("ComptesPage — grouped rows", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders a MetricToggle group", () => {
    renderComptes();
    expect(screen.getByRole("group", { name: /métrique/i })).toBeTruthy();
  });

  it("renders a Sécurisé category group header (livret_a → safe)", () => {
    renderComptes();
    // exact text "Sécurisé" — as rendered by AccountRowGroup label
    expect(screen.getAllByText("Sécurisé").length).toBeGreaterThanOrEqual(1);
  });

  it("renders a Marché category group header (pea → market)", () => {
    renderComptes();
    // exact text "Marché" — as rendered by AccountRowGroup label (not "Marchés" from TotalCard)
    expect(screen.getAllByText("Marché").length).toBeGreaterThanOrEqual(1);
  });

  it("renders account names as rows (Livret A and PEA Croissance)", () => {
    renderComptes();
    expect(screen.getByText("Livret A")).toBeTruthy();
    expect(screen.getByText("PEA Croissance")).toBeTruthy();
  });

  it("does NOT render the old comptes-grid card layout", () => {
    const { container } = renderComptes();
    expect(container.querySelector(".comptes-grid")).toBeNull();
  });
});
