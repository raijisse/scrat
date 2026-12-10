import { describe, expect, it } from "vitest";
import type { DashboardData, DashboardLoan, Loan, LoanAdjustment, LoanInsurancePeriod, Property, PropertyUpdate } from "../../types";
import { addMonths, loanView } from "../loans";
import {
  crdAt, currentOf, equityAt, monthlyRepayments, netOf, principalAt, propertyAt, propertyCurve, repaidBetween, resaleCurve, statementCrd,
  trackedSince, valueAt,
} from "../propertyEquity";
import { decompose } from "../growth";
import { mergeProfiles } from "../mergeProfiles";

const TODAY = "2026-11-12";
const house: Property = { id: "p", label: "Maison", purchase_price: 300_000, share: 0.5 };
const ups: PropertyUpdate[] = [
  { id: "u1", property_id: "p", date: "2025-01-01", estimated_value: 300_000, crd: 250_000 },
  { id: "u2", property_id: "p", date: "2026-01-01", estimated_value: 320_000, crd: 240_000 },
];
const loan: Loan = {
  id: "L", property_id: "p", label: "Prêt", kind: "amortissable", principal: 200_000, annual_rate: 0.035, duration_months: 300,
  start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
};

function dash(l: Loan, adjustments: LoanAdjustment[] = [], insurance: LoanInsurancePeriod[] = [], today = TODAY): DashboardLoan {
  return { loan: l, adjustments, insurance_periods: insurance, view: loanView(l, adjustments, insurance, today) };
}

const withLoan = { properties: [house], property_updates: ups, loans: [dash(loan)] };
const scheduled = (date: string) => crdAt(withLoan, "p", date);

describe("propertyEquity — sans prêt : les relevés", () => {
  const data = { properties: [house], property_updates: ups };
  it("valeur interpolée entre relevés, CRD tenu jusqu'au relevé suivant ; tenus hors de leur plage", () => {
    expect(crdAt(data, "p", "2025-07-02")).toBe(250_000);
    expect(crdAt(data, "p", "2025-12-31")).toBe(250_000);
    expect(crdAt(data, "p", "2026-01-01")).toBe(240_000);
    expect(valueAt(data, "p", "2025-07-02")).toBeCloseTo(300_000 + (20_000 * 182) / 365, 6);
    expect(crdAt(data, "p", "2020-01-01")).toBe(250_000);
    expect(valueAt(data, "p", "2030-01-01")).toBe(320_000);
    expect(valueAt({ properties: [house], property_updates: [] }, "p", TODAY)).toBe(300_000);
    expect(currentOf(data, "p", TODAY)).toEqual({ value: 320_000, crd: 240_000, source: "releve" });
    expect(statementCrd(ups[0])).toBe(250_000);
  });
  it("hors du suivi avant le premier relevé", () => {
    expect(propertyAt(data, "p", "2024-12-31", TODAY)).toBeNull();
    expect(trackedSince(data, "p", TODAY)).toBe("2025-01-01");
  });
});

