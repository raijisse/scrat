import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";

vi.mock("../platform", () => ({ isTauri: true, isIOS: false }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = vi.fn<(cmd: string, args?: any) => Promise<any>>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => (invoke as any)(...a) }));

import { AppDataProvider, useAppData } from "../AppDataContext";

const DATA = {
  accounts: [], entries: [], projection: null, snapshots: [], properties: [],
  net_worth: null, ultimate_target: null, currency: "EUR",
};

type Ctx = ReturnType<typeof useAppData>;
const ctx: { current: Ctx | null } = { current: null };
function Probe() {
  ctx.current = useAppData();
  return null;
}

function backend(profiles: { id: string; name: string; color: string }[], stored: string) {
  const state = { profiles: [...profiles], stored };
  invoke.mockImplementation((cmd: string, args?: { profileId?: string; id?: string; name?: string; color?: string }) => {
    if (cmd === "get_profiles") return Promise.resolve([...state.profiles]);
    if (cmd === "get_current_profile") return Promise.resolve(state.stored);
    if (cmd === "set_current_profile") { state.stored = args!.profileId!; return Promise.resolve(state.stored); }
    if (cmd === "add_profile") {
      const p = { id: args!.id!, name: args!.name!, color: args!.color! };
      state.profiles.push(p);
      return Promise.resolve(p);
    }
    if (cmd === "delete_profile") {
      state.profiles = state.profiles.filter((p) => p.id !== args!.profileId);
      return Promise.resolve({ deleted: args!.profileId, trash: "_trash/x" });
    }
    if (cmd === "get_all_data") return Promise.resolve(DATA);
    return Promise.resolve(null);
  });
  return state;
}

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
  invoke.mockReset();
  ctx.current = null;
});

describe("AppDataProvider — profils", () => {
  it("installation neuve : aucun profil, aucun chargement de données, profil courant vide", async () => {
    backend([], "");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.profilesLoaded).toBe(true);
    expect(ctx.current!.profiles).toEqual([]);
    expect(ctx.current!.currentProfile).toBe("");
    expect(calls("get_all_data")).toHaveLength(0);
    expect(ctx.current!.loadedProfile).toBeNull();
  });

  it("premier profil créé par l'onboarding, conjoint créé sans basculer dessus", async () => {
    const state = backend([], "");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    await act(async () => { await ctx.current!.createProfile("Camille"); });
    await act(async () => { await ctx.current!.createProfile("Camille", { switchTo: false }); });
    expect(state.profiles.map((p) => p.id)).toEqual(["camille", "camille-2"]);
    expect(ctx.current!.currentProfile).toBe("camille");
    expect(ctx.current!.loadedProfile).toBe("camille");
    expect(state.stored).toBe("camille");
  });

  it("profil mémorisé disparu : retombe sur le premier et le mémorise", async () => {
    const state = backend([{ id: "alice", name: "Alice", color: "#000" }, { id: "bob", name: "Bob", color: "#000" }], "zoe");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.currentProfile).toBe("alice");
    expect(state.stored).toBe("alice");
    expect(calls("get_all_data").length).toBeGreaterThan(0);
  });

  it("profil mémorisé valide : on le garde, sans réécriture", async () => {
    backend([{ id: "alice", name: "Alice", color: "#000" }, { id: "bob", name: "Bob", color: "#000" }], "bob");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.currentProfile).toBe("bob");
    expect(calls("set_current_profile")).toHaveLength(0);
  });

  it("refreshProfiles après suppression du profil courant : bascule sur un profil restant", async () => {
    const state = backend([{ id: "alice", name: "Alice", color: "#000" }, { id: "bob", name: "Bob", color: "#000" }], "bob");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    state.profiles = state.profiles.filter((p) => p.id !== "bob");
    await act(async () => { await ctx.current!.refreshProfiles(); });
    expect(ctx.current!.currentProfile).toBe("alice");
    expect(ctx.current!.profiles.map((p) => p.id)).toEqual(["alice"]);
    expect(ctx.current!.loadedProfile).toBe("alice");
  });
});
