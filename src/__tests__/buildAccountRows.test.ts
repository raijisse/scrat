import { describe, it, expect } from "vitest";
import { buildAccountRows, accountPerfPct } from "../utils/accountRows";
import type { Account, AccountProjection, MonthlySnapshot } from "../types";

const account: Account = {
  id: "livret-a",
  label: "Livret A",
  initial_balance: 5000,
  target: 10000,
  color: "#00d4ff",
  target_history: {},
  envelope_type: "livret_a",
};

const projection: AccountProjection = {
  account_id: "livret-a",
  current_balance: 5500,
  target: 10000,
  monthly_avg_contribution: 100,
  monthly_avg_gain: 0,
  estimated_target_date: null,
  on_track: true,
};

const snapshots: MonthlySnapshot[] = [
  { month: "2026-03", account_id: "livret-a", balance: 5200, total_contributions: 200, capital_gain: 0, progress_pct: 52 },
  { month: "2026-04", account_id: "livret-a", balance: 5400, total_contributions: 200, capital_gain: 0, progress_pct: 54 },
];

describe("buildAccountRows", () => {
  it("returns one row per account", () => {
    const rows = buildAccountRows([account], [projection], snapshots, "Régis");
    expect(rows).toHaveLength(1);
  });

  it("uses projection current_balance when available", () => {
    const rows = buildAccountRows([account], [projection], snapshots, "Régis");
    expect(rows[0].currentBalance).toBe(5500);
  });

  it("falls back to initial_balance when no projection exists", () => {
    const rows = buildAccountRows([account], [], snapshots, "Régis");
    expect(rows[0].currentBalance).toBe(5000);
  });

  it("computes progressPct as (currentBalance / target) * 100", () => {
    const rows = buildAccountRows([account], [projection], snapshots, "Régis");
    expect(rows[0].progressPct).toBeCloseTo(55, 1);
  });

  it("returns progressPct = 0 when target is 0", () => {
    const noTarget = { ...account, target: 0 };
    const rows = buildAccountRows([noTarget], [projection], snapshots, "Régis");
    expect(rows[0].progressPct).toBe(0);
  });

  it("computes lifetimeVersed from initial_balance + snapshot contributions when total_deposits is absent", () => {
    // initial_balance(5000) + sum of contributions(200+200 = 400) = 5400
    const rows = buildAccountRows([account], [projection], snapshots, "Régis");
    const expected = accountPerfPct(5500, 5400);
    expect(rows[0].perfPct).toBeCloseTo(expected ?? 0, 5);
  });

  it("uses total_deposits when present", () => {
    const withDeposits = { ...account, total_deposits: 4800 };
    const rows = buildAccountRows([withDeposits], [projection], snapshots, "Régis");
    const expected = accountPerfPct(5500, 4800);
    expect(rows[0].perfPct).toBeCloseTo(expected ?? 0, 5);
  });

  it("passes ownerName through to each row", () => {
    const rows = buildAccountRows([account], [projection], snapshots, "Régis");
    expect(rows[0].ownerName).toBe("Régis");
  });

  it("only uses snapshots belonging to the account for contributions sum", () => {
    const otherSnap: MonthlySnapshot = {
      month: "2026-03", account_id: "pea-1", balance: 1000, total_contributions: 9999, capital_gain: 0, progress_pct: 0,
    };
    const rows = buildAccountRows([account], [projection], [...snapshots, otherSnap], "Régis");
    const expected = accountPerfPct(5500, 5400);
    expect(rows[0].perfPct).toBeCloseTo(expected ?? 0, 5);
  });
});
