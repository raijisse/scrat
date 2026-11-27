import { describe, it, expect } from "vitest";
import { squarify } from "../treemap";

const rect = { x: 0, y: 0, w: 600, h: 200 };
const area = (t: { w: number; h: number }) => t.w * t.h;

describe("squarify — mosaïque de l'accueil", () => {
  const items = [
    { id: "immo", value: 60 },
    { id: "livrets", value: 17 },
    { id: "bourse", value: 15 },
    { id: "av", value: 6 },
    { id: "crypto", value: 2 },
  ];

  it("chaque tuile a une aire proportionnelle à sa valeur, et le tout remplit le cadre", () => {
    const tiles = squarify(items, rect);
    expect(tiles.map((t) => t.id).sort()).toEqual(items.map((i) => i.id).sort());
    for (const t of tiles) {
      const v = items.find((i) => i.id === t.id)!.value;
      expect(area(t) / (rect.w * rect.h)).toBeCloseTo(v / 100, 6);
    }
    expect(tiles.reduce((s, t) => s + area(t), 0)).toBeCloseTo(rect.w * rect.h, 6);
  });

  it("aucune tuile ne sort du cadre ni n'en chevauche une autre", () => {
    const tiles = squarify(items, rect);
    for (const t of tiles) {
      expect(t.x).toBeGreaterThanOrEqual(-1e-9);
      expect(t.y).toBeGreaterThanOrEqual(-1e-9);
      expect(t.x + t.w).toBeLessThanOrEqual(rect.w + 1e-9);
      expect(t.y + t.h).toBeLessThanOrEqual(rect.h + 1e-9);
    }
    for (const a of tiles) for (const b of tiles) {
      if (a === b) continue;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(ox > 1e-6 && oy > 1e-6).toBe(false);
    }
  });

  it("garde les tuiles proches du carré (rapport max raisonnable)", () => {
    const tiles = squarify(items, rect);
    const worst = Math.max(...tiles.map((t) => Math.max(t.w / t.h, t.h / t.w)));
    expect(worst).toBeLessThan(6);
  });

  it("ignore les valeurs nulles ou négatives (un bien dont le prêt dépasse la valeur)", () => {
    const tiles = squarify([{ id: "a", value: 10 }, { id: "b", value: 0 }, { id: "c", value: -5 }], rect);
    expect(tiles.map((t) => t.id)).toEqual(["a"]);
    expect(area(tiles[0])).toBeCloseTo(rect.w * rect.h, 6);
  });

  it("rien à poser : liste vide", () => {
    expect(squarify([], rect)).toEqual([]);
  });
});
