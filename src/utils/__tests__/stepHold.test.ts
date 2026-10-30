import { describe, it, expect } from "vitest";
import { sumStepHold } from "../stepHold";

describe("sumStepHold", () => {
  it("somme en step-hold sur l'union des dates", () => {
    const a = [{ date: "2026-01-01", total: 100 }, { date: "2026-01-03", total: 120 }];
    const b = [{ date: "2026-01-02", total: 50 }];
    expect(sumStepHold([a, b])).toEqual([
      { date: "2026-01-01", total: 100 },
      { date: "2026-01-02", total: 150 },
      { date: "2026-01-03", total: 170 },
    ]);
  });
  it("liste vide → []", () => expect(sumStepHold([])).toEqual([]));
  it("séries vides ignorées", () => {
    expect(sumStepHold([[], [{ date: "2026-01-01", total: 5 }]])).toEqual([
      { date: "2026-01-01", total: 5 },
    ]);
  });
});
