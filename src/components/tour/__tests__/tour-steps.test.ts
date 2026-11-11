import { describe, it, expect } from "vitest";
import { TOUR_STEPS } from "../tour-steps";

describe("TOUR_STEPS", () => {
  it("7 étapes aux clés uniques, chacune avec titre, texte et au moins une ancre", () => {
    expect(TOUR_STEPS).toHaveLength(7);
    expect(new Set(TOUR_STEPS.map((s) => s.key)).size).toBe(7);
    for (const s of TOUR_STEPS) {
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.body.trim().length).toBeGreaterThan(0);
      expect(s.anchors.length).toBeGreaterThan(0);
    }
  });

  it("présente les cinq destinations de la navigation, dans l'ordre", () => {
    expect(TOUR_STEPS.slice(0, 5).map((s) => s.key)).toEqual(["accueil", "patrimoine", "point", "fiscalite", "objectifs"]);
  });

  it("chaque page vise sa sidebar (bureau) ET sa barre d'onglets (téléphone)", () => {
    const routes: Record<string, string> = { accueil: "/", patrimoine: "/patrimoine", point: "/point", fiscalite: "/fiscalite", objectifs: "/objectifs" };
    for (const [key, path] of Object.entries(routes)) {
      const s = TOUR_STEPS.find((x) => x.key === key)!;
      expect(s.anchors.some((a) => a.startsWith(".tabbar") && a.includes(`"${path}"`)), key).toBe(true);
      expect(s.anchors.some((a) => a.startsWith(".sb-")), key).toBe(true);
    }
  });

  it("aucune route ne vise un compte en dur (un compte créé par l'app a un UUID)", () => {
    for (const s of TOUR_STEPS) {
      expect(s.route).not.toMatch(/^\/(comptes|patrimoine)\/./);
      expect(["", "/", "/patrimoine", "/fiscalite", "/objectifs", "/reglages"]).toContain(s.route);
    }
  });
});
