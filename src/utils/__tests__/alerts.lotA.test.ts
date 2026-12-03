import { describe, expect, it } from "vitest";
import type { Account, CeilingStatus, Entry, Household, MaturityStatus, TaxSaving } from "../../types";
import { buildInsights, perDeductionClosed, type Insight } from "../alerts";
import { versedUnknown } from "../exitTax";
import { taxFreeWithdrawal, type AvData } from "../avAllowance";
import { richToText } from "../richText";

const eur = (v: number) => `${Math.round(v).toLocaleString("fr-FR").replace(/\s/g, " ")} €`;
const text = (i: Insight) => `${richToText(i.title, eur)} | ${richToText(i.body, eur)}`.replace(/[  ]/g, " ");

const acc = (id: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label: id.toUpperCase(), initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type, ...extra,
});
const entry = (account_id: string, date: string, contribution: number, balance: number, deductible = false): Entry => ({
  id: `${account_id}-${date}-${contribution}`, account_id, date, contribution, balance, deductible,
});
const proj = (values: Record<string, number>) => ({
  per_account: Object.entries(values).map(([account_id, current_balance]) => ({
    account_id, current_balance, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0,
    estimated_target_date: null, on_track: false, pace_months: [],
  })),
  total_current: 0, total_target: 0, estimated_target_date: null,
});
const mature = (account_id: string): MaturityStatus => ({
  account_id, envelope_type: "assurance_vie", maturity_years: 8, matured: true, maturity_date: "2018-01-01",
  months_remaining: null, opening_year: 2010, needs_opening_date: false,
});
const couple = (declarants: Household["declarants"]): Household => ({ id: "f", label: "Foyer", parts: 2, declarants, mutualize_ceilings: true });
const saving = (complete: boolean): TaxSaving => ({
  household_id: "f", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: complete ? 0.3 : 0, complete,
});

function data(over: Partial<Parameters<typeof buildInsights>[0]> = {}): Parameters<typeof buildInsights>[0] {
  return {
    accounts: [], entries: [], positions: [], envelope_summaries: [], maturities: [], ceiling_status: [] as CeilingStatus[],
    tax_savings: [], households: [], projection: proj({}), portfolios: {}, ...over,
  };
}

describe("versé inconnu (règle du lot B, recopiée)", () => {
  it("enveloppe fiscale, valeur > 0,5 €, rien de versé", () => {
    expect(versedUnknown(acc("pea", "pea"), [], 1200)).toBe(true);
    expect(versedUnknown(acc("pea", "pea"), [], 0.4)).toBe(false);
    expect(versedUnknown(acc("liv", "livret_a"), [], 1200)).toBe(false);
    expect(versedUnknown(acc("btc", "other", { asset_class: "crypto" }), [], 1200)).toBe(true);
    expect(versedUnknown(acc("pea", "pea", { total_deposits: 1000 }), [], 1200)).toBe(false);
    expect(versedUnknown(acc("pea", "pea", { initial_balance: 1000 }), [], 1200)).toBe(false);
    expect(versedUnknown(acc("pea", "pea"), [entry("pea", "2026-01-01", 500, 500)], 1200)).toBe(false);
    // Premier relevé qui reprend un solde venu d'ailleurs : le versé reste inconnu.
    expect(versedUnknown(acc("pea", "pea"), [entry("pea", "2026-01-01", 0, 5000), entry("pea", "2026-02-01", 100, 5200)], 5200)).toBe(true);
  });
});

