import { describe, it, expect } from "vitest";
import { TOUR_STEPS } from "../tour-steps";

describe("TOUR_STEPS", () => {
  it("has 7 steps with unique keys and unique anchors", () => {
    expect(TOUR_STEPS).toHaveLength(7);
    expect(new Set(TOUR_STEPS.map((s) => s.key)).size).toBe(7);
    expect(new Set(TOUR_STEPS.map((s) => s.anchor)).size).toBe(7);
  });

  it("every step has a non-empty title and body", () => {
    for (const s of TOUR_STEPS) {
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.body.trim().length).toBeGreaterThan(0);
    }
  });

  it("the foyer step targets the seeded PER detail route", () => {
    const foyer = TOUR_STEPS.find((s) => s.anchor === "foyer-per");
    expect(foyer?.route).toBe("/comptes/per");
  });
});
