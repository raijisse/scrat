import { describe, it, expect } from "vitest";
import { ifiBase, ifiOf, ifiTax } from "../ifi";

describe("IFI 2026", () => {
  it("rien sous 1 300 000 € de patrimoine net taxable", () => {
    expect(ifiTax(1_300_000)).toBe(0);
    expect(ifiOf([{ value: 1_200_000, crd: 0, share: 1, usage: "secondaire" }])).toBeNull();
  });
  it("barème progressif dès 800 000 €, décote entre 1,3 et 1,4 M€", () => {
    expect(ifiTax(1_500_000)).toBeCloseTo(500_000 * 0.005 + 200_000 * 0.007);
    expect(ifiTax(1_350_000)).toBeCloseTo(2_500 + 350 - (17_500 - 16_875));
    expect(ifiTax(3_000_000)).toBeCloseTo(2_500 + 1_270_000 * 0.007 + 430_000 * 0.01);
  });
  it("résidence principale abattue de 30 %, emprunts déduits, quote-parts", () => {
    const holdings = [
      { value: 1_000_000, crd: 0, share: 1, usage: "principale" as const },
      { value: 900_000, crd: 200_000, share: 0.5, usage: "locatif" as const },
    ];
    expect(ifiBase(holdings)).toBeCloseTo(700_000 + 350_000);
    expect(ifiOf(holdings)).toBeNull();
    // Le seuil vise le net : 1 M€ de résidence principale seule n'y est pas.
    expect(ifiOf([{ value: 1_800_000, crd: 0, share: 1, usage: "principale" }])).toBeNull();
    expect(ifiOf([{ value: 2_000_000, crd: 0, share: 1, usage: "principale" }])).toMatchObject({ base: 1_400_000 });
  });
});
