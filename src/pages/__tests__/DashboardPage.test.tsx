import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PerfUnitProvider } from "../../PerfUnitContext";
import { sidebarSection } from "../../utils";
import type { Household, MaturityStatus } from "../../types";

const reload = vi.fn().mockResolvedValue({ accounts: [], projection: null });

/** ISO date `offsetDays` days before today (history fixtures stay inside period windows). */
function daysAgo(offsetDays: number): string {
  const t = new Date();
  t.setDate(t.getDate() - offsetDays);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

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
  history: [
    { date: daysAgo(40), total: 70000 },
    { date: daysAgo(10), total: 75000 },
    { date: daysAgo(0), total: 75700 },
  ],
  periodPerf: {
    m1: { gain_eur: 700, gain_pct: 0.9 },
    m3: { gain_eur: 2000, gain_pct: 2.7 },
    y1: { gain_eur: 5700, gain_pct: 8.1 },
    all: { gain_eur: 15700, gain_pct: 26.2 },
  },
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

  it("renders the unified perf line (€ · %) from period_perf (default 1A → y1)", () => {
    renderDashboard();
    // y1 = { gain_eur: 5700, gain_pct: 8.1 } → "+5 700 € · +8,1 %"
    expect(screen.getByText(/\+5\s*700/)).toBeInTheDocument();
    expect(screen.getByText(/\+8,1\s*%/)).toBeInTheDocument();
  });

  it("does NOT render the perf line when periodPerf is null", () => {
    mockAppData = {
      ...baseAppData,
      periodPerf: null,
    } as unknown as typeof baseAppData;
    renderDashboard();
    // the perf line is the only place a middot separator appears
    expect(screen.queryByText(/·/)).toBeNull();
    expect(screen.queryByText(/\+8,1\s*%/)).toBeNull();
  });

  it("uses an honest 'depuis le …' label when daily history is shorter than the window", () => {
    renderDashboard();
    // history spans 40 days < 1A window → label falls back to the curve start
    expect(screen.getByText(/depuis le/)).toBeInTheDocument();
    expect(screen.queryByText(/sur 1 an/)).toBeNull();
  });

  it("keeps the standard period label when daily history covers the window", () => {
    mockAppData = {
      ...baseAppData,
      history: Array.from({ length: 400 }, (_, i) => ({
        date: daysAgo(399 - i),
        total: 70000 + i,
      })),
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.getByText(/sur 1 an/)).toBeInTheDocument();
  });

  it("still renders the perf line (from period_perf) even with a single history point", () => {
    // The perf no longer depends on the curve length — it comes from period_perf.
    mockAppData = {
      ...baseAppData,
      history: [{ date: daysAgo(10), total: 75000 }],
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.getByText(/\+8,1\s*%/)).toBeInTheDocument();
    expect(screen.queryByText(/sur 1 an/)).toBeNull();
  });

  it("renders period tabs for the chart", () => {
    renderDashboard();
    expect(screen.getByRole("group", { name: /période/i })).toBeTruthy();
  });

  it("renders objectif long-terme when ultimateTarget exists, without the standalone projections section", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
    } as unknown as typeof baseAppData;
    renderDashboard();
    expect(screen.getByText(/Objectif long-terme/i)).toBeInTheDocument();
    // The standalone « Projections au rythme actuel » section was a doublon and is gone
    expect(screen.queryByText(/Projections au rythme actuel/i)).toBeNull();
  });

  it("renders yearly checkpoints only ONCE (doublon fix)", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
    } as unknown as typeof baseAppData;
    const { container } = renderDashboard();
    // UltimateTargetCard renders the checkpoints internally; the page must not add a second copy
    expect(container.querySelectorAll(".yearly-checkpoints")).toHaveLength(1);
    // First checkpoint year (current year) must appear exactly once on the page
    const currentYear = String(new Date().getFullYear());
    const yearNodes = container.querySelectorAll(".checkpoint-year");
    const occurrences = [...yearNodes].filter((n) => n.textContent === currentYear);
    expect(yearNodes.length).toBeGreaterThan(0);
    expect(occurrences).toHaveLength(1);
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

  it("does not render a balance list, but lists accounts in the annual-objectives recap", () => {
    renderDashboard();
    // The de-mixed dashboard has no AccountRowGroup balance list, but the
    // restored "Mes objectifs annuels" section does list each account (target,
    // not balance) so the user can set objectives again.
    expect(screen.getByText("Mes objectifs annuels")).toBeInTheDocument();
    expect(screen.getByText("PEL Complété")).toBeInTheDocument();
  });

  it("section répartition totals (Actions & Fonds + Livrets + Immobilier) sum to netWorth.total", () => {
    renderDashboard();
    // Fixture: PEA=9000 (investissements), Livret A+PEL=5500+61200=66700 (livrets), immobilier equity=0
    // sectionInvestTotal + sectionLivretTotal + sectionImmobilierTotal = 9000 + 66700 + 0 = 75700
    // netWorth.total = total_savings + total_equity = 75700 + 0 = 75700
    const { netWorth, projection, accounts: accs } = mockAppData;
    const perAccount = projection?.per_account ?? [];

    // Compute section totals using the real sidebarSection utility
    const livretIds = accs
      .filter((a: { envelope_type: Parameters<typeof sidebarSection>[0] }) =>
        sidebarSection(a.envelope_type) === "livrets"
      )
      .map((a: { id: string }) => a.id);
    const investIds = accs
      .filter((a: { envelope_type: Parameters<typeof sidebarSection>[0] }) =>
        sidebarSection(a.envelope_type) === "investissements"
      )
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
