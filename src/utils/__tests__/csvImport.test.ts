import { describe, it, expect } from "vitest";
import {
  parseAmount, parseDate, parseOperationsCsv, suggestAccountMapping, planImport,
  csvTemplate, guessAccountKind, openingValue, isNewAccount, NEW_ACCOUNT, investValueAt,
} from "../csvImport";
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

  it("profil sans aucun compte : chaque nom du fichier devient un compte à créer", () => {
    const m = suggestAccountMapping(["Livret A", "PEA"], []);
    expect(m).toEqual({ "Livret A": `${NEW_ACCOUNT}Livret A`, PEA: `${NEW_ACCOUNT}PEA` });
    expect(isNewAccount(m.PEA)).toBe(true);
    expect(isNewAccount("a1")).toBe(false);
    expect(isNewAccount("")).toBe(false);
  });
});

describe("guessAccountKind", () => {
  it("devine le type d'après le nom, accents, casse et tirets ignorés", () => {
    expect(guessAccountKind("Livret A")).toBe("livret_a");
    expect(guessAccountKind("livret-a Camille")).toBe("livret_a");
    expect(guessAccountKind("LDDS")).toBe("ldds");
    expect(guessAccountKind("LEP")).toBe("lep");
    expect(guessAccountKind("PEL 2019")).toBe("pel");
    expect(guessAccountKind("PEA-PME")).toBe("pea_pme");
    expect(guessAccountKind("PEA Boursorama")).toBe("pea");
    expect(guessAccountKind("Compte-titres")).toBe("cto");
    expect(guessAccountKind("CTO")).toBe("cto");
    expect(guessAccountKind("Assurance vie Linxea")).toBe("assurance_vie");
    expect(guessAccountKind("PER")).toBe("per");
    expect(guessAccountKind("PEE Amundi")).toBe("pee");
    expect(guessAccountKind("Crypto")).toBe("crypto");
  });

  it("un nom sans type reconnaissable (ni un mot qui en contient un) : autre compte", () => {
    expect(guessAccountKind("Compte joint")).toBe("other");
    expect(guessAccountKind("Pearl")).toBe("other");
    expect(guessAccountKind("Livret jeune")).toBe("other");
  });
});

describe("openingValue", () => {
  it("la valeur avant la 1re ligne du compte (solde − versement), jamais négative", () => {
    const rows = [
      { line: 3, date: "2026-02-28", account: "Livret A", contribution: 100, balance: 1200 },
      { line: 2, date: "2026-01-31", account: "Livret A", contribution: 100, balance: 1100 },
      { line: 4, date: "2026-01-31", account: "PEA", contribution: 500, balance: 300 },
    ];
    expect(openingValue(rows, "Livret A")).toBe(1000);
    expect(openingValue(rows, "PEA")).toBe(0);
    expect(openingValue(rows, "Inconnu")).toBe(0);
  });
});

