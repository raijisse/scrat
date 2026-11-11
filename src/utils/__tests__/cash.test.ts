import { describe, it, expect } from "vitest";
import { lastCash } from "../cash";
import type { Account, Entry } from "../../types";

const acct = { id: "pea", initial_balance: 0 } as unknown as Account;
const entry = (id: string, date: string, balance: number, modified_at: string): Entry =>
  ({ id, account_id: "pea", date, contribution: 0, balance, modified_at } as unknown as Entry);

describe("lastCash", () => {
  it("prend le solde de l'entrée la plus récente par date", () => {
    const entries = [entry("a", "2026-01-01", 100, "2026-01-01T00:00:00Z"),
                     entry("b", "2026-02-01", 250, "2026-02-01T00:00:00Z")];
    expect(lastCash("pea", entries, [acct])).toBe(250);
  });

  it("à date égale, la dernière saisie du tableau gagne (ordre d'insertion, comme le serveur)", () => {
    // Le serveur (latest_balance, courbe) garde la dernière saisie du vecteur ; une
    // édition garde sa place. Corriger après coup la PREMIÈRE saisie du jour (modified_at
    // plus récent) ne doit pas la faire passer devant la seconde.
    const entries = [
      entry("a", "2026-06-15", 4250, "2026-06-20T10:00:00Z"), // saisie du matin, éditée le 20
      entry("b", "2026-06-15", 583.91, "2026-06-15T18:00:00Z"), // solde après achat des lignes
    ];
    expect(lastCash("pea", entries, [acct])).toBe(583.91);
  });

  it("l'ordre d'insertion tient même quand le tableau n'est pas trié par date", () => {
    const entries = [
      entry("x", "2026-06-15", 10, "2026-06-15T09:00:00Z"),
      entry("y", "2026-03-01", 99, "2026-03-01T09:00:00Z"),
      entry("z", "2026-06-15", 20, "2026-06-15T08:00:00Z"),
    ];
    expect(lastCash("pea", entries, [acct])).toBe(20);
  });

  it("tombe sur initial_balance sans opération", () => {
    expect(lastCash("pea", [], [{ id: "pea", initial_balance: 42 } as unknown as Account])).toBe(42);
  });
});
