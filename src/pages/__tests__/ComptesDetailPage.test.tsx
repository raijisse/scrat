import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Entry, MaturityStatus, Household } from "../../types";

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
  ],
  entries,
  projection: {
    total_current: 0,
    total_target: 0,
    per_account: [{ account_id: "pea", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
    estimated_target_date: null,
  },
  snapshots: [],
  portfolioSnapshots: {},
  currency: "EUR",
  deleteEntry,
  reload,
  maturities: [] as MaturityStatus[],
  households: [] as Household[],
  currentProfile: "regis",
};

let mockAppData = { ...baseAppData };

vi.mock("../../AppDataContext", () => ({
  useAppData: () => mockAppData,
}));

import { ComptesDetailPage } from "../ComptesDetailPage";

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/comptes/${id}`]}>
      <Routes><Route path="/comptes/:accountId" element={<ComptesDetailPage />} /></Routes>
    </MemoryRouter>
  );
}

describe("ComptesDetailPage", () => {
  beforeEach(() => {
    deleteEntry.mockClear();
    reload.mockClear();
    mockAppData = { ...baseAppData };
  });

  it("lists the account's operations newest-first", () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText(/2026-05-30/)).toBeTruthy();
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
});
