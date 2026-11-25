import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Account, DashboardData, Entry, EnvelopeSummary, Household, MaturityStatus } from "../../../types";
import {
  CEILINGS_2026, PFU_RATE, SOCIAL_RATE, ceilingRows, deadlines, exitTax, exitTaxByType,
  householdShares, livretRoom, notOpened, ownerOf, perModel, propertyRowLabel, timeline, type FiscalData,
} from "../fiscalModel";

const acc = (id: string, label: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label, envelope_type, initial_balance: 0, target: 0, color: "#000", target_history: {}, ...extra,
});
const env = (account_id: string, envelope_type: EnvelopeSummary["envelope_type"], plafond: number | null, basis_amount: number, basis: EnvelopeSummary["basis"] = "balance"): EnvelopeSummary => ({
  account_id, envelope_type, label: envelope_type, plafond, basis: plafond ? basis : null, basis_amount,
  remaining: plafond ? Math.max(0, plafond - basis_amount) : 0, pct: plafond ? (basis_amount / plafond) * 100 : 0, near_limit: false,
});
const proj = (pairs: [string, number][]) => ({
  per_account: pairs.map(([account_id, current_balance]) => ({
    account_id, current_balance, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false,
  })),
  total_current: 0, total_target: 0, estimated_target_date: null,
});
const maturity = (account_id: string, envelope_type: MaturityStatus["envelope_type"], o: Partial<MaturityStatus>): MaturityStatus => ({
  account_id, envelope_type, maturity_years: envelope_type === "assurance_vie" ? 8 : 5, matured: false,
  maturity_date: null, months_remaining: null, opening_year: null, needs_opening_date: false, ...o,
});

/** Espaces fines insécables (fmtPct) → espaces simples. */
const norm = (s: string) => s.replace(/\s/g, " ");

const MEMBERS = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
const HH: Household = {
  id: "foyer", label: "Foyer Camille & Sam", parts: 2.5, mutualize_ceilings: true,
  declarants: [{ profile_id: "camille", taxable_income: 46000 }, { profile_id: "sam", taxable_income: 38500 }],
};

