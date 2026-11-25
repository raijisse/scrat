import { describe, it, expect, vi, afterEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { geoArea } from "d3-geo";
import { GeoMap, rewound } from "../GeoMap";

// Quatre pays carrés suffisent : la projection n'est pas ce qu'on teste.
// Sens des aiguilles d'une montre (convention d3) : l'intérieur est le carré.
const square = (x: number) => ({
  type: "Polygon" as const,
  coordinates: [[[x, 0], [x, 5], [x + 5, 5], [x + 5, 0], [x, 0]]],
});
const WORLD = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", id: "FRA", properties: {}, geometry: square(0) },
    { type: "Feature", id: "USA", properties: {}, geometry: square(10) },
    { type: "Feature", id: "BRA", properties: {}, geometry: square(20) }, // zone sans part
    { type: "Feature", id: "ATA", properties: {}, geometry: square(30) }, // hors de toute zone
  ],
};

afterEach(() => vi.unstubAllGlobals());

// Bermudes : anneau dans le mauvais sens, d3 peint son complément — tout le
// globe. Invisible en --bg-soft, la carte entière virait au gris en neutre.
describe("rewound", () => {
  it("retourne un polygone qui couvrirait plus d'un hémisphère", () => {
    const ring = [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]];
    const inverted = { type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [ring] } };
    expect(geoArea(inverted)).toBeGreaterThan(2 * Math.PI);
    expect(geoArea(rewound(inverted))).toBeLessThan(0.1);
  });

  it("laisse un pays bien orienté tel quel", () => {
    const f = { type: "Feature" as const, properties: {}, geometry: square(0) };
    expect(rewound(f)).toBe(f);
  });
});

describe("GeoMap", () => {
  it("chaque zone a la couleur de sa tranche du donut, les autres terres le neutre", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ json: () => Promise.resolve(WORLD) }));
    const { container } = render(
      <GeoMap
        breakdown={{
          total: 1000,
          unclassified: 0,
          byZone: [
            { zone: "Europe", value: 917, pct: 91.7 },
            { zone: "Amérique du Nord", value: 83, pct: 8.3 },
          ],
        }}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll("path")).toHaveLength(4));
    const fills = [...container.querySelectorAll("path")].map((p) => p.getAttribute("fill"));
    expect(fills).toEqual(["var(--seq-1)", "var(--seq-2)", "var(--data-muted)", "var(--data-muted)"]);
    // Plus de poids dit par l'opacité : 8,3 % se peignait à 22 %.
    for (const p of container.querySelectorAll("path")) expect(p.getAttribute("fill-opacity")).toBeNull();
  });
});
