import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Account, DashboardData, Entry, Household, MaturityStatus, TaxSaving } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import {
  AV_ALLOWANCE, AV_IR_RATE, AV_MATURE_IR_RATE, AV_PRIMES_THRESHOLD, AV_SOCIAL_RATE, IR_FLAT_RATE, PFU_RATE, SOCIAL_RATE,
  anyVersedUnknown, exitTaxes, hasVersedUnknown, totalExitTax, versedUnknown, type ExitData, type ExitEstimate,
  PROPERTY_ACQUISITION_FLAT, PROPERTY_IR_RATE, PROPERTY_SOCIAL_RATE, PROPERTY_WORKS_FLAT,
  highGainSurtax, holdingYears, propertyExitTax, propertyIrAllowance, propertySocialAllowance,
} from "../exitTax";

const acc = (id: string, envelope_type: Account["envelope_type"], over: Partial<Account> = {}): Account => ({
  id, label: id, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type, ...over,
});
const e = (account_id: string, date: string, contribution: number, balance: number, deductible = false): Entry => ({
  id: `${account_id}-${date}-${balance}`, account_id, date, contribution, balance, deductible,
});
/** Valeur forcée par compte (projection serveur). */
const value = (pairs: Record<string, number>) => ({
  per_account: Object.entries(pairs).map(([account_id, current_balance]) => ({
    account_id, current_balance, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true,
  })),
});
const mature = (...ids: string[]): MaturityStatus[] =>
  ids.map((account_id) => ({ account_id, envelope_type: "assurance_vie", maturity_years: 8, matured: true, maturity_date: "2020-01-01", months_remaining: null, opening_year: 2012, needs_opening_date: false }));

function data(over: Partial<ExitData>): ExitData {
  return { accounts: [], entries: [], portfolios: {}, projection: null, maturities: [], households: [], tax_savings: [], ...over };
}
const foyer = (tmi: number, complete = true): { households: Household[]; tax_savings: TaxSaving[] } => ({
  households: [{ id: "f", label: "Foyer", parts: 2, declarants: [{ profile_id: "me", taxable_income: 50_000 }] }],
  tax_savings: [{ household_id: "f", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: tmi, complete }],
});
const me = () => "me";
const est = (m: Map<string, ExitEstimate>, id: string) => {
  const x = m.get(id);
  if (!x?.estimated) throw new Error(`${id} non estimé`);
  return x;
};

describe("taux 2026, miroir de exit_tax.rs", () => {
  it("chaque constante est la même des deux côtés", () => {
    const rs = readFileSync(resolve(__dirname, "../../../src-tauri/src/exit_tax.rs"), "utf8");
    const num = (n: number) => (Number.isInteger(n) ? `${n.toLocaleString("en").replace(/,/g, "_")}.0` : String(n));
    for (const [name, v] of Object.entries({ IR_FLAT_RATE, SOCIAL_RATE, PFU_RATE, AV_SOCIAL_RATE, AV_IR_RATE, AV_MATURE_IR_RATE, AV_PRIMES_THRESHOLD, AV_ALLOWANCE })) {
      expect(rs, name).toContain(`${name}: f64 = ${num(v)};`);
    }
  });
});

describe("CTO, PEA", () => {
  it("CTO : flat tax sur la plus-value latente des lignes ; moins-value = 0 €", () => {
    const m = exitTaxes(data({
      accounts: [acc("cto", "cto"), acc("cto2", "cto")],
      portfolios: { cto: { total_gain: 1000 }, cto2: { total_gain: -50 } } as unknown as ExitData["portfolios"],
    }), me);
    expect(est(m, "cto").tax).toBeCloseTo(314);
    expect(est(m, "cto2").tax).toBe(0);
  });
  it("PEA : (valeur − versé), PS après 5 ans, flat tax avant", () => {
    const d = data({
      accounts: [acc("old", "pea", { initial_balance: 1000 }), acc("young", "pea", { initial_balance: 1000 })],
      projection: value({ old: 2000, young: 2000 }),
      maturities: [{ ...mature("old")[0], envelope_type: "pea", maturity_years: 5 }],
    });
    const m = exitTaxes(d, me);
    expect(est(m, "old")).toMatchObject({ regime: "ps", gain: 1000 });
    expect(est(m, "old").tax).toBeCloseTo(186);
    expect(est(m, "young").tax).toBeCloseTo(314);
  });
});

