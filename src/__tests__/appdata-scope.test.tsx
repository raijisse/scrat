import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";
import type { DashboardData, Household } from "../types";

vi.mock("../platform", () => ({ isTauri: true, isIOS: false }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = vi.fn<(cmd: string, args?: any) => Promise<any>>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => (invoke as any)(...a) }));

import { AppDataProvider, useAppData } from "../AppDataContext";
import { useScope, useWriteProfile } from "../ScopeContext";
import { SCOPE_KEY, setAppliedScope } from "../utils/scopeStore";
import { useReadOnly } from "../utils/offline";

const PROFILES = [
  { id: "regis", name: "Régis", color: "#7c3aed" },
  { id: "eva", name: "Eva", color: "#16a34a" },
];

const FOYER: Household = {
  id: "foyer-1", label: "Mon foyer", parts: 2,
  declarants: [
    { profile_id: "regis", taxable_income: 40000, ceiling_mode: "disabled" },
    { profile_id: "eva", taxable_income: 30000, ceiling_mode: "disabled" },
  ],
} as Household;

const emptyPerf = { m1: null, m3: null, y1: null, ytd: null, all: null };

/** DashboardData complet (mergeProfiles exige tous les champs). */
function data(total: number, opts: { currency?: string; households?: Household[] } = {}): DashboardData {
  return {
    accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "pea" }],
    entries: [],
    projection: { per_account: [], total_current: total, total_target: 0, estimated_target_date: null },
    snapshots: [], properties: [],
    net_worth: { total_savings: total, total_equity: 0, total, latent_exit_tax: 0, properties: [] },
    ultimate_target: null, currency: opts.currency ?? "EUR", badges: {}, positions: [], portfolios: {}, property_updates: [],
    portfolio_snapshots: {}, envelope_summaries: [], tax_savings: [], households: opts.households ?? [FOYER], ceiling_status: [],
    maturities: [], history: [], account_history: {}, account_returns: {}, period_perf: { ...emptyPerf },
    dividends_received: [],
  } as unknown as DashboardData;
}

type Ctx = ReturnType<typeof useAppData>;
const ctx: {
  current: Ctx | null; readOnly: boolean;
  scope: ReturnType<typeof useScope> | null; write: ReturnType<typeof useWriteProfile> | null;
} = { current: null, readOnly: false, scope: null, write: null };
function Probe() {
  ctx.current = useAppData();
  ctx.readOnly = useReadOnly();
  ctx.scope = useScope();
  ctx.write = useWriteProfile();
  return null;
}

/** byProfile : réponse (ou erreur) de get_all_data par profil (sans argument = courant). */
function mockBackend(byProfile: Record<string, DashboardData | Error>, current = "regis") {
  const state = { current };
  invoke.mockImplementation((cmd: string, args?: { profileId?: string }) => {
    if (cmd === "get_profiles") return Promise.resolve(PROFILES);
    if (cmd === "get_current_profile") return Promise.resolve(state.current);
    if (cmd === "set_current_profile") { state.current = args!.profileId!; return Promise.resolve(null); }
    if (cmd === "get_all_data") {
      const r = byProfile[args?.profileId ?? state.current];
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }
    return Promise.resolve(null);
  });
  return state;
}

const dataCalls = () => invoke.mock.calls.filter((c) => c[0] === "get_all_data");

async function mount() {
  await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
  return ctx.current!;
}

beforeEach(() => {
  invoke.mockReset();
  localStorage.clear();
  setAppliedScope(null);
  ctx.current = null;
});

