import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const history = Array.from({ length: 400 }, (_, i) => {
  const d = new Date(Date.UTC(2025, 9, 1 + i));
  return { date: d.toISOString().slice(0, 10), total: 10000 + i * 20 };
});
const baseData = {
  accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "", target_history: {}, envelope_type: "pea" }],
  entries: [],
  ultimateTarget: { amount: 500000, target_date: null },
  projection: { total_current: 18000, total_target: 23000, per_account: [], estimated_target_date: null },
  netWorth: { total: 18000, total_savings: 18000, total_equity: 0, latent_exit_tax: 0, properties: [] },
  properties: [], propertyUpdates: [], currency: "EUR", reload: vi.fn(),
  projectionInterestEnabled: false, projectionInterestRate: 0.03,
  history, accountHistory: { pea: [{ date: "2025-12-31", total: 15000 }, { date: "2026-11-10", total: 18000 }] },
  profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
};
let mockData: typeof baseData;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

let foyer = false;
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () =>
    foyer
      ? { isFoyer: true, scope: { kind: "foyer", householdId: "f" }, members: baseData.profiles, summaries: {} }
      : { isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [baseData.profiles[0]], summaries: {} },
  useWriteProfile: () =>
    foyer
      ? { canWrite: false, profileId: null, reason: "foyer", chooseLabel: "Choisir le profil", chooseProfile: vi.fn() }
      : { canWrite: true, profileId: "camille", reason: null, chooseLabel: "Choisir le profil", chooseProfile: vi.fn() },
}));
import { ObjectifsPage } from "../ObjectifsPage";

beforeEach(() => {
  foyer = false;
  mockData = { ...baseData };
  invokeMock.mockReset();
});

const renderPage = () => render(<MemoryRouter><ObjectifsPage /></MemoryRouter>);

describe("ObjectifsPage", () => {
  it("objectif long terme, objectif de l'année, projection et objectifs par compte", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Objectifs" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Objectif long terme" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: `Objectif ${new Date().getFullYear()}` })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projection du patrimoine" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: `Objectifs ${new Date().getFullYear()} par compte` })).toBeInTheDocument();
    expect(screen.getByText("PEA")).toBeInTheDocument();
  });

  it("l'objectif de l'année est un solde à atteindre, pas un effort d'épargne", () => {
    renderPage();
    expect(screen.getByText(/pour atteindre l'objectif/i)).toBeInTheDocument();
    expect(screen.queryByText(/à épargner/i)).toBeNull();
  });

  it("foyer : un objectif long terme par personne, la somme, et l'édition passe par le profil", async () => {
    foyer = true;
    invokeMock.mockImplementation(async (_cmd: string, args: { profileId: string }) => ({
      ultimate_target: { amount: args.profileId === "camille" ? 250000 : 200000, target_date: null },
      net_worth: { total: 100000, total_savings: 100000, total_equity: 0 },
      projection: null, properties: [], property_updates: [],
    }));
    renderPage();
    expect(await screen.findByLabelText("Objectif de Camille")).toBeInTheDocument();
    expect(screen.getByLabelText("Objectif de Sam")).toBeInTheDocument();
    expect(await screen.findByText(/Ensemble/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_all_data", { profileId: "sam" });
    expect(screen.getByRole("button", { name: "Modifier celui de Sam" })).toBeInTheDocument();
  });
});