describe("À compléter : les trous regroupés, chacun ouvre son champ", () => {
  const TODAY = "2026-11-25";

  it("total versé, date d'ouverture, date d'adhésion", () => {
    const items = buildInsights(
      data({
        accounts: [acc("pea", "pea"), acc("pee", "pee", { initial_balance: 100 }), acc("av", "assurance_vie", { initial_balance: 100 })],
        projection: proj({ pea: 1200, pee: 100, av: 100 }),
        maturities: [{ ...mature("av"), matured: false, maturity_date: null, needs_opening_date: true }],
      }),
      { today: TODAY },
    );
    // Tri du 03/12/2026 : une seule alerte « N infos à compléter » qui ouvre la liste.
    const todo = items.find((i) => i.id === "todo")!;
    expect([todo.tone, richToText(todo.title, eur)]).toEqual(["warn", "3 infos à compléter"]);
    expect(todo.items!.map((x) => [x.id, x.href])).toEqual([
      ["todo-versed:pea", "/patrimoine/pea?action=modifier&champ=verse"],
      ["todo-opening:pee", "/patrimoine/pee?action=modifier&champ=ouverture"],
      ["todo-opening:av", "/patrimoine/av?action=modifier&champ=ouverture"],
    ]);
    expect(todo.items!.map((x) => richToText(x.title, eur))).toEqual([
      "PEA : total versé à compléter",
      "PEE : date d'adhésion à compléter",
      "AV : date d'ouverture à compléter",
    ]);
  });

  it("revenus du foyer : seulement quand un calcul en a besoin (PER)", () => {
    const hh = couple([{ profile_id: "a", taxable_income: 0 }, { profile_id: "b", taxable_income: 0 }]);
    const withPer = data({ accounts: [acc("per", "per", { initial_balance: 100 })], households: [hh], tax_savings: [saving(false)] });
    const item = buildInsights(withPer, { today: TODAY }).find((i) => i.id === "todo-income")!;
    expect(item.href).toBe("/fiscalite?foyer=revenus");
    expect(text(item)).toBe("Foyer fiscal : revenus à compléter | TMI inconnue");
    expect(buildInsights({ ...withPer, tax_savings: [saving(true)] }, { today: TODAY }).some((i) => i.id === "todo-income")).toBe(false);
    expect(buildInsights({ ...withPer, accounts: [] }, { today: TODAY }).some((i) => i.id === "todo-income")).toBe(false);
  });
});

describe("Avis d'impôt : reporter le plafond PER (dès le 23 juillet)", () => {
  const per = acc("a:per", "per", { initial_balance: 100 });
  const profiles = [{ id: "a", name: "Ana" }, { id: "b", name: "Bob" }];
  const at = (today: string, declarants: Household["declarants"], who = profiles) =>
    buildInsights(data({ accounts: [per], households: [couple(declarants)] }), { today, profiles: who }).find((i) => i.id === "per-notice:f");

  it("l'avis de l'an passé ne vaut plus : à reporter, chez le titulaire", () => {
    const stale = [
      { profile_id: "a", taxable_income: 1, ceiling_mode: "exact" as const, ceiling_amount: 5000, ceiling_year: 2026 },
      { profile_id: "b", taxable_income: 1, ceiling_mode: "disabled" as const },
    ];
    expect(at("2027-07-22", stale)).toBeUndefined();
    const item = at("2027-07-23", stale)!;
    expect(item.href).toBe("/fiscalite?foyer=plafond&qui=a");
    expect(item.seenKey).toBeUndefined();
    expect(text(item)).toBe("Avis d'impôt : reporter le plafond PER | Ana");
    // Saisi pour 2027 : rien à faire.
    expect(at("2027-08-01", [{ ...stale[0], ceiling_year: 2027 }, stale[1]])).toBeUndefined();
    // Plafond d'avant (sans année) : 2026, à reporter en 2027 ; pas en 2026.
    expect(at("2027-08-01", [{ ...stale[0], ceiling_year: undefined }, stale[1]])).toBeDefined();
    expect(at("2026-08-01", [{ ...stale[0], ceiling_year: undefined }, stale[1]])).toBeUndefined();
    // Estimé : l'avis donne le vrai montant.
    expect(at("2027-08-01", [{ ...stale[0], ceiling_mode: "estimated" }, stale[1]])).toBeDefined();
    // 70 ans et plus : plus de déduction, plus de rappel.
    expect(at("2027-08-01", stale, [{ id: "a", name: "Ana", birth_year: 1950 } as never, profiles[1]])).toBeUndefined();
  });
});

