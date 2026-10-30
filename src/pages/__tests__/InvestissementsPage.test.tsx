import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setExtraProfiles } from "../../utils/cumulStore";
import type { DividendReceived, Household, MaturityStatus } from "../../types";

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
  history: [],
  periodPerf: null,
  dividendsReceived: [] as DividendReceived[],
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

import { InvestissementsPage } from "../InvestissementsPage";

function renderInvestissements() {
  return render(
    <MemoryRouter>
      <InvestissementsPage />
    </MemoryRouter>
  );
}

describe("InvestissementsPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders the page header 'Actions & Fonds'", () => {
    renderInvestissements();
    expect(screen.getByRole("heading", { name: /Actions & Fonds/i })).toBeTruthy();
  });

  it("no longer renders a MetricToggle (progression + perf shown together)", () => {
    renderInvestissements();
    expect(screen.queryByRole("group", { name: /métrique/i })).toBeNull();
  });

  it("lists the PEA investment account", () => {
    renderInvestissements();
    expect(screen.getByText("PEA Croissance")).toBeTruthy();
  });

  it("does NOT list the Livret A account", () => {
    renderInvestissements();
    expect(screen.queryByText("Livret A")).toBeNull();
  });

  it("shows empty state when no investissement accounts exist", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [baseAppData.accounts[0]], // only livret_a
    };
    renderInvestissements();
    expect(screen.getByText(/Aucun compte dans Actions & Fonds/i)).toBeTruthy();
  });

  it("shows estimated dividends over the trailing 12 months", () => {
    const recent = new Date();
    recent.setMonth(recent.getMonth() - 2);
    mockAppData = {
      ...baseAppData,
      dividendsReceived: [
        { account_id: "pea-1", ticker: "BNP.PA", date: recent.toISOString().slice(0, 10), amount: 161 },
      ],
    };
    renderInvestissements();
    expect(screen.getByText(/Dividendes reçus \(est\., 12 mois\)/i)).toBeTruthy();
  });

  it("hides the dividends line when there are none", () => {
    renderInvestissements();
    expect(screen.queryByText(/Dividendes reçus/i)).toBeNull();
  });

  it("shows a '+ Nouveau compte' button that opens the account form", () => {
    renderInvestissements();
    const btn = screen.getByRole("button", { name: /Nouveau compte/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
  });

  it("le formulaire déjà ouvert se ferme quand la vue cumulée démarre (lecture seule)", () => {
    renderInvestissements();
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
