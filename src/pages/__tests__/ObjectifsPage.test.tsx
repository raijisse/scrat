import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
  it("un 3e bloc : les projets, avec « Nouveau projet » dans une vue perso", () => {
    renderPage();
    const card = screen.getByRole("heading", { name: "Projets" }).closest("section")!;
    expect(within(card).getByRole("button", { name: "Nouveau projet" })).toBeInTheDocument();
  });

  it("« C'est fait ? » ouvre la fiche dépensé ou conservé", () => {
    const due = { id: "montre", label: "Montre", amount: 1000, month: "2020-01", shared: false, keeps_value: true, status: "active", done_at: null, modified_at: "" };
    const raw = { accounts: baseData.accounts, entries: [], projection: baseData.projection, projects: [due], project_parts: [], project_reserve: 0 };
    mockData = { ...baseData, scopeParts: [{ profileId: "camille", data: raw }] } as typeof baseData;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "C'est fait ?" }));
    const dialog = screen.getByRole("dialog", { name: "Montre" });
    expect(within(dialog).getByRole("button", { name: "Conservé" })).toBeInTheDocument();
  });

  it("« Nouveau projet » ouvre la fiche du projet", () => {
    renderPage();
    const card = screen.getByRole("heading", { name: "Projets" }).closest("section")!;
    fireEvent.click(within(card).getByRole("button", { name: "Nouveau projet" }));
    expect(screen.getByRole("dialog", { name: "Nouveau projet" })).toBeInTheDocument();
  });


  it("la carte de l'année et les projets ; plus de projection ni d'objectif long terme", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Objectifs" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Objectif long terme" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Horizon de projection" })).toBeNull();
    expect(screen.getByRole("heading", { name: `Objectif ${new Date().getFullYear()}` })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projets" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: `Objectifs ${new Date().getFullYear()} par compte` })).toHaveTextContent("PEA");
  });

  it("l'objectif de l'année est un solde à atteindre, pas un effort d'épargne", () => {
    renderPage();
    const card = screen.getByRole("heading", { name: `Objectif ${new Date().getFullYear()}` }).closest("section")!;
    expect(card).toHaveTextContent(/Solde visé fin/);
    expect(card).toHaveTextContent(/Reste/);
    expect(screen.queryByText(/à épargner/i)).toBeNull();
  });
});
