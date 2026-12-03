import { describe, it, expect } from "vitest";
import { allocate, inReserve, monthsBetween, plannedPart, projectKey } from "../projects";

const la = { id: "la", envelope_type: "livret_a" } as const;
const ldds = { id: "ldds", envelope_type: "ldds" } as const;
const pea = { id: "pea", envelope_type: "pea" } as const;

describe("allocate", () => {
  it("splits Régis's example: reserve, montre, maison, nothing available", () => {
    const s = allocate({
      accounts: [la], balance: { la: 22950 }, reserve: 20000,
      claims: [{ projectKey: "r:montre", accountId: "la", planned: 1000 }, { projectKey: "r:maison", accountId: "la", planned: 1950 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 20000, parts: { "r:montre": 1000, "r:maison": 1950 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 0, byAccount: {} });
  });

  it("counts the reserve on the savings group, not account by account", () => {
    const s = allocate({
      accounts: [la, ldds], balance: { la: 15000, ldds: 10000 }, reserve: 20000,
      claims: [{ projectKey: "r:m", accountId: "la", planned: 3000 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 12000, parts: { "r:m": 3000 }, available: 0 });
    expect(s.accounts.ldds).toEqual({ reserve: 8000, parts: {}, available: 2000 });
  });

  it("serves the nearest project first and reports what is missing", () => {
    const s = allocate({
      accounts: [la], balance: { la: 21200 }, reserve: 20000,
      claims: [{ projectKey: "r:near", accountId: "la", planned: 1000 }, { projectKey: "r:far", accountId: "la", planned: 400 }],
    });
    expect(s.accounts.la.parts).toEqual({ "r:near": 1000, "r:far": 200 });
    expect(s.shortfall.livrets).toBe(200);
  });

  it("keeps the reserve whole before any project when money drops", () => {
    const s = allocate({ accounts: [la], balance: { la: 19000 }, reserve: 20000, claims: [{ projectKey: "r:m", accountId: "la", planned: 1000 }] });
    expect(s.accounts.la).toEqual({ reserve: 19000, parts: { "r:m": 0 }, available: 0 });
    expect(s.shortfall.livrets).toBe(2000);
  });

  it("gives no reserve role to a PEA and reports its own shortfall", () => {
    const s = allocate({ accounts: [pea], balance: { pea: 500 }, reserve: 20000, claims: [{ projectKey: "r:m", accountId: "pea", planned: 800 }] });
    expect(s.accounts.pea).toEqual({ reserve: 0, parts: { "r:m": 500 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 20000, byAccount: { pea: 300 } });
  });

  it("never goes below zero", () => {
    const s = allocate({
      accounts: [la, pea], balance: { la: -50, pea: -10 }, reserve: 0,
      claims: [{ projectKey: "r:m", accountId: "la", planned: 100 }, { projectKey: "r:n", accountId: "pea", planned: 100 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 0, parts: { "r:m": 0 }, available: 0 });
    expect(s.accounts.pea).toEqual({ reserve: 0, parts: { "r:n": 0 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 100, byAccount: { pea: 100 } });
  });

  it("skips claims on unknown accounts", () => {
    const s = allocate({ accounts: [la], balance: { la: 1000 }, reserve: 0, claims: [{ projectKey: "r:m", accountId: "gone", planned: 500 }] });
    expect(Object.keys(s.accounts)).toEqual(["la"]);
    expect(s.accounts.la).toEqual({ reserve: 0, parts: {}, available: 1000 });
    expect(s.shortfall).toEqual({ livrets: 0, byAccount: {} });
  });

  it("rounds every amount to the cent", () => {
    const s = allocate({ accounts: [la], balance: { la: 100.005 }, reserve: 0, claims: [{ projectKey: "r:m", accountId: "la", planned: 33.333 }] });
    expect(s.accounts.la).toEqual({ reserve: 0, parts: { "r:m": 33.33 }, available: 66.67 });
  });
});

describe("plannedPart", () => {
  it("plans the monthly only up to the account's last reading", () => {
    const part = { base_amount: 1000, base_month: "2026-12", monthly: 200 };
    expect(plannedPart(part, "2026-12-15")).toBe(1000);
    expect(plannedPart(part, "2027-01-20")).toBe(1200);
    expect(plannedPart(part, "2027-02-03")).toBe(1400);
    expect(plannedPart(part, "2026-10-01")).toBe(1000);
    expect(plannedPart(part, null)).toBe(1000);
  });
});

describe("helpers", () => {
  it("counts livrets and cash 'other' accounts in the reserve, not the PEL", () => {
    expect(inReserve({ envelope_type: "livret_a" })).toBe(true);
    expect(inReserve({ envelope_type: "ldds" })).toBe(true);
    expect(inReserve({ envelope_type: "lep" })).toBe(true);
    expect(inReserve({ envelope_type: "other", asset_class: "cash" })).toBe(true);
    expect(inReserve({ envelope_type: "other", asset_class: "stocks" })).toBe(false);
    expect(inReserve({ envelope_type: "other" })).toBe(false);
    expect(inReserve({ envelope_type: "pel" })).toBe(false);
    expect(inReserve({ envelope_type: "pea" })).toBe(false);
  });

  it("counts whole months between two « AAAA-MM », never below 0", () => {
    expect(monthsBetween("2026-11", "2027-02")).toBe(3);
    expect(monthsBetween("2026-11", "2026-11")).toBe(0);
    expect(monthsBetween("2027-02", "2026-11")).toBe(0);
  });

  it("keys a project by its profile like foyer ids", () => {
    expect(projectKey("sam", "p1")).toBe("sam:p1");
  });
});
