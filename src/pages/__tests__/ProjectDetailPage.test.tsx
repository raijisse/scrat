import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DashboardData, Household, Project } from "../../types";
import camilleRaw from "../../demo/fixtures/camille.json";
import samRaw from "../../demo/fixtures/sam.json";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let camille: DashboardData;
let sam: DashboardData;
let samFails = false;
const households = [{ id: "f", label: "f", parts: 2, declarants: [
  { profile_id: "camille", taxable_income: 0 }, { profile_id: "sam", taxable_income: 0 },
] }] as unknown as Household[];
const profiles = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: [{ profileId: "camille", data: camille }],
    households, profiles, currency: "EUR", currentProfile: "camille",
    netWorth: camille.net_worth, projection: camille.projection, properties: camille.properties, propertyUpdates: camille.property_updates,
    loans: camille.loans, projectionInterestEnabled: true, projectionInterestRate: 0.04, accounts: camille.accounts, entries: camille.entries,
    history: camille.history, accountHistory: camille.account_history, envelopeSummaries: camille.envelope_summaries ?? [],
    plans: [], allPositions: [],
    reload: vi.fn(async () => ({ accounts: [], projection: null })),
  }),
}));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [{ id: "camille", name: "Camille" }] }),
  useWriteProfile: () => ({ canWrite: true, blocked: false, profileId: "camille", reason: null, chooseLabel: "", chooseProfile: vi.fn() }),
}));
import { ProjectDetailPage } from "../ProjectDetailPage";

const project = (id: string, extra: Partial<Project>): Project => ({
  id, label: id, amount: null, kind: "other", month: null, shared: false, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z", ...extra,
});
const house = (extra: Partial<Project> = {}): Project =>
  project("maison", { label: "Maison", kind: "property", month: "2029-06", loan: { rate: 0.04, months: 300, payment: 2000, principal: null }, ...extra });

beforeEach(() => {
  camille = {
    ...structuredClone(camilleRaw as unknown as DashboardData),
    projects: [house()], project_parts: [], project_reserve: 0, pinned_project: { project_profile_id: null, project_id: "maison" },
  };
  sam = { ...structuredClone(samRaw as unknown as DashboardData), projects: [], project_parts: [], project_reserve: 0, pinned_project: null };
  samFails = false;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { profileId: string }) => {
    if (cmd === "get_all_data" && args.profileId === "sam" && !samFails) return sam;
    throw new Error(`unexpected ${cmd}`);
  });
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname}</p>;
}
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/objectifs" element={<Where />} />
        <Route path="/objectifs/projet/:profileId/:projectId" element={<ProjectDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProjectDetailPage", () => {
  it("the pinned house shows its budget, funding and the link to the projection", async () => {
    renderAt("/objectifs/projet/camille/maison");
    expect((await screen.findAllByText("Budget d'achat")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Financement")).toBeInTheDocument();
    expect(screen.getByText("Crédit")).toBeInTheDocument();
    expect(screen.getByText("Apport")).toBeInTheDocument();
    expect(screen.getByText("Frais de notaire")).toBeInTheDocument();
    expect(screen.queryByText(/revente/i)).toBeNull();
    expect(screen.getByRole("link", { name: /Rendement/ })).toHaveAttribute("href", "/patrimoine#projection");
    expect(screen.getByRole("link", { name: /Objectifs/ })).toHaveAttribute("href", "/objectifs");
    expect(screen.getByRole("button", { name: "Modifier" })).toBeInTheDocument();
    expect(screen.getByText(/juin 2029/)).toBeInTheDocument();
  });

  it("a sale shows « value − remaining » in the contribution", async () => {
    camille.projects = [house({ sale: { profile_id: "camille", property_id: "f838201f-5db6-5e16-a89e-a50bfc01f9c7" } })];
    renderAt("/objectifs/projet/camille/maison");
    await screen.findByText("Financement");
    expect(screen.getByText("Apport").parentElement?.textContent).toMatch(/−/);
  });

  it("an unknown id goes back to the goals once the data is complete", async () => {
    renderAt("/objectifs/projet/camille/inconnu");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/objectifs"));
  });

  it("an other project without a pin has no detail page", async () => {
    camille.projects = [house(), project("montre", { amount: 12_000, month: "2027-06" })];
    renderAt("/objectifs/projet/camille/montre");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/objectifs"));
  });

  it("while the partner is unread: an ellipsis, no redirect", async () => {
    camille.projects = [house({ shared: true })];
    camille.pinned_project = null;
    sam.pinned_project = { project_profile_id: "camille", project_id: "maison" };
    samFails = true;
    renderAt("/objectifs/projet/camille/maison");
    expect(await screen.findByText("…")).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(screen.queryByTestId("where")).toBeNull();
    expect(screen.queryByText("Financement")).toBeNull();
  });
});