describe("csvTemplate", () => {
  const accounts = [acc("a1", "Livret A"), acc("a2", "PEA; perso"), acc("a3", "Vide")];
  const entries = [
    { account_id: "a1", date: "2026-10-31", contribution: 100, balance: 12000 },
    { account_id: "a1", date: "2026-11-30", contribution: 200, balance: 12450.5 },
    { account_id: "a2", date: "2026-11-15", contribution: 0, balance: 18320 },
  ] as unknown as Entry[];

  it("l'en-tête, puis la dernière ligne de chaque compte, au format que l'import lit", () => {
    const text = csvTemplate(accounts, entries, "2026-12-01");
    const lines = text.replace(/^\uFEFF/, "").trim().split(/\r\n/);
    expect(lines).toEqual([
      "date;compte;versement;solde",
      "30/11/2026;Livret A;200;12450,50",
      '15/11/2026;"PEA; perso";0;18320',
    ]);
  });

  it("relu tel quel, il n'importe rien : chaque ligne est un doublon", () => {
    const parsed = parseOperationsCsv(csvTemplate(accounts, entries, "2026-12-01"));
    expect(parsed.errors).toEqual([]);
    const plan = planImport(parsed.rows, suggestAccountMapping([...new Set(parsed.rows.map((r) => r.account))], accounts), entries);
    expect(plan.entries).toEqual([]);
    expect(plan.lines.map((l) => l.status)).toEqual(["duplicate", "duplicate"]);
  });

  it("sans opération : deux lignes d'exemple, datées du jour", () => {
    const lines = csvTemplate([], [], "2026-12-01").replace(/^\uFEFF/, "").trim().split(/\r\n/);
    expect(lines[0]).toBe("date;compte;versement;solde");
    expect(lines.slice(1)).toEqual(["01/12/2026;Livret A;200;12450,50", "01/12/2026;PEA;500;18320"]);
    expect(parseOperationsCsv(csvTemplate([], [], "2026-12-01")).errors).toEqual([]);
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

describe("investValueAt — la valeur des lignes d'un compte, comme la compte le serveur", () => {
  // PEA : 1 000 € à l'ouverture, relevé d'espèces à 200 € le 1er mars ; valeur du jour (espèces + titres).
  const pea = { id: "pea", initial_balance: 1000 };
  const entries = [{ account_id: "pea", date: "2026-03-01", balance: 200 }];
  const history = [
    { date: "2026-02-28", total: 5000 },
    { date: "2026-03-01", total: 5300 },
    { date: "2026-03-02", total: 5350 },
  ];

  it("valeur du jour − espèces (dernier relevé à cette date, sinon solde d'ouverture)", () => {
    expect(investValueAt(pea, entries, history, "2026-02-28")).toBe(4000);
    expect(investValueAt(pea, entries, history, "2026-03-01")).toBe(5100);
    expect(investValueAt(pea, entries, history, "2026-03-02")).toBe(5150);
  });

  it("après le dernier jour connu : le dernier ; avant le premier : rien", () => {
    expect(investValueAt(pea, entries, history, "2026-12-31")).toBe(5150);
    expect(investValueAt(pea, entries, history, "2026-01-15")).toBe(0);
    expect(investValueAt(pea, entries, undefined, "2026-03-01")).toBe(0);
  });

  it("compte-titres sans aucun relevé : pas d'espèces, tout est titres", () => {
    expect(investValueAt(pea, [], history, "2026-03-01")).toBe(5300);
  });
});

describe("solde du CSV = valeur du compte, titres compris", () => {
  // Titres : 5 100 € le 1er mars, 5 150 € le 2.
  const investAt = (id: string, date: string) => (id !== "pea" ? 0 : date >= "2026-03-02" ? 5150 : 5100);

  it("à l'import, la valeur des titres du jour est retirée : il reste les espèces", () => {
    const rows = [
      { line: 2, date: "2026-03-01", account: "PEA", contribution: 0, balance: 5300 },
      { line: 3, date: "2026-03-02", account: "PEA", contribution: 500, balance: 5850 },
      { line: 4, date: "2026-03-02", account: "Livret", contribution: 0, balance: 900 },
    ];
    const existing = [{ account_id: "pea", date: "2026-03-01", balance: 200 } as unknown as Entry];
    const plan = planImport(rows, { PEA: "pea", Livret: "liv" }, existing, investAt);
    // 5 300 − 5 100 = 200 : déjà relevé, doublon.
    expect(plan.lines.map((l) => l.status)).toEqual(["duplicate", "ok", "ok"]);
    expect(plan.entries).toEqual([
      { accountId: "pea", date: "2026-03-02", contribution: 500, balance: 700 },
      { accountId: "liv", date: "2026-03-02", contribution: 0, balance: 900 },
    ]);
    // L'aperçu montre ce que le fichier dit.
    expect(plan.lines[1].balance).toBe(5850);
  });

  it("une valeur sous celle des titres ne donne jamais d'espèces négatives", () => {
    const rows = [{ line: 2, date: "2026-03-02", account: "PEA", contribution: 0, balance: 5000 }];
    expect(planImport(rows, { PEA: "pea" }, [], investAt).entries[0].balance).toBe(0);
  });

  it("le modèle écrit la valeur du compte à la date de sa dernière ligne, et se relit en doublons", () => {
    const accounts = [acc("pea", "PEA")];
    const entries = [{ account_id: "pea", date: "2026-03-01", contribution: 0, balance: 200 }] as unknown as Entry[];
    const text = csvTemplate(accounts, entries, "2026-12-01", investAt);
    expect(text).toContain("01/03/2026;PEA;0;5300\r\n");
    const parsed = parseOperationsCsv(text);
    expect(planImport(parsed.rows, { PEA: "pea" }, entries, investAt).lines.map((l) => l.status)).toEqual(["duplicate"]);
  });
});
