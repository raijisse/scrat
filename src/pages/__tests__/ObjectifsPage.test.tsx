import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mockData = {
  accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea" }],
  ultimateTarget: { amount: 500000, target_date: null },
  projection: { total_current: 0, total_target: 0, per_account: [], estimated_target_date: null },
  netWorth: { total: 0, total_savings: 0, total_equity: 0, properties: [] },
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
});
