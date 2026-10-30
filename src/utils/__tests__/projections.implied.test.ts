import { describe, it, expect } from "vitest";
import { impliedAnnualReturn } from "../projections";
import type { DailyPoint } from "../../types";

/** Historique quotidien sur un an, croissance linéaire de `perMonth` €/mois. */
function line(start: number, perMonth: number, today: Date): DailyPoint[] {
  const out: DailyPoint[] = [];
  const d = new Date(today); d.setDate(d.getDate() - 365);
  for (let i = 0; i <= 365; i++) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({ date: iso, total: start + (perMonth * i) / 30.4375 });
    d.setDate(d.getDate() + 1);
  }
  return out;
}
const today = new Date(2026, 9, 30);

describe("impliedAnnualReturn", () => {
  it("rendement = (pente − versements − CRD) / capital financier moyen, annualisé composé", () => {
    // pente 1 000 €/mois, versements 400, capital financier moyen 60 000 → 600/60 000 = 1 %/mois
    const h = line(54_000, 1000, today); // moyenne de la fenêtre = 60 000
    const r = impliedAnnualReturn(h, { monthlyContribution: 400, realEstateStart: 0, realEstateMonthly: 0 }, today)!;
    expect(r).toBeCloseTo(Math.pow(1.01, 12) - 1, 3);
  });

  it("retire l'immo du capital et sa croissance de la pente", () => {
    const h = line(54_000, 1000, today);
    // immo 30 000 → capital financier moyen 30 000 ; croissance immo 100 → perf 500/30 000
    const r = impliedAnnualReturn(h, { monthlyContribution: 400, realEstateStart: 30_000, realEstateMonthly: 100 }, today)!;
    expect(r).toBeCloseTo(Math.pow(1 + 500 / 30_000, 12) - 1, 3);
  });

  it("négatif quand le patrimoine monte moins vite que les versements", () => {
    const h = line(54_000, 200, today);
    expect(impliedAnnualReturn(h, { monthlyContribution: 400, realEstateStart: 0, realEstateMonthly: 0 }, today)!).toBeLessThan(0);
  });

  it("null sans tendance (historique trop court) ou sans capital financier", () => {
    expect(impliedAnnualReturn(line(54_000, 1000, today).slice(-30), { monthlyContribution: 0, realEstateStart: 0, realEstateMonthly: 0 }, today)).toBeNull();
    expect(impliedAnnualReturn(line(54_000, 1000, today), { monthlyContribution: 0, realEstateStart: 100_000, realEstateMonthly: 0 }, today)).toBeNull();
  });
});
