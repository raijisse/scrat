import { describe, it, expect } from "vitest";
import { aggregateRows, type AccountRowData } from "../accountRows";
import type { Account, DailyPoint } from "../../types";

const row = (id: string, label: string, envelope_type: string, bal: number, extra: Partial<Account> = {}, owner = "R"): AccountRowData => ({
  account: { id, label, envelope_type, color: "fff", initial_balance: bal, target: 500, ...extra } as unknown as Account,
  currentBalance: bal, progressPct: 40, perfPct: 10, ownerName: owner, gainEur: bal / 10, lifetimeVersed: bal - bal / 10,
});
const pt = (date: string, total: number): DailyPoint => ({ date, total });

describe("aggregateRows", () => {
  it("regroupe par envelope_type", () => {
    const { rows } = aggregateRows([
      row("a:1", "PEA Régis", "pea", 1000), row("a:2", "PEA Emma", "pea", 2000), row("a:3", "AV", "assurance_vie", 500),
    ], {});
    expect(rows).toHaveLength(2);
    const pea = rows[0];
    expect(pea.account.id).toBe("agg:pea");
    expect(pea.account.label).toBe("PEA");
    expect(pea.currentBalance).toBe(3000);
    expect(pea.ownerName).toBe("2 comptes");
    expect(pea.gainEur).toBe(300);
    expect(pea.lifetimeVersed).toBe(2700);
    // objectif = somme des objectifs (500 + 500), progression = solde / objectif
    expect(pea.account.target).toBe(1000);
    expect(pea.progressPct).toBe(300);
  });

  it("objectif nul quand aucun compte du groupe n'en a", () => {
    const { rows } = aggregateRows([
      row("a:1", "PEA Régis", "pea", 1000, { target: 0 }), row("b:1", "PEA Emma", "pea", 2000, { target: 0 }),
    ], {});
    expect(rows[0].account.target).toBe(0);
    expect(rows[0].progressPct).toBe(0);
  });

  it("other et crypto regroupés par libellé normalisé", () => {
    const { rows } = aggregateRows([
      row("a:1", "Compte courant", "other", 100),
      row("b:1", "compte courant", "other", 50),
      row("a:2", "Livret Jeune", "other", 10),
      row("a:3", "Binance", "other", 5, { asset_class: "crypto" }),
      row("b:3", "binance", "other", 7, { asset_class: "crypto" }),
    ], {});
    expect(rows.map((r) => r.account.id)).toEqual(["agg:label:compte courant", "agg:label:livret jeune", "agg:label:binance"]);
    expect(rows[0].account.label).toBe("Compte courant");
    expect(rows[0].currentBalance).toBe(150);
    expect(rows[2].currentBalance).toBe(12);
  });

  it("une seule ligne dans le groupe → ownerName vide", () => {
    const { rows } = aggregateRows([row("a:1", "PEA", "pea", 1000)], {});
    expect(rows[0].ownerName).toBe("");
  });

  it("histories : sparkline = somme step-hold des historiques du groupe", () => {
    const { histories } = aggregateRows(
      [row("a:1", "PEA", "pea", 1), row("b:1", "PEA", "pea", 1)],
      { "a:1": [pt("2026-01-01", 10), pt("2026-01-03", 20)], "b:1": [pt("2026-01-02", 5)] },
    );
    expect(histories["agg:pea"]).toEqual([pt("2026-01-01", 10), pt("2026-01-02", 15), pt("2026-01-03", 25)]);
    expect(histories["a:1"]).toBeUndefined();
  });

  it("ordre conservé : ordre de première apparition", () => {
    const { rows } = aggregateRows([
      row("1", "x", "cto", 1), row("2", "x", "pea", 1), row("3", "x", "cto", 1),
    ], {});
    expect(rows.map((r) => r.account.id)).toEqual(["agg:cto", "agg:pea"]);
  });
});
