import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { DashboardData, Household, Project, ProjectPart } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const project = (id: string, shared: boolean): Project => ({
  id, label: id, amount: 10_000, month: "2028-06", shared, keeps_value: true, status: "active", done_at: null, modified_at: "2026-12-01T00:00:00Z",
});
const part = (projectProfile: string, projectId: string, base: number): ProjectPart => ({
  project_profile_id: projectProfile, project_id: projectId, account_id: "livret-a", base_amount: base, base_month: "2026-12", monthly: 0,
  modified_at: "2026-12-01T00:00:00Z",
});
const data = (balance: number, projects: Project[], parts: ProjectPart[]): DashboardData => ({
  accounts: [{ id: "livret-a", label: "Livret A", initial_balance: balance, target: 0, color: "", target_history: {}, envelope_type: "livret_a" }],
  entries: [],
  projection: { per_account: [], total_current: balance, total_target: 0, estimated_target_date: null },
  projects, project_parts: parts, project_reserve: 0,
} as unknown as DashboardData);

let camille: DashboardData;
let sam: DashboardData;
const households = [{ id: "f", label: "f", parts: 2, declarants: [
  { profile_id: "camille", taxable_income: 0 }, { profile_id: "sam", taxable_income: 0 },
] }] as unknown as Household[];
const profiles = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];

let foyer = false;
vi.mock("../../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: foyer ? [{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }] : [{ profileId: "camille", data: camille }],
    households, profiles, reload: vi.fn(async () => ({ accounts: [], projection: null })),
  }),
}));
vi.mock("../../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../../ScopeContext")>()),
  useScope: () => (foyer
    ? { isFoyer: true, scope: { kind: "foyer", householdId: "f" } }
    : { isFoyer: false, scope: { kind: "profile", id: "camille" } }),
}));
import { useProjectsView } from "../useProjectsView";

beforeEach(() => {
  camille = data(5_000, [project("voyage", false)], [part("sam", "cuisine", 400)]);
  sam = data(5_000, [project("cuisine", true), project("velo", false)], [part("sam", "cuisine", 1_000)]);
  foyer = false;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { profileId: string }) => {
    if (cmd === "get_all_data" && args.profileId === "sam") return sam;
    throw new Error(`unexpected ${cmd}`);
  });
});

describe("useProjectsView", () => {
  it("personal view: own projects and the partner's shared ones, with the self contribution", async () => {
    const { result } = renderHook(() => useProjectsView());
    await waitFor(() => expect(result.current.view.projects.map((l) => l.key)).toEqual(["camille:voyage", "sam:cuisine"]));
    expect(result.current.selfId).toBe("camille");
    expect(result.current.isFoyer).toBe(false);
    expect(result.current.incomplete).toBe(false);
    const cuisine = result.current.view.projects.find((l) => l.key === "sam:cuisine")!;
    expect(cuisine.saved).toBe(1_400);
    expect(cuisine.byPerson).toEqual({ sam: 1_000, camille: 400 });
    expect(invokeMock).toHaveBeenCalledWith("get_all_data", { profileId: "sam" });
  });

  it("personal view without the partner's data: own projects still show", async () => {
    invokeMock.mockImplementation(async () => { throw new Error("offline"); });
    const { result } = renderHook(() => useProjectsView());
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(result.current.view.projects.map((l) => l.key)).toEqual(["camille:voyage"]);
    expect(result.current.view.people.camille.accounts["livret-a"].available).toBe(5_000);
    expect(result.current.incomplete).toBe(true);
  });

  it("onlyReferenced: reads the partner only when own parts point to one of their projects", async () => {
    const { result, unmount } = renderHook(() => useProjectsView({ onlyReferenced: true }));
    await waitFor(() => expect(result.current.view.projects.map((l) => l.key)).toContain("sam:cuisine"));
    unmount();
    invokeMock.mockClear();
    const own = camille.project_parts;
    camille.project_parts = [];
    try {
      renderHook(() => useProjectsView({ onlyReferenced: true }));
      await new Promise((r) => setTimeout(r, 20));
      expect(invokeMock).not.toHaveBeenCalled();
    } finally {
      camille.project_parts = own;
    }
  });

  it("foyer view: every member's projects from the loaded data, no extra read", () => {
    foyer = true;
    const { result } = renderHook(() => useProjectsView());
    expect(result.current.view.projects.map((l) => l.key)).toEqual(["camille:voyage", "sam:cuisine", "sam:velo"]);
    expect(result.current.people.map((p) => p.profileId)).toEqual(["camille", "sam"]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("returns each loaded person's raw data and the active pins; a pinned line comes first", async () => {
    sam.pinned_project = { project_profile_id: null, project_id: "cuisine" };
    const { result } = renderHook(() => useProjectsView());
    await waitFor(() => expect(result.current.view.projects.map((l) => l.key)).toEqual(["sam:cuisine", "camille:voyage"]));
    expect(result.current.data).toEqual({ camille, sam });
    expect([...result.current.pinned]).toEqual(["sam:cuisine"]);
    expect(result.current.view.projects.map((l) => l.pinned)).toEqual([true, false]);
  });

  it("ignores a pin on a done project or on the partner's project that isn't shared (Review Focus 5)", async () => {
    camille.projects = [...camille.projects!, { ...project("vieux", false), status: "done", done_at: "2026-11-30" }];
    camille.pinned_project = { project_profile_id: null, project_id: "vieux" };
    sam.pinned_project = { project_profile_id: "camille", project_id: "voyage" };
    const { result } = renderHook(() => useProjectsView());
    await waitFor(() => expect(result.current.data.sam).toBe(sam));
    expect(result.current.pinned.size).toBe(0);
    expect(result.current.view.projects.map((l) => [l.key, l.pinned])).toEqual([["camille:voyage", false], ["sam:cuisine", false]]);
  });

  it("onlyReferenced: also reads the partner for an own shared project, or a pin on their project", async () => {
    camille.project_parts = [];
    camille.projects = [project("voyage", true)];
    const shared = renderHook(() => useProjectsView({ onlyReferenced: true }));
    await waitFor(() => expect(shared.result.current.data.sam).toBe(sam));
    shared.unmount();

    camille.projects = [project("voyage", false)];
    camille.pinned_project = { project_profile_id: "sam", project_id: "cuisine" };
    invokeMock.mockClear();
    const pinned = renderHook(() => useProjectsView({ onlyReferenced: true }));
    await waitFor(() => expect([...pinned.result.current.pinned]).toEqual(["sam:cuisine"]));
    expect(invokeMock).toHaveBeenCalledWith("get_all_data", { profileId: "sam" });
    expect(pinned.result.current.incomplete).toBe(false);
  });
});
