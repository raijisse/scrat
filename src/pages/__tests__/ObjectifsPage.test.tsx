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

  it("projection : sans plan actif, le rythme moyen ; avec, les versements programmés à la place", () => {
    const pace = { account_id: "pea", current_balance: 18000, target: 23000, monthly_avg_contribution: 200, monthly_avg_gain: 0, estimated_target_date: null, on_track: false };
    mockData = { ...baseData, projection: { ...baseData.projection, per_account: [pace] as never[] } };
    const { unmount } = renderPage();
    const card = () => screen.getByRole("heading", { name: "Projection du patrimoine" }).closest("section")!;
    // La source des apports est dans les hypothèses, repliées sous la courbe (lot D, P4).
    const openHypotheses = () => fireEvent.click(within(card()).getByRole("button", { name: /^Hypothèses/ }));
    openHypotheses();
    expect(card()).toHaveTextContent("Apports : rythme moyen");
    const monthly = (re: RegExp) => Number(re.exec((card().textContent ?? "").replace(/[\s\u202f\u00a0]/g, ""))![1].replace("−", "-"));
    const trend = monthly(/12derniersmois\(([+\-−]?\d+)€\/mois/);
    unmount();

    const plan = {
      id: "p1", account_id: "pea", kind: "buy", amount: 700, day_of_month: 5, start_date: "2026-01-05", paused: false,
      position_id: "cw8", fees: { fixed: 0, pct: 0, min: 0 }, label: "", modified_at: "2026-01-01T00:00:00Z",
    };
    mockData = { ...mockData, plans: [plan], allPositions: [{ id: "cw8" }] } as typeof mockData;
    renderPage();
    openHypotheses();
    expect(card()).toHaveTextContent("Apports : programmés");
    // La pente des 12 derniers mois, avec les 700 € du plan à la place des 200 € moyens du PEA.
    expect(monthly(/à([+\-−]?\d+)€\/mois\./)).toBe(trend + 500);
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

  it("projets : le disponible aujourd'hui, chaque projet couvert ou non, et « Ajouter »", () => {
    const pea = { account_id: "pea", current_balance: 18000, target: 23000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false };
    mockData = {
      ...baseData,
      accounts: [{ ...baseData.accounts[0], initial_balance: 15000 }],
      projection: { ...baseData.projection, per_account: [pea] as never[] },
      maturities: [{ account_id: "pea", envelope_type: "pea", maturity_years: 5, matured: true, maturity_date: "2021-01-01", months_remaining: null, opening_year: 2016, needs_opening_date: false }],
      projects: [
        { id: "velo", label: "Vélo", amount: 2000, month: "2027-06", shared: false, keeps_value: false, modified_at: "2026-11-01T00:00:00Z" },
        { id: "maison", label: "Maison", amount: 90000, month: "2027-09", shared: false, keeps_value: true, modified_at: "2026-11-01T00:00:00Z" },
      ],
      projectReserve: 0,
    } as typeof baseData;
    renderPage();
    const card = screen.getByRole("heading", { name: "Projets" }).closest("section") as HTMLElement;
    // PEA de plus de 5 ans : 18 000 € dont 3 000 € de gain, aux prélèvements sociaux.
    const net = Math.round(18000 - 3000 * 0.186);
    expect(within(card).getByText("Disponible aujourd'hui").parentElement!.textContent!.replace(/[\s\u202f\u00a0]/g, "")).toContain(`${net.toLocaleString("fr-FR").replace(/[\s\u202f\u00a0]/g, "")}€`);
    expect(within(card).getByRole("button", { name: /^Vélo/ })).toHaveTextContent(/Couvert/);
    expect(within(card).getByRole("button", { name: /^Maison/ })).toHaveTextContent(/Il manque/);
    fireEvent.click(within(card).getByRole("button", { name: "Ajouter" }));
    expect(screen.getByRole("dialog", { name: "Nouveau projet" })).toBeInTheDocument();
  });

  it("projection : les projets à venir comptent, et la ligne des hypothèses le dit", () => {
    mockData = {
      ...baseData,
      projects: [{ id: "velo", label: "Vélo", amount: 2000, month: "2099-06", shared: false, keeps_value: false, modified_at: "2026-11-01T00:00:00Z" }],
    } as typeof baseData;
    renderPage();
    const card = screen.getByRole("heading", { name: "Projection du patrimoine" }).closest("section")!;
    expect(within(card).getByRole("button", { name: /^Hypothèses/ })).toHaveTextContent(/1 projet/);
  });
});
