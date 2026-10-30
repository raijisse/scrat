import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setExtraProfiles } from "../../utils/cumulStore";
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

import { LivretsPage } from "../LivretsPage";

function renderLivrets() {
  return render(
    <MemoryRouter>
      <LivretsPage />
    </MemoryRouter>
  );
}

describe("LivretsPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders the page header 'Livrets'", () => {
    renderLivrets();
    expect(screen.getByRole("heading", { name: /^Livrets$/i })).toBeTruthy();
  });

  it("no longer renders a MetricToggle (progression + perf shown together)", () => {
    renderLivrets();
    expect(screen.queryByRole("group", { name: /métrique/i })).toBeNull();
  });

  it("lists the Livret A account", () => {
    renderLivrets();
    expect(screen.getByText("Livret A")).toBeTruthy();
  });

  it("does NOT list the PEA investment account", () => {
    renderLivrets();
    expect(screen.queryByText("PEA Croissance")).toBeNull();
  });

  it("shows empty state when no livret accounts exist", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [baseAppData.accounts[1]], // only pea
    };
    renderLivrets();
    expect(screen.getByText(/Aucun livret/i)).toBeTruthy();
  });

  it("shows a '+ Nouveau compte' button that opens the account form", () => {
    renderLivrets();
    const btn = screen.getByRole("button", { name: /Nouveau compte/i });
    fireEvent.click(btn);
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
  });

  it("le formulaire déjà ouvert se ferme quand la vue cumulée démarre (lecture seule)", () => {
    renderLivrets();
    fireEvent.click(screen.getByRole("button", { name: /Nouveau compte/i }));
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
    try {
      act(() => setExtraProfiles(["anna"]));
      expect(screen.queryByRole("dialog", { name: /Nouveau compte/i })).toBeNull();
    } finally {
      act(() => setExtraProfiles([]));
    }
  });
});
