import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DashboardData, Household, Project } from "../../types";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { monthsBetween } from "../../utils/projects";
import { resaleCurve } from "../../utils/propertyEquity";
import { todayLocalIso } from "../../utils/dates";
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
    loans: camille.loans, projectionInterestEnabled: camille.projection_interest_enabled ?? true, projectionInterestRate: 0.04, accounts: camille.accounts, entries: camille.entries,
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
  it("the pinned house shows its budget, where the money comes from and the link to the projection", async () => {
    renderAt("/objectifs/projet/camille/maison");
    expect(await screen.findByText("Budget d'achat")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Crédit" })).toBeInTheDocument();
    expect(screen.getByText("Épargne")).toBeInTheDocument();
    expect(screen.getByText(/Frais de notaire/)).toBeInTheDocument();
    expect(screen.queryByText("Financement")).toBeNull();
    expect(screen.queryByText("Apport")).toBeNull();
    expect(screen.queryByText(/revente/i)).toBeNull();
    expect(screen.getByRole("link", { name: /\/an/ })).toHaveAttribute("href", "/patrimoine#projection");
    expect(screen.getByRole("link", { name: /Objectifs/ })).toHaveAttribute("href", "/objectifs");
    expect(screen.getByRole("button", { name: "Modifier" })).toBeInTheDocument();
    expect(screen.getByText(/juin 2029/)).toBeInTheDocument();
  });

  it("a sale: tapping « Revente » shows « value − remaining » at the date", async () => {
    camille.projects = [house({ sale: { profile_id: "camille", property_id: "f838201f-5db6-5e16-a89e-a50bfc01f9c7" } })];
    renderAt("/objectifs/projet/camille/maison");
    fireEvent.click(await screen.findByRole("button", { name: "Revente" }));
    expect(document.querySelector(".pf-detail")?.textContent).toMatch(/−.*dû en juin 2029/);
  });

  it("a shared house sold with the partner's copy: the breakdown sums to the plan's resale", async () => {
    const APPART = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";
    camille.projects = [house({ shared: true, sale: { profile_id: "camille", property_id: APPART } })];
    renderAt("/objectifs/projet/camille/maison");
    // La copie de Sam n'est lue qu'une fois sa lecture revenue.
    fireEvent.click(await screen.findByRole("button", { name: "Revente" }));
    const detail = () => document.querySelector(".pf-detail")?.textContent?.replace(/[\s\u202f\u00a0]/g, "") ?? "";
    await waitFor(() => expect(detail()).toMatch(/\d+€−\d+€dû/));
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2029-06");
    const label = normalizeLabel(camille.properties!.find((p) => p.id === APPART)!.label);
    const copy = sam.properties!.find((p) => normalizeLabel(p.label) === label)!;
    const eq = (d: DashboardData) => ({ properties: d.properties ?? [], property_updates: d.property_updates ?? [], loans: d.loans });
    const resale = resaleCurve(eq(camille), APPART, k)[k] + resaleCurve(eq(sam), copy.id, k)[k];
    const [, v, c] = detail().match(/(\d+)€−(\d+)€dû/)!;
    expect(Math.abs(+v - +c - resale)).toBeLessThan(2);
  });

  it("a sold property with negative equity: the resale total only, no breakdown", async () => {
    const APPART = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";
    camille.projects = [house({ sale: { profile_id: "camille", property_id: APPART } })];
    camille.property_updates = [
      ...(camille.property_updates ?? []).filter((u) => u.property_id !== APPART),
      { id: "neg", property_id: APPART, date: "2025-01-01", estimated_value: 100_000, crd: 400_000 },
    ];
    const { container } = renderAt("/objectifs/projet/camille/maison");
    expect(await screen.findByText("Revente")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revente" })).toBeNull();
    expect(container.querySelector(".pf-legend")!.textContent!.replace(/[\s\u202f\u00a0]/g, "")).toContain("Revente0€");
    expect(container.textContent).not.toMatch(/NaN/);
  });

  it("the hypotheses line gives the rate and the monthly pace", async () => {
    renderAt("/objectifs/projet/camille/maison");
    const link = await screen.findByRole("link", { name: /\/an/ });
    expect(link.textContent).toMatch(/4,0\s*%\/an · .*€\/mois/);
    expect(link).not.toHaveTextContent(/euros/);
  });

  it("without a rate the line says the current pace", async () => {
    camille.projection_interest_enabled = false;
    renderAt("/objectifs/projet/camille/maison");
    const link = await screen.findByRole("link", { name: /rythme actuel/i });
    expect(link.textContent).toMatch(/Rythme actuel · .*€\/mois/);
  });

  it("a due house asks « C'est fait ? », which opens the finish sheet (« Acheté » / « Pas encore »)", async () => {
    camille.projects = [house({ month: todayLocalIso().slice(0, 7) })];
    renderAt("/objectifs/projet/camille/maison");
    fireEvent.click(await screen.findByRole("button", { name: "C'est fait ?" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "Acheté" })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Pas encore" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(invokeMock.mock.calls.some((c) => c[0] === "finish_project")).toBe(false);
  });

  it("a house not yet due has no « C'est fait ? »", async () => {
    renderAt("/objectifs/projet/camille/maison");
    await screen.findByText("Budget d'achat");
    expect(screen.queryByRole("button", { name: "C'est fait ?" })).toBeNull();
  });

  it("a past month never shows NaN", async () => {
    camille.projects = [house({ month: "2025-01" })];
    const { container } = renderAt("/objectifs/projet/camille/maison");
    await screen.findByText("Budget d'achat");
    expect(container.textContent).not.toMatch(/NaN/);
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
    expect(screen.queryByText("Budget d'achat")).toBeNull();
  });

  it("a house with a price and a date: what is missing in money, what to gather and the saving per month", async () => {
    camille.projects = [house({ amount: 900_000 })];
    renderAt("/objectifs/projet/camille/maison");
    expect(await screen.findByText("Il manque")).toBeInTheDocument();
    const t = () => (document.body.textContent ?? "").replace(/[\s\u202f\u00a0]/g, "");
    expect(t()).toMatch(/Àréunir968k€·prix900k€\+frais68k€/);
    expect(t()).toMatch(/Épargne[\d]+€\/mois/);
    expect(t()).not.toContain("Épargneenplus");
  });
});
