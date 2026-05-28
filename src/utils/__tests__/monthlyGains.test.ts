import { describe, it, expect } from "vitest";
import { computeMonthlyGains } from "../monthlyGains";
import type { Account, MonthlySnapshot } from "../../types";

function snap(account_id: string, month: string, balance: number, contributions = 0): MonthlySnapshot {
  return { month, account_id, balance, total_contributions: contributions, capital_gain: 0, progress_pct: 0 };
}

function acct(id: string, initial_balance = 0): Account {
  return { id, label: id, initial_balance, target: 0, color: "000000", target_history: {} } as Account;
}

describe("computeMonthlyGains", () => {
  it("matches legacy capital_gain for an account with no positions", () => {
    const snapshots = [snap("livret", "2026-04", 1000), snap("livret", "2026-05", 1300, 200)];
    const accounts = [acct("livret")];
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, {});
    expect(gain).toBe(100);
  });

  it("absorbs a cash->shares conversion as ~0 instead of a fake loss", () => {
    const snapshots = [snap("pea", "2026-04", 2250), snap("pea", "2026-05", 691, 425)];
    const accounts = [acct("pea")];
    const portfolioSnapshots = { "2026-04_pea": 12338 };
    const livePortfolioValues = { pea: 14000 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, portfolioSnapshots, livePortfolioValues);
    expect(gain).toBeCloseTo(-322, 5);
  });

  it("uses 0 for a missing previous portfolio snapshot", () => {
    const snapshots = [snap("pea", "2026-04", 2250), snap("pea", "2026-05", 2300, 0)];
    const accounts = [acct("pea")];
    const livePortfolioValues = { pea: 500 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, livePortfolioValues);
    expect(gain).toBe(550);
  });

  it("falls back to account.initial_balance when no prev snapshot exists", () => {
    const snapshots = [snap("new", "2026-05", 1200, 100)];
    const accounts = [acct("new", 1000)];
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, {});
    expect(gain).toBe(100);
  });

  it("sums across accounts, skipping accounts with no snapshot this month", () => {
    const snapshots = [
      snap("livret", "2026-04", 1000),
      snap("livret", "2026-05", 1300, 200),
      snap("pea", "2026-04", 500),
      snap("pea", "2026-05", 200, 0),
      snap("idle", "2026-04", 800),
    ];
    const accounts = [acct("livret"), acct("pea"), acct("idle")];
    const portfolioSnapshots = { "2026-04_pea": 1000 };
    const livePortfolioValues = { pea: 1400 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, portfolioSnapshots, livePortfolioValues);
    expect(gain).toBe(200);
  });
});
