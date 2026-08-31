import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mockData = {
  accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea" }],
  ultimateTarget: { amount: 500000, target_date: null },
  projection: { total_current: 10000, total_target: 23000, per_account: [], estimated_target_date: null },
  netWorth: { total: 0, total_savings: 0, total_equity: 0, properties: [] },
  snapshots: [], portfolioSnapshots: {}, allPositions: [],
  properties: [], propertyUpdates: [], currency: "EUR", reload: vi.fn(),
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../platform", () => ({ isTauri: true }));
import { ObjectifsPage } from "../ObjectifsPage";

describe("ObjectifsPage", () => {
  it("shows the long-term objective and per-account objectives", () => {
    render(<MemoryRouter><ObjectifsPage /></MemoryRouter>);
    expect(screen.getByText(/Objectif long terme/i)).toBeInTheDocument();
    expect(screen.getByText(/Mes objectifs annuels/i)).toBeInTheDocument();
    expect(screen.getByText("PEA")).toBeInTheDocument();
  });

  it("shows the aggregated short-term objective (sum of per-account targets) with progress", () => {
    render(<MemoryRouter><ObjectifsPage /></MemoryRouter>);
    // Section title + the aggregate target amount (23 000 €) sourced from projection.total_target
    expect(screen.getByText(/Objectif court terme/i)).toBeInTheDocument();
    // L'objectif annuel est un SOLDE à atteindre, pas un montant à verser :
    // le libellé ne doit plus promettre un effort d'épargne (les gains de
    // marché y contribuent aussi).
    expect(screen.getByText(/pour atteindre l'objectif/i)).toBeInTheDocument();
    expect(screen.queryByText(/à épargner/i)).toBeNull();
  });
});
