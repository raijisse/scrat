import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { DashboardData, Household, Project, ProjectPart } from "../../../types";
import { principalFor } from "../../../utils/borrowing";
import { todayLocalIso } from "../../../utils/dates";
import { ceil10, monthsBetween } from "../../../utils/projects";
import { resaleCurve } from "../../../utils/propertyEquity";
import camilleRaw from "../../../demo/fixtures/camille.json";
import samRaw from "../../../demo/fixtures/sam.json";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const NOTARY = 1.075;
const APPART = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";

const project = (id: string, extra: Partial<Project>): Project => ({
  id, label: id, amount: null, kind: "other", month: null, shared: false, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z", ...extra,
});
/** La maison du test : bien à date, crédit 2 000 €/mois sur 25 ans à 4 %. */
const house = (extra: Partial<Project> = {}): Project =>
  project("maison", { label: "Maison", kind: "property", month: "2029-06", loan: { rate: 0.04, months: 300, payment: 2000, principal: null }, ...extra });
const montre = project("montre", { amount: 12_000, month: "2027-06" });
const part = (projectProfile: string, projectId: string, base: number): ProjectPart => ({
  project_profile_id: projectProfile, project_id: projectId, account_id: "livret-a", base_amount: base, base_month: "2026-12", monthly: 0,
  modified_at: "2026-12-01T00:00:00Z",
});

let camille: DashboardData;
let sam: DashboardData;
let samFails = false;
const households = [{ id: "f", label: "f", parts: 2, declarants: [
  { profile_id: "camille", taxable_income: 0 }, { profile_id: "sam", taxable_income: 0 },
] }] as unknown as Household[];
const profiles = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];

vi.mock("../../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: [{ profileId: "camille", data: camille }],
    households, profiles, reload: vi.fn(async () => ({ accounts: [], projection: null })),
    // La projection de Patrimoine (useProjectionMembers) lit les mêmes données.
    currentProfile: "camille", netWorth: camille.net_worth, projection: camille.projection, properties: camille.properties,
    propertyUpdates: camille.property_updates, loans: camille.loans, projectionInterestEnabled: camille.projection_interest_enabled,
    projectionInterestRate: camille.projection_interest_rate, accounts: camille.accounts, entries: camille.entries, history: camille.history,
    accountHistory: camille.account_history, envelopeSummaries: camille.envelope_summaries ?? [], plans: [], allPositions: [],
  }),
}));
vi.mock("../../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../../ScopeContext")>()),
  useScope: () => ({ isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [{ id: "camille", name: "Camille" }] }),
  useWriteProfile: () => ({ canWrite: true, blocked: false, profileId: "camille", reason: null, chooseLabel: "", chooseProfile: vi.fn() }),
}));
import { usePlansOf, useProjectPlans } from "../useProjectPlans";
import { useProjectionMembers } from "../useProjectionMembers";
import { useProjectsView } from "../useProjectsView";

beforeEach(() => {
  camille = {
    ...structuredClone(camilleRaw as unknown as DashboardData),
    projects: [house()], project_parts: [], project_reserve: 0, pinned_project: { project_profile_id: null, project_id: "maison" },
  };
  // Son PER sert aux projets : les tests comptent toute son épargne (le PER à part a les siens).
  camille.accounts.find((a) => a.id === "per")!.for_projects = true;
  sam = { ...structuredClone(samRaw as unknown as DashboardData), projects: [], project_parts: [], project_reserve: 0, pinned_project: null };
  samFails = false;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { profileId: string }) => {
    if (cmd === "get_all_data" && args.profileId === "sam" && !samFails) return sam;
    throw new Error(`unexpected ${cmd}`);
  });
});

/** Les plans une fois l'autre lu (ou sa lecture échouée). */
async function plansNow() {
  const { result } = renderHook(() => useProjectPlans());
  await waitFor(() => expect(invokeMock).toHaveBeenCalled());
  if (!samFails) await waitFor(() => expect(result.current.incomplete).toBe(false));
  else await waitFor(() => expect(result.current.incomplete).toBe(true));
  return result.current;
}

/** Épargne retenue au mois 0, relue dans le budget (sans revente). */
const savingsAt0 = (plan: { budget: (k: number) => number; principal: number }, notary = NOTARY) => plan.budget(0) * notary - plan.principal;

