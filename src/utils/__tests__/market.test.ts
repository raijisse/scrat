import { describe, it, expect } from "vitest";
import type { Account, Candle, Portfolio, PortfolioLine, Position } from "../../types";
import { alertHit, dayChange, heldRows, homeRows, movingAverage, sinceFollowed, yearStats } from "../market";

const candle = (date: string, close: number, extra: Partial<Candle> = {}): Candle => ({ date, open: close, high: close, low: close, close, ...extra });

describe("calculs de Marchés", () => {
  it("moving average over n closes, null before", () => {
    expect(movingAverage([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(movingAverage([1, 2], 3)).toEqual([null, null]);
  });

  it("day change from the live quote, else the last two closes", () => {
    const candles = [candle("2026-11-12", 100), candle("2026-11-13", 102)];
    expect(dayChange({ price: 103, change_pct: 1.5, currency: "EUR", updated_at: "" }, candles)).toEqual({ price: 103, pct: 1.5 });
    expect(dayChange(undefined, candles)).toEqual({ price: 102, pct: 2 });
  });

  it("since followed: from the close of the day added, or the next one", () => {
    const candles = [candle("2026-09-11", 200), candle("2026-09-15", 210), candle("2026-11-13", 231)];
    expect(sinceFollowed(candles, "2026-09-14", 231)).toBeCloseTo(10, 6);
    expect(sinceFollowed(candles, "2026-12-01", 231)).toBeNull();
  });

  it("one-year figures: change, high, low, gap to the 50-day average", () => {
    const candles = Array.from({ length: 60 }, (_, i) => candle(`2026-${String(Math.floor(i / 28) + 9).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, 100 + i, { high: 101 + i, low: 99 + i }));
    const s = yearStats(candles, 160);
    expect(s.change).toBeCloseTo(60, 6);
    expect(s.high!.high).toBe(160);
    expect(s.low!.low).toBe(99);
    expect(s.vsMa50).toBeCloseTo(((160 - 134.5) / 134.5) * 100, 6);
  });

  it("rows survive missing quotes and candles", () => {
    expect(dayChange(undefined, [])).toEqual({ price: null, pct: null });
    expect(sinceFollowed([], "2026-09-14", null)).toBeNull();
    expect(yearStats([], null)).toEqual({ change: null, high: null, low: null, vsMa50: null });
    expect(alertHit({ ticker: "X", direction: "below", price: 10, modified_at: "" }, null)).toBe(false);
  });

  it("an alert is hit at or past its threshold", () => {
    const below = { ticker: "X", direction: "below" as const, price: 55, modified_at: "" };
    expect([alertHit(below, 54.6), alertHit(below, 55), alertHit(below, 55.1)]).toEqual([true, true, false]);
    const above = { ...below, direction: "above" as const };
    expect([alertHit(above, 55.1), alertHit(above, 54)]).toEqual([true, false]);
  });

  it("the Accueil card: hit alerts first, then the biggest moves, four at most", () => {
    const r = (ticker: string, pct: number | null, hit = false) => ({ ticker, pct, hit });
    expect(homeRows([r("A", 0.5), r("B", -3), r("C", 1, true), r("D", 2), r("E", null), r("F", 0.1)]).map((x) => x.ticker)).toEqual(["C", "B", "D", "A"]);
  });
});

describe("lignes détenues regroupées par titre", () => {
  const account = (id: string, label: string, envelope_type: Account["envelope_type"]): Account => ({
    id, label, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type,
  });
  const position = (id: string, account_id: string, shares: number, avg_cost: number, ticker = "CW8.PA"): Position => ({
    id, account_id, ticker, label: "Amundi MSCI World", shares, avg_cost, shares_history: [],
  } as Position);
  const line = (p: Position, price: number): PortfolioLine => ({
    position: p, current_price: price, change_pct: 0.3, market_value: p.shares * price, unrealized_gain: p.shares * (price - p.avg_cost),
    unrealized_gain_pct: null,
  });
  const pf = (lines: PortfolioLine[]): Portfolio => ({ lines, total_cost: 0, total_value: 0, total_gain: 0, total_gain_pct: 0 } as Portfolio);

  it("one row per stock held on PEA and PER, summed, accounts listed", () => {
    const rows = heldRows([{
      profileId: "camille",
      accounts: [account("pea", "PEA Bourse Direct", "pea"), account("per", "PER Linxea", "per"), account("crypto", "Crypto", "other")],
      portfolios: {
        pea: pf([line(position("a", "pea", 25, 468), 711.81), line(position("b", "pea", 11, 166, "AI.PA"), 192.16)]),
        per: pf([line(position("c", "per", 8, 540), 711.81)]),
        crypto: pf([line({ ...position("d", "crypto", 0.02, 78000, "BTC-EUR"), label: "Bitcoin" }, 67000)]),
      },
    }]);
    expect(rows.map((r) => r.ticker)).toEqual(["CW8.PA", "AI.PA", "BTC-EUR"]);
    const cw8 = rows[0];
    expect(cw8.accounts.map((a) => a.short)).toEqual(["PEA", "PER"]);
    expect(cw8.shares).toBe(33);
    expect(cw8.value).toBeCloseTo(33 * 711.81, 6);
    expect(cw8.gain).toBeCloseTo(25 * (711.81 - 468) + 8 * (711.81 - 540), 6);
    expect(cw8.gainPct).toBeCloseTo((cw8.gain / (25 * 468 + 8 * 540)) * 100, 6);
    expect(rows[2].accounts[0].short).toBe("Crypto");
  });

  it("in a foyer, the same stock held by both people is one row with both", () => {
    const rows = heldRows([
      { profileId: "camille", accounts: [account("pea", "PEA", "pea")], portfolios: { pea: pf([line(position("a", "pea", 10, 100), 120)]) } },
      { profileId: "sam", accounts: [account("cto", "CTO", "cto")], portfolios: { cto: pf([line(position("b", "cto", 5, 110), 120)]) } },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].accounts.map((a) => [a.profileId, a.short])).toEqual([["camille", "PEA"], ["sam", "CTO"]]);
  });
});
