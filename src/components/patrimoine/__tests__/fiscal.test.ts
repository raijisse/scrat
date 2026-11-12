import { describe, it, expect } from "vitest";
import type { Account } from "../../../types";
import { taxCardTitle } from "../fiscal";

const acc = (envelope_type: Account["envelope_type"], asset_class?: Account["asset_class"]) =>
  ({ id: "x", label: "x", envelope_type, asset_class }) as unknown as Account;

// « Fiscalité du plan » s'affichait sur un Livret A, un CTO ou la crypto : seuls
// le PEA, le PER et le PEE sont des plans.
describe("taxCardTitle", () => {
  it("plan d'épargne : PEA, PEA-PME, PER, PEE", () => {
    for (const t of ["pea", "pea_pme", "per", "pee"] as const) expect(taxCardTitle(acc(t))).toBe("Fiscalité du plan");
  });
  it("assurance-vie : le contrat", () => {
    expect(taxCardTitle(acc("assurance_vie"))).toBe("Fiscalité du contrat");
  });
  it("livrets réglementés et PEL : le livret ou le plan d'épargne logement", () => {
    for (const t of ["livret_a", "ldds", "lep"] as const) expect(taxCardTitle(acc(t))).toBe("Fiscalité du livret");
    expect(taxCardTitle(acc("pel"))).toBe("Fiscalité du plan");
  });
  it("compte-titres, crypto et autres : le compte", () => {
    expect(taxCardTitle(acc("cto"))).toBe("Fiscalité du compte");
    expect(taxCardTitle(acc("other", "crypto"))).toBe("Fiscalité du compte");
    expect(taxCardTitle(acc("other"))).toBe("Fiscalité du compte");
  });
});
