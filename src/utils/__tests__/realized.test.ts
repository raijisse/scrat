import { describe, it, expect } from "vitest";
import type { Account, OperationRecord, Portfolio } from "../../types";
import { ctoLatentLosses, lossCarryForward, realizedByAccount, saleResult } from "../realized";

const accounts = [{ id: "cto", envelope_type: "cto" }, { id: "pea", envelope_type: "pea" }] as Pick<Account, "id" | "envelope_type">[];

/** Vente telle que le serveur l'enregistre : l'effet avg_cost garde le PRU du jour. */
const sell = (date: string, shares: number, price: number, pru: number, account = "cto", position = "p1"): OperationRecord => ({
  id: `s-${date}-${price}`, kind: "sell", date, account_id: account,
  request: { kind: "sell", account_id: account, date, position_id: position, shares, price },
  effects: [
    { type: "shares", position_id: position, date, delta: -shares, row_created: true },
    { type: "avg_cost", position_id: position, before: pru, after: pru, basis: 0, shares: 100 },
  ],
  created_at: `${date}T10:00:00Z`, modified_at: `${date}T10:00:00Z`,
});
const dividend = (date: string, amount: number, account = "cto"): OperationRecord => ({
  id: `d-${date}`, kind: "dividend", date, account_id: account,
  request: { kind: "dividend", account_id: account, date, amount },
  effects: [], created_at: `${date}T10:00:00Z`, modified_at: `${date}T10:00:00Z`,
});

describe("plus et moins-values réalisées des comptes-titres", () => {
  it("une vente rend parts × (cours − PRU du jour de la vente)", () => {
    expect(saleResult(sell("2026-03-01", 10, 120, 100))).toBe(200);
    expect(saleResult(sell("2026-03-01", 10, 80, 100))).toBe(-200);
    expect(saleResult(dividend("2026-03-01", 50))).toBeNull();
  });
  it("sans effet de PRU (journal ancien), le PRU actuel de la ligne", () => {
    const op = { ...sell("2026-03-01", 10, 120, 100), effects: [] };
    expect(saleResult(op, [{ id: "p1", avg_cost: 90 }])).toBe(300);
  });
  it("par CTO et par année : gains, pertes, dividendes encaissés ; le PEA n'y est pas", () => {
    const ops = [
      sell("2026-03-01", 10, 120, 100), sell("2026-06-01", 5, 70, 100), dividend("2026-07-01", 42.5),
      sell("2025-03-01", 10, 200, 100), sell("2026-03-01", 10, 200, 100, "pea"),
    ];
    expect(realizedByAccount(accounts, ops, "2026").get("cto")).toEqual({ gains: 200, losses: 150, dividends: 42.5 });
    expect(realizedByAccount(accounts, ops, "2026").has("pea")).toBe(false);
  });
});

describe("moins-values en report", () => {
  it("une année nette en perte se reporte et s'impute sur les gains suivants", () => {
    const ops = [sell("2022-05-01", 10, 50, 100), sell("2024-05-01", 10, 120, 100)];
    // 2022 : −500 ; 2024 : +200 imputés → reste 300 au 1er janvier 2026.
    expect(lossCarryForward(accounts, ops, 2026)).toBe(300);
    // L'année en cours ne compte pas encore.
    expect(lossCarryForward(accounts, [...ops, sell("2026-02-01", 10, 200, 100)], 2026)).toBe(300);
  });
  it("perdue après dix ans, les plus anciennes imputées d'abord", () => {
    const ops = [sell("2014-05-01", 10, 50, 100), sell("2016-05-01", 10, 70, 100), sell("2020-05-01", 10, 140, 100)];
    // 2014 : −500, 2016 : −300 ; 2020 : +400 → 2014 tombe à 100, 2016 reste 300.
    expect(lossCarryForward(accounts, ops, 2024)).toBe(400);
    // Au 1er janvier 2025, le reliquat de 2014 (plus de dix ans) est perdu.
    expect(lossCarryForward(accounts, ops, 2025)).toBe(300);
  });
});

describe("moins-values latentes des CTO", () => {
  it("somme des lignes en perte, détenues", () => {
    const line = (gain: number, shares = 1) => ({ position: { shares }, unrealized_gain: gain });
    const portfolios = {
      cto: { lines: [line(-300), line(500), line(-50, 0)] },
      pea: { lines: [line(-1000)] },
    } as unknown as Record<string, Pick<Portfolio, "lines">>;
    expect(ctoLatentLosses(accounts, portfolios)).toBe(300);
  });
});