describe("propertyEquity — avec un prêt : l'échéancier du serveur", () => {
  it("le CRD des relevés saisis est remplacé par celui de l'échéancier", () => {
    const l = withLoan.loans[0];
    expect(scheduled("2024-01-09")).toBe(0);
    expect(scheduled("2024-01-10")).toBe(200_000);
    expect(scheduled("2024-02-05")).toBe(l.view.schedule[0].crd_after);
    expect(scheduled("2026-01-01")).not.toBe(240_000);
    expect(currentOf(withLoan, "p", TODAY)).toEqual({ value: 320_000, crd: l.view.crd_today, source: "pret" });
    expect(principalAt(withLoan, "p", "2024-01-09")).toBe(0);
    expect(principalAt(withLoan, "p", TODAY)).toBe(200_000);
  });

  it("courbe : mêmes points que history.rs::equity_series (relevés, échéances, aujourd'hui), linéaire entre eux", () => {
    // Relevés : valeur saisie − échéancier.
    expect(equityAt(withLoan, "2025-01-01", TODAY)).toBeCloseTo((300_000 - scheduled("2025-01-01")) * 0.5, 6);
    expect(equityAt(withLoan, "2026-01-01", TODAY)).toBeCloseTo((320_000 - scheduled("2026-01-01")) * 0.5, 6);
    // Échéances : valeur interpolée (ou à plat) − échéancier.
    expect(equityAt(withLoan, "2026-03-05", TODAY)).toBeCloseTo((320_000 - scheduled("2026-03-05")) * 0.5, 6);
    expect(equityAt(withLoan, "2024-06-05", TODAY)).toBeCloseTo((300_000 - scheduled("2024-06-05")) * 0.5, 6);
    // Aujourd'hui, puis à plat.
    expect(equityAt(withLoan, TODAY, TODAY)).toBeCloseTo((320_000 - scheduled(TODAY)) * 0.5, 6);
    expect(equityAt(withLoan, "2030-01-01", TODAY)).toBe(equityAt(withLoan, TODAY, TODAY));
    // Entre deux échéances : le CRD de la précédente, rien n'est remboursé au prorata.
    const a = equityAt(withLoan, "2026-03-05", TODAY);
    expect(equityAt(withLoan, "2026-03-20", TODAY)).toBeCloseTo(a, 6);
    expect(equityAt(withLoan, "2026-04-04", TODAY)).toBeCloseTo(a, 6);
    expect(equityAt(withLoan, "2026-04-05", TODAY)).toBeCloseTo((320_000 - scheduled("2026-04-05")) * 0.5, 6);
    // Sans relevé : le prix d'achat moins l'échéancier, dès le déblocage.
    const bare = { properties: [house], property_updates: [], loans: withLoan.loans };
    expect(equityAt(bare, "2025-02-05", TODAY)).toBeCloseTo((300_000 - scheduled("2025-02-05")) * 0.5, 6);
    expect(trackedSince(bare, "p", TODAY)).toBe("2024-01-10");
  });

  it("la décomposition reste exacte : capital remboursé = baisse de l'échéancier, résidu nul", () => {
    const history = [];
    for (let d = "2026-01-01"; d <= TODAY; d = addDays(d, 1)) history.push({ date: d, total: 10_000 + equityAt(withLoan, d, TODAY) });
    const data = { ...withLoan, accounts: [], entries: [], history, account_history: {} };
    const b = decompose(data, "2026-03-05", "2026-09-05", TODAY);
    expect(b.capitalRembourse).toBeCloseTo((scheduled("2026-03-05") - scheduled("2026-09-05")) * 0.5, 6);
    expect(b.residu).toBeCloseTo(0, 6);
    const curve = propertyCurve(withLoan, "p", TODAY);
    expect(repaidBetween(curve.at("2026-03-05")!, curve.at("2026-09-05")!)).toBeCloseTo(scheduled("2026-03-05") - scheduled("2026-09-05"), 6);
    expect(netOf({ value: 10, crd: 4 })).toBe(6);
  });

  it("une correction du restant dû recale le CRD à partir de sa date", () => {
    const adj = [{ id: "a", loan_id: "L", date: "2026-01-05", outstanding: 150_000 }];
    const data = { ...withLoan, loans: [dash(loan, adj)] };
    expect(crdAt(data, "p", "2026-01-05")).toBe(150_000);
    expect(crdAt(data, "p", "2025-12-05")).toBe(scheduled("2025-12-05"));
    expect(crdAt(data, "p", "2026-06-05")).toBeLessThan(150_000);
  });

  it("plusieurs prêts : les CRD s'additionnent", () => {
    const ptz: Loan = { ...loan, id: "PTZ", principal: 40_000, annual_rate: 0, duration_months: 240 };
    const data = { ...withLoan, loans: [dash(loan), dash(ptz)] };
    expect(crdAt(data, "p", TODAY)).toBeCloseTo(scheduled(TODAY) + data.loans[1].view.crd_today, 2);
  });
});

