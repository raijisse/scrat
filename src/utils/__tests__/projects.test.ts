import { describe, it, expect } from "vitest";
import type { Account, EnvelopeType, Household, MaturityStatus } from "../../types";
import { availableNow, monthIndex, projectPlans, type ProjectInput, type ProjectsData, type ProjectsOptions } from "../projects";
import { regulatedRate } from "../livrets";

/**
 * Un petit foyer où chaque chiffre se vérifie à la main : rendement supposé
 * nul, aucun versement, sauf mention ; le livret capitalise à son taux. Camille : Livret A 10 000 €, PEA de plus
 * de 5 ans (20 000 € dont 5 000 € de gain), PER 5 000 €. Sam : CTO 10 000 €
 * dont 2 000 € de gain.
 */
const TODAY = "2026-11-27";

const acc = (id: string, envelope_type: EnvelopeType, initial_balance: number, extra: Partial<Account> = {}): Account => ({
  id, label: id, envelope_type, initial_balance, target: 0, color: "#000", target_history: {}, ...extra,
});
const row = (account_id: string, current_balance: number, monthly = 0) => ({
  account_id, current_balance, target: 0, monthly_avg_contribution: monthly, monthly_avg_gain: 0, estimated_target_date: null, on_track: false,
});
const maturity = (account_id: string, envelope_type: EnvelopeType, years: number, date: string, matured: boolean): MaturityStatus => ({
  account_id, envelope_type, maturity_years: years, matured, maturity_date: date, months_remaining: null, opening_year: null, needs_opening_date: false,
});
const HH: Household = {
  id: "foyer", label: "Foyer", parts: 2, mutualize_ceilings: true,
  declarants: [{ profile_id: "camille", taxable_income: 46000 }, { profile_id: "sam", taxable_income: 38500 }],
};

function data(): ProjectsData {
  return {
    accounts: [
      acc("camille:livret", "livret_a", 10_000),
      acc("camille:pea", "pea", 15_000),
      acc("camille:per", "per", 5_000),
      acc("sam:cto", "cto", 8_000),
    ],
    entries: [],
    portfolios: { "sam:cto": { lines: [], total_cost: 8_000, total_value: 10_000, total_gain: 2_000, total_gain_pct: 0 } },
    projection: {
      per_account: [row("camille:livret", 10_000), row("camille:pea", 20_000), row("camille:per", 5_000), row("sam:cto", 10_000)],
      total_current: 0, total_target: 0, estimated_target_date: null,
    },
    maturities: [maturity("camille:pea", "pea", 5, "2021-03-15", true)],
    envelope_summaries: [],
    households: [HH],
    tax_savings: [{ household_id: "foyer", total_deductible: 0, total_saving: 0, marginal_rate: 0.3, complete: true, per_declarant: [] }],
  };
}

const opts = (over: Partial<ProjectsOptions> = {}): ProjectsOptions => ({
  today: TODAY,
  members: ["camille", "sam"],
  ownerOf: (id) => id.split(":")[0],
  reserves: { camille: 3_000 },
  rateOf: () => 0,
  ...over,
});

const project = (over: Partial<ProjectInput>): ProjectInput => ({
  id: "p", label: "Projet", amount: 1_000, month: "2026-12", shared: false, keeps_value: false, owner: "camille", ...over,
});

// Coût d'un euro retiré : PEA de plus de 5 ans = quote-part de gain × 18,6 % ;
// CTO = quote-part de gain × 31,4 %.
const PEA_COST = 0.25 * 0.186;
const CTO_COST = 0.2 * 0.314;
const LIVRET_RATE = regulatedRate("livret_a", TODAY)!.rate;
/** Le livret de Camille au bout de `months` mois. */
const livret = (months: number, start = 10_000) => start * (1 + LIVRET_RATE) ** (months / 12);

