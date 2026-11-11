import { describe, it, expect } from "vitest";
import { parseAmount } from "../parseAmount";

// parseFloat("12,50") vaut 12 : sur le clavier décimal d'un iPhone français,
// la seule touche de séparateur est la virgule, et la saisie perdait ses centimes.
describe("parseAmount", () => {
  it.each([
    ["12,50", 12.5],
    ["12.50", 12.5],
    ["1 234,56", 1234.56],
    ["1 234,56", 1234.56], // espace insécable (copié depuis l'app)
    ["1 234,56", 1234.56], // espace fine insécable (Intl fr-FR)
    ["1 234 567", 1234567],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["1,234,567", 1234567],
    ["  42  ", 42],
    ["42 €", 42],
    ["-12,5", -12.5],
    ["−12,5", -12.5], // signe moins typographique
    ["+3", 3],
    [",5", 0.5],
    ["0", 0],
  ])("« %s » → %s", (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });

  it.each(["", "   ", "abc", "12a", "1,2,3,4.5.6", "--3", "€", "1-2"])(
    "« %s » n'est pas un montant (NaN)",
    (raw) => {
      expect(parseAmount(raw)).toBeNaN();
    },
  );
});
