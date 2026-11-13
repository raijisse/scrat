import { describe, it, expect } from "vitest";
import { accountPeriod, apportsSeries } from "../growth";

// Cas réel (PEA, 2026) : versements le 30/05, compte suivi à partir de sa première ligne datée le 12/06 ;
// sa première valeur contient déjà ces versements. L'effet marché doit égaler le gain du serveur.
const series = [
  { date: "2026-06-12", total: 16365 },
  { date: "2026-11-12", total: 18617.04 },
];
const entries = [
  { account_id: "pea", date: "2026-05-30", contribution: 900 },
  { account_id: "pea", date: "2026-05-30", contribution: 1350 },
];

describe("accountPeriod — versements d'avant l'entrée dans le suivi", () => {
  it("restent de l'épargne, sortent du montant ajouté, et ne sont pas comptés deux fois", () => {
    const p = accountPeriod(series, entries, "pea", "2025-12-31", "2026-11-12")!;
    expect(p.versements).toBe(2250);
    expect(p.ajoute).toBe(14115);
    expect(p.marche).toBeCloseTo(2252.04, 2);
    expect(p.start + p.ajoute + p.versements + p.marche).toBeCloseTo(p.end, 6);
    expect(p.addedOn).toBe("2026-06-12");
  });

  it("compte déjà suivi au début de la fenêtre : rien ne change", () => {
    const p = accountPeriod(series, [{ account_id: "pea", date: "2026-07-01", contribution: 500 }], "pea", "2026-06-12", "2026-11-12")!;
    expect([p.ajoute, p.versements]).toEqual([0, 500]);
    expect(p.marche).toBeCloseTo(18617.04 - 16365 - 500, 6);
  });
});

describe("apportsSeries — la bande des apports ne devance pas le compte", () => {
  it("les versements d'avant l'entrée du compte sont datés de cette entrée", () => {
    const data = {
      accounts: [{ id: "pea" }],
      entries,
      history: [
        { date: "2025-12-31", total: 0 },
        { date: "2026-05-30", total: 0 },
        { date: "2026-06-12", total: 16365 },
        { date: "2026-11-12", total: 18617.04 },
      ],
      account_history: { pea: series },
      properties: [],
      property_updates: [],
      loans: [],
    } as never;
    const pts = apportsSeries(data, "2025-12-31", "2026-11-12", "2026-11-12");
    const at = (d: string) => pts.find((p) => p.date === d)!.apports;
    expect(at("2026-05-30")).toBe(0);
    expect(at("2026-06-12")).toBe(16365);
    expect(at("2026-11-12")).toBe(16365);
  });
});
