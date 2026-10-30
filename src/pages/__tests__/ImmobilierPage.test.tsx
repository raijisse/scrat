import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setExtraProfiles } from "../../utils/cumulStore";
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
  netWorth: {
    total: 74700,
    total_savings: 70000,
    total_equity: 4700,
    properties: [
      {
        property_id: "prop-1",
        label: "Appartement Paris",
        current_value: 250000,
        outstanding_loan: 150000,
        equity: 100000,
        acquisition_price: 200000,
        gain_pct: 25,
      },
    ],
  },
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

vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import { ImmobilierPage } from "../ImmobilierPage";

function renderImmobilier() {
  return render(
    <MemoryRouter>
      <ImmobilierPage />
    </MemoryRouter>
  );
}

describe("ImmobilierPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders property cards when properties exist", () => {
    renderImmobilier();
    expect(screen.getByText("Appartement Paris")).toBeDefined();
  });

  it("renders NetWorthCard when netWorth is present", () => {
    renderImmobilier();
    // NetWorthCard shows "Patrimoine net" as section header
    expect(screen.getByText(/Patrimoine net/i)).toBeDefined();
  });

  it("does NOT render the FoyerPanel / économie d'impôt section even when households exist", () => {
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
    renderImmobilier();
    expect(screen.queryByText(/Foyer fiscal/i)).toBeNull();
    expect(screen.queryByText(/économie d'impôt/i)).toBeNull();
  });

  it("does NOT render the UltimateTargetCard / objectif long terme section", () => {
    renderImmobilier();
    expect(screen.queryByText(/Objectif long terme/i)).toBeNull();
  });

  it("does NOT render the YearlyCheckpoints / projections section even when ultimateTarget is set", () => {
    mockAppData = {
      ...baseAppData,
      ultimateTarget: { amount: 500000, target_date: null },
      projection: {
        total_current: 74700,
        total_target: 91200,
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
    renderImmobilier();
    expect(screen.queryByText(/Projections au rythme actuel/i)).toBeNull();
  });

  it("shows a '+ Nouveau bien' button that reveals the new-property form", () => {
    renderImmobilier();
    const btn = screen.getByRole("button", { name: /Nouveau bien/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    // PropertyForm renders a labelled field; assert the new-property form appeared
    expect(screen.getByText(/Nom du bien/i)).toBeInTheDocument();
  });

  it("le ✎ d'un bien ouvre le formulaire de mise à jour (champ CRD)", () => {
    mockAppData = {
      ...baseAppData,
      properties: [{ id: "prop-1", label: "Appartement Paris" }],
    } as unknown as typeof baseAppData;
    renderImmobilier();
    fireEvent.click(screen.getByRole("button", { name: /Mettre à jour Appartement Paris/i }));
    // Le formulaire de mise à jour expose le champ CRD (placeholder unique à ce mode).
    expect(screen.getByPlaceholderText("245000")).toBeInTheDocument();
  });

  it("le formulaire de mise à jour déjà ouvert disparaît en vue cumulée (lecture seule)", () => {
    mockAppData = {
      ...baseAppData,
      properties: [{ id: "prop-1", label: "Appartement Paris" }],
    } as unknown as typeof baseAppData;
    renderImmobilier();
    fireEvent.click(screen.getByRole("button", { name: /Mettre à jour Appartement Paris/i }));
    expect(screen.getByPlaceholderText("245000")).toBeInTheDocument();
    try {
      act(() => setExtraProfiles(["anna"]));
      expect(screen.queryByPlaceholderText("245000")).toBeNull();
    } finally {
      act(() => setExtraProfiles([]));
    }
  });
});
