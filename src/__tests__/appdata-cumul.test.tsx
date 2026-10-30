import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";
import type { DashboardData } from "../types";

vi.mock("../platform", () => ({ isTauri: true, isIOS: false }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = vi.fn<(cmd: string, args?: any) => Promise<any>>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => (invoke as any)(...a) }));

import { AppDataProvider, useAppData } from "../AppDataContext";
import { getExtraProfiles, setExtraProfiles, setDataMerged } from "../utils/cumulStore";
import { useReadOnly } from "../utils/offline";

const PROFILES = [
  { id: "regis", name: "Régis", color: "#7c3aed" },
  { id: "eva", name: "Eva", color: "#16a34a" },
];

const emptyPerf = { m1: null, m3: null, y1: null, ytd: null, all: null };

/** DashboardData complet (mergeProfiles exige tous les champs). */
function data(total: number, currency = "EUR"): DashboardData {
  return {
    accounts: [{ id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "pea" }],
    entries: [],
    projection: { per_account: [], total_current: total, total_target: 0, estimated_target_date: null },
    snapshots: [], properties: [],
    net_worth: { total_savings: total, total_equity: 0, total, latent_exit_tax: 0, properties: [] },
    ultimate_target: null, currency, badges: {}, positions: [], portfolios: {}, property_updates: [],
    portfolio_snapshots: {}, envelope_summaries: [], tax_savings: [], households: [], ceiling_status: [],
    maturities: [], history: [], account_history: {}, account_returns: {}, period_perf: { ...emptyPerf },
    dividends_received: [],
  } as unknown as DashboardData;
}

type Ctx = ReturnType<typeof useAppData>;
const ctx: { current: Ctx | null; readOnly: boolean } = { current: null, readOnly: false };
function Probe() {
  ctx.current = useAppData();
  ctx.readOnly = useReadOnly();
  return null;
}

/** byProfile : réponse (ou erreur) de get_all_data par profileId. */
function mockBackend(byProfile: Record<string, DashboardData | Error>) {
  invoke.mockImplementation((cmd: string, args?: { profileId?: string }) => {
    if (cmd === "get_profiles") return Promise.resolve(PROFILES);
    if (cmd === "get_current_profile") return Promise.resolve("regis");
    if (cmd === "set_current_profile") return Promise.resolve(null);
    if (cmd === "get_all_data") {
      const r = byProfile[args?.profileId ?? "regis"];
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }
    return Promise.resolve(null);
  });
}

const fetchedProfiles = () =>
  invoke.mock.calls.filter((c) => c[0] === "get_all_data").map((c) => c[1]?.profileId);

async function mount() {
  await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
  return ctx.current!;
}

beforeEach(() => {
  invoke.mockReset();
  localStorage.clear();
  setExtraProfiles([]);
  setDataMerged(false);
  ctx.current = null;
});