/** Foyer fusionné, comme mergeProfiles le produit (ids « profil:id »). */
function foyer(): FiscalData {
  const entries: Entry[] = [
    { id: "e1", account_id: "camille:pea", date: "2026-02-01", contribution: 9474, balance: 0 },
    { id: "e2", account_id: "camille:livret-a", date: "2026-03-01", contribution: 500, balance: 20654.8 },
    { id: "e3", account_id: "sam:livret-a", date: "2025-12-01", contribution: 300, balance: 16728.8 },
  ];
  return {
    accounts: [
      acc("camille:livret-a", "Livret A", "livret_a"),
      acc("camille:pea", "PEA Bourse Direct", "pea", { initial_balance: 8200 }),
      acc("camille:av", "Assurance-vie Linxea", "assurance_vie", { total_deposits: 19100 }),
      acc("camille:per", "PER Linxea", "per", { total_deposits: 5000 }),
      acc("sam:livret-a", "Livret A", "livret_a"),
      acc("sam:lep", "LEP", "lep"),
      acc("sam:cto", "CTO Trade Republic", "cto"),
      acc("sam:pee", "PEE Amundi", "pee", { total_deposits: 11000 }),
      acc("sam:crypto", "Crypto", "other", { asset_class: "crypto" }),
    ],
    entries,
    portfolios: {
      "camille:pea": { lines: [], total_cost: 0, total_value: 23472.38, total_gain: 7488.18, total_gain_pct: 0 },
      "sam:cto": { lines: [], total_cost: 0, total_value: 11806.34, total_gain: 2384.34, total_gain_pct: 0 },
      "sam:crypto": { lines: [], total_cost: 1872, total_value: 1608.19, total_gain: -263.81, total_gain_pct: 0 },
    },
    projection: proj([
      ["camille:livret-a", 20654.8], ["camille:pea", 23602.38], ["camille:av", 19959.99], ["camille:per", 5225.21],
      ["sam:livret-a", 16728.8], ["sam:lep", 10300], ["sam:cto", 11881.34], ["sam:pee", 11636.46], ["sam:crypto", 1608.19],
    ]),
    envelope_summaries: [
      env("camille:livret-a", "livret_a", 22950, 20654.8),
      env("camille:pea", "pea", 150000, 17751, "deposits"),
      env("camille:av", "assurance_vie", null, 0),
      env("sam:livret-a", "livret_a", 22950, 16728.8),
      env("sam:lep", "lep", 10000, 10300),
    ],
    maturities: [
      maturity("camille:pea", "pea", { matured: true, maturity_date: "2026-03-15", opening_year: 2021 }),
      maturity("camille:av", "assurance_vie", { maturity_date: "2027-06-01", months_remaining: 6 }),
    ],
    households: [HH],
    tax_savings: [{ household_id: "foyer", total_deductible: 600, total_saving: 180, marginal_rate: 0.3, complete: true,
      per_declarant: [{ profile_id: "camille", deductible: 600, saving: 180 }, { profile_id: "sam", deductible: 0, saving: 0 }] }],
    ceiling_status: [],
    net_worth: { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
    properties: [
      { id: "camille:appart", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
      { id: "sam:appart", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
    ],
    property_updates: [
      { id: "u1", property_id: "camille:appart", date: "2026-10-01", estimated_value: 322500, crd: 199510 },
      { id: "u2", property_id: "sam:appart", date: "2026-10-01", estimated_value: 322500, crd: 199510 },
    ],
  } as unknown as FiscalData;
}

describe("constantes fiscales", () => {
  it("les plafonds du front suivent envelope_rules_2026.json", () => {
    const rules = JSON.parse(readFileSync(resolve(__dirname, "../../../../src-tauri/src/envelope_rules_2026.json"), "utf8"));
    for (const [type, ceiling] of Object.entries(CEILINGS_2026)) {
      expect(rules.envelopes[type].plafond, type).toBe(ceiling);
    }
  });

  it("les taux suivent exit_tax.rs (PFU 31,4 %, PS 18,6 %)", () => {
    const rs = readFileSync(resolve(__dirname, "../../../../src-tauri/src/exit_tax.rs"), "utf8");
    expect(rs).toContain(`PFU_RATE: f64 = ${PFU_RATE}`);
    expect(rs).toContain(`SOCIAL_RATE: f64 = ${SOCIAL_RATE}`);
  });
});

describe("ownerOf", () => {
  it("lit le préfixe en foyer, le seul membre sinon", () => {
    expect(ownerOf("sam:cto", MEMBERS)).toBe("sam");
    expect(ownerOf("cto", [{ id: "sam", name: "Sam" }])).toBe("sam");
    expect(ownerOf("cto", MEMBERS)).toBe("");
  });
});

describe("exitTax", () => {
  it("PEA de plus de 5 ans aux prélèvements sociaux, CTO au PFU, comme le serveur", () => {
    const s = exitTax(foyer(), MEMBERS);
    const pea = s.lines.find((l) => l.accountId === "camille:pea")!;
    // versé = 8 200 initial + 9 474 versés ; gain = 23 602,38 − 17 674
    expect(pea.gain).toBeCloseTo(5928.38, 2);
    expect(pea.regime).toBe("ps");
    expect(pea.tax).toBeCloseTo(5928.38 * 0.186, 2);
    expect(pea.net).toBeCloseTo(23602.38 - pea.tax, 2);
    const cto = s.lines.find((l) => l.accountId === "sam:cto")!;
    expect(cto).toMatchObject({ regime: "pfu", sub: "compte-titres" });
    // « flat tax » partout (badge Patrimoine, fiche) : le même nom sur chaque écran.
    expect(norm(cto.regimeText)).toBe("Flat tax · 31,4 %");
    expect(cto.tax).toBeCloseTo(2384.34 * 0.314, 2);
  });

  it("assurance-vie, PER, PEE et crypto estimés aussi", () => {
    const s = exitTax(foyer(), MEMBERS);
    const line = (id: string) => s.lines.find((l) => l.accountId === id)!;
    expect(line("camille:av")).toMatchObject({ regime: "av", sub: "moins de 8 ans" });
    expect(norm(line("camille:av").regimeText)).toBe("AV · 30 %");
    expect(line("camille:av").tax).toBeCloseTo(859.99 * 0.3, 2);
    expect(norm(line("camille:per").regimeText)).toBe("TMI 30 % + flat tax");
    expect(line("camille:per").tax).toBeCloseTo(5000 * 0.3 + 225.21 * 0.314, 2);
    expect(norm(line("sam:pee").regimeText)).toBe("PS · 18,6 %");
    expect(line("sam:pee").tax).toBeCloseTo(636.46 * 0.186, 2);
    expect(line("sam:crypto")).toMatchObject({ crypto: true, sub: "crypto", tax: 0 });
    expect(s.totalTax).toBeCloseTo(s.lines.reduce((t, l) => t + l.tax, 0), 6);
    expect(s.others.count).toBe(0);
  });

  it("livrets exonérés à part ; PEL et PER sans TMI non estimés", () => {
    const d = foyer();
    d.accounts.push(acc("sam:pel", "PEL", "pel"));
    d.tax_savings = d.tax_savings.map((t) => ({ ...t, complete: false }));
    const s = exitTax(d, MEMBERS);
    expect(s.exempt.count).toBe(3);
    expect(s.exempt.value).toBeCloseTo(20654.8 + 16728.8 + 10300, 2);
    expect(s.others.count).toBe(2);
    expect(s.others.kinds).toEqual(["PER sans TMI", "PEL"]);
  });

  it("une moins-value ne crée pas d'impôt négatif ; un PEA de moins de 5 ans paie le PFU", () => {
    const d = foyer();
    d.maturities = [];
    d.portfolios["sam:cto"].total_gain = -500;
    const s = exitTax(d, MEMBERS);
    expect(s.lines.find((l) => l.accountId === "sam:cto")!.tax).toBe(0);
    expect(s.lines.find((l) => l.accountId === "camille:pea")!.regime).toBe("pfu");
  });

  it("regroupe l'impôt par enveloppe pour la tuile : les trois plus lourdes", () => {
    const parts = exitTaxByType(exitTax(foyer(), MEMBERS));
    // PER 1 571 · PEA 1 103 · CTO 749 ; AV 258 et PEE 118 restent dans le tableau.
    expect(parts.filter((p) => typeof p === "string" && p !== " · ")).toEqual(["PER ", "PEA ", "CTO "]);
  });
});

describe("plafonds", () => {
  it("une jauge par compte plafonné, par enveloppe puis par membre", () => {
    const rows = ceilingRows(foyer(), MEMBERS);
    expect(rows.map((r) => r.accountId)).toEqual(["camille:livret-a", "sam:livret-a", "sam:lep", "camille:pea"]);
    expect(rows.find((r) => r.type === "lep")!.full).toBe(true);
    expect(rows.find((r) => r.type === "pea")!.basis).toBe("deposits");
  });

  it("la marge des livrets exonérés ignore le PEA et un livret plein", () => {
    const rows = ceilingRows(foyer(), MEMBERS);
    expect(livretRoom(rows)).toBeCloseTo((22950 - 20654.8) + (22950 - 16728.8), 2);
  });

  // Retour de Régis (14/11/2026) : « Pas encore ouvert : LDDS » s'affichait en
  // permanence. Le LDDS n'a pas de condition de revenus, mais on ne le propose
  // que lorsque le Livret A du même membre est plein.
  it("propose le LDDS seulement à qui a un Livret A plein et pas de LDDS", () => {
    expect(notOpened(foyer(), MEMBERS)).toEqual([]);
    const d = foyer();
    d.envelope_summaries = d.envelope_summaries.map((e) => (e.account_id === "sam:livret-a" ? { ...e, basis_amount: 22950, remaining: 0, pct: 100 } : e));
    const list = notOpened(d, MEMBERS);
    expect(list.map((n) => `${n.owner}:${n.type}`)).toEqual(["sam:ldds"]);
    expect(list[0].ceiling).toBe(12000);
    // Un LDDS déjà ouvert : rien à proposer.
    d.accounts = [...d.accounts, acc("sam:ldds", "LDDS", "ldds")];
    expect(notOpened(d, MEMBERS)).toEqual([]);
  });
});

describe("échéances", () => {
  const TODAY = "2026-11-12";

  it("PEA atteint, AV dans 6 mois, PEE sans date à renseigner, PER bloqué", () => {
    const list = deadlines(foyer(), MEMBERS, TODAY, true);
    expect(list.map((d) => d.tone)).toEqual(["done", "soon", "missing", "locked"]);
    expect(list[0].title).toBe("PEA de Camille · 5 ans");
    expect(list[0].chip).toBe("Atteint");
    // Échéance atteinte : la date est sur la frise, le texte dit ce qui change.
    expect(list[0].body).toBe("Retraits sans fermer le plan · gains exonérés d'impôt sur le revenu");
    expect(list[1].chip).toBe("dans 6 mois");
    expect(list[1].body).toContain("1er juin 2027");
    // Montants légaux insécables : sur téléphone, « de 4 / 600 € » se coupait.
    // Foyer à deux déclarants : l'abattement du couple, sans la parenthèse.
    expect(list[1].body).toContain("9\u00a0200\u00a0€");
    expect(list[1].body).not.toContain("(");
    expect(list[2].href).toBe("/patrimoine/sam:pee");
    expect(list[2].body).toBe("Date d'adhésion manquante");
    // Une ligne par échéance.
    for (const d of list) expect(d.body).not.toMatch(/[.;]\s+[A-ZÀÂÉÈÊ]/);
    expect(list[3].title).toBe("PER de Camille · bloqué jusqu'à la retraite");
    // Pas de pastille « retraite » : le titre le dit.
    expect(list[3].chip).toBeUndefined();
    // Revue lot 5 : les cas de déblocage (projet immo en cours) restent lisibles, derrière « i ».
    expect(list[3].info).toMatch(/résidence principale.*accident de la vie/);
  });

  it("hors foyer, le compte garde son libellé", () => {
    const d = foyer();
    d.accounts = [acc("pea", "PEA Bourse Direct", "pea")];
    d.maturities = [maturity("pea", "pea", { needs_opening_date: true })];
    const list = deadlines(d, [{ id: "camille", name: "Camille" }], TODAY, false);
    expect(list[0].title).toBe("PEA Bourse Direct · 5 ans");
    expect(list[0].tone).toBe("missing");
  });

  it("frise : fenêtre −12/+15 mois, repère du jour, date limite PER, libellés décalés quand ils se touchent", () => {
    const list = deadlines(foyer(), MEMBERS, TODAY, true);
    const t = timeline(list, TODAY, true);
    expect(t.ticks.map((x) => x.label)).toEqual(["janv. 26", "juil. 26", "janv. 27", "juil. 27", "janv. 28"]);
    expect(t.todayPct).toBeGreaterThan(40);
    expect(t.todayPct).toBeLessThan(50);
    expect(t.events.map((e) => e.id)).toEqual(["maturity:camille:pea", "per-deadline", "maturity:camille:av"]);
    expect(t.events[0].done).toBe(true);
    expect(t.events[1].row).toBe(0);
    expect(t.events[2].row).toBe(0);
    const close = timeline([{ ...list[0], date: "2026-12-20" }], TODAY, true);
    expect(close.events.map((e) => e.row)).toEqual([0, 1]);
  });
});

describe("PER", () => {
  it("sans plafond suivi : économie connue, plafond « manquant »", () => {
    const m = perModel(foyer(), HH, MEMBERS);
    expect(m.complete).toBe(true);
    expect(m.taxSaved).toBe(180);
    expect(m.tmi).toBe(0.3);
    expect(m.ceilingState).toBe("missing");
    expect(m.remaining).toBeNull();
    expect(m.declarants.map((d) => d.used)).toEqual([600, 0]);
  });

  it("plafonds estimés et mutualisés : le pot du foyer et ce qui reste", () => {
    const d = foyer();
    d.ceiling_status = [{
      household_id: "foyer", mutualized: true, pool_ceiling: 9420, pool_remaining: 8820,
      per_declarant: [
        { profile_id: "camille", mode: "estimated", ceiling: 4710, used: 600, remaining: 4110, estimated: true },
        { profile_id: "sam", mode: "estimated", ceiling: 4710, used: 0, remaining: 4710, estimated: true },
      ],
    }];
    const m = perModel(d, HH, MEMBERS);
    expect(m.ceilingState).toBe("estimated");
    expect(m.pool).toBe(9420);
    expect(m.remaining).toBe(8820);
  });

  it("en couple (vue foyer) : la somme des foyers fiscaux, la TMI de chacun, jamais mutualisés", () => {
    const d = foyer();
    const couple: Household = { ...HH, status: "cohabiting", declarants: [{ ...HH.declarants[0], children: 1 }, { ...HH.declarants[1], taxable_income: 25000 }] };
    d.tax_savings = [
      { household_id: "foyer/camille", total_deductible: 600, total_saving: 180, marginal_rate: 0.3, complete: true, per_declarant: [{ profile_id: "camille", deductible: 600, saving: 180 }] },
      { household_id: "foyer/sam", total_deductible: 0, total_saving: 0, marginal_rate: 0.11, complete: true, per_declarant: [{ profile_id: "sam", deductible: 0, saving: 0 }] },
    ];
    d.ceiling_status = [
      { household_id: "foyer/camille", mutualized: false, pool_ceiling: null, pool_remaining: null, per_declarant: [{ profile_id: "camille", mode: "exact", ceiling: 5000, used: 600, remaining: 4400, estimated: false }] },
      { household_id: "foyer/sam", mutualized: false, pool_ceiling: null, pool_remaining: null, per_declarant: [{ profile_id: "sam", mode: "exact", ceiling: 4000, used: 0, remaining: 4000, estimated: false }] },
    ];
    const m = perModel(d, couple, MEMBERS);
    expect(m.units.map((u) => [u.id, u.name, u.tmi, u.remaining])).toEqual([["foyer/camille", "Camille", 0.3, 4400], ["foyer/sam", "Sam", 0.11, 4000]]);
    expect([m.taxSaved, m.deductible, m.pool, m.remaining, m.mutualized, m.tmi]).toEqual([180, 600, 9000, 8400, false, null]);
    // Vue profil : le foyer fiscal de la personne seule.
    const sam = perModel(d, { id: "foyer/sam", label: "Foyer", parts: 1, declarants: [couple.declarants[1]] }, MEMBERS);
    expect([sam.tmi, sam.remaining, sam.units.length]).toEqual([0.11, 4000, 1]);
  });

  it("foyer incomplet : pas d'économie affichée", () => {
    const d = foyer();
    d.tax_savings = [{ ...d.tax_savings[0], complete: false, total_saving: 0 }];
    const m = perModel(d, HH, MEMBERS);
    expect(m.complete).toBe(false);
    expect(m.taxSaved).toBe(0);
    expect(m.tmi).toBeNull();
  });
});

describe("parts du foyer", () => {
  it("épargne + quote-part du bien = net de chacun ; % du foyer", () => {
    const rows = householdShares(foyer(), MEMBERS, HH, "2026");
    const [c, s] = rows;
    expect(c.savings).toBeCloseTo(20654.8 + 23602.38 + 19959.99 + 5225.21, 2);
    expect(c.property).toBeCloseTo(0.5 * (322500 - 199510), 2);
    expect(c.net).toBeCloseTo(c.savings + c.property, 6);
    expect(c.versedYear).toBe(9474 + 500);
    expect(s.versedYear).toBe(0);
    expect(c.income).toBe(46000);
    expect(c.pct + s.pct).toBeCloseTo(100, 6);
  });

  it("libellé du bien : un seul bien partagé à parts égales", () => {
    expect(propertyRowLabel(foyer())).toBe("Appartement Lyon 7e (50 %)");
    expect(propertyRowLabel({ properties: [] })).toBe("Immobilier (quote-parts)");
  });
});

// Le type FiscalData reste un sous-ensemble de DashboardData.
const _typecheck: FiscalData = {} as DashboardData;
void _typecheck;
