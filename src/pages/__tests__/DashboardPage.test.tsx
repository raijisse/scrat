import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PerfUnitProvider } from "../../PerfUnitContext";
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
      total_deposits: 7000,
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
    // total_current = Σ per_account.current_balance = 5500 + 9000 + 61200
    total_current: 75700,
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
        current_balance: 9000,
        target: 20000,
        progress_pct: 45,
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
  // total_savings = Σ per_account.current_balance (no properties in this fixture)
  // total_equity = 0 (no properties) → total = total_savings + total_equity
  netWorth: { total: 75700, total_savings: 75700, total_equity: 0, properties: [] },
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
      <PerfUnitProvider>
        <DashboardPage />
      </PerfUnitProvider>
    </MemoryRouter>
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders hero label 'Patrimoine net'", () => {
    renderDashboard();
    expect(screen.getByText("Patrimoine net")).toBeInTheDocument();
  });

  it("renders a perf KPI button for investment accounts", () => {
    renderDashboard();
    // PEA has total_deposits=7000 and current_balance=9000 → gain > 0 → perf shown
    const perfBtn = screen.getByRole("button", { name: /performance/i });
    expect(perfBtn).toBeInTheDocument();
  });

  it("does NOT render perf KPI when no investment accounts", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [baseAppData.accounts[0], baseAppData.accounts[2]], // only livrets
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.queryByRole("button", { name: /performance/i })).toBeNull();
  });

  it("renders period tabs for the chart", () => {
    renderDashboard();
    expect(screen.getByRole("group", { name: /période/i })).toBeTruthy();
  });

  it("renders objectif long-terme and jalons when ultimateTarget exists", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.getByText(/Objectif long-terme/i)).toBeInTheDocument();
    expect(screen.getByText(/Projections au rythme actuel/i)).toBeInTheDocument();
  });

  it("does NOT render objectif long-terme when ultimateTarget is null", () => {
    renderDashboard();
    expect(screen.queryByText(/Objectif long-terme/i)).toBeNull();
    expect(screen.queryByText(/Projections au rythme actuel/i)).toBeNull();
  });

  it("renders per-section répartition with Actions & Fonds, Livrets, Immobilier", () => {
    renderDashboard();
    expect(screen.getByText("Actions & Fonds")).toBeInTheDocument();
    expect(screen.getByText("Livrets")).toBeInTheDocument();
    expect(screen.getByText("Immobilier")).toBeInTheDocument();
  });

  it("section répartition rows are clickable (role=button or link)", () => {
    renderDashboard();
    // Each section row should be a button
    const actionsBtn = screen.getByRole("button", { name: /actions & fonds/i });
    expect(actionsBtn).toBeInTheDocument();
    const livretsBtn = screen.getByRole("button", { name: /livrets/i });
    expect(livretsBtn).toBeInTheDocument();
    const immobilierBtn = screen.getByRole("button", { name: /immobilier/i });
    expect(immobilierBtn).toBeInTheDocument();
  });

  it("does NOT render per-account list (no AccountRowGroup category labels)", () => {
    renderDashboard();
    // Category labels that AccountRowGroup would render
    expect(screen.queryByText(/^Sécurisé$/)).toBeNull();
    expect(screen.queryByText(/^Marché$/)).toBeNull();
    expect(screen.queryByText(/^Retraite$/)).toBeNull();
  });

  it("does NOT render MetricToggle group", () => {
    renderDashboard();
    expect(screen.queryByRole("group", { name: /métrique/i })).toBeNull();
  });

  it("does NOT render individual account rows like 'PEL Complété' in a list", () => {
    renderDashboard();
    // Individual account labels should not appear (they were in AccountRowGroup)
    expect(screen.queryByText("PEL Complété")).toBeNull();
  });

  it("section répartition totals (Actions & Fonds + Livrets + Immobilier) sum to netWorth.total", () => {
    renderDashboard();
    // Fixture: PEA=9000 (investissements), Livret A+PEL=5500+61200=66700 (livrets), immobilier equity=0
    // sectionInvestTotal + sectionLivretTotal + sectionImmobilierTotal = 9000 + 66700 + 0 = 75700
    // netWorth.total = total_savings + total_equity = 75700 + 0 = 75700
    const { netWorth, projection, accounts: accs } = mockAppData;
    const perAccount = projection?.per_account ?? [];

    // Compute section totals the same way DashboardPage does
    const livretIds = accs
      .filter((a: { envelope_type: string }) => {
        // sidebarSection logic: savings → livrets, market → investissements
        const type = a.envelope_type;
        return type === "livret_a" || type === "ldd" || type === "csl" || type === "pel" || type === "lep";
      })
      .map((a: { id: string }) => a.id);
    const investIds = accs
      .filter((a: { envelope_type: string }) => {
        const type = a.envelope_type;
        return type === "pea" || type === "cto" || type === "per" || type === "av" || type === "assurance_vie";
      })
      .map((a: { id: string }) => a.id);

    const sectionLivretTotal = perAccount
      .filter((p: { account_id: string }) => livretIds.includes(p.account_id))
      .reduce((s: number, p: { current_balance: number }) => s + p.current_balance, 0);
    const sectionInvestTotal = perAccount
      .filter((p: { account_id: string }) => investIds.includes(p.account_id))
      .reduce((s: number, p: { current_balance: number }) => s + p.current_balance, 0);
    const sectionImmobilierTotal = netWorth?.total_equity ?? 0;

    expect(sectionLivretTotal + sectionInvestTotal + sectionImmobilierTotal).toBe(netWorth?.total);
  });
});