describe("assurance-vie", () => {
  it("avant 8 ans : 12,8 % + 17,2 % du gain", () => {
    const m = exitTaxes(data({ accounts: [acc("av", "assurance_vie", { initial_balance: 9000 })], projection: value({ av: 10_000 }) }), me);
    expect(est(m, "av")).toMatchObject({ regime: "av" });
    expect(est(m, "av").tax).toBeCloseTo(300);
  });
  it("après 8 ans : abattement de 4 600 €, puis 7,5 % ; PS sur tout le gain", () => {
    const m = exitTaxes(data({ accounts: [acc("av", "assurance_vie", { initial_balance: 10_000 })], projection: value({ av: 20_000 }), maturities: mature("av") }), me);
    expect(est(m, "av")).toMatchObject({ regime: "av8", gain: 10_000 });
    expect(est(m, "av").tax).toBeCloseTo(2125);
  });
  it("l'abattement se partage entre contrats de plus de 8 ans ; un contrat récent n'en profite pas", () => {
    const m = exitTaxes(data({
      accounts: [acc("a", "assurance_vie", { initial_balance: 1 }), acc("b", "assurance_vie", { initial_balance: 1 }), acc("c", "assurance_vie", { initial_balance: 1 })],
      projection: value({ a: 6001, b: 3001, c: 1001 }),
      maturities: mature("a", "b"),
    }), me);
    expect(est(m, "a").tax + est(m, "b").tax).toBeCloseTo((9000 - 4600) * 0.075 + 9000 * 0.172);
    expect(est(m, "c").tax).toBeCloseTo(300);
  });
  it("au-delà de 150 000 € de primes, la part correspondante paie 12,8 %", () => {
    const m = exitTaxes(data({ accounts: [acc("av", "assurance_vie", { total_deposits: 300_000 })], projection: value({ av: 320_000 }), maturities: mature("av") }), me);
    expect(est(m, "av").tax).toBeCloseTo(5400 * 0.075 + 10_000 * 0.128 + 20_000 * 0.172);
  });
  it("l'abattement et le seuil se comptent par titulaire (vue foyer = somme des profils)", () => {
    const d = data({
      accounts: [acc("camille:av", "assurance_vie", { initial_balance: 1 }), acc("sam:av", "assurance_vie", { initial_balance: 1 })],
      projection: value({ "camille:av": 10_001, "sam:av": 10_001 }),
      maturities: mature("camille:av", "sam:av"),
    });
    const m = exitTaxes(d, (id) => id.split(":")[0]);
    expect(est(m, "camille:av").tax).toBeCloseTo(2125);
    expect(est(m, "sam:av").tax).toBeCloseTo(2125);
  });
});

describe("PER, sortie en capital", () => {
  it("versements déduits à la TMI, gains à la flat tax ; solde d'ouverture réputé déduit", () => {
    const d = data({
      accounts: [acc("per", "per", { initial_balance: 3600 })],
      entries: [e("per", "2026-03-01", 1400, 5500, true)],
      projection: value({ per: 5500 }),
      ...foyer(0.3),
    });
    const x = est(exitTaxes(d, me), "per");
    expect(x).toMatchObject({ regime: "per", tmi: 0.3, gain: 500 });
    expect(x.tax).toBeCloseTo(5000 * 0.3 + 500 * 0.314);
  });
  it("versements non déductibles : les gains seuls, sans TMI", () => {
    const d = data({ accounts: [acc("per", "per")], entries: [e("per", "2026-03-01", 2000, 2000)], projection: value({ per: 2400 }) });
    expect(est(exitTaxes(d, me), "per").tax).toBeCloseTo(400 * 0.314);
  });
  it("versements déduits sans revenus du foyer : non estimé", () => {
    const d = data({ accounts: [acc("per", "per")], entries: [e("per", "2026-03-01", 1000, 1000, true)], projection: value({ per: 1100 }), ...foyer(0.3, false) });
    expect(exitTaxes(d, me).get("per")).toEqual({ estimated: false, reason: "tmi" });
  });
  it("une moins-value réduit le capital déduit qui ressort", () => {
    const d = data({ accounts: [acc("per", "per", { total_deposits: 10_000 })], projection: value({ per: 8000 }), ...foyer(0.3) });
    expect(est(exitTaxes(d, me), "per").tax).toBeCloseTo(2400);
  });
});

