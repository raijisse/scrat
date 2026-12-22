import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiError } from "../../api-error";
import type { Entry } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import {
  applyOps, buyOp, cashOp, coverageStart, deleteOp, fundingOf, inputValue, lastAnchorDate, localizeOp, operationError,
  positionFixOp, reinvestOp, releveOp, replayEdited, sellOp, updateOp, valuationOp,
} from "../operations";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue([]);
});

const base = { accountId: "pea", date: "2026-11-12" };

describe("opérations : un geste = une opération, sans solde calculé au front", () => {
  it("versement (déductible pour un PER), retrait, intérêts, dividende en espèces", () => {
    expect(cashOp("versement", { ...base, amount: 500, deductible: true })).toEqual({ kind: "deposit", account_id: "pea", date: "2026-11-12", amount: 500, deductible: true });
    expect(cashOp("retrait", { ...base, amount: 30 })).toEqual({ kind: "withdrawal", account_id: "pea", date: "2026-11-12", amount: 30 });
    expect(cashOp("interets", { ...base, amount: 12.345 })).toMatchObject({ kind: "interest", amount: 12.35 });
    expect(cashOp("dividende", { ...base, amount: 22.5 })).toMatchObject({ kind: "dividend", amount: 22.5 });
  });

  it("correction : le montant EST le nouveau solde", () => {
    expect(cashOp("correction", { ...base, amount: 99.999 })).toEqual({ kind: "correction", account_id: "pea", date: "2026-11-12", balance: 100 });
  });

  it("dividende réinvesti : la ligne et le cours, le PRU est calculé par le serveur", () => {
    expect(reinvestOp({ ...base, positionId: "p1", amount: 100, price: 50 })).toEqual({
      kind: "dividend", account_id: "pea", date: "2026-11-12", amount: 100, reinvest: { position_id: "p1", price: 50 },
    });
  });

  it("achat d'une ligne détenue, avec versement préalable", () => {
    expect(buyOp({ ...base, positionId: "p1", shares: 10, price: 50, deposit: 370, paid: true })).toEqual({
      kind: "buy", account_id: "pea", date: "2026-11-12", position_id: "p1", shares: 10, price: 50, deposit: 370, paid: true,
    });
  });

  it("nouvelle ligne crypto : classée crypto dans la même requête ; déjà détenue : jamais de versement", () => {
    expect(buyOp({ ...base, newLine: { ticker: "BTC-EUR", label: "Bitcoin", assetClass: "crypto" }, shares: 0.01, price: 60000, deposit: 0, paid: true }))
      .toMatchObject({ new_line: { ticker: "BTC-EUR", label: "Bitcoin", asset_class: "crypto" } });
    const held = buyOp({ ...base, newLine: { ticker: "CW8.PA", label: "MSCI World" }, shares: 25, price: 468, deposit: 100, paid: false });
    expect(held).toEqual({
      kind: "buy", account_id: "pea", date: "2026-11-12", new_line: { ticker: "CW8.PA", label: "MSCI World" }, shares: 25, price: 468, deposit: 0, paid: false,
    });
  });

  it("vente : parts arrondies au millionième", () => {
    expect(sellOp({ ...base, positionId: "p1", shares: 1.00000049, price: 120 })).toEqual({
      kind: "sell", account_id: "pea", date: "2026-11-12", position_id: "p1", shares: 1, price: 120,
    });
  });

  it("modifier une vente enregistrée avec des frais garde les frais", () => {
    const recorded = { ...sellOp({ ...base, positionId: "p1", shares: 5, price: 41.2 }), fees: 1.99 };
    const next = sellOp({ ...base, positionId: "p1", shares: 4, price: 42 });
    expect(replayEdited(recorded, next)).toEqual({ ...next, fees: 1.99 });
    expect(replayEdited(sellOp({ ...base, positionId: "p1", shares: 5, price: 41.2 }), next)).toEqual(next);
  });

  it("relevé : solde, versé, lignes recomptées seulement si fournies", () => {
    expect(releveOp({ ...base, balance: 430, contribution: 300, deductible: false })).toEqual({
      kind: "releve", account_id: "pea", date: "2026-11-12", balance: 430, contribution: 300, deductible: false,
    });
    expect(releveOp({ ...base, balance: 1, contribution: 0, deductible: false, positions: [{ positionId: "p1", shares: 26, avgCost: 411.5 }] }).kind).toBe("releve");
  });

  it("correction de ligne : classe envoyée seulement si elle change ; « Automatique » depuis une autre classe = Actions", () => {
    expect(positionFixOp({ id: "p1", asset_class: null }, { shares: 2, avgCost: 10, assetClass: "" })).toEqual({ kind: "position_fix", position_id: "p1", shares: 2, avg_cost: 10 });
    expect(positionFixOp({ id: "p1", asset_class: "bonds" }, { shares: 2, avgCost: 10, assetClass: "" })).toMatchObject({ asset_class: "stocks" });
    expect(positionFixOp({ id: "p1", asset_class: "bonds" }, { shares: 2, avgCost: 10, assetClass: "bonds" })).not.toHaveProperty("asset_class");
  });

  it("relevé de bien : toutes les copies d'un bien commun dans une opération", () => {
    expect(valuationOp({ date: "2026-11-12", value: 325000, crd: 198600, targets: [{ profile_id: "camille", property_id: "apt" }, { profile_id: "sam", property_id: "apt2" }] })).toEqual({
      kind: "property_valuation", date: "2026-11-12", estimated_value: 325000, crd: 198600,
      targets: [{ profile_id: "camille", property_id: "apt" }, { profile_id: "sam", property_id: "apt2" }],
    });
  });

  it("achat : coût et espèces manquantes", () => {
    expect(fundingOf(10, 50, 130)).toEqual({ cost: 500, shortfall: 370 });
  });

  it("pré-remplissage lisible (ux-m07)", () => {
    expect(inputValue(25.104999542236328)).toBe("25,105");
    expect(inputValue(130, 2)).toBe("130");
    expect(inputValue(null)).toBe("");
  });
});