describe("useProjectPlans", () => {
  it("the pinned house gets a purchase budget from all of Camille's savings", async () => {
    const { plans, incomplete } = await plansNow();
    expect(incomplete).toBe(false);
    const plan = plans["camille:maison"];
    expect(plan.head).toMatchObject({ kind: "budget", month: "2029-06" });
    expect(plan.principal).toBeCloseTo(principalFor(2000, 0.04, 300), 6);
    expect(Math.round(plan.principal / 1000)).toBe(379);
    expect(plan.resale).toBe(0);
    expect(savingsAt0(plan)).toBeCloseTo(camille.net_worth.total_savings, 2);
    expect(plan.savings).toBeGreaterThan(camille.net_worth.total_savings);
  });

  it("an other project with 10 000 € of parts lowers the savings by 10 000; it gets no plan of its own", async () => {
    const before = (await plansNow()).plans["camille:maison"];
    camille.projects = [house(), montre];
    camille.project_parts = [part("camille", "montre", 10_000)];
    const { plans } = await plansNow();
    const after = plans["camille:maison"];
    expect(savingsAt0(before) - savingsAt0(after)).toBeCloseTo(10_000, 2);
    expect(before.savings - after.savings).toBeCloseTo(10_000, 2);
    expect(plans["camille:montre"]).toBeUndefined();
  });

  it("the reserve is not the pinned project's money", async () => {
    camille.project_reserve = 20_000;
    const { plans } = await plansNow();
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(camille.net_worth.total_savings - 20_000, 2);
  });

  it("a shared house pinned by the partner: no plan while the partner is unread (Review Focus 1)", async () => {
    camille.projects = [house({ shared: true })];
    camille.pinned_project = null;
    sam.pinned_project = { project_profile_id: "camille", project_id: "maison" };
    samFails = true;
    const unread = await plansNow();
    expect(unread.incomplete).toBe(true);
    expect(unread.plans["camille:maison"]).toBeUndefined();

    samFails = false;
    const read = await plansNow();
    expect(savingsAt0(read.plans["camille:maison"])).toBeCloseTo(sam.net_worth.total_savings, 2);
  });

  it("no plan while a part of the pinner points to the unread partner's project (it can't be set aside yet)", async () => {
    sam.projects = [project("cuisine", { amount: 8_000, month: "2027-03", shared: true })];
    camille.project_parts = [part("sam", "cuisine", 3_000)];
    samFails = true;
    expect((await plansNow()).plans["camille:maison"]).toBeUndefined();

    samFails = false;
    const { plans } = await plansNow();
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(camille.net_worth.total_savings - 3_000, 2);
  });

  it("a shared house pinned by both sums both savings, the partner's part on another project set aside", async () => {
    camille.projects = [house({ shared: true }), project("cuisine", { amount: 8_000, month: "2027-03", shared: true })];
    sam.pinned_project = { project_profile_id: "camille", project_id: "maison" };
    sam.project_parts = [part("camille", "cuisine", 3_000)];
    const { plans } = await plansNow();
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(camille.net_worth.total_savings + sam.net_worth.total_savings - 3_000, 2);
  });

  it("a non-pinner's parts on the pinned project count once", async () => {
    camille.projects = [house({ shared: true })];
    sam.project_parts = [part("camille", "maison", 4_000)];
    const { plans } = await plansNow();
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(camille.net_worth.total_savings + 4_000, 2);
  });

  it("each person's share: the pinner's savings, the partner's parts at no rate; the rhythm is their sum", async () => {
    camille.projects = [house({ shared: true })];
    sam.project_parts = [{ ...part("camille", "maison", 4_000), monthly: 350 }];
    const { plans } = await plansNow();
    const plan = plans["camille:maison"];
    expect(plan.by.map((b) => b.id)).toEqual(["camille", "sam"]);
    expect(plan.by[0].now).toBeCloseTo(camille.net_worth.total_savings, 2);
    expect(plan.by[1]).toEqual({ id: "sam", now: 4_000, monthly: 350 });
    expect(plan.monthly).toBeCloseTo(plan.by[0].monthly + 350, 6);
    expect(plan.savingsNow).toBeCloseTo(camille.net_worth.total_savings + 4_000, 2);
  });

  it("a PER stays out of projects by default: neither its balance nor its contributions", async () => {
    const all = (await plansNow()).plans["camille:maison"];
    camille.accounts.find((a) => a.id === "per")!.for_projects = null;
    const plan = (await plansNow()).plans["camille:maison"];
    const per = camille.projection.per_account.find((a) => a.account_id === "per")!;
    expect(savingsAt0(plan)).toBeCloseTo(camille.net_worth.total_savings - per.current_balance, 2);
    expect(plan.by[0].now).toBeCloseTo(camille.net_worth.total_savings - per.current_balance, 2);
    expect(all.by[0].monthly - plan.by[0].monthly).toBeCloseTo(per.monthly_avg_contribution, 0);
  });

  it("any account set out of projects is left out (assurance vie), like a PER", async () => {
    const all = (await plansNow()).plans["camille:maison"];
    camille.accounts.find((a) => a.id === "av")!.for_projects = false;
    const plan = (await plansNow()).plans["camille:maison"];
    const av = camille.projection.per_account.find((a) => a.account_id === "av")!;
    expect(savingsAt0(all) - savingsAt0(plan)).toBeCloseTo(av.current_balance, 2);
    expect(all.by[0].monthly - plan.by[0].monthly).toBeCloseTo(av.monthly_avg_contribution, 0);
  });

  it("parts held on an account out of projects: another project's don't lower the pinned savings, the pinned project's own count", async () => {
    camille.accounts.find((a) => a.id === "per")!.for_projects = false;
    const bare = savingsAt0((await plansNow()).plans["camille:maison"]);
    camille.projects = [house(), montre];
    camille.project_parts = [{ ...part("camille", "montre", 1_000), account_id: "per" }];
    expect(savingsAt0((await plansNow()).plans["camille:maison"])).toBeCloseTo(bare, 2);
    camille.project_parts = [{ ...part("camille", "maison", 1_000), account_id: "per" }];
    expect(savingsAt0((await plansNow()).plans["camille:maison"])).toBeCloseTo(bare + 1_000, 2);
  });

  it("ignores a pin on a done project, or on another's project that isn't shared (Review Focus 5)", async () => {
    camille.projects = [house(), project("vieux", { amount: 1_000, status: "done", done_at: "2026-11-30" })];
    camille.pinned_project = { project_profile_id: null, project_id: "vieux" };
    sam.pinned_project = { project_profile_id: "camille", project_id: "maison" };
    const { plans } = await plansNow();
    // Maison non épinglée, sans parts : rien d'épargné pour elle.
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(0, 6);
    expect(Object.keys(plans)).toEqual(["camille:maison"]);
  });

  it("an unpinned house takes only its parts, across people", async () => {
    camille.projects = [house({ shared: true })];
    camille.pinned_project = null;
    camille.project_parts = [part("camille", "maison", 5_000)];
    sam.project_parts = [part("camille", "maison", 2_500)];
    const { plans } = await plansNow();
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(7_500, 6);
  });

  it("net worth: the measure is net worth minus the parts of other projects, not of property ones", async () => {
    camille.projects = [
      project("patrimoine", { label: "Objectif patrimoine", kind: "net_worth", amount: 500_000, month: "2035-01" }),
      montre,
      house(),
    ];
    camille.project_parts = [part("camille", "montre", 10_000), part("camille", "maison", 5_000)];
    camille.pinned_project = { project_profile_id: null, project_id: "patrimoine" };
    const { plans } = await plansNow();
    const plan = plans["camille:patrimoine"];
    expect(plan.budget(0)).toBeCloseTo(camille.net_worth.total - 10_000, 2);
    expect(plan.head).toMatchObject({ kind: "gap", month: "2035-01" });
    expect(plan.principal).toBe(0);
    // La maison, non épinglée, garde ses parts.
    expect(savingsAt0(plans["camille:maison"])).toBeCloseTo(5_000, 6);
  });

  it("a spent (done) other project is no longer taken from the net-worth measure", async () => {
    camille.projects = [
      project("patrimoine", { label: "Objectif patrimoine", kind: "net_worth", amount: 500_000, month: "2035-01" }),
      { ...montre, status: "done", done_at: "2026-11-30" },
    ];
    camille.project_parts = [part("camille", "montre", 10_000)];
    camille.pinned_project = { project_profile_id: null, project_id: "patrimoine" };
    const { plans } = await plansNow();
    expect(plans["camille:patrimoine"].budget(0)).toBeCloseTo(camille.net_worth.total, 2);
  });

  it("changing the rate (data reloaded after set_projection_interest) changes the pinned house's budget", async () => {
    camille.projection_interest_enabled = true;
    camille.projection_interest_rate = 0.02;
    const low = (await plansNow()).plans["camille:maison"];
    camille = { ...camille, projection_interest_rate: 0.06 };
    const high = (await plansNow()).plans["camille:maison"];
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2029-06");
    expect(high.budget(0)).toBeCloseTo(low.budget(0), 6);
    expect(high.budget(k)).toBeGreaterThan(low.budget(k) + 100);
  });

  it("the « et si » apports move the projection, never a project's budget", async () => {
    const { result } = renderHook(() => {
      const members = useProjectionMembers();
      const { plans, incomplete } = usePlansOf(useProjectsView());
      return { members, plans, incomplete };
    });
    await waitFor(() => expect(result.current.incomplete).toBe(false));
    const before = result.current.plans["camille:maison"];
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2029-06");
    act(() => result.current.members.setApports("camille", 10_000));
    expect(result.current.members.apports.camille).toBe(10_000);
    const after = result.current.plans["camille:maison"];
    expect(after.budget(k)).toBe(before.budget(k));
    expect(after.head).toEqual(before.head);
  });

  it("a shared net-worth project measures the whole household", async () => {
    camille.projects = [project("patrimoine", { kind: "net_worth", amount: 500_000, month: "2035-01", shared: true })];
    camille.pinned_project = null;
    const { plans } = await plansNow();
    expect(plans["camille:patrimoine"].budget(0)).toBeCloseTo(camille.net_worth.total + sam.net_worth.total, 2);
  });

  it("resale of a co-owned flat sums both copies of a shared house", async () => {
    camille.projects = [house({ shared: true, sale: { profile_id: "camille", property_id: APPART } })];
    const own = resaleCurve(camille, APPART, 0)[0];
    const copy = resaleCurve(sam, APPART, 0)[0];
    expect(own).toBeGreaterThan(0);
    const { plans } = await plansNow();
    const plan = plans["camille:maison"];
    expect(plan.budget(0) * NOTARY - plan.principal - camille.net_worth.total_savings).toBeCloseTo(own + copy, 2);
  });

  it("no plan when the sold property's owner is unread", async () => {
    camille.projects = [house({ sale: { profile_id: "sam", property_id: APPART } })];
    samFails = true;
    const { plans } = await plansNow();
    expect(plans["camille:maison"]).toBeUndefined();
  });

  it("a price reached at the date but not today: some saving per month is still needed", async () => {
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2029-06");
    const free = (await plansNow()).plans["camille:maison"];
    camille.projects = [house({ amount: Math.floor(free.budget(k)) })]; // reached at the date only thanks to new savings
    const plan = (await plansNow()).plans["camille:maison"];
    expect(plan.head).toMatchObject({ kind: "gap" });
    expect((plan.head as { value: number }).value).toBeGreaterThanOrEqual(0);
    expect(plan.monthlyNeeded).toBeGreaterThan(0);
  });
  it("nothing needed when the loan covers the price", async () => {
    camille.projects = [house({ amount: 1_000 })];
    expect((await plansNow()).plans["camille:maison"].monthlyNeeded).toBeNull();
  });
  it("a higher rate lowers the saving needed per month", async () => {
    camille.projects = [house({ amount: 2_000_000 })];
    camille.projection_interest_enabled = true;
    camille.projection_interest_rate = 0.02;
    const low = (await plansNow()).plans["camille:maison"];
    camille = { ...camille, projection_interest_rate: 0.06 };
    const high = (await plansNow()).plans["camille:maison"];
    expect(high.monthlyNeeded!).toBeLessThan(low.monthlyNeeded!);
  });
  it("net worth: an amount reached at the date but not today still needs saving", async () => {
    camille.projects = [project("patrimoine", { kind: "net_worth", amount: 1, month: "2035-01" })];
    camille.pinned_project = { project_profile_id: null, project_id: "patrimoine" };
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2035-01");
    const p0 = (await plansNow()).plans["camille:patrimoine"];
    camille.projects = [project("patrimoine", { kind: "net_worth", amount: Math.floor(p0.budget(k)), month: "2035-01" })];
    expect((await plansNow()).plans["camille:patrimoine"].monthlyNeeded).toBeGreaterThan(0);
  });
  it("net worth, no interest: the measure grows with no new savings, so less is needed than with it held flat", async () => {
    camille.projection_interest_enabled = false;
    camille.projects = [project("patrimoine", { kind: "net_worth", amount: 1, month: "2035-01" })];
    camille.pinned_project = { project_profile_id: null, project_id: "patrimoine" };
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2035-01");
    const p0 = (await plansNow()).plans["camille:patrimoine"];
    camille.projects = [project("patrimoine", { kind: "net_worth", amount: Math.floor(p0.budget(k)), month: "2035-01" })];
    const plan = (await plansNow()).plans["camille:patrimoine"];
    expect(plan.monthlyNeeded).not.toBeNull();
    expect(plan.monthlyNeeded!).toBeLessThan(ceil10((plan.need! - plan.now) / k));
  });
  it("pinned house at 6 %: existing savings grow with no new deposits, so less is needed than with them held flat", async () => {
    camille.projection_interest_enabled = true;
    camille.projection_interest_rate = 0.06;
    const k = monthsBetween(todayLocalIso().slice(0, 7), "2029-06");
    const free = (await plansNow()).plans["camille:maison"];
    camille.projects = [house({ amount: Math.floor(free.budget(k)) })];
    const plan = (await plansNow()).plans["camille:maison"];
    const rm = Math.pow(1.06, 1 / 12) - 1;
    const A = (Math.pow(1 + rm, k) - 1) / rm;
    expect(plan.monthlyNeeded).not.toBeNull();
    expect(plan.monthlyNeeded!).toBeLessThan(ceil10((plan.need! - plan.now) / A));
  });
});