describe("AppDataProvider — périmètre foyer | profil", () => {
  it("par défaut, foyer à deux déclarants du profil courant : fusion, ids préfixés, sans écriture", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.scope!.scope).toEqual({ kind: "foyer", householdId: "foyer-1" });
    expect(ctx.scope!.members.map((m) => m.id)).toEqual(["regis", "eva"]);
    expect(ctx.current!.netWorth!.total).toBe(1500);
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["regis:pea", "eva:pea"]);
    expect(ctx.current!.isCumul).toBe(true);
    expect(ctx.readOnly).toBe(true);
    expect(ctx.write!.canWrite).toBe(false);
    expect(ctx.write!.reason).toBe("foyer");
    expect(ctx.write!.chooseLabel).toBe("Choisir le profil");
  });

  it("sans foyer à deux déclarants : profil courant, ids bruts", async () => {
    mockBackend({ regis: data(1000, { households: [] }) });
    await mount();
    expect(ctx.scope!.scope).toEqual({ kind: "profile", id: "regis" });
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["pea"]);
    expect(ctx.write!.canWrite).toBe(true);
    expect(ctx.write!.profileId).toBe("regis");
    expect(dataCalls()).toHaveLength(1);
  });

  it("périmètre profil mémorisé : un seul profil chargé, même si un foyer existe", async () => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "regis" }));
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.scope!.isFoyer).toBe(false);
    expect(ctx.current!.netWorth!.total).toBe(1000);
    expect(dataCalls()).toHaveLength(1);
  });

  it("périmètre profil mémorisé ≠ profil courant du serveur : le choix de l'appareil l'emporte", async () => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "eva" }));
    const state = mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(state.current).toBe("eva");
    expect(ctx.current!.currentProfile).toBe("eva");
    expect(ctx.current!.netWorth!.total).toBe(500);
  });

  it("foyer mémorisé qui n'existe plus : retombe sur le défaut", async () => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "foyer", householdId: "disparu" }));
    mockBackend({ regis: data(1000, { households: [] }) });
    await mount();
    expect(ctx.scope!.scope).toEqual({ kind: "profile", id: "regis" });
  });

  it("setScope(profil) : profil courant changé, données de ce profil, choix mémorisé", async () => {
    const state = mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    await act(async () => { await ctx.scope!.setScope({ kind: "profile", id: "eva" }); });
    expect(state.current).toBe("eva");
    expect(ctx.current!.netWorth!.total).toBe(500);
    expect(ctx.current!.isCumul).toBe(false);
    expect(ctx.readOnly).toBe(false);
    expect(JSON.parse(localStorage.getItem(SCOPE_KEY)!)).toEqual({ kind: "profile", id: "eva" });
  });

  it("useWriteProfile().chooseProfile(id) bascule sur ce profil", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    await act(async () => { ctx.write!.chooseProfile("eva"); });
    expect(ctx.scope!.scope).toEqual({ kind: "profile", id: "eva" });
  });

  it("useWriteProfile().chooseProfile() sans id ouvre le sélecteur", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.scope!.chooserOpen).toBe(false);
    act(() => { ctx.write!.chooseProfile(); });
    expect(ctx.scope!.chooserOpen).toBe(true);
  });

  it("un membre en échec est exclu et signalé, le foyer reste affiché", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    mockBackend({ regis: data(1000), eva: new Error("boom") });
    await mount();
    expect(ctx.current!.foyerMissing).toEqual(["eva"]);
    expect(ctx.current!.netWorth!.total).toBe(1000);
    expect(ctx.current!.isCumul).toBe(true);
    err.mockRestore();
  });

  it("membre dans une autre devise : refusé, message posé", async () => {
    mockBackend({ regis: data(1000), eva: data(500, { currency: "USD" }) });
    await mount();
    expect(ctx.current!.foyerError).toBe("Foyer incomplet : Eva est en USD");
    expect(ctx.current!.netWorth!.total).toBe(1000);
  });

  it("résumés par profil connus après chargement du foyer (sélecteur)", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.scope!.summaries.regis.net).toBe(1000);
    expect(ctx.scope!.summaries.eva.net).toBe(500);
  });

  it("loadSummaries lit en arrière-plan les profils pas encore vus, sans changer l'affichage", async () => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "regis" }));
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.scope!.summaries.eva).toBeUndefined();
    await act(async () => { ctx.scope!.loadSummaries(); });
    expect(ctx.scope!.summaries.eva.net).toBe(500);
    expect(ctx.current!.netWorth!.total).toBe(1000);
  });

  it("forgetSummaries : un résumé oublié (écrit chez un autre profil) est relu à la prochaine ouverture du sélecteur", async () => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "regis" }));
    const backend = { regis: data(1000), eva: data(500) };
    mockBackend(backend);
    await mount();
    await act(async () => { ctx.scope!.loadSummaries(); });
    expect(ctx.scope!.summaries.eva.net).toBe(500);
    backend.eva = data(450);
    await act(async () => { ctx.scope!.loadSummaries(); });
    expect(ctx.scope!.summaries.eva.net).toBe(500);
    await act(async () => { ctx.scope!.forgetSummaries(["eva"]); });
    expect(ctx.scope!.summaries.eva).toBeUndefined();
    expect(ctx.scope!.summaries.regis.net).toBe(1000);
    await act(async () => { ctx.scope!.loadSummaries(); });
    expect(ctx.scope!.summaries.eva.net).toBe(450);
  });

  it("everLoaded : faux avant le 1er chargement, vrai après", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    mockBackend({ regis: data(1000, { households: [] }) });
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "get_all_data") await gate;
      return base(cmd, args);
    });
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.everLoaded).toBe(false);
    await act(async () => { release(); await gate; });
    expect(ctx.current!.everLoaded).toBe(true);
  });

  it("un rechargement pendant une écriture chez l'autre membre (writeAs) lit le bon profil", async () => {
    // writeAs bascule le profil courant le temps d'écrire chez l'autre : un
    // rechargement de fond (60 s) qui tombait là, sans profil explicite,
    // lisait le profil basculé et l'affichait comme le sien.
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "regis" }));
    const state = mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.current!.netWorth!.total).toBe(1000);
    state.current = "eva"; // bascule transitoire en cours
    await act(async () => { await ctx.current!.reload(); });
    expect(ctx.current!.netWorth!.total).toBe(1000);
    expect(dataCalls().every((c) => typeof c[1]?.profileId === "string" && c[1].profileId !== "")).toBe(true);
  });
});