describe("propertyEquity — capital remboursé à venir (projections)", () => {
  it("variable mois par mois, quote-part comprise, nul après la dernière échéance", () => {
    const plan = monthlyRepayments(withLoan, TODAY);
    const end = withLoan.loans[0].view.end_date;
    expect(plan.length).toBeGreaterThan(200);
    expect(addMonths(TODAY, plan.length - 1) <= end).toBe(true);
    expect(plan[0]).toBeCloseTo((scheduled(TODAY) - scheduled(addMonths(TODAY, 1))) * 0.5, 6);
    expect(plan[plan.length - 1]).toBeGreaterThan(plan[0]); // l'amortissement s'accélère
    expect(plan.reduce((t, x) => t + x, 0)).toBeCloseTo(scheduled(TODAY) * 0.5, 2);
  });
  it("mois du calendrier : le mois en cours n'a que ses échéances restantes, l'année ne prend pas celle de janvier", () => {
    // Le 12 novembre, échéances le 5 : rien d'ici fin novembre, celle du 5 décembre en décembre.
    const plan = monthlyRepayments(withLoan, TODAY, undefined, true);
    expect(plan[0]).toBe(0);
    expect(plan[1]).toBeCloseTo((scheduled("2026-11-30") - scheduled("2026-12-31")) * 0.5, 6);
    expect(plan[0] + plan[1]).toBeCloseTo((scheduled(TODAY) - scheduled("2026-12-31")) * 0.5, 6);
    expect(plan.reduce((t, x) => t + x, 0)).toBeCloseTo(scheduled(TODAY) * 0.5, 2);
  });
  it("sans prêt : la pente des relevés, jusqu'à un CRD nul", () => {
    const plan = monthlyRepayments({ properties: [house], property_updates: ups }, TODAY);
    expect(new Set(plan.slice(0, -1).map((x) => Math.round(x * 100))).size).toBe(1);
    expect(plan.reduce((t, x) => t + x, 0)).toBeCloseTo(240_000 * 0.5, 2);
  });
  it("rien sans CRD", () => {
    expect(monthlyRepayments({ properties: [house], property_updates: [] }, TODAY)).toEqual([]);
  });
});

