import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, act, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Entry, MaturityStatus, Household, TaxSaving, CeilingStatus, Profile, Portfolio, DailyPoint, PerfStat } from "../../types";

const deleteEntry = vi.fn();
const reload = vi.fn();
const entries: Entry[] = [
  { id: "a", account_id: "pea", date: "2026-01-10", contribution: 100, balance: 1000 },
  { id: "b", account_id: "pea", date: "2026-05-30", contribution: 200, balance: 1500 },
  { id: "c", account_id: "livret-a", date: "2026-03-01", contribution: 50, balance: 500 },
];

const baseAppData = {
  accounts: [
    { id: "pea", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
    { id: "livret-a", label: "Livret A", initial_balance: 500, target: 1000, color: "#fff", target_history: {}, category: "savings", envelope_type: "livret_a" },
    { id: "per", label: "PER", initial_balance: 0, target: 6000, color: "#fff", target_history: {}, category: "retirement", envelope_type: "per" },
  ],
  entries,
  projection: {
    total_current: 0,
    total_target: 0,
    per_account: [
      { account_id: "pea", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false },
      { account_id: "livret-a", current_balance: 500, target: 1000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false },
      { account_id: "per", current_balance: 0, target: 6000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false },
    ],
    estimated_target_date: null,
  },
  snapshots: [],
  portfolioSnapshots: {},
  currency: "EUR",
  deleteEntry,
  reload,
  maturities: [] as MaturityStatus[],
  households: [
    {
      id: "h1",
      label: "Mon foyer",
      parts: 2,
      mutualize_ceilings: false,
      declarants: [{ profile_id: "regis", taxable_income: 40000 }],
    },
  ] as Household[],
  currentProfile: "regis",
  taxSavings: [
    {
      household_id: "h1",
      total_deductible: 0,
      total_saving: 0,
      per_declarant: [],
      marginal_rate: 0,
      complete: true,
    },
  ] as TaxSaving[],
  ceilingStatus: [] as CeilingStatus[],
  profiles: [{ id: "regis", name: "Régis", color: "#8b5cf6" }] as Profile[],
  portfolios: {} as Record<string, Portfolio>,
  accountHistory: {} as Record<string, DailyPoint[]>,
  accountReturns: {} as Record<string, PerfStat>,
};

let mockAppData = { ...baseAppData };

vi.mock("../../AppDataContext", () => ({
  useAppData: () => mockAppData,
}));

// The envelope edit pencil is Tauri-only; force the desktop path in tests.
vi.mock("../../platform", () => ({ isTauri: true }));

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { ComptesDetailPage } from "../ComptesDetailPage";

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/comptes/${id}`]}>
      <Routes>
        <Route path="/comptes/:accountId" element={<ComptesDetailPage />} />
        <Route path="/investissements" element={null} />
      </Routes>
    </MemoryRouter>
  );
}

describe("ComptesDetailPage", () => {
  beforeEach(() => {
    deleteEntry.mockClear();
    reload.mockClear();
    invokeMock.mockReset();
    mockAppData = { ...baseAppData };
  });

  it("lists the account's operations newest-first", () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    expect(rows).toHaveLength(2);
    // Dates affichées à la française (fmtDate), plus en ISO.
    expect(within(rows[0]).getByText("30 mai 2026")).toBeTruthy();
  });

  it("calls deleteEntry after confirming a row delete", async () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    act(() => { fireEvent.click(within(rows[0]).getByRole("button", { name: /supprimer/i })); });
    await act(async () => { fireEvent.click(within(rows[0]).getByRole("button", { name: /confirmer/i })); });
    expect(deleteEntry).toHaveBeenCalledWith("b");
  });

  // (a) matured PEA → "exonéré" line
  it("shows exonéré line when PEA is matured", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea1", label: "PEA Matured", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "pea1", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      maturities: [
        {
          account_id: "pea1",
          envelope_type: "pea" as const,
          maturity_years: 5,
          matured: true,
          maturity_date: "2023-03-01",
          months_remaining: null,
          opening_year: 2018,
          needs_opening_date: false,
        },
      ],
    };
    renderAt("pea1");
    expect(screen.getByText(/exonéré/i)).toBeTruthy();
  });

  // (b) AV pending + couple → "9 200" abattement
  it("shows 9 200 abattement for couple on pending AV", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "av1", label: "Assurance Vie", initial_balance: 1000, target: 5000, color: "#ff8800", target_history: {}, category: "savings", envelope_type: "assurance_vie" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "av1", current_balance: 1000, target: 5000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      maturities: [
        {
          account_id: "av1",
          envelope_type: "assurance_vie" as const,
          maturity_years: 8,
          matured: false,
          maturity_date: null,
          months_remaining: 72,
          opening_year: 2024,
          needs_opening_date: false,
        },
      ],
      households: [
        {
          id: "f",
          label: "Foyer",
          parts: 2,
          mutualize_ceilings: false,
          declarants: [
            { profile_id: "regis", taxable_income: 40000 },
            { profile_id: "eva", taxable_income: 35000 },
          ],
        },
      ],
      currentProfile: "regis",
    };
    renderAt("av1");
    expect(screen.getByText(/9\s?200/)).toBeTruthy();
  });

  // (c) needs opening date → "Date d'ouverture"
  it("shows Date d'ouverture line when needs_opening_date is true", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "av2", label: "AV sans date", initial_balance: 500, target: 3000, color: "#00aa00", target_history: {}, category: "savings", envelope_type: "assurance_vie" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "av2", current_balance: 500, target: 3000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      maturities: [
        {
          account_id: "av2",
          envelope_type: "assurance_vie" as const,
          maturity_years: 8,
          matured: false,
          maturity_date: null,
          months_remaining: null,
          opening_year: null,
          needs_opening_date: true,
        },
      ],
    };
    renderAt("av2");
    expect(screen.getByText(/Date d'ouverture/i)).toBeTruthy();
  });

  // (d) PER account + matching household → FoyerPanel renders
  it("shows FoyerPanel (économie d'impôt) for a PER account with a matching household", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "per1", label: "PER Individuel", initial_balance: 5000, target: 20000, color: "#8b5cf6", target_history: {}, category: "retirement", envelope_type: "per" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "per1", current_balance: 5000, target: 20000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      households: [
        {
          id: "foyer1",
          label: "Mon Foyer",
          parts: 1,
          mutualize_ceilings: false,
          declarants: [{ profile_id: "regis", taxable_income: 60000 }],
        },
      ],
      taxSavings: [
        {
          household_id: "foyer1",
          total_deductible: 4000,
          total_saving: 1640,
          per_declarant: [{ profile_id: "regis", deductible: 4000, saving: 1640 }],
          marginal_rate: 0.41,
          complete: true,
        },
      ],
      ceilingStatus: [] as CeilingStatus[],
      profiles: [{ id: "regis", name: "Régis", color: "#8b5cf6" }],
      currentProfile: "regis",
    };
    renderAt("per1");
    // FoyerPanel renders: "versés en déductible" text is in the complete-branch foyer-sub
    expect(screen.getByText(/versés en déductible/i)).toBeTruthy();
  });

  // (e) Livret account → FoyerPanel does NOT render
  it("does NOT show FoyerPanel for a livret account", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "liv1", label: "Livret A", initial_balance: 1000, target: 5000, color: "#22c55e", target_history: {}, category: "savings", envelope_type: "livret_a" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "liv1", current_balance: 1000, target: 5000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      households: [
        {
          id: "foyer1",
          label: "Mon Foyer",
          parts: 1,
          mutualize_ceilings: false,
          declarants: [{ profile_id: "regis", taxable_income: 60000 }],
        },
      ],
      taxSavings: [
        {
          household_id: "foyer1",
          total_deductible: 4000,
          total_saving: 1640,
          per_declarant: [{ profile_id: "regis", deductible: 4000, saving: 1640 }],
          marginal_rate: 0.41,
          complete: true,
        },
      ],
      profiles: [{ id: "regis", name: "Régis", color: "#22c55e" }],
      currentProfile: "regis",
    };
    renderAt("liv1");
    // FoyerPanel (foyer-panel section) should not appear for a livret account
    expect(screen.queryByText(/versés en déductible/i)).toBeNull();
  });

  // (f) Investment account with portfolio lines → positions list renders
  it("shows positions list for an investment account with portfolio lines", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "pea", current_balance: 5000, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      portfolios: {
        pea: {
          lines: [
            {
              position: { id: "pos1", account_id: "pea", ticker: "MSFT", label: "Microsoft", shares: 10, avg_cost: 300, shares_history: [] },
              current_price: 350,
              change_pct: 1.2,
              market_value: 3500,
              unrealized_gain: 500,
              unrealized_gain_pct: 16.7,
            },
            {
              position: { id: "pos2", account_id: "pea", ticker: "AAPL", label: "Apple", shares: 5, avg_cost: 150, shares_history: [] },
              current_price: 170,
              change_pct: -0.5,
              market_value: 850,
              unrealized_gain: 100,
              unrealized_gain_pct: 13.3,
            },
          ],
          total_cost: 3750,
          total_value: 4350,
          total_gain: 600,
          total_gain_pct: 16.0,
        },
      },
    };
    renderAt("pea");
    // Tickers should appear (positions list + geo assets row)
    expect(screen.getAllByText("MSFT").length).toBeGreaterThan(0);
    expect(screen.getAllByText("AAPL").length).toBeGreaterThan(0);
  });

  // Task 4 — objective progress bar
  it("shows the objective progress bar when the account has a target", () => {
    const { container } = renderAt("pea"); // current 1500 / target 2000
    expect(container.querySelector(".compte-detail-progress")).toBeTruthy();
    // ProgressBar renders its own internal % label
    expect(screen.getByText(/^75,0\s%$/)).toBeTruthy(); // fmtPct : virgule + espace fine insécable
  });

  it("does NOT show the progress bar when target is 0", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea", label: "PEA", initial_balance: 800, target: 0, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
    };
    const { container } = renderAt("pea");
    expect(container.querySelector(".compte-detail-progress")).toBeNull();
  });

  it("shows « objectif atteint » in violet (.cd-done) when the target is reached", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        // aFaire = max(target − startOfYearBalance, 0); soy falls back to
        // initial_balance (no snapshots in fixture) → 500 − 800 ≤ 0 → atteint
        { id: "pea", label: "PEA", initial_balance: 800, target: 500, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
    };
    const { container } = renderAt("pea");
    const done = container.querySelector(".cd-done");
    expect(done).toBeTruthy();
    expect(done?.textContent).toMatch(/objectif atteint/);
  });

  // Task 4 — bouton d'édition réduit au crayon, nom accessible complet
  it("renders the envelope edit button as a bare pencil with the full accessible name", () => {
    renderAt("pea");
    const btn = screen.getByRole("button", { name: "Éditer le compte" });
    // Plus de glyphe ✎ : une icône SVG, donc aucun contenu textuel. C'est ce
    // « bouton sans texte » que le nom accessible doit compenser — d'où ce test.
    expect(btn.textContent?.trim()).toBe("");
    expect(btn.querySelector("svg")?.getAttribute("data-icon")).toBe("edit");
  });

  // Task 4 — positions expanded by default + weight column
  it("renders the positions details open by default with a weight per line", () => {
    mockAppData = {
      ...baseAppData,
      entries: [],
      projection: {
        total_current: 0,
        total_target: 0,
        per_account: [{ account_id: "pea", current_balance: 5000, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
        estimated_target_date: null,
      },
      portfolios: {
        pea: {
          lines: [
            {
              position: { id: "pos1", account_id: "pea", ticker: "MSFT", label: "Microsoft", shares: 10, avg_cost: 300, shares_history: [] },
              current_price: 350,
              change_pct: 1.2,
              market_value: 3500,
              unrealized_gain: 500,
              unrealized_gain_pct: 16.7,
            },
            {
              position: { id: "pos2", account_id: "pea", ticker: "AAPL", label: "Apple", shares: 5, avg_cost: 150, shares_history: [] },
              current_price: 170,
              change_pct: -0.5,
              market_value: 850,
              unrealized_gain: 100,
              unrealized_gain_pct: 13.3,
            },
          ],
          total_cost: 3750,
          total_value: 4350,
          total_gain: 600,
          total_gain_pct: 16.0,
        },
      },
    };
    const { container } = renderAt("pea");
    const details = container.querySelector("details.compte-detail-portfolio");
    expect(details?.hasAttribute("open")).toBe(true);
    // Weights: 3500/4350 ≈ 80 %, 850/4350 ≈ 20 %
    expect(screen.getByText("80 %")).toBeTruthy();
    expect(screen.getByText("20 %")).toBeTruthy();
    // Position labels shown under the ticker
    expect(screen.getByText("Microsoft")).toBeTruthy();
    expect(screen.getByText("Apple")).toBeTruthy();
  });

  // Task 5 — geographic repartition, scoped per account
  it("shows the Répartition géographique section for an account with positions", () => {
    mockAppData = {
      ...baseAppData,
      entries: [],
      portfolios: {
        pea: {
          lines: [
            {
              position: { id: "pos1", account_id: "pea", ticker: "ESE.PA", label: "BNPP S&P 500", shares: 10, avg_cost: 20, shares_history: [] },
              current_price: 25,
              change_pct: 0.4,
              market_value: 250,
              unrealized_gain: 50,
              unrealized_gain_pct: 25,
            },
          ],
          total_cost: 200,
          total_value: 250,
          total_gain: 50,
          total_gain_pct: 25,
        },
      },
    };
    renderAt("pea");
    expect(screen.getByRole("heading", { name: /Répartition géographique/i })).toBeTruthy();
    // ESE.PA defaults to Amérique du Nord → editor badge shows the resolved zone
    expect(screen.getByRole("button", { name: /Amérique du Nord/ })).toBeTruthy();
  });

  it("does NOT show the Répartition géographique section for an account without positions", () => {
    renderAt("pea"); // baseAppData has no portfolios entry for pea
    expect(screen.queryByText(/Répartition géographique/i)).toBeNull();
  });

  // Detail polish 2 — account daily curve as header background
  it("renders the hero chart layer when the account has ≥ 2 daily points", () => {
    mockAppData = {
      ...baseAppData,
      accountHistory: {
        pea: [
          { date: "2026-06-10", total: 1400 },
          { date: "2026-06-11", total: 1450 },
          { date: "2026-06-12", total: 1500 },
        ],
      },
    };
    const { container } = renderAt("pea");
    expect(container.querySelector(".compte-detail-hero-chart")).toBeTruthy();
    expect(container.querySelector(".compte-detail-hero--with-chart")).toBeTruthy();
  });

  it("renders no chart layer without history, and the header still shows", () => {
    const { container } = renderAt("pea"); // baseAppData has empty accountHistory
    expect(container.querySelector(".compte-detail-hero-chart")).toBeNull();
    expect(container.querySelector(".compte-detail-hero--with-chart")).toBeNull();
    expect(screen.getByRole("heading", { name: "PEA" })).toBeTruthy();
    expect(screen.getByText("Solde")).toBeTruthy();
  });

  it("opens the GeoZoneEditor when clicking a ticker badge", () => {
    mockAppData = {
      ...baseAppData,
      entries: [],
      portfolios: {
        pea: {
          lines: [
            {
              position: { id: "pos1", account_id: "pea", ticker: "ESE.PA", label: "BNPP S&P 500", shares: 10, avg_cost: 20, shares_history: [] },
              current_price: 25,
              change_pct: 0.4,
              market_value: 250,
              unrealized_gain: 50,
              unrealized_gain_pct: 25,
            },
          ],
          total_cost: 200,
          total_value: 250,
          total_gain: 50,
          total_gain_pct: 25,
        },
      },
    };
    renderAt("pea");
    act(() => { fireEvent.click(screen.getByRole("button", { name: /Amérique du Nord/ })); });
    expect(screen.getByRole("dialog", { name: "Zones pour ESE.PA" })).toBeTruthy();
  });

  it("computes reste à faire from the current balance, not start-of-year", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea", label: "PEA", initial_balance: 800, target: 1000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
    };
    const { container } = renderAt("pea"); // current 1500 ≥ target 1000 → objectif atteint
    expect(container.querySelector(".cd-done")).toBeTruthy();
  });

  it("renders the progress bar OUTSIDE the hero (below the chart)", () => {
    const { container } = renderAt("pea");
    const hero = container.querySelector(".compte-detail-hero");
    expect(hero?.querySelector(".compte-detail-progress")).toBeNull();
    expect(container.querySelector(".compte-detail-progress")).toBeTruthy();
  });

  it("renders the maturity comment inside the title header (beside the title)", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea1", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
      projection: { total_current: 0, total_target: 0, per_account: [{ account_id: "pea1", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }], estimated_target_date: null },
      maturities: [{ account_id: "pea1", envelope_type: "pea" as const, maturity_years: 5, matured: true, maturity_date: "2023-03-01", months_remaining: null, opening_year: 2018, needs_opening_date: false }],
    };
    const { container } = renderAt("pea1");
    expect(container.querySelector(".compte-detail-head .compte-detail-maturity")).toBeTruthy();
  });

  // Task 5 — inline editing
  const onePricedLine = {
    pea: {
      lines: [
        {
          position: { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] },
          current_price: 100,
          change_pct: 1,
          market_value: 400,
          unrealized_gain: 80,
          unrealized_gain_pct: 25,
        },
      ],
      total_cost: 320,
      total_value: 400,
      total_gain: 80,
      total_gain_pct: 25,
    },
  } as Record<string, Portfolio>;

  it("opens the PositionEditor in buy mode from a position line", () => {
    mockAppData = { ...baseAppData, portfolios: onePricedLine };
    const { container } = renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /acheter BNP\.PA/i }));
    expect(container.querySelector(".position-editor")).toBeTruthy();
  });

  it("shows an editable cash line for accounts with positions", () => {
    mockAppData = { ...baseAppData, portfolios: onePricedLine };
    renderAt("pea");
    expect(screen.getByRole("button", { name: /^Versement$/i })).toBeTruthy();
  });

  it("opens an editable input for the account objective", () => {
    renderAt("pea");
    fireEvent.click(screen.getByLabelText("Modifier l'objectif"));
    expect(screen.getByLabelText("Objectif")).toBeTruthy();
  });

  it("saves a new objective via OK (set_account_target + reload)", async () => {
    invokeMock.mockResolvedValue(true);
    renderAt("pea");
    fireEvent.click(screen.getByLabelText("Modifier l'objectif"));
    fireEvent.change(screen.getByLabelText("Objectif"), { target: { value: "3000" } });
    fireEvent.click(screen.getByRole("button", { name: /^OK$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 3000 }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("shows the add-position affordance for an investment account with no positions yet", () => {
    // pea is envelope_type "pea" (investissements) with no portfolio lines —
    // the first-position add path must stay reachable (portfolio tab was removed).
    mockAppData = { ...baseAppData, portfolios: {} };
    renderAt("pea");
    expect(screen.getByText(/Acheter une position/i)).toBeTruthy();
  });

  it("closes the add-position encart via the close button", () => {
    mockAppData = { ...baseAppData, portfolios: {} };
    renderAt("pea");
    fireEvent.click(screen.getByText(/Acheter une position/i)); // open
    expect(screen.getByLabelText("Fermer")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Fermer")); // close
    expect(screen.queryByLabelText("Fermer")).toBeNull();
    expect(screen.getByText(/Acheter une position/i)).toBeTruthy(); // toggle is back
  });

  it("shows the total versé (total_deposits override)", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea", total_deposits: 1200 } as (typeof baseAppData.accounts)[number],
      ],
    };
    renderAt("pea");
    expect(screen.getByText("Total versé")).toBeTruthy();
    expect(screen.getByText(/1\s?200/)).toBeTruthy();
  });

  it("opens a typed-confirm modal before deleting the account", () => {
    invokeMock.mockReset();
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /Supprimer ce compte/i }));
    // modal opened: warning + the "type supprimer" affordance, no invoke yet
    expect(screen.getByText(/irréversible et efface tout l'historique/i)).toBeTruthy();
    expect(screen.getByLabelText(/tape/i)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("delete_account", expect.anything());
  });

  it("deletes the account only after typing 'supprimer' in the modal", async () => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(true);
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /Supprimer ce compte/i }));
    const confirmBtn = screen.getByRole("button", { name: /^Supprimer$/i }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true); // disabled until the word is typed
    fireEvent.change(screen.getByLabelText(/tape/i), { target: { value: "supprimer" } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "pea" }));
    await waitFor(() => expect(reload).toHaveBeenCalled()); // post-delete refresh fired
  });

  it("shows '+ Opération' on a livret and not on an investment account", () => {
    renderAt("livret-a");
    expect(screen.getByRole("button", { name: /\+ Opération/i })).toBeInTheDocument();
  });

  it("does not show '+ Opération' on an investment account (cash/positions cover it)", () => {
    renderAt("pea");
    expect(screen.queryByRole("button", { name: /\+ Opération/i })).toBeNull();
  });

  it("shows an Éditer le foyer affordance on a PER account that has a household", () => {
    // baseAppData must include a PER account "per" + a household whose declarant is currentProfile.
    renderAt("per");
    expect(screen.getByRole("button", { name: /Éditer le foyer/i })).toBeInTheDocument();
  });

  it("shows a Configurer mon foyer button on a PER account with no household", () => {
    mockAppData = { ...baseAppData, households: [] } as unknown as typeof baseAppData;
    renderAt("per");
    expect(screen.getByRole("button", { name: /Configurer mon foyer/i })).toBeInTheDocument();
  });

  // Task 5 — per-account return (cumulative + span, annualized secondary >1yr)
  it("shows the per-account cumulative return + span, with the annualized secondary when span > 1 an", () => {
    mockAppData = {
      ...baseAppData,
      accountReturns: {
        pea: { gain_eur: 1000, gain_pct: 12.5, return_annualized: 8, return_cumulative: 12.5, return_span_days: 800 },
      },
    };
    renderAt("pea");
    expect(screen.getByText(/\+12,5 %/)).toBeTruthy();
    expect(screen.getByText(/≈ \+8 %\/an/)).toBeTruthy();
  });

  it("shows only the cumulative return (no annualized secondary) for a short span", () => {
    mockAppData = {
      ...baseAppData,
      accountReturns: {
        pea: { gain_eur: 100, gain_pct: 5, return_annualized: null, return_cumulative: 5, return_span_days: 60 },
      },
    };
    renderAt("pea");
    expect(screen.getByText(/\+5,0 %/)).toBeTruthy();
    expect(screen.queryByText(/%\/an/)).toBeNull();
  });

  it("does NOT show a return for a non-investment account (livret)", () => {
    mockAppData = {
      ...baseAppData,
      accountReturns: {
        "livret-a": { gain_eur: 40, gain_pct: 8, return_annualized: 8, return_cumulative: 26, return_span_days: 800 },
      },
    };
    renderAt("livret-a");
    expect(screen.queryByText(/%\/an/)).toBeNull();
  });

  it("does NOT show a return for an investment account with no account_returns entry", () => {
    renderAt("pea"); // baseAppData.accountReturns has no "pea" key
    expect(screen.queryByText(/%\/an/)).toBeNull();
  });
});
