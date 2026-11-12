import { describe, it, expect } from "vitest";
import { financialHistory, impliedAnnualReturn } from "../projections";
import { equityAt } from "../propertyEquity";
import type { DailyPoint, Property, PropertyUpdate } from "../../types";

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
  it("rendement = (pente − versements) / capital financier moyen, annualisé composé", () => {
    // pente 1 000 €/mois, versements 400, capital moyen 60 000 → 600/60 000 = 1 %/mois
    const h = line(54_000, 1000, today); // moyenne de la fenêtre = 60 000
    expect(impliedAnnualReturn(h, 400, today)!).toBeCloseTo(Math.pow(1.01, 12) - 1, 3);
  });

  it("négatif quand le patrimoine monte moins vite que les versements", () => {
    expect(impliedAnnualReturn(line(54_000, 200, today), 400, today)!).toBeLessThan(0);
  });

  it("null sans tendance (historique trop court) ou sans capital", () => {
    expect(impliedAnnualReturn(line(54_000, 1000, today).slice(-30), 0, today)).toBeNull();
    expect(impliedAnnualReturn(line(-80_000, 10, today), 0, today)).toBeNull();
  });
});

describe("equityAt / financialHistory", () => {
  const props: Property[] = [{ id: "m", label: "Maison", purchase_price: 300_000, share: 0.5 }];
  const ups: PropertyUpdate[] = [
    { id: "1", property_id: "m", date: "2026-01-01", estimated_value: 300_000, crd: 200_000 },
    { id: "2", property_id: "m", date: "2026-03-02", estimated_value: 360_000, crd: 196_000 },
  ];

  it("share × (valeur interpolée − CRD tenu) entre mises à jour, bornée aux extrémités", () => {
    const data = { properties: props, property_updates: ups };
    expect(equityAt(data, "2025-06-01")).toBe(50_000);
    expect(equityAt(data, "2026-01-31")).toBeCloseTo(0.5 * (300_000 + (60_000 * 30) / 60 - 200_000), 6);
    expect(equityAt(data, "2027-01-01")).toBe(82_000);
    expect(equityAt({ properties: props, property_updates: [] }, "2026-01-01")).toBe(150_000); // sans mise à jour : prix d'achat
  });

  it("une réévaluation immo ne gonfle plus le rendement implicite", () => {
    // patrimoine financier plat à 100 000 + immo qui passe de 50 000 à 82 000 dans la fenêtre
    const fin = line(100_000, 0, today);
    const data = { properties: props, property_updates: ups };
    const total = fin.map((p) => ({ date: p.date, total: p.total + equityAt(data, p.date) }));
    expect(impliedAnnualReturn(total, 0, today)!).toBeGreaterThan(0.1); // pollué par l'immo
    expect(impliedAnnualReturn(financialHistory(total, data), 0, today)!).toBeCloseTo(0, 6);
  });
});