describe("propertyEquity — foyer (mergeProfiles)", () => {
  it("chaque copie d'un bien commun suit sa copie du prêt, pour sa quote-part", () => {
    const part = (): DashboardData => ({
      properties: [house], property_updates: ups, loans: [dash(loan, [{ id: "a", loan_id: "L", date: "2025-01-05", outstanding: 190_000 }])],
      net_worth: { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
      accounts: [], entries: [], projection: { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
      snapshots: [], ultimate_target: null, currency: "EUR", badges: {}, positions: [], portfolios: {}, portfolio_snapshots: {},
      envelope_summaries: [], tax_savings: [], households: [], ceiling_status: [], maturities: [], history: [], account_history: {},
      account_returns: {}, period_perf: { m1: null, m3: null, y1: null, ytd: null, all: null }, dividends_received: [], operations: [],
    });
    const r = mergeProfiles([{ profileId: "camille", data: part() }, { profileId: "sam", data: part() }]);
    if (!r.ok) throw new Error("fusion");
    const foyer = r.data;
    expect(foyer.loans!.map((l) => [l.loan.id, l.loan.property_id, l.adjustments[0].loan_id])).toEqual([
      ["camille:L", "camille:p", "camille:L"],
      ["sam:L", "sam:p", "sam:L"],
    ]);
    const alone = { properties: [house], property_updates: ups, loans: part().loans };
    expect(crdAt(foyer, "sam:p", TODAY)).toBe(crdAt(alone, "p", TODAY));
    expect(equityAt(foyer, TODAY, TODAY)).toBeCloseTo(2 * equityAt(alone, TODAY, TODAY), 6);
  });
});

function addDays(iso: string, n: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}

describe("propertyEquity — CRD sans prêt : tenu entre deux relevés (incident du 12/11/2026)", () => {
  // Bien sans prêt, relevés après chaque échéance (le 28) ; le 12/11 : CRD inchangé.
  const studio: Property[] = [{ id: "s", label: "Studio", purchase_price: 168_000, share: 1 }];
  const statements: PropertyUpdate[] = [
    { id: "a", property_id: "s", date: "2026-10-28", estimated_value: 350_000, crd: 262_034.49 },
    { id: "b", property_id: "s", date: "2026-11-12", estimated_value: 350_000, crd: 262_034.49 },
    { id: "c", property_id: "s", date: "2026-12-10", estimated_value: 350_000, crd: 261_049.5 },
  ];
  const data = { properties: studio, property_updates: statements };
  it("la courbe ne fait pas baisser un CRD entre deux relevés", () => {
    expect(propertyAt(data, "s", "2026-11-30", "2026-12-10")!.crd).toBe(262_034.49);
    expect(propertyAt(data, "s", "2026-12-09", "2026-12-10")!.crd).toBe(262_034.49);
    expect(propertyAt(data, "s", "2026-12-10", "2026-12-10")!.crd).toBe(261_049.5);
    expect(equityAt(data, "2026-11-30", "2026-12-10")).toBeCloseTo(350_000 - 262_034.49, 6);
  });
});

// Le serveur tient le premier point d'un bien depuis le premier jour de la courbe (history.rs
// value_at) : le bien y est dès ce jour, pas à son premier relevé.
describe("propertyCurve — tenu depuis le premier jour de la courbe", () => {
  const data = { properties: [house], property_updates: ups };
  it("tient le premier relevé depuis ce jour, rien avant", () => {
    const curve = propertyCurve(data, "p", TODAY, "2024-06-01");
    expect(curve.since).toBe("2024-06-01");
    expect(curve.at("2024-06-01")).toEqual({ value: 300_000, crd: 250_000 });
    expect(curve.at("2024-05-31")).toBeNull();
    expect(trackedSince(data, "p", TODAY, "2024-06-01")).toBe("2024-06-01");
    expect(propertyAt(data, "p", "2024-06-01", TODAY, "2024-06-01")).toEqual({ value: 300_000, crd: 250_000 });
  });
  it("un relevé antérieur à ce jour : rien avant ce jour, la courbe n'a pas encore le bien", () => {
    const curve = propertyCurve(data, "p", TODAY, "2025-06-01");
    expect(curve.since).toBe("2025-06-01");
    expect(curve.at("2025-05-31")).toBeNull();
    expect(curve.at("2025-06-01")!.crd).toBe(250_000);
  });
  it("bien sans relevé ni prêt : son prix d'achat dès ce jour, comme history.rs::equity_series", () => {
    const bare = { properties: [house], property_updates: [] };
    expect(propertyCurve(bare, "p", TODAY).since).toBeNull();
    const curve = propertyCurve(bare, "p", TODAY, "2025-06-01");
    expect(curve.since).toBe("2025-06-01");
    expect(curve.at("2025-05-31")).toBeNull();
    expect(curve.at(TODAY)).toEqual({ value: 300_000, crd: 0 });
  });
  it("prêt débloqué après ce jour : c'est le déblocage qui est tenu (valeur − capital), comme equityCurve", () => {
    const later = { ...loan, start_date: "2025-03-10", first_payment_date: "2025-04-05" };
    const statement = { id: "u", property_id: "p", date: "2025-06-01", estimated_value: 300_000, crd: 0 };
    const data2 = { properties: [house], property_updates: [statement], loans: [dash(later)] };
    const held = propertyCurve(data2, "p", TODAY, "2025-01-03").at("2025-01-03")!;
    expect(held).toEqual({ value: 300_000, crd: 200_000 });
    expect(house.share * netOf(held)).toBeCloseTo(equityAt(data2, "2025-01-03", TODAY), 6);
  });
});

describe("propertyEquity — revente au fil des mois", () => {
  const free: Property = { ...house, share: 1 };
  const bare = { properties: [free], property_updates: [{ id: "u", property_id: "p", date: "2026-01-01", estimated_value: 100_000, crd: 0 }] };
  it("sans prêt ni CRD : la valeur, constante ; longueur months + 1", () => {
    const c = resaleCurve(bare, "p", 12, TODAY);
    expect(c).toHaveLength(13);
    expect(c.every((x) => x === 100_000)).toBe(true);
  });
  it("quote-part appliquée", () => {
    const half = { ...bare, properties: [{ ...free, share: 0.5 }] };
    expect(resaleCurve(half, "p", 6, TODAY)[0]).toBe(50_000);
  });
  it("avec prêt : part x net du jour + capital remboursé cumulé", () => {
    const c = resaleCurve(withLoan, "p", 24, TODAY);
    const plan = monthlyRepayments(withLoan, TODAY, 24, true);
    const base = house.share * netOf(currentOf(withLoan, "p", TODAY));
    let acc = base;
    expect(c[0]).toBeCloseTo(base, 6);
    for (let k = 1; k <= 24; k++) {
      acc += plan[k - 1] ?? 0;
      expect(c[k]).toBeCloseTo(acc, 6);
    }
    expect(c[24]).toBeGreaterThan(c[0]);
  });
  it("CRD > valeur : jamais négatif", () => {
    const under = { properties: [free], property_updates: [{ id: "u", property_id: "p", date: "2026-01-01", estimated_value: 100_000, crd: 150_000 }] };
    expect(resaleCurve(under, "p", 3, TODAY)[0]).toBe(0);
    expect(resaleCurve(under, "p", 3, TODAY).every((x) => x >= 0)).toBe(true);
  });
  it("bien inconnu : des zéros", () => {
    expect(resaleCurve(bare, "zz", 2, TODAY)).toEqual([0, 0, 0]);
  });
});
