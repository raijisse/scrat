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
      id: "crypto-1",
      label: "Coinbase",
      initial_balance: 3000,
      target: 0,
      color: "#ffc000",
      target_history: {},
      category: "market",
      envelope_type: "other" as const,
      asset_class: "crypto" as const,
    },
  ],
  entries: [],
  projection: {
    total_current: 8000,
    total_target: 10000,
    per_account: [
      {
        account_id: "livret-a",
        current_balance: 5000,
        target: 10000,
        progress_pct: 50,
        monthly_avg_contribution: 100,
        monthly_avg_gain: 0,
        estimated_target_date: null,
        on_track: true,
      },
      {
        account_id: "crypto-1",
        current_balance: 3000,
        target: 0,
        progress_pct: 0,
        monthly_avg_contribution: 0,
        monthly_avg_gain: 0,
        estimated_target_date: null,
        on_track: true,
      },
    ],
    estimated_target_date: null,
  },
  snapshots: [],
  portfolios: {},
  portfolioSnapshots: {},
  allPositions: [],
  properties: [],
  propertyUpdates: [],
  netWorth: { total: 8000 },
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

import { CryptoPage } from "../CryptoPage";

function renderCrypto() {
  return render(
    <MemoryRouter>
      <CryptoPage />
    </MemoryRouter>
  );
}

describe("CryptoPage", () => {
  beforeEach(() => {
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("renders the page header 'Crypto'", () => {
    renderCrypto();
    expect(screen.getByRole("heading", { name: /Crypto/i })).toBeTruthy();
  });

  it("lists the crypto account", () => {
    renderCrypto();
    expect(screen.getByText("Coinbase")).toBeTruthy();
  });

  it("does NOT list the Livret A account", () => {
    renderCrypto();
    expect(screen.queryByText("Livret A")).toBeNull();
  });

  it("shows empty state when no crypto accounts exist", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [baseAppData.accounts[0]], // only livret_a
    };
    renderCrypto();
    expect(screen.getByText(/Aucun compte crypto/i)).toBeTruthy();
  });

  it("shows a '+ Nouveau compte' button that opens the account form", () => {
    renderCrypto();
    const btn = screen.getByRole("button", { name: /Nouveau compte/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
  });

  it("le formulaire déjà ouvert se ferme quand la vue cumulée démarre (lecture seule)", () => {
    renderCrypto();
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
