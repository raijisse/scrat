import { describe, it, expect } from "vitest";
import { fmtLoanYears, fmtPct, fmtRate, fmtNumber, fmtDate, fmtPrice, NNBSP } from "../format";

// Le dashboard affichait quatre formats de pourcentage à la fois (« +6,1 % »,
// « 56.6% », « 47.5 % », « 4.5 %/an ») et des dates ISO. Un seul formateur,
// à la française : virgule décimale, espace fine insécable avant « % ».
describe("fmtPct", () => {
  it("virgule décimale et espace fine insécable avant %", () => {
    expect(fmtPct(56.6)).toBe(`56,6${NNBSP}%`);
    expect(fmtPct(47.5)).toBe(`47,5${NNBSP}%`);
  });

  it("nombre de décimales fixe, pour que les colonnes s'alignent", () => {
    expect(fmtPct(56, { decimals: 1 })).toBe(`56,0${NNBSP}%`);
    expect(fmtPct(97.46, { decimals: 0 })).toBe(`97${NNBSP}%`);
    expect(fmtPct(-0.456, { decimals: 2 })).toBe(`-0,46${NNBSP}%`);
  });

  it("signe optionnel : + devant un positif, rien devant zéro", () => {
    expect(fmtPct(6.14, { signed: true })).toBe(`+6,1${NNBSP}%`);
    expect(fmtPct(-2.3, { signed: true })).toBe(`-2,3${NNBSP}%`);
    expect(fmtPct(0, { signed: true })).toBe(`0,0${NNBSP}%`);
  });

  it("jamais de zéro signé, même quand l'arrondi efface un petit négatif", () => {
    expect(fmtPct(-0)).toBe(`0,0${NNBSP}%`);
    expect(fmtPct(-0.01, { signed: true })).toBe(`0,0${NNBSP}%`);
  });

  it("ratio : 0.045 → 4,5 %", () => {
    expect(fmtPct(0.045, { ratio: true })).toBe(`4,5${NNBSP}%`);
  });

  it("séparateur de milliers français au-delà de 1 000 %", () => {
    expect(fmtPct(1234.5)).toBe(`1${NNBSP}234,5${NNBSP}%`);
  });
});

describe("fmtRate", () => {
  it("garde jusqu'à 2 décimales, sans zéro de fin", () => {
    expect(fmtRate(0.04)).toBe(`4${NNBSP}%`);
    expect(fmtRate(0.035)).toBe(`3,5${NNBSP}%`);
    expect(fmtRate(0.0325)).toBe(`3,25${NNBSP}%`);
    expect(fmtRate(0)).toBe(`0${NNBSP}%`);
  });
});

describe("fmtNumber", () => {
  it("virgule et au plus 2 décimales par défaut", () => {
    expect(fmtNumber(2.5)).toBe("2,5");
    expect(fmtNumber(3)).toBe("3");
    expect(fmtNumber(1.23456)).toBe("1,23");
  });

  it("décimales max ou fixes à la demande", () => {
    expect(fmtNumber(19.67801, { maxDecimals: 5 })).toBe("19,67801");
    expect(fmtNumber(2, { decimals: 2 })).toBe("2,00");
  });

  it("séparateur de milliers français", () => {
    expect(fmtNumber(1234567)).toBe(`1${NNBSP}234${NNBSP}567`);
  });

  it("jamais de zéro signé", () => {
    expect(fmtNumber(-0.001)).toBe("0");
  });
});

describe("fmtDate", () => {
  it("court : « 15 juin 2026 », « 3 nov. 2026 »", () => {
    expect(fmtDate("2026-06-15")).toBe("15 juin 2026");
    expect(fmtDate("2026-11-03")).toBe("3 nov. 2026");
  });

  it("numérique : « 15/06/2026 »", () => {
    expect(fmtDate("2026-06-15", "numerique")).toBe("15/06/2026");
  });

  it("long : « 3 novembre 2026 »", () => {
    expect(fmtDate("2026-11-03", "long")).toBe("3 novembre 2026");
  });

  it("une date ISO est lue comme un jour local, pas comme minuit UTC", () => {
    // new Date("2026-01-01") = minuit UTC = 31 décembre au soir à l'ouest de Greenwich.
    expect(fmtDate("2026-01-01", "numerique")).toBe("01/01/2026");
  });

  it("accepte un objet Date et un horodatage complet", () => {
    expect(fmtDate(new Date(2026, 5, 15), "numerique")).toBe("15/06/2026");
    expect(fmtDate("2026-06-15T10:00:00", "numerique")).toBe("15/06/2026");
  });

  // Typographie française : « 1er octobre », jamais « 1 octobre » (la fiche
  // d'un bien affichait « Part nette au 1 oct. 2026 » à côté de « 1er oct. »).
  it("le premier du mois s'écrit « 1er », en court comme en long", () => {
    expect(fmtDate("2026-10-01")).toBe("1er oct. 2026");
    expect(fmtDate("2026-10-01", "long")).toBe("1er octobre 2026");
    expect(fmtDate(new Date(2025, 0, 1))).toBe("1er janv. 2025");
    expect(fmtDate("2026-10-11")).toBe("11 oct. 2026");
    expect(fmtDate("2026-10-21", "long")).toBe("21 octobre 2026");
    expect(fmtDate("2026-10-01", "numerique")).toBe("01/10/2026");
  });

  it("une valeur illisible ressort telle quelle plutôt que « Invalid Date »", () => {
    expect(fmtDate("pas une date")).toBe("pas une date");
    expect(fmtDate("")).toBe("");
  });
});

// Cours d'une ligne : les centimes d'un bitcoin à 67 007,79 € n'apportent rien
// et débordaient la colonne « Cours » des positions (collision avec « Parts »).
describe("fmtPrice", () => {
  it("2 décimales sous 1 000", () => {
    expect(fmtPrice(711.814)).toBe("711,81");
    expect(fmtPrice(34.9)).toBe("34,90");
  });
  it("arrondi à l'unité à partir de 1 000", () => {
    expect(fmtPrice(67007.79)).toBe(`67${NNBSP}008`);
    expect(fmtPrice(1000)).toBe(`1${NNBSP}000`);
  });
});

describe("fmtLoanYears", () => {
  it("whole years, halves and short loans without lying", () => {
    expect(fmtLoanYears(300)).toBe("25 ans");
    expect(fmtLoanYears(270)).toBe("22,5 ans");
    expect(fmtLoanYears(12)).toBe("1 an");
    expect(fmtLoanYears(6)).toBe("0,5 an");
    expect(fmtLoanYears(125)).toBe("10,42 ans");
  });
});
