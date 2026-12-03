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

/** La liste des profils ne répond que quand le test le décide : c'est le
 *  moment où l'app attend le serveur sans avoir encore lancé le chargement. */
function slowProfiles(profiles: { id: string; name: string; color: string }[], stored: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "get_current_profile") return Promise.resolve(stored);
    if (cmd === "get_profiles") return gate.then(() => [...profiles]);
    if (cmd === "get_all_data") return Promise.resolve(DATA);
    return Promise.resolve(null);
  });
  return () => release();
}

beforeEach(() => {
  invoke.mockReset();
  ctx.current = null;
});

describe("AppDataProvider — démarrage", () => {
  it("tant que le premier chargement n'est pas fini, l'app démarre ; ni chargée ni en chargement ne veut pas dire vide", async () => {
    const release = slowProfiles([{ id: "camille", name: "Camille", color: "#8b5cf6" }], "camille");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    // Le serveur n'a pas encore répondu : rien de chargé, aucun chargement lancé…
    expect(ctx.current!.everLoaded).toBe(false);
    expect(ctx.current!.loading).toBe(false);
    // … mais l'app est encore en train de démarrer.
    expect(ctx.current!.booting).toBe(true);
    await act(async () => { release(); });
    expect(ctx.current!.everLoaded).toBe(true);
    expect(ctx.current!.booting).toBe(false);
  });

  it("installation neuve (aucun profil) : le démarrage se termine quand même", async () => {
    const release = slowProfiles([], "");
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.booting).toBe(true);
    await act(async () => { release(); });
    expect(ctx.current!.everLoaded).toBe(false);
    expect(ctx.current!.booting).toBe(false);
  });

  it("serveur injoignable au démarrage : le démarrage se termine quand même", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "get_current_profile") return Promise.resolve("camille");
      return Promise.reject(new Error("offline"));
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(ctx.current!.everLoaded).toBe(false);
    expect(ctx.current!.booting).toBe(false);
    err.mockRestore();
  });
});
