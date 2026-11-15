import { describe, it, expect } from "vitest";
import type { Account, DailyPoint, PropertyUpdate } from "../../types";
import { computeYearlyCheckpoints, impliedReturn, projectLinear, trendHistory } from "../projections";
import { crdMonthlyDrop, monthlyRepayments } from "../propertyEquity";

const up = (date: string, crd: number, value = 300000): PropertyUpdate => ({
  id: date, property_id: "apt", date, estimated_value: value, crd,
});

describe("crdMonthlyDrop (calc13)", () => {
  it("pente en jours sur l'année : deux relevés le même mois ne l'annulent plus", () => {
    const m = crdMonthlyDrop([up("2026-01-05", 200000), up("2026-05-05", 197000), up("2026-05-29", 196500)]);
    // 3 500 € en 144 jours ≈ 739 €/mois
    expect(m).toBeCloseTo((3500 / 144) * 30.4375, 1);
  });

  it("une réestimation à CRD constant ne fige pas l'amortissement", () => {
    const m = crdMonthlyDrop([up("2026-01-01", 200000), up("2026-04-01", 197000), up("2026-04-20", 197000, 310000)]);
    expect(m).toBeGreaterThan(0);
  });

  it("ignore les relevés de plus d'un an avant le dernier, sauf s'il n'y a rien d'autre", () => {
    const recent = crdMonthlyDrop([up("2024-01-01", 250000), up("2025-06-01", 210000), up("2026-01-01", 205000)]);
    expect(recent).toBeCloseTo((5000 / 214) * 30.4375, 1);
    const sparse = crdMonthlyDrop([up("2024-01-01", 250000), up("2026-01-01", 205000)]);
    expect(sparse).toBeGreaterThan(0);
  });

  it("0 sans prêt connu, le même jour, ou si le CRD remonte", () => {
    expect(crdMonthlyDrop([up("2026-01-01", 200000)])).toBe(0);
    expect(crdMonthlyDrop([up("2026-01-01", 200000), up("2026-01-01", 199000)])).toBe(0);
    expect(crdMonthlyDrop([up("2026-01-01", 200000), up("2026-03-01", 210000)])).toBe(0);
  });

  it("quote-part appliquée par bien, jusqu'à un CRD nul", () => {
    const props = [{ id: "apt", label: "", purchase_price: 0, share: 0.5 }];
    const ups = [up("2026-01-01", 200000), up("2026-07-01", 194000)];
    const plan = monthlyRepayments({ properties: props, property_updates: ups }, "2026-07-01");
    expect(plan[0]).toBeCloseTo(crdMonthlyDrop(ups) * 0.5);
    expect(plan.reduce((t, x) => t + x, 0)).toBeCloseTo(194000 * 0.5, 6);
  });
});

describe("computeYearlyCheckpoints (calc09)", () => {
  it("le jalon de l'atteinte dit « atteint » au lieu d'afficher la cible plafonnée", () => {
    const cps = computeYearlyCheckpoints(
      { financialStart: 90000, savingsMonthly: 2000, realEstateStart: 0, realEstateMonthly: 0, target: 120000 },
      new Date(2026, 10, 12),
    );
    const last = cps[cps.length - 1];
    expect(last.reached).toBe(true);
    expect(last.projected).toBeGreaterThanOrEqual(120000);
    expect(cps.slice(0, -1).every((c) => !c.reached && c.projected < 120000)).toBe(true);
  });
});

const acc = (id: string): Account => ({
  id, label: id, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "livret_a",
});

/** Un compte suivi depuis le début (+500 €/mois versés) et un second ajouté au suivi au 6e mois avec 10 000 €. */
function withAddedAccount() {
  const days: string[] = [];
  for (let d = new Date(Date.UTC(2025, 10, 1)); d <= new Date(Date.UTC(2026, 10, 12)); d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  const monthsSince = (iso: string) => (+iso.slice(0, 4) - 2025) * 12 + (+iso.slice(5, 7) - 11);
  const a: DailyPoint[] = days.map((date) => ({ date, total: 20000 + 500 * monthsSince(date) }));
  const b: DailyPoint[] = days.filter((d) => d >= "2026-05-01").map((date) => ({ date, total: 10000 }));
  const history = days.map((date, i) => ({ date, total: a[i].total + (date >= "2026-05-01" ? 10000 : 0) }));
  const entries = days
    .filter((d) => d.endsWith("-01") && d > "2025-11-01")
    .map((date) => ({ id: date, account_id: "a", date, balance: 0, contribution: 500 }));
  return {
    history, entries, accounts: [acc("a"), acc("b")],
    account_history: { a, b }, properties: [], property_updates: [],
  };
}

/** Un livret à 20 000 € sans versement, et un bien relevé pour la première fois le 1er mai 2026 :
 *  le serveur le compte dès le premier jour, à ce relevé (history.rs value_at). */
function withLateStatement() {
  const days: string[] = [];
  for (let d = new Date(Date.UTC(2025, 10, 1)); d <= new Date(Date.UTC(2026, 10, 12)); d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return {
    history: days.map((date) => ({ date, total: 20000 + (350000 - 267000) })),
    entries: [], accounts: [acc("a")],
    account_history: { a: days.map((date) => ({ date, total: 20000 })) },
    properties: [{ id: "p", label: "Maison", purchase_price: 300000, share: 1 }],
    property_updates: [{ id: "u", property_id: "p", date: "2026-05-01", estimated_value: 350000, crd: 267000 }],
  };
}

describe("trendHistory / impliedReturn (calc01)", () => {
  it("efface la marche d'un compte ajouté : la pente ne garde que les versements", () => {
    const data = withAddedAccount();
    const raw = projectLinear(data.history, 12, new Date(2026, 10, 12))!;
    const clean = projectLinear(trendHistory(data), 12, new Date(2026, 10, 12))!;
    expect(raw.monthlyRate).toBeGreaterThan(1000);
    expect(clean.monthlyRate).toBeGreaterThan(450);
    expect(clean.monthlyRate).toBeLessThan(550);
    // La courbe garde sa valeur du jour : la projection part du même point.
    expect(clean.points[0].total).toBe(raw.points[0].total);
  });

  it("rendement implicite : pas d'effet marché quand tout vient des versements et des ajouts", () => {
    expect(impliedReturn(withAddedAccount(), new Date(2026, 10, 12))).toBeCloseTo(0, 6);
  });

  it("null sous 12 mois d'historique", () => {
    const data = withAddedAccount();
    expect(impliedReturn({ ...data, history: data.history.slice(200) }, new Date(2026, 10, 12))).toBeNull();
  });

  it("bien relevé après le premier jour : la courbe le comptait déjà, ni marche à effacer ni rendement négatif", () => {
    const data = withLateStatement();
    expect(trendHistory(data)).toEqual(data.history);
    expect(impliedReturn(data, new Date(2026, 10, 12))).toBeCloseTo(0, 6);
  });
});
