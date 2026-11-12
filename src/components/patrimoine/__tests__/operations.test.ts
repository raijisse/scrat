import { describe, it, expect } from "vitest";
import { failureMessage, fundingOf, inputValue, planBuy, planCash, planNewLine, planReinvest, planSell } from "../operations";

const base = { accountId: "pea", date: "2026-11-12", cash: 130 };

describe("planCash", () => {
  it("versement : solde = espèces + montant, déductible pour un PER", () => {
    expect(planCash("versement", { ...base, amount: 500, deductible: true })).toEqual([
      { cmd: "add_entry", args: { accountId: "pea", date: "2026-11-12", contribution: 500, balance: 630, deductible: true } },
    ]);
  });
  it("retrait : contribution négative", () => {
    expect(planCash("retrait", { ...base, amount: 30 })[0].args).toMatchObject({ contribution: -30, balance: 100 });
  });
  it("intérêts / dividende en espèces : pas un versement", () => {
    expect(planCash("interets", { ...base, amount: 12.345 })[0].args).toMatchObject({ contribution: 0, balance: 142.35 });
  });
  it("correction : le montant EST le nouveau solde", () => {
    expect(planCash("correction", { ...base, amount: 99.999 })[0].args).toMatchObject({ contribution: 0, balance: 100 });
  });
});

describe("achats", () => {
  const p = { id: "p1", shares: 10, avg_cost: 100 };
  it("achat d'une ligne détenue : PRU recalculé, espèces dépensées", () => {
    expect(planBuy(p, { ...base, cash: 1000, shares: 10, price: 50, deposit: 0 })).toEqual([
      { cmd: "update_position", args: { positionId: "p1", shares: 20, avgCost: 75 } },
      { cmd: "add_entry", args: { accountId: "pea", date: "2026-11-12", contribution: 0, balance: 500, deductible: false } },
    ]);
  });
  it("espèces insuffisantes : versement préalable puis achat", () => {
    const f = fundingOf(10, 50, 130);
    expect(f).toEqual({ cost: 500, shortfall: 370 });
    const steps = planBuy(p, { ...base, shares: 10, price: 50, deposit: 400 });
    expect(steps.slice(1).map((s) => s.args)).toEqual([
      { accountId: "pea", date: "2026-11-12", contribution: 400, balance: 530, deductible: false },
      { accountId: "pea", date: "2026-11-12", contribution: 0, balance: 30, deductible: false },
    ]);
  });
  it("nouvelle ligne déjà détenue (reprise d'un portefeuille) : aucune écriture d'espèces", () => {
    const steps = planNewLine({ ...base, ticker: "CW8.PA", label: "MSCI World", shares: 25, price: 468, deposit: 0, paid: false });
    expect(steps).toEqual([{ cmd: "add_position", args: { accountId: "pea", ticker: "CW8.PA", label: "MSCI World", shares: 25, avgCost: 468 } }]);
  });
  it("nouvelle ligne achetée : position puis dépense", () => {
    const steps = planNewLine({ ...base, cash: 1000, ticker: "AI.PA", label: "Air Liquide", shares: 2, price: 190, deposit: 0, paid: true });
    expect(steps.map((s) => s.cmd)).toEqual(["add_position", "add_entry"]);
    expect(steps[1].args).toMatchObject({ balance: 620 });
  });
  it("dividende réinvesti : parts en plus, PRU dilué", () => {
    expect(planReinvest(p, 100, 50)[0].args).toEqual({ positionId: "p1", shares: 12, avgCost: 91.67 });
  });
});

describe("planSell", () => {
  const p = { id: "p1", shares: 3, avg_cost: 100 };
  it("vente partielle : parts restantes, produit en espèces", () => {
    expect(planSell(p, { ...base, shares: 1, price: 120 })).toEqual([
      { cmd: "update_position", args: { positionId: "p1", shares: 2, avgCost: 100 } },
      { cmd: "add_entry", args: { accountId: "pea", date: "2026-11-12", contribution: 0, balance: 250, deductible: false } },
    ]);
  });
  it("tout vendre garde la ligne à 0 part : son historique de parts fait la courbe passée", () => {
    // Régression e2e : supprimer la ligne effaçait son historique ; la courbe du
    // compte et du patrimoine perdait la ligne sur TOUT le passé (−380 € au 21 août).
    expect(planSell(p, { ...base, shares: 3, price: 120 })).toEqual([
      { cmd: "update_position", args: { positionId: "p1", shares: 0, avgCost: 100 } },
      { cmd: "add_entry", args: { accountId: "pea", date: "2026-11-12", contribution: 0, balance: 490, deductible: false } },
    ]);
  });
});

describe("saisie et erreurs", () => {
  it("pré-remplissage lisible (ux-m07)", () => {
    expect(inputValue(25.104999542236328)).toBe("25,105");
    expect(inputValue(130, 2)).toBe("130");
    expect(inputValue(null)).toBe("");
  });
  it("échec après la mise à jour d'une ligne : dire quoi corriger", () => {
    const upd = { cmd: "update_position" as const, args: { positionId: "p", shares: 1, avgCost: 1 } };
    const entry = { cmd: "add_entry" as const, args: { accountId: "a", date: "d", contribution: 0, balance: 0, deductible: false } };
    expect(failureMessage([], upd)).toMatch(/pas été enregistrée/);
    expect(failureMessage([upd], entry)).toMatch(/liquidités/);
  });
});
