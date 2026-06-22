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

  it("à date égale, départage par modified_at (la correction la plus récente gagne)", () => {
    // Tableau dans l'ordre id-trié (comme après un merge de sync) : l'entrée du Mac
    // ("z-mac", id le plus grand → dernière du tableau) est plus ANCIENNE que la
    // correction iPhone ("a-phone", id plus petit → première du tableau).
    const entries = [
      entry("a-phone", "2026-06-22", 999, "2026-06-22T14:00:00Z"), // correction iPhone, éditée à 14h
      entry("z-mac",   "2026-06-22", 500, "2026-06-22T09:00:00Z"), // entrée Mac, éditée à 9h
    ];
    expect(lastCash("pea", entries, [acct])).toBe(999);
  });

  it("tombe sur initial_balance sans opération", () => {
    expect(lastCash("pea", [], [{ id: "pea", initial_balance: 42 } as unknown as Account])).toBe(42);
  });
});
