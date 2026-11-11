import { describe, it, expect } from "vitest";
import { parseAmount, parseDate, parseOperationsCsv, suggestAccountMapping, planImport } from "../csvImport";
import type { Account, Entry } from "../../types";

describe("parseAmount", () => {
  it.each([
    ["1234,56", 1234.56],
    ["1 234,56", 1234.56],
    ["1 234,56 €", 1234.56],
    ["1 234,56", 1234.56],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["1234.5", 1234.5],
    ["-12,5", -12.5],
    ["+100", 100],
    ["0", 0],
  ])("%s → %d", (raw, expected) => {
    expect(parseAmount(raw)).toBeCloseTo(expected, 6);
  });

  it("vide → null, texte → NaN", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("  ")).toBeNull();
    expect(parseAmount("abc")).toBeNaN();
  });
});

describe("parseDate", () => {
  it.each([
    ["2026-03-31", "2026-03-31"],
    ["31/03/2026", "2026-03-31"],
    ["1/3/2026", "2026-03-01"],
    ["31-03-2026", "2026-03-31"],
    ["31.03.2026", "2026-03-31"],
    ["31/03/26", "2026-03-31"],
  ])("%s → %s", (raw, iso) => {
    expect(parseDate(raw)).toBe(iso);
  });

  it("dates impossibles ou illisibles → null", () => {
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("2026-13-01")).toBeNull();
    expect(parseDate("mars 2026")).toBeNull();
  });
});

describe("parseOperationsCsv", () => {
  it("point-virgule, décimales à virgule, en-tête, BOM", () => {
    const csv = "﻿date;compte;versement;solde\n31/01/2026;Livret A;100;1 100,50\n28/02/2026;PEA;;5000\n";
    const { rows, errors } = parseOperationsCsv(csv);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { line: 2, date: "2026-01-31", account: "Livret A", contribution: 100, balance: 1100.5 },
      { line: 3, date: "2026-02-28", account: "PEA", contribution: 0, balance: 5000 },
    ]);
  });

  it("virgule comme séparateur, champs entre guillemets, colonnes dans un autre ordre", () => {
    const csv = 'Solde,Date,Compte,Versement\r\n"1 234,56",2026-01-31,"Livret A, joint",50\r\n';
    const { rows, errors } = parseOperationsCsv(csv);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ date: "2026-01-31", account: "Livret A, joint", contribution: 50, balance: 1234.56 });
  });

  it("sans en-tête : ordre date;compte;versement;solde", () => {
    const { rows } = parseOperationsCsv("2026-01-31;Livret A;0;10\n");
    expect(rows).toHaveLength(1);
    expect(rows[0].balance).toBe(10);
  });

  it("signale les lignes invalides avec leur numéro, sans les garder", () => {
    const csv = "date;compte;versement;solde\n32/01/2026;Livret A;0;10\n2026-01-31;;0;10\n2026-01-31;Livret A;0;\n2026-01-31;Livret A;x;10\n2026-01-31;Livret A;0;10\n";
    const { rows, errors } = parseOperationsCsv(csv);
    expect(rows).toHaveLength(1);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toMatch(/Ligne 2/);
    expect(errors[1]).toMatch(/Ligne 3.*compte/i);
    expect(errors[2]).toMatch(/Ligne 4.*solde/i);
    expect(errors[3]).toMatch(/Ligne 5.*versement/i);
  });

  it("fichier vide ou colonnes manquantes → erreur explicite", () => {
    expect(parseOperationsCsv("").errors[0]).toMatch(/vide/i);
    expect(parseOperationsCsv("date;compte\n2026-01-01;A\n").errors[0]).toMatch(/solde/i);
  });
});

const acc = (id: string, label: string) => ({ id, label } as unknown as Account);

describe("suggestAccountMapping", () => {
  it("associe par libellé, sans tenir compte des accents ni de la casse", () => {
    const m = suggestAccountMapping(["livret a", "Épargne Salariale", "Inconnu"], [acc("a1", "Livret A"), acc("a2", "epargne salariale")]);
    expect(m).toEqual({ "livret a": "a1", "Épargne Salariale": "a2", Inconnu: "" });
  });
});

describe("planImport", () => {
  const rows = [
    { line: 2, date: "2026-01-31", account: "Livret A", contribution: 100, balance: 1100 },
    { line: 3, date: "2026-02-28", account: "Livret A", contribution: 100, balance: 1200 },
    { line: 4, date: "2026-02-28", account: "Livret A", contribution: 100, balance: 1200.001 },
    { line: 5, date: "2026-02-28", account: "Autre", contribution: 0, balance: 5 },
  ];
  const existing = [{ account_id: "a1", date: "2026-01-31", balance: 1100 } as unknown as Entry];

  it("marque doublons (existants et internes au fichier) et comptes ignorés", () => {
    const plan = planImport(rows, { "Livret A": "a1", Autre: "" }, existing);
    expect(plan.lines.map((l) => l.status)).toEqual(["duplicate", "ok", "duplicate", "ignored"]);
    expect(plan.entries).toEqual([{ accountId: "a1", date: "2026-02-28", contribution: 100, balance: 1200 }]);
  });
});