describe("PER après 70 ans", () => {
  it("l'année des 70 ans ferme la déduction", () => {
    expect(perDeductionClosed(1956, 2026)).toBe(true);
    expect(perDeductionClosed(1957, 2026)).toBe(false);
    expect(perDeductionClosed(null, 2026)).toBe(false);
  });

  it("le rappel de fin d'année ne vise plus un titulaire de 70 ans", () => {
    const d = data({ accounts: [acc("per", "per", { initial_balance: 100 })] });
    const deadline = (birth?: number) =>
      buildInsights(d, { today: "2026-11-25", profileId: "a", profiles: [{ id: "a", name: "Ana", birth_year: birth }] }).some((i) => i.id === "per-deadline");
    expect(deadline()).toBe(true);
    expect(deadline(1950)).toBe(false);
  });
});

describe("assurance-vie : rachat sans impôt de l'année", () => {
  // Contrat de 60 000 € pour 42 000 € versés : 30 % de gains.
  const av = acc("a:av", "assurance_vie", { initial_balance: 42_000 });
  const base: AvData = {
    accounts: [av], entries: [], portfolios: {}, projection: proj({ "a:av": 60_000 }), maturities: [mature("a:av")], households: [],
  };
  const owner = (id: string) => id.split(":")[0];

  it("le rachat dont les gains égalent l'abattement restant, arrondi à la centaine", () => {
    expect(taxFreeWithdrawal(base, "a:av", owner, "2026")).toBe(15_300); // 4 600 / 0,3
    const foyer = { ...base, households: [couple([{ profile_id: "a", taxable_income: 1 }, { profile_id: "b", taxable_income: 1 }])] };
    expect(taxFreeWithdrawal(foyer, "a:av", owner, "2026")).toBe(30_600); // 9 200 / 0,3
    // Un rachat de 10 000 € cette année : contrat à 50 000 €, versé net 32 000 €,
    // 36 % de gains ; 3 600 € d'abattement pris, reste 5 600 € → 15 555 €.
    const after = { ...foyer, entries: [entry("a:av", "2026-03-01", -10_000, 50_000)], projection: proj({ "a:av": 50_000 }) };
    expect(taxFreeWithdrawal(after, "a:av", owner, "2026")).toBe(15_500);
    // Celui de l'an passé ne prend rien à l'abattement de 2026 : 9 200 / 0,36.
    expect(taxFreeWithdrawal({ ...after, entries: [entry("a:av", "2025-03-01", -10_000, 50_000)] }, "a:av", owner, "2026")).toBe(25_500);
  });

  it("rien avant 8 ans, sans gain, ou versé inconnu", () => {
    expect(taxFreeWithdrawal({ ...base, maturities: [] }, "a:av", owner, "2026")).toBeNull();
    expect(taxFreeWithdrawal({ ...base, projection: proj({ "a:av": 40_000 }) }, "a:av", owner, "2026")).toBeNull();
    expect(taxFreeWithdrawal({ ...base, accounts: [{ ...av, initial_balance: 0 }], entries: [entry("a:av", "2020-01-01", 0, 60_000)] }, "a:av", owner, "2026"))
      .toBeNull();
  });

  it("le rappel arrive le 1er octobre, une fois vu il revient l'an d'après", () => {
    const d = data({ ...base, profiles: undefined } as never);
    const at = (today: string) => buildInsights(d, { today, profiles: [{ id: "a", name: "Ana" }] }).find((i) => i.id === "av-allowance:a:av");
    expect(at("2026-09-30")).toBeUndefined();
    const item = at("2026-10-01")!;
    expect(text(item)).toBe("A:AV d'Ana : rachat sans impôt avant le 31 déc. 2026 | Jusqu'à 15 300 € · estimé");
    expect(item.tone).toBe("info");
    expect(item.seenKey).toBe("av-allowance:a:av#2026");
    expect(at("2027-10-01")!.seenKey).toBe("av-allowance:a:av#2027");
  });
});
