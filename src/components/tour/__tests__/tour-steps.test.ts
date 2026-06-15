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

  it("the add-entry step targets a cash account (livret-a) so '+ Opération' is shown", () => {
    // PER/PEE/PEA are investment accounts (they show '+ Acheter une position',
    // not '+ Opération'), so the add-entry step must point at a livret.
    const add = TOUR_STEPS.find((s) => s.anchor === "add-entry");
    expect(add?.route).toBe("/comptes/livret-a");
  });
});
