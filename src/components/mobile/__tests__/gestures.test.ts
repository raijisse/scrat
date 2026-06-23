import { describe, it, expect } from "vitest";
import { isBackSwipe, EDGE_PX, BACK_THRESHOLD_PX } from "../gestures";

describe("isBackSwipe", () => {
  it("vrai : départ près du bord gauche + glissé vers la droite au-delà du seuil", () => {
    expect(isBackSwipe(10, 90)).toBe(true);
  });
  it("faux : départ trop loin du bord", () => {
    expect(isBackSwipe(120, 200)).toBe(false);
  });
  it("faux : glissé insuffisant", () => {
    expect(isBackSwipe(8, 20)).toBe(false);
  });
  it("faux : glissé vers la gauche", () => {
    expect(isBackSwipe(8, -120)).toBe(false);
  });
  it("constantes exportées plausibles", () => {
    expect(EDGE_PX).toBeGreaterThan(0);
    expect(BACK_THRESHOLD_PX).toBeGreaterThan(EDGE_PX);
  });
});
