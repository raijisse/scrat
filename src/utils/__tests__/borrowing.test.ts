import { describe, expect, it } from "vitest";
import { annuityFactor, paymentFor, principalFor } from "../borrowing";

describe("borrowing", () => {
  it("principalFor : capital empruntable pour une mensualité", () => {
    expect(principalFor(2000, 0.03, 300)).toBeCloseTo(421_753, -1);
    expect(principalFor(2000, 0.04, 300)).toBeCloseTo(378_904, -1);
    expect(principalFor(2000, 0.05, 300)).toBeCloseTo(342_120, -1);
  });

  it("paymentFor : mensualité pour un capital", () => {
    expect(paymentFor(380_000, 0.04, 300)).toBeCloseTo(2005.8, 0);
  });

  it("annuityFactor : 1/n à taux nul, sans NaN", () => {
    expect(annuityFactor(0, 300)).toBe(1 / 300);
    expect(Number.isFinite(principalFor(2000, 0, 300))).toBe(true); // Review Focus 4
  });
});