describe("AppDataProvider — cumul de profils", () => {
  it("en cumul, charge chaque profil et expose les données fusionnées", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(invoke).toHaveBeenCalledWith("get_all_data", { profileId: "regis" });
    expect(invoke).toHaveBeenCalledWith("get_all_data", { profileId: "eva" });
    expect(ctx.current!.netWorth?.total).toBe(1500);
    expect(ctx.current!.isCumul).toBe(true);
    expect(ctx.current!.cumulProfiles).toEqual(["regis", "eva"]);
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["regis:pea", "eva:pea"]);
  });

  it("exclut un profil dont le fetch échoue et le signale", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: new Error("Load failed") });
    await mount();
    expect(ctx.current!.cumulMissing).toEqual(["eva"]);
    expect(ctx.current!.netWorth?.total).toBe(1000);
    expect(ctx.current!.isCumul).toBe(true);
  });

  it("devise différente → retire le profil du cumul et pose cumulError", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500, "USD") });
    await mount();
    expect(ctx.current!.cumulError).toBe("Cumul impossible : Eva est en USD");
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.current!.isCumul).toBe(false);
    expect(ctx.current!.netWorth?.total).toBe(1000);
  });

  it("ignore les ids inconnus du store", async () => {
    setExtraProfiles(["fantome"]);
    mockBackend({ regis: data(1000) });
    await mount();
    expect(fetchedProfiles()).not.toContain("fantome");
    expect(ctx.current!.isCumul).toBe(false);
    expect(getExtraProfiles()).toEqual([]);
  });

  it("switchProfile vide le cumul", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.current!.isCumul).toBe(true);
    await act(async () => { await ctx.current!.switchProfile("eva"); });
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.current!.isCumul).toBe(false);
  });

  it("toggleProfileInCumul(courant) est sans effet", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    act(() => { ctx.current!.toggleProfileInCumul("regis"); });
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.current!.isCumul).toBe(false);
    // et un autre profil, lui, entre puis sort du cumul
    await act(async () => { ctx.current!.toggleProfileInCumul("eva"); });
    expect(getExtraProfiles()).toEqual(["eva"]);
    expect(ctx.current!.netWorth?.total).toBe(1500);
    await act(async () => { ctx.current!.exitCumul(); });
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.current!.netWorth?.total).toBe(1000);
  });

  it("pas de rappel « nouvelle année » en cumul", async () => {
    const prevYear = new Date().getFullYear() - 1;
    const withHistory = { ...data(1000), history: [{ date: `${prevYear}-06-01`, total: 1000 }] } as DashboardData;
    setExtraProfiles(["eva"]);
    mockBackend({ regis: withHistory, eva: data(500) });
    await mount();
    expect(ctx.current!.showNewYear).toBe(false);
    // contrôle : le même profil seul déclenche bien le rappel
    await act(async () => { ctx.current!.exitCumul(); });
    expect(ctx.current!.showNewYear).toBe(true);
  });

  it("useReadOnly vrai en cumul", async () => {
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    expect(ctx.readOnly).toBe(false);
    await act(async () => { ctx.current!.toggleProfileInCumul("eva"); });
    expect(ctx.readOnly).toBe(true);
  });

  /** Sortie du cumul : tant que les données mono-profil ne sont pas là, les
   *  écrans affichent encore des ids préfixés → lecture seule maintenue. */
  function deferNextSingleLoad() {
    let resolve!: (d: DashboardData) => void;
    let reject!: (e: Error) => void;
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation((cmd: string, args?: { profileId?: string }) => {
      if (cmd === "get_all_data" && !args?.profileId) {
        invoke.mockImplementation(base);
        return new Promise<DashboardData>((res, rej) => { resolve = res; reject = rej; });
      }
      return base(cmd, args);
    });
    return { resolve: (d: DashboardData) => resolve(d), reject: (e: Error) => reject(e) };
  }

  it("exitCumul : reste en lecture seule tant que le reload mono-profil n'a pas abouti", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    const pending = deferNextSingleLoad();
    await act(async () => { ctx.current!.exitCumul(); });
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["regis:pea", "eva:pea"]);
    expect(ctx.readOnly).toBe(true);
    expect(ctx.current!.isCumul).toBe(true);
    await act(async () => { pending.resolve(data(1000)); });
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["pea"]);
    expect(ctx.readOnly).toBe(false);
    expect(ctx.current!.isCumul).toBe(false);
  });

  it("exitCumul : reload en échec → données fusionnées conservées, toujours lecture seule", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    const pending = deferNextSingleLoad();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => { ctx.current!.exitCumul(); });
    await act(async () => { pending.reject(new Error("Load failed")); });
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["regis:pea", "eva:pea"]);
    expect(ctx.readOnly).toBe(true);
    expect(ctx.current!.isCumul).toBe(true);
    // « Revenir à … » du bandeau retente le chargement mono-profil
    await act(async () => { ctx.current!.exitCumul(); });
    expect(ctx.current!.accounts.map((a) => a.id)).toEqual(["pea"]);
    expect(ctx.readOnly).toBe(false);
    quiet.mockRestore();
  });

  it("switchProfile depuis le cumul : lecture seule jusqu'aux données du nouveau profil", async () => {
    setExtraProfiles(["eva"]);
    mockBackend({ regis: data(1000), eva: data(500) });
    await mount();
    const pending = deferNextSingleLoad();
    let done!: Promise<void>;
    await act(async () => { done = ctx.current!.switchProfile("eva"); });
    expect(getExtraProfiles()).toEqual([]);
    expect(ctx.readOnly).toBe(true);
    await act(async () => { pending.resolve(data(500)); await done; });
    expect(ctx.readOnly).toBe(false);
    expect(ctx.current!.isCumul).toBe(false);
  });
});