describe("PEE, crypto, comptes non concernés", () => {
  it("PEE : prélèvements sociaux seuls", () => {
    const m = exitTaxes(data({ accounts: [acc("pee", "pee", { initial_balance: 1000 })], projection: value({ pee: 2000 }) }), me);
    expect(est(m, "pee")).toMatchObject({ regime: "pee" });
    expect(est(m, "pee").tax).toBeCloseTo(186);
  });
  it("crypto : flat tax sur la plus-value des lignes, sinon valeur − versé", () => {
    const m = exitTaxes(data({
      accounts: [acc("btc", "other", { asset_class: "crypto" }), acc("eth", "other", { asset_class: "crypto", initial_balance: 1000 })],
      portfolios: { btc: { total_gain: 1000 } } as unknown as ExitData["portfolios"],
      projection: value({ eth: 1300 }),
    }), me);
    expect(est(m, "btc")).toMatchObject({ regime: "pfu", crypto: true });
    expect(est(m, "btc").tax).toBeCloseTo(314);
    expect(est(m, "eth").tax).toBeCloseTo(300 * 0.314);
  });
  it("livrets, PEL, autres comptes : absents", () => {
    const m = exitTaxes(data({ accounts: [acc("la", "livret_a"), acc("pel", "pel"), acc("x", "other")], projection: value({ la: 1, pel: 1, x: 1 }) }), me);
    expect(m.size).toBe(0);
  });
  it("versé inconnu (solde repris d'ailleurs) : non estimé", () => {
    const m = exitTaxes(data({ accounts: [acc("av", "assurance_vie")], entries: [e("av", "2026-01-01", 0, 5000)], projection: value({ av: 5000 }) }), me);
    expect(m.get("av")).toEqual({ estimated: false, reason: "versed" });
  });
});

describe("plus-value immobilière, miroir de exit_tax.rs", () => {
  it("mêmes taux des deux côtés", () => {
    const rs = readFileSync(resolve(__dirname, "../../../src-tauri/src/exit_tax.rs"), "utf8");
    for (const [name, v] of Object.entries({ PROPERTY_IR_RATE, PROPERTY_SOCIAL_RATE, PROPERTY_ACQUISITION_FLAT, PROPERTY_WORKS_FLAT })) {
      expect(rs, name).toContain(`${name}: f64 = ${v};`);
    }
  });
  it("années pleines, abattements : IR exonéré après 22 ans, PS après 30", () => {
    expect(holdingYears("2012-06-01", "2026-11-25")).toBe(14);
    expect(holdingYears("2012-11-26", "2026-11-25")).toBe(13);
    expect(propertyIrAllowance(21)).toBeCloseTo(0.96);
    expect(propertyIrAllowance(22)).toBe(1);
    expect(propertySocialAllowance(22)).toBeCloseTo(0.28);
    expect(propertySocialAllowance(30)).toBe(1);
    expect(highGainSurtax(55_000)).toBeCloseTo(850);
    expect(highGainSurtax(192_500)).toBeCloseTo(7_700);
  });
  it("résidence secondaire achetée 200 000 € en 2012, estimée 350 000 € : mêmes chiffres que le serveur", () => {
    const x = propertyExitTax({ purchase_price: 200_000, purchase_date: "2012-06-01", usage: "secondaire", share: 1 }, 350_000, "2026-11-25")!;
    expect(x.gain).toBeCloseTo(105_000);
    expect(x.tax).toBeCloseTo(48_300 * 0.19 + 89_407.5 * 0.172);
  });
  it("résidence principale, usage ou date inconnus : rien", () => {
    expect(propertyExitTax({ purchase_price: 1, purchase_date: "2012-06-01", usage: "principale", share: 1 }, 9, "2026-11-25")).toBeNull();
    expect(propertyExitTax({ purchase_price: 1, purchase_date: "2012-06-01", share: 1 }, 9, "2026-11-25")).toBeNull();
    expect(propertyExitTax({ purchase_price: 1, usage: "locatif", share: 1 }, 9, "2026-11-25")).toBeNull();
  });
});

