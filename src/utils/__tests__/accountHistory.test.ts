import { describe, it, expect } from "vitest";
import { accountEntriesNewestFirst, buildOperations, sharesLabel } from "../accountHistory";
import type { Entry, OperationRecord, Position } from "../../types";

const e = (id: string, account_id: string, date: string, contribution = 0, balance = 0, modified_at?: string): Entry => ({
  id, account_id, date, contribution, balance, modified_at,
});

describe("accountEntriesNewestFirst", () => {
  it("filters to the account and sorts by date descending", () => {
    const entries = [
      e("1", "pea", "2026-01-10"),
      e("2", "livret-a", "2026-03-01"),
      e("3", "pea", "2026-05-30"),
      e("4", "pea", "2026-02-15"),
    ];
    expect(accountEntriesNewestFirst(entries, "pea").map((x) => x.id)).toEqual(["3", "4", "1"]);
  });

  it("à date égale, la dernière insérée d'abord — pas la dernière modifiée", () => {
    const entries = [
      e("a", "pea", "2026-06-15", 0, 0, "2026-07-01T00:00:00Z"), // éditée plus tard
      e("b", "pea", "2026-06-15", 0, 0, "2026-06-15T10:00:00Z"),
    ];
    expect(accountEntriesNewestFirst(entries, "pea").map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("does not mutate the input array", () => {
    const entries = [e("1", "pea", "2026-01-10"), e("2", "pea", "2026-05-30")];
    const copy = [...entries];
    accountEntriesNewestFirst(entries, "pea");
    expect(entries).toEqual(copy);
  });
});

const pos = (over: Partial<Position>): Position => ({
  id: "p1", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 2, avg_cost: 400, shares_history: [], ...over,
});

describe("buildOperations — journal typé (ux-d11)", () => {
  const pea = { id: "pea", envelope_type: "pea" as const, initial_balance: 0 };

  it("type chaque saisie : premier relevé, versement, règlement d'achat, retrait, correction", () => {
    const entries = [
      e("e1", "pea", "2026-01-03", 0, 1000),
      e("e2", "pea", "2026-02-03", 500, 1500),
      e("e3", "pea", "2026-02-03", 0, 1100),
      e("e4", "pea", "2026-03-03", -100, 1000),
      e("e5", "pea", "2026-04-03", 0, 1012.5),
    ];
    const positions = [pos({ shares_history: [{ date: "2026-02-03", shares: 1 }] })];
    const ops = buildOperations(pea, entries, positions);
    expect(ops.map((o) => [o.date, o.kind, o.amount ?? o.shares])).toEqual([
      ["2026-04-03", "correction", 12.5],
      ["2026-03-03", "retrait", -100],
      ["2026-02-03", "versement", 500],
      ["2026-02-03", "achat", 1],
      ["2026-02-03", "reglement", -400],
      ["2026-01-03", "initial", 1000],
    ]);
    // Seules les saisies d'espèces se suppriment.
    expect(ops.find((o) => o.kind === "achat")!.entryId).toBeUndefined();
    expect(ops.find((o) => o.kind === "reglement")!.entryId).toBe("e3");
  });

  it("un relevé sans écart est un « relevé inchangé », pas un « +0 € » anonyme", () => {
    const ops = buildOperations(pea, [e("e1", "pea", "2026-01-03", 100, 100), e("e2", "pea", "2026-02-03", 0, 100)], []);
    expect(ops[0]).toMatchObject({ kind: "releve", amount: 0 });
  });

  it("à date égale, l'ordre d'insertion donne le solde précédent", () => {
    const ops = buildOperations(pea, [e("e1", "pea", "2026-06-15", 450, 4250), e("e2", "pea", "2026-06-15", 0, 583.91)], []);
    expect(ops.find((o) => o.entryId === "e2")).toMatchObject({ kind: "correction", amount: 583.91 - 4250 });
  });

  it("livret : une hausse sans versement est un crédit d'intérêts", () => {
    const livret = { id: "la", envelope_type: "livret_a" as const, initial_balance: 1000 };
    expect(buildOperations(livret, [e("x", "la", "2026-01-01", 0, 1030)], [])[0]).toMatchObject({ kind: "interets", amount: 30 });
  });

  it("dividende reconnu par son montant estimé (±31 jours)", () => {
    const cto = { id: "cto", envelope_type: "cto" as const, initial_balance: 100 };
    const ops = buildOperations(cto, [e("d", "cto", "2026-05-20", 0, 122.5)], [], [{ account_id: "cto", ticker: "MC.PA", date: "2026-04-28", amount: 22.5 }]);
    expect(ops[0]).toMatchObject({ kind: "dividende", amount: 22.5 });
  });

  it("ventes de titres et produit de la vente", () => {
    const entries = [e("e1", "pea", "2026-01-01", 1000, 1000), e("e2", "pea", "2026-03-01", 0, 1300)];
    const positions = [pos({ shares_history: [{ date: "2026-01-01", shares: 3 }, { date: "2026-03-01", shares: 2 }] })];
    const kinds = buildOperations(pea, entries, positions).map((o) => o.kind);
    expect(kinds).toEqual(["vente", "produit", "versement", "achat"]);
  });

  it("libellé des parts", () => {
    expect(sharesLabel(1)).toBe("+1 part");
    expect(sharesLabel(6)).toBe("+6 parts");
    expect(sharesLabel(-2)).toBe("−2 parts");
  });
});

describe("buildOperations — opérations enregistrées (format 2)", () => {
  const pea = { id: "pea", envelope_type: "pea" as const, initial_balance: 0 };
  const stamp = "2026-11-01T09:00:00Z";
  const rec = (o: Omit<OperationRecord, "created_at" | "modified_at">): OperationRecord => ({ ...o, created_at: stamp, modified_at: stamp });
  const opEntry = (id: string, date: string, contribution: number, balance: number, operation_id: string): Entry => ({ ...e(id, "pea", date, contribution, balance), operation_id });

  it("un achat financé = une seule ligne (parts, versement, règlement), modifiable ; le reste reste reconstitué", () => {
    const entries = [e("e1", "pea", "2026-01-03", 1000, 1000), opEntry("d", "2026-03-01", 400, 1400, "buy1"), opEntry("r", "2026-03-01", 0, 200, "buy1")];
    const positions = [pos({ shares: 5, shares_history: [{ date: "2026-01-03", shares: 2 }, { date: "2026-03-01", shares: 5 }] })];
    const buy = rec({
      id: "buy1", kind: "buy", date: "2026-03-01", account_id: "pea",
      request: { kind: "buy", account_id: "pea", date: "2026-03-01", position_id: "p1", shares: 3, price: 400, deposit: 400, paid: true },
      effects: [
        { type: "entry", entry_id: "d" },
        { type: "shares", position_id: "p1", date: "2026-03-01", delta: 3, row_created: true },
        { type: "avg_cost", position_id: "p1", before: 400, after: 400, basis: 1200 },
        { type: "entry", entry_id: "r" },
      ],
    });
    const ops = buildOperations(pea, entries, positions, [], [buy]);
    expect(ops.map((o) => [o.date, o.kind, o.amount ?? o.shares])).toEqual([
      ["2026-03-01", "achat", 3],
      ["2026-01-03", "versement", 1000],
      ["2026-01-03", "achat", 2],
    ]);
    expect(ops[0].operation?.id).toBe("buy1");
    expect(ops[0].cashDelta).toBe(-800);
    expect(ops[0].entryId).toBeUndefined();
    expect(ops[2].operation).toBeUndefined();
  });

  it("relevé : inchangé (masqué) ou « Relevé » avec l'écart ; correction : l'écart au solde d'avant", () => {
    const releve = (id: string, date: string, balance: number, contribution = 0) =>
      rec({ id, kind: "releve", date, account_id: "pea", request: { kind: "releve", account_id: "pea", date, balance, contribution }, effects: [] });
    const fix = rec({ id: "c1", kind: "correction", date: "2026-04-01", account_id: "pea", request: { kind: "correction", account_id: "pea", date: "2026-04-01", balance: 90 }, effects: [] });
    const entries = [
      e("e1", "pea", "2026-01-03", 100, 100),
      opEntry("a", "2026-02-01", 0, 100, "r1"),
      opEntry("b", "2026-03-01", 50, 160, "r2"),
      opEntry("c", "2026-04-01", 0, 90, "c1"),
    ];
    const ops = buildOperations(pea, entries, [], [], [releve("r1", "2026-02-01", 100), releve("r2", "2026-03-01", 160, 50), fix]);
    expect(ops.map((o) => [o.kind, o.amount])).toEqual([["correction", -70], ["point", 60], ["releve", 0], ["versement", 100]]);
  });

  it("une saisie dont l'opération est inconnue reste reconstituée (ancienne)", () => {
    const ops = buildOperations(pea, [opEntry("x", "2026-01-03", 100, 100, "perdue")], [], [], []);
    expect(ops[0]).toMatchObject({ kind: "versement", entryId: "x" });
  });
});
