import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { DashboardData } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const q = (price: number, change_pct = 1) => ({ price, change_pct, currency: "EUR", updated_at: "17:35:00" });
const data = (watch: [string, string, string][], alerts: [string, "below" | "above", number][], extra: Partial<DashboardData> = {}): DashboardData => ({
  accounts: [], portfolios: {},
  watchlist: watch.map(([ticker, label, added_at]) => ({ ticker, label, added_at, modified_at: "" })),
  price_alerts: alerts.map(([ticker, direction, price]) => ({ ticker, direction, price, modified_at: "" })),
  market_quotes: Object.fromEntries(watch.map(([t]) => [t, q(100)])),
  ...extra,
} as unknown as DashboardData);

const camille = data([["SU.PA", "Schneider Electric", "2026-09-14"], ["TTE.PA", "TotalEnergies", "2026-10-05"]], [["TTE.PA", "below", 55]], {
  accounts: [{ id: "pea", label: "PEA Bourse Direct", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "pea" }],
  portfolios: { pea: { lines: [{ position: { id: "a", account_id: "pea", ticker: "AI.PA", label: "Air Liquide", shares: 11, avg_cost: 166, shares_history: [] }, current_price: 192.16, change_pct: 0.58, market_value: 2113.76, unrealized_gain: 287.76, unrealized_gain_pct: 15.8 }], total_cost: 0, total_value: 0, total_gain: 0, total_gain_pct: 0 } },
} as Partial<DashboardData>);
const sam = data([["SU.PA", "Schneider Electric", "2026-10-20"], ["AIR.PA", "Airbus", "2026-07-01"]], [["SU.PA", "above", 260]]);

let foyer = false;
vi.mock("../../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: foyer ? [{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }] : [{ profileId: "camille", data: camille }],
    profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
    reload: vi.fn(async () => ({ accounts: [], projection: null })),
  }),
}));
vi.mock("../../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../../ScopeContext")>()),
  useScope: () => (foyer ? { isFoyer: true, scope: { kind: "foyer", householdId: "f" } } : { isFoyer: false, scope: { kind: "profile", id: "camille" } }),
}));
import { resetCandles, useCandles, useMarket } from "../useMarket";

beforeEach(() => {
  foyer = false;
  resetCandles();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { ticker: string }) =>
    cmd === "get_candles" ? { ticker: args.ticker, currency: "EUR", candles: [{ date: "2026-11-13", open: 1, high: 1, low: 1, close: 1 }] } : null,
  );
});

describe("useMarket", () => {
  it("personal view: own followed stocks, held lines and alerts", () => {
    const { result } = renderHook(() => useMarket());
    expect(result.current.isFoyer).toBe(false);
    expect(result.current.followed.map((f) => [f.ticker, f.who, f.quote?.price])).toEqual([["SU.PA", ["camille"], 100], ["TTE.PA", ["camille"], 100]]);
    expect(result.current.held.map((h) => [h.ticker, h.accounts.map((a) => a.short)])).toEqual([["AI.PA", ["PEA"]]]);
    expect(result.current.alertsOf("TTE.PA")).toEqual([{ ticker: "TTE.PA", direction: "below", price: 55, modified_at: "", profileId: "camille" }]);
    expect(result.current.quoteOf("AI.PA")).toMatchObject({ price: 192.16, change_pct: 0.58 });
  });

  it("foyer view: a stock followed by both is one row with both people", () => {
    foyer = true;
    const { result } = renderHook(() => useMarket());
    expect(result.current.followed.map((f) => [f.ticker, f.who, f.addedAt])).toEqual([
      ["SU.PA", ["camille", "sam"], "2026-09-14"], ["TTE.PA", ["camille"], "2026-10-05"], ["AIR.PA", ["sam"], "2026-07-01"],
    ]);
    expect(result.current.alertsOf("SU.PA").map((a) => a.profileId)).toEqual(["sam"]);
  });

  it("an empty series (Yahoo down) is not kept: the next read asks again", async () => {
    invokeMock.mockImplementation(async (cmd: string, args: { ticker: string }) =>
      cmd === "get_candles" ? { ticker: args.ticker, currency: "", candles: [] } : null,
    );
    const first = renderHook(() => useCandles(["SU.PA"]));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    first.unmount();
    renderHook(() => useCandles(["SU.PA"]));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
  });

  it("candles are read once per ticker", async () => {
    const { result, rerender } = renderHook(({ t }) => useCandles(t), { initialProps: { t: ["SU.PA", "TTE.PA"] } });
    await waitFor(() => expect(result.current["TTE.PA"]?.candles).toHaveLength(1));
    rerender({ t: ["SU.PA", "TTE.PA"] });
    renderHook(() => useCandles(["SU.PA"]));
    expect(invokeMock.mock.calls.filter((c) => c[0] === "get_candles")).toHaveLength(2);
  });
});
