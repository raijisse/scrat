import { describe, it, expect } from "vitest";
import type { Household, TaxSaving } from "../../types";
import { childrenFromParts, derivedParts, isSeparate, partsLabel, taxUnits, unitOf } from "../foyerFiscal";
import { avAllowanceOf, AV_ALLOWANCE, AV_ALLOWANCE_COUPLE, exitTaxes } from "../exitTax";

const couple = (status?: Household["status"]): Household => ({
  id: "foyer",
  label: "Foyer",
  parts: 2,
  declarants: [
    { profile_id: "a", taxable_income: 60_000, children: 1 },
    { profile_id: "b", taxable_income: 20_000 },
  ],
  mutualize_ceilings: true,
  status,
});

describe("parts et enfants", () => {
  it("un foyer d'avant retrouve ses enfants dans ses parts", () => {
    expect(childrenFromParts(2.5, 2)).toBe(1);
    expect(childrenFromParts(3, 2)).toBe(2);
    expect(childrenFromParts(4, 2)).toBe(3);
    expect(childrenFromParts(5, 2)).toBe(4);
    expect(childrenFromParts(1, 1)).toBe(0);
    for (let n = 0; n < 6; n++) expect(childrenFromParts(derivedParts(2, n), 2)).toBe(n);
  });
  it("1 part, 1,5 part, 2,5 parts", () => {
    const f = (n: number) => String(n).replace(".", ",");
    expect([1, 1.5, 2, 2.5].map((p) => partsLabel(p, f))).toEqual(["1 part", "1,5 part", "2 parts", "2,5 parts"]);
  });
});

describe("foyers fiscaux (miroir de foyer_fiscal.rs)", () => {
  it("mariés ou pacsés (statut absent compris) : un seul foyer fiscal, le foyer", () => {
    for (const h of [couple(), couple("married")]) {
      expect(isSeparate(h)).toBe(false);
      expect(taxUnits(h)).toEqual([h]);
      expect(unitOf([h], "b")?.id).toBe("foyer");
    }
  });

  it("en couple : un foyer fiscal par déclarant, ses parts, sans mutualisation", () => {
    const units = taxUnits(couple("cohabiting"));
    expect(units.map((u) => [u.id, u.parts, u.declarants.map((d) => d.profile_id), u.mutualize_ceilings])).toEqual([
      ["foyer/a", 1.5, ["a"], false],
      ["foyer/b", 1, ["b"], false],
    ]);
    expect(unitOf([couple("cohabiting")], "b")?.id).toBe("foyer/b");
    expect(unitOf([couple("cohabiting")], "c")).toBeNull();
  });
});

describe("en couple : chacun son abattement d'assurance-vie et sa TMI", () => {
  it("9 200 € mariés ou pacsés, 4 600 € chacun en couple", () => {
    expect(avAllowanceOf([couple()], "a")).toBe(AV_ALLOWANCE_COUPLE);
    expect(avAllowanceOf([couple("cohabiting")], "a")).toBe(AV_ALLOWANCE);
    expect(avAllowanceOf([couple("cohabiting")], "b")).toBe(AV_ALLOWANCE);
  });

  it("le PER de chacun est imposé à la sortie à SA TMI (30 % et 11 %)", () => {
    const per = (id: string) => ({
      id, label: "PER", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "per" as const,
    });
    const accounts = [per("a:per"), per("b:per")];
    const entries = accounts.map((a) => ({ id: `e-${a.id}`, account_id: a.id, date: "2026-03-01", contribution: 1000, balance: 1000, deductible: true }));
    const saving = (household_id: string, marginal_rate: number): TaxSaving => ({
      household_id, total_deductible: 1000, total_saving: 0, per_declarant: [], marginal_rate, complete: true,
    });
    const out = exitTaxes(
      {
        accounts, entries, portfolios: {}, projection: null, maturities: [],
        households: [couple("cohabiting")],
        tax_savings: [saving("foyer/a", 0.3), saving("foyer/b", 0.11)],
      },
      (id) => id.split(":")[0],
    );
    const tmi = (id: string) => {
      const e = out.get(id);
      return e?.estimated ? e.tmi : undefined;
    };
    expect([tmi("a:per"), tmi("b:per")]).toEqual([0.3, 0.11]);
  });
});