describe("envoi : une requête, chez le titulaire, ids locaux", () => {
  it("vue foyer : ids préfixés ramenés à ceux du titulaire, profil explicite", async () => {
    await applyOps([buyOp({ accountId: "sam:cto", date: "2026-11-12", positionId: "sam:p2", shares: 1, price: 10, deposit: 0, paid: true })], { profileId: "sam", expectedCash: 120 });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("apply_operation", {
      profileId: "sam",
      ops: [{ kind: "buy", account_id: "cto", date: "2026-11-12", position_id: "p2", shares: 1, price: 10, deposit: 0, paid: true }],
      expectedCash: 120,
    });
  });

  it("profil courant : ni profil ni espèces attendues s'ils ne sont pas donnés", async () => {
    await applyOps([cashOp("versement", { ...base, amount: 1 })]);
    expect(invokeMock.mock.calls[0][1]).toEqual({ ops: [{ kind: "deposit", account_id: "pea", date: "2026-11-12", amount: 1, deductible: false }] });
  });

  it("étape refaite : `replaces` part dans la même requête", async () => {
    await applyOps([releveOp({ ...base, balance: 1, contribution: 0, deductible: false })], { profileId: "sam", replaces: ["sam:op1"] });
    expect(invokeMock.mock.calls[0][1]).toMatchObject({ profileId: "sam", replaces: ["op1"] });
  });

  it("modifier et supprimer : l'id de l'opération est local", async () => {
    await updateOp("sam:op1", cashOp("retrait", { accountId: "sam:livret-a", date: "2026-11-12", amount: 5 }), { profileId: "sam", expectedCash: 10 });
    await deleteOp("sam:op2", { profileId: "sam" });
    expect(invokeMock.mock.calls).toEqual([
      ["update_operation", { profileId: "sam", operationId: "op1", op: { kind: "withdrawal", account_id: "livret-a", date: "2026-11-12", amount: 5 }, expectedCash: 10 }],
      ["delete_operation", { profileId: "sam", operationId: "op2" }],
    ]);
  });

  it("relevé de bien : chaque cible garde le bien de son profil", () => {
    const op = valuationOp({ date: "2026-11-12", value: 1, targets: [{ profile_id: "camille", property_id: "camille:apt" }, { profile_id: "sam", property_id: "sam:apt2" }] });
    expect(localizeOp(op, "camille")).toMatchObject({ targets: [{ profile_id: "camille", property_id: "apt" }, { profile_id: "sam", property_id: "apt2" }] });
  });
});

describe("refus du serveur : messages courts", () => {
  it("espèces vues périmées (409) → recharger", () => {
    expect(operationError(new ApiError(409, "Les espèces de ce compte ont changé entre-temps : recharge puis recommence.")))
      .toBe("Le solde a changé entre-temps, recharge la page.");
  });
  it("saisie refusée (400 / 409) : la phrase datée du serveur", () => {
    expect(operationError(new ApiError(400, "Date antérieure au dernier relevé du compte (le 03/10/2026)"))).toBe("Date antérieure au dernier relevé du compte (le 03/10/2026)");
    expect(operationError(new ApiError(409, "Parts négatives le 12/11/2026 : vérifie les quantités"))).toMatch(/Parts négatives/);
  });
  it("réseau, 500, hors ligne : message générique", () => {
    expect(operationError(new ApiError(500, "boom"))).toMatch(/pas été enregistrée/);
    expect(operationError(new TypeError("Load failed"), "Échec.")).toBe("Échec.");
    const offline = new Error("offline");
    offline.name = "OfflineError";
    expect(operationError(offline)).toBe("Hors ligne : rien n'a été enregistré.");
  });
});

describe("bornes des dates (règles du serveur)", () => {
  const e = (id: string, date: string, operation_id?: string): Entry => ({ id, account_id: "pea", date, contribution: 0, balance: 0, operation_id });

  it("dernier solde constaté : saisie ancienne, relevé, correction ; pas un versement", () => {
    const ops = [{ id: "dep", kind: "deposit" as const }, { id: "rel", kind: "releve" as const }];
    expect(lastAnchorDate("pea", [e("a", "2026-10-03"), e("b", "2026-11-01", "dep")], ops)).toBe("2026-10-03");
    expect(lastAnchorDate("pea", [e("a", "2026-10-03"), e("c", "2026-11-05", "rel")], ops)).toBe("2026-11-05");
    // Une opération modifiée ne se borne pas elle-même.
    expect(lastAnchorDate("pea", [e("a", "2026-10-03"), e("c", "2026-11-05", "rel")], ops, "rel")).toBe("2026-10-03");
  });

  it("début de l'historique des parts ; une ligne sans historique : aujourd'hui seulement (null)", () => {
    expect(coverageStart([{ shares_history: [{ date: "2026-02-03", shares: 1 }] }, { shares_history: [{ date: "2025-06-01", shares: 2 }] }])).toBe("2025-06-01");
    expect(coverageStart([{ shares_history: [] }])).toBeNull();
  });
});
