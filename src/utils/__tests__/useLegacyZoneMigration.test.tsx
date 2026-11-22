import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
const reload = vi.fn();
let app: Record<string, unknown>;
let blocked = false;
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useWriteProfile: () => ({ blocked }),
}));

import { useLegacyZoneMigration } from "../useLegacyZoneMigration";

const line = (ticker: string) => ({ position: { ticker } });
const world = [{ zone: "Amérique du Nord", weight: 0.7 }, { zone: "Europe", weight: 0.3 }];

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockReset().mockResolvedValue(true);
  reload.mockReset().mockResolvedValue(undefined);
  blocked = false;
  localStorage.setItem("scrat:tickerGeoOverrides", JSON.stringify({ "DCAM.PA": world, "CW8.PA": world }));
});

describe("useLegacyZoneMigration", () => {
  it("en foyer, envoie les zones de l'appareil à chaque titulaire, sauf celles déjà sur le serveur", async () => {
    app = {
      everLoaded: true, isCumul: true, loadedProfile: "regis", reload,
      portfolios: { "regis:pea": { lines: [line("DCAM.PA"), line("CW8.PA")] }, "eva:cto": { lines: [line("DCAM.PA")] } },
      tickerZones: { "regis:CW8.PA": [{ zone: "Europe", weight: 1 }] },
    };
    renderHook(() => useLegacyZoneMigration());
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(invokeMock.mock.calls).toEqual([
      ["set_ticker_zones", { profileId: "regis", ticker: "DCAM.PA", zones: world }],
      ["set_ticker_zones", { profileId: "eva", ticker: "DCAM.PA", zones: world }],
    ]);
    expect(JSON.parse(localStorage.getItem("scrat:tickerGeoMigrated")!).sort()).toEqual(["eva|DCAM.PA", "regis|CW8.PA", "regis|DCAM.PA"]);
  });

  it("ne fait rien hors ligne ou en lecture seule", async () => {
    blocked = true;
    app = { everLoaded: true, isCumul: false, loadedProfile: "regis", reload, portfolios: { pea: { lines: [line("DCAM.PA")] } }, tickerZones: {} };
    renderHook(() => useLegacyZoneMigration());
    await new Promise((r) => setTimeout(r, 0));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("un échec ne marque rien : la reprise se retentera", async () => {
    invokeMock.mockRejectedValue(new Error("500"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    app = { everLoaded: true, isCumul: false, loadedProfile: "regis", reload, portfolios: { pea: { lines: [line("DCAM.PA")] } }, tickerZones: {} };
    renderHook(() => useLegacyZoneMigration());
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(localStorage.getItem("scrat:tickerGeoMigrated")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
