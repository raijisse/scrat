import { describe, it, expect } from "vitest";
import { partitionAccountsByCompletion, sortAccountsByProgressAsc } from "../accounts";
import type { Account, AccountProjection } from "../../types";

function makeAccount(id: string, target: number, color = "00ff9f"): Account {
  return {
    id,
    label: id.toUpperCase(),
    color,
    target,
    initial_balance: 0,
    target_history: {},
  } as Account;
}

function makeProj(id: string, current: number, target: number): AccountProjection {
  return {
    account_id: id,
    current_balance: current,
    target,
    estimated_target_date: null,
    monthly_avg_contribution: 0,
    monthly_avg_gain: 0,
    on_track: false,
  } as AccountProjection;
}

describe("sortAccountsByProgressAsc", () => {
  it("sorts by progress percentage ascending", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000), makeAccount("c", 10000)];
    const projs = [
      makeProj("a", 8000, 10000), // 80%
      makeProj("b", 2000, 10000), // 20%
      makeProj("c", 5000, 10000), // 50%
    ];
    const sorted = sortAccountsByProgressAsc(accounts, projs);
    expect(sorted.map((a) => a.id)).toEqual(["b", "c", "a"]);
  });

  it("places accounts without projection at the end", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000)];
    const projs = [makeProj("a", 5000, 10000)];
    const sorted = sortAccountsByProgressAsc(accounts, projs);
    expect(sorted.map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("does not mutate input array", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000)];
    const original = [...accounts];
    const projs = [makeProj("a", 9000, 10000), makeProj("b", 1000, 10000)];
    sortAccountsByProgressAsc(accounts, projs);
    expect(accounts).toEqual(original);
  });
});

describe("partitionAccountsByCompletion", () => {
  it("separates 100%+ from active accounts", () => {
    const accounts = [makeAccount("a", 10000), makeAccount("b", 10000), makeAccount("c", 10000)];
    const projs = [
      makeProj("a", 12000, 10000), // 120%
      makeProj("b", 5000, 10000),  // 50%
      makeProj("c", 10000, 10000), // 100%
    ];
    const { active, completed } = partitionAccountsByCompletion(accounts, projs);
    expect(active.map((a) => a.id)).toEqual(["b"]);
    expect(completed.map((a) => a.id)).toEqual(["a", "c"]);
  });

  it("treats missing projection as active (cannot be 100%)", () => {
    const accounts = [makeAccount("a", 10000)];
    const projs: AccountProjection[] = [];
    const { active, completed } = partitionAccountsByCompletion(accounts, projs);
    expect(active.map((a) => a.id)).toEqual(["a"]);
    expect(completed).toHaveLength(0);
  });

  it("treats zero-target projection as active (not completed)", () => {
    const accounts = [makeAccount("a", 0)];
    const projs = [makeProj("a", 0, 0)];
    const { active, completed } = partitionAccountsByCompletion(accounts, projs);
    expect(active).toHaveLength(1);
    expect(completed).toHaveLength(0);
  });
});