describe("disponible aujourd'hui", () => {
  it("net d'impôt, hors réserve et hors PER ; par personne", () => {
    const a = availableNow(data(), opts());
    expect(a.livrets).toBeCloseTo(7_000, 6);
    expect(a.placements).toBeCloseTo(20_000 * (1 - PEA_COST) + 10_000 * (1 - CTO_COST), 6);
    expect(a.reserve).toBe(3_000);
    expect(a.blocked).toBeCloseTo(5_000, 6);
    expect(a.total).toBeCloseTo(a.livrets + a.placements, 6);
    expect(a.byOwner.camille).toBeCloseTo(7_000 + 20_000 * (1 - PEA_COST), 6);
    expect(a.byOwner.sam).toBeCloseTo(10_000 * (1 - CTO_COST), 6);
  });

  it("un PER, un PEA de moins de 5 ans, un versé inconnu : non comptés, avec leur raison", () => {
    const d = data();
    d.maturities = [maturity("camille:pea", "pea", 5, "2027-06-01", false)];
    d.accounts.push(acc("sam:av", "assurance_vie", 0), acc("sam:autre", "other", 2_000));
    d.projection!.per_account.push(row("sam:av", 4_000), row("sam:autre", 2_000));
    const a = availableNow(d, opts());
    const reasons = Object.fromEntries(a.excluded.map((x) => [x.accountId, x.reason]));
    expect(reasons["camille:per"]).toBe("retraite");
    expect(reasons["camille:pea"]).toBe("5 ans le 1er juin 2027");
    expect(reasons["sam:av"]).toBe("versé à renseigner");
    // Comme dans Fiscalité : un compte « autre » n'est pas estimé.
    expect(reasons["sam:autre"]).toBe("non estimé");
  });
});

describe("un projet", () => {
  it("se paie d'abord par le livret (hors réserve), puis l'enveloppe la moins taxée", () => {
    const [plan] = projectPlans(data(), [project({ amount: 8_000 })], opts()).plans;
    expect(plan.short).toBe(0);
    expect(plan.lines.map((l) => l.accountId)).toEqual(["camille:livret", "camille:pea"]);
    const fromLivret = livret(1) - 3_000;
    expect(plan.lines[0].gross).toBeCloseTo(fromLivret, 6);
    // Le reste net du PEA : brut = net / (1 − coût).
    expect(plan.lines[1].gross).toBeCloseTo((8_000 - fromLivret) / (1 - PEA_COST), 6);
    expect(plan.tax).toBeCloseTo((8_000 - fromLivret) / (1 - PEA_COST) - (8_000 - fromLivret), 6);
  });

  it("trop gros : ce qui manque, et l'effort mensuel qui le comble à la date, arrondi aux 10 € du dessus", () => {
    const [plan] = projectPlans(data(), [project({ amount: 30_000, month: "2027-11" })], opts()).plans;
    const available = livret(12) - 3_000 + 20_000 * (1 - PEA_COST);
    expect(plan.short).toBeCloseTo(30_000 - available, 6);
    expect(plan.effort).toBe(Math.ceil((30_000 - available) / 12 / 10) * 10);
  });

  it("les projets s'enchaînent : le second puise dans ce que le premier a laissé", () => {
    const plans = projectPlans(
      data(),
      [project({ id: "b", amount: 20_000, month: "2027-06" }), project({ id: "a", amount: 5_000, month: "2027-01" })],
      opts(),
    ).plans;
    expect(plans.map((p) => p.project.id)).toEqual(["a", "b"]);
    // Le livret paie le premier ; le second ne retrouve que ce qu'il en reste, réserve gardée.
    const left = livret(5, livret(2) - 5_000);
    expect(plans[1].lines.find((l) => l.accountId === "camille:livret")!.gross).toBeCloseTo(left - 3_000, 6);
  });

  it("un PEA qui passe ses 5 ans avant la date du projet compte à cette date", () => {
    const d = data();
    d.maturities = [maturity("camille:pea", "pea", 5, "2027-06-01", false)];
    const before = projectPlans(d, [project({ amount: 10_000, month: "2027-05" })], opts()).plans[0];
    const after = projectPlans(d, [project({ amount: 10_000, month: "2027-06" })], opts()).plans[0];
    expect(before.lines.map((l) => l.accountId)).not.toContain("camille:pea");
    expect(before.short).toBeCloseTo(10_000 - (livret(6) - 3_000), 6);
    expect(after.lines.map((l) => l.accountId)).toContain("camille:pea");
    expect(after.short).toBe(0);
  });

  it("commun : moitié chacun ; ce qui manque à l'un passe à l'autre", () => {
    const [plan] = projectPlans(data(), [project({ amount: 16_000, shared: true })], opts()).plans;
    expect(plan.short).toBe(0);
    const share = Object.fromEntries(plan.shares.map((s) => [s.owner, s.net]));
    expect(share.camille + share.sam).toBeCloseTo(16_000, 6);
    expect(share.sam).toBeCloseTo(8_000, 6);
    // Sam n'a que son CTO : sa moitié se paie à 31,4 % de la quote-part de gain.
    expect(plan.lines.find((l) => l.accountId === "sam:cto")!.tax).toBeCloseTo(8_000 / (1 - CTO_COST) - 8_000, 6);

    const [big] = projectPlans(data(), [project({ amount: 24_000, shared: true })], opts()).plans;
    const s2 = Object.fromEntries(big.shares.map((s) => [s.owner, s.net]));
    // Sam ne peut mettre que son CTO net ; Camille prend le reste.
    expect(s2.sam).toBeCloseTo(10_000 * (1 - CTO_COST), 6);
    expect(s2.camille).toBeCloseTo(24_000 - 10_000 * (1 - CTO_COST), 6);
  });

  it("vue profil : un projet commun compte pour sa moitié", () => {
    const [plan] = projectPlans(data(), [project({ amount: 10_000, shared: true })], opts({ members: ["camille"] })).plans;
    expect(plan.due).toBe(5_000);
    expect(plan.shares).toEqual([{ owner: "camille", net: 5_000 }]);
  });

  it("le livret capitalise à son taux et reçoit ses versements jusqu'au plafond", () => {
    const d = data();
    d.projection!.per_account[0] = row("camille:livret", 10_000, 100);
    d.envelope_summaries = [{ account_id: "camille:livret", envelope_type: "livret_a", label: "Livret A", plafond: 10_150, basis: "balance", basis_amount: 10_000, remaining: 150, pct: 98, near_limit: true }];
    const [plan] = projectPlans(d, [project({ amount: 1, month: "2027-03" })], opts({ reserves: {} })).plans;
    // Quatre mois : versements bloqués au plafond (10 150 €), plus les intérêts.
    expect(plan.margin).toBeGreaterThan(10_150 - 1);
    expect(plan.margin).toBeLessThan(10_150 + 200 + 20_000);
  });
});

