import { describe, expect, it } from "vitest";
import type { Account, Household, TaxSaving } from "../../../types";
import { declarationModel, declarationOpen } from "../fiscalModel";

const acc = (id: string, label: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label, envelope_type, initial_balance: 0, target: 0, color: "#000", target_history: {}, ...extra,
});
const MEMBERS = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
const HH: Household = {
  id: "foyer", label: "Foyer", parts: 2.5, mutualize_ceilings: true,
  declarants: [{ profile_id: "camille", taxable_income: 46000 }, { profile_id: "sam", taxable_income: 38500 }],
};
const saving = (income_year: number, camille: number, sam: number, mutualize: boolean): TaxSaving => ({
  household_id: "foyer", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: 0.3, complete: true,
  declaration: { income_year, per_declarant: [{ profile_id: "camille", deductible: camille }, { profile_id: "sam", deductible: sam }], mutualize },
});
const accounts = [acc("camille:per", "PER Linxea", "per"), acc("sam:cto", "CTO Trade Republic", "cto", { abroad: true }), acc("sam:lep", "LEP", "lep")];

describe("déclaration de printemps", () => {
  it("du 1er avril au 15 juin seulement", () => {
    expect(declarationOpen("2027-03-31")).toBe(false);
    expect(declarationOpen("2027-04-01")).toBe(true);
    expect(declarationOpen("2027-06-15")).toBe(true);
    expect(declarationOpen("2027-06-16")).toBe(false);
  });

  it("les cases PER par déclarant, 6QR quand elle sert, la 3916 par compte à l'étranger", () => {
    const m = declarationModel({ tax_savings: [saving(2026, 600, 0, true)], accounts }, HH, MEMBERS, MEMBERS, "2027-04-15")!;
    expect(m.year).toBe(2027);
    expect(m.incomeYear).toBe(2026);
    expect(m.lines).toEqual([
      { box: "6NS", who: "Camille", amount: 600 },
      { box: "6NT", who: "Sam", amount: 0 },
      { box: "6QR", who: "", text: "à cocher" },
      { box: "3916", who: "CTO Trade Republic de Sam" },
    ]);
  });

  it("rien hors saison, ni pour une déclaration d'une autre année", () => {
    const data = { tax_savings: [saving(2026, 600, 0, true)], accounts };
    expect(declarationModel(data, HH, MEMBERS, MEMBERS, "2027-07-01")).toBeNull();
    // Cache d'un serveur de l'an passé : seules les 3916 restent.
    expect(declarationModel(data, HH, MEMBERS, MEMBERS, "2028-04-15")!.lines.map((l) => l.box)).toEqual(["3916"]);
  });

  it("6QR absente quand elle ne sert pas ; sans PER ni compte à l'étranger, pas de carte", () => {
    const m = declarationModel({ tax_savings: [saving(2026, 600, 0, false)], accounts }, HH, MEMBERS, MEMBERS, "2027-05-01")!;
    expect(m.lines.map((l) => l.box)).toEqual(["6NS", "6NT", "3916"]);
    expect(declarationModel({ tax_savings: [saving(2026, 0, 0, false)], accounts: [acc("sam:lep", "LEP", "lep")] }, HH, MEMBERS, MEMBERS, "2027-05-01"))
      .toBeNull();
  });

  it("en couple : une déclaration chacun, sa case 6NS, jamais de 6QR", () => {
    const couple: Household = { ...HH, status: "cohabiting" };
    const own = (who: string, deductible: number): TaxSaving => ({
      household_id: `foyer/${who}`, total_deductible: deductible, total_saving: 0, per_declarant: [], marginal_rate: 0.3, complete: true,
      declaration: { income_year: 2026, per_declarant: [{ profile_id: who, deductible }], mutualize: false },
    });
    const data = { tax_savings: [own("camille", 600), own("sam", 0)], accounts };
    expect(declarationModel(data, couple, MEMBERS, MEMBERS, "2027-04-15")!.lines).toEqual([
      { box: "6NS", who: "Camille", amount: 600 },
      { box: "6NS", who: "Sam", amount: 0 },
      { box: "3916", who: "CTO Trade Republic de Sam" },
    ]);
    // Vue profil : son foyer fiscal seul.
    const sam = { id: "foyer/sam", label: "Foyer", parts: 1, declarants: [HH.declarants[1]] };
    expect(declarationModel({ tax_savings: [own("sam", 0)], accounts: [acc("per", "PER", "per")] }, sam, [MEMBERS[1]], MEMBERS, "2027-04-15")!.lines)
      .toEqual([{ box: "6NS", who: "Sam", amount: 0 }]);
  });

  it("hors foyer : le compte sans titulaire nommé", () => {
    const m = declarationModel({ tax_savings: [], accounts: [acc("cto", "CTO Trade Republic", "cto", { abroad: true })] }, null, [MEMBERS[1]], MEMBERS, "2027-05-01")!;
    expect(m.lines).toEqual([{ box: "3916", who: "CTO Trade Republic" }]);
  });
});