describe("versé inconnu (accueil, alerte « À compléter »)", () => {
  it("enveloppe fiscale de valeur > 0 sans aucun versé enregistré", () => {
    // L'accueil : solde du jour saisi comme relevé, versé laissé vide.
    const pea = acc("pea", "pea");
    const releve = [e("pea", "2026-11-25", 0, 20_000)];
    expect(versedUnknown(pea, releve, 20_000)).toBe(true);
    // Lignes seules, ni relevé ni versement.
    expect(versedUnknown(acc("cto", "cto"), [], 5_000)).toBe(true);
    expect(versedUnknown(acc("btc", "other", { asset_class: "crypto" }), [], 900)).toBe(true);
  });
  it("un versé déclaré, un solde d'ouverture ou un versement suffit", () => {
    expect(versedUnknown(acc("pea", "pea", { total_deposits: 15_000 }), [e("pea", "2026-11-25", 0, 20_000)], 20_000)).toBe(false);
    expect(versedUnknown(acc("av", "assurance_vie", { initial_balance: 9_000 }), [], 10_000)).toBe(false);
    expect(versedUnknown(acc("per", "per"), [e("per", "2026-03-01", 1_000, 1_000)], 1_100)).toBe(false);
  });
  it("valeur nulle, livret, compte « autre » : jamais", () => {
    expect(versedUnknown(acc("pea", "pea"), [], 0)).toBe(false);
    expect(versedUnknown(acc("la", "livret_a"), [e("la", "2026-11-25", 0, 5_000)], 5_000)).toBe(false);
    expect(versedUnknown(acc("x", "other"), [e("x", "2026-11-25", 0, 5_000)], 5_000)).toBe(false);
  });
  it("l'impôt se dit « versé inconnu », pas 0 € ; un CTO sans ligne aussi", () => {
    const d = data({
      accounts: [acc("pea", "pea", { opening_date: "2019-03-01" }), acc("av", "assurance_vie"), acc("cto", "cto")],
      entries: [e("pea", "2026-11-25", 0, 20_000), e("av", "2026-11-25", 0, 30_000), e("cto", "2026-11-25", 0, 8_000)],
      projection: value({ pea: 20_000, av: 30_000, cto: 8_000 }),
    });
    const m = exitTaxes(d, me);
    for (const id of ["pea", "av", "cto"]) expect(m.get(id)).toEqual({ estimated: false, reason: "versed" });
    expect(hasVersedUnknown(m)).toBe(true);
    expect(anyVersedUnknown(d.accounts, d.entries, d.projection!.per_account)).toBe(true);
  });
  it("CTO sans ligne au versé connu : valeur − versé", () => {
    const d = data({
      accounts: [acc("cto", "cto", { total_deposits: 6_000 })],
      entries: [e("cto", "2026-11-25", 0, 8_000)],
      projection: value({ cto: 8_000 }),
    });
    expect(est(exitTaxes(d, me), "cto").tax).toBeCloseTo(2_000 * PFU_RATE);
    expect(hasVersedUnknown(exitTaxes(d, me))).toBe(false);
  });
});

describe("fixtures : la somme par compte égale net_worth.latent_exit_tax du serveur", () => {
  for (const [name, json] of [["camille", camilleJson], ["sam", samJson]] as const) {
    it(name, () => {
      const d = json as unknown as DashboardData;
      const m = exitTaxes(d, () => name);
      expect(totalExitTax(m)).toBeCloseTo(d.net_worth.latent_exit_tax, 1);
    });
  }
});