describe("courbe", () => {
  it("rien avant le projet ; ensuite, le patrimoine perd ce qui sort ; gardé, il ne perd que l'impôt", () => {
    const spent = projectPlans(data(), [project({ amount: 8_000, month: "2027-02" })], opts({ horizonMonths: 6 }));
    const k = monthIndex("2027-02") - monthIndex(TODAY);
    expect(spent.delta.slice(0, k)).toEqual(new Array(k).fill(0));
    expect(spent.delta[k]).toBeCloseTo(-(8_000 + spent.plans[0].tax), 6);
    expect(spent.delta).toHaveLength(7);

    const kept = projectPlans(data(), [project({ amount: 8_000, month: "2027-02", keeps_value: true })], opts({ horizonMonths: 6 }));
    expect(kept.delta[k]).toBeCloseTo(-kept.plans[0].tax, 6);
    expect(kept.markers).toEqual([{ k, label: "Projet" }]);
  });

  it("par personne : la somme redonne l'effet total ; un projet commun pèse sur chacun selon sa part", () => {
    const m = projectPlans(data(), [project({ amount: 16_000, month: "2027-02", shared: true })], opts({ horizonMonths: 6 }));
    const k = monthIndex("2027-02") - monthIndex(TODAY);
    for (let i = 0; i <= 6; i++) expect(m.deltaByOwner.camille[i] + m.deltaByOwner.sam[i]).toBeCloseTo(m.delta[i], 6);
    const lines = m.plans[0].lines;
    const grossOf = (owner: string) => lines.filter((l) => l.owner === owner).reduce((t, l) => t + l.gross, 0);
    expect(m.deltaByOwner.sam[k]).toBeCloseTo(-grossOf("sam"), 6);
    expect(m.deltaByOwner.camille[k]).toBeCloseTo(-grossOf("camille"), 6);
  });
});
