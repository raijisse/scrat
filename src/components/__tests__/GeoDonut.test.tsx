import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GeoDonut, geoDisplaySlices } from "../GeoDonut";
import type { GeoSlice } from "../../utils/geo";
import type { Zone } from "../../utils/tickerGeo";

describe("GeoDonut", () => {
  it("renders a legend row per zone with its percentage", () => {
    render(
      <GeoDonut
        breakdown={{
          total: 1000,
          unclassified: 0,
          byZone: [
            { zone: "Europe", value: 600, pct: 60 },
            { zone: "Amérique du Nord", value: 400, pct: 40 },
          ],
        }}
        currency="EUR"
      />,
    );
    expect(screen.getByText("Europe")).toBeInTheDocument();
    expect(screen.getByText(/60[.,]0\s*%/)).toBeInTheDocument();
  });
});

// Sept violets fixes par zone étaient indiscernables (Chine/Japon à 1,11:1).
// L'échelle est maintenant séquentielle, d'une seule teinte : la couleur dit
// le poids, la légende dit la zone, et la traîne se replie dans « Autres ».
describe("geoDisplaySlices", () => {
  const z = (zone: Zone, value: number): GeoSlice => ({ zone, value, pct: value / 10 });

  it("garde au plus 5 tranches classées : 4 zones + « Autres », plus « Non classé » en neutre", () => {
    const slices = geoDisplaySlices([
      z("Amérique du Nord", 400), z("Europe", 250), z("Chine", 120), z("Japon", 90),
      z("Reste de l'Asie", 60), z("Non classé", 50), z("Amérique latine", 20), z("Reste du monde", 10),
    ]);
    expect(slices.map((s) => s.label)).toEqual(["Amérique du Nord", "Europe", "Chine", "Japon", "Autres", "Non classé"]);
    expect(slices[4].value).toBe(90); // 60 + 20 + 10
    expect(slices[4].pct).toBe(9);
    expect(slices.map((s) => s.color)).toEqual([
      "var(--data-seq-1)", "var(--data-seq-2)", "var(--data-seq-3)", "var(--data-seq-4)", "var(--data-seq-5)", "var(--data-muted)",
    ]);
  });

  it("cinq zones tiennent sans « Autres »", () => {
    const slices = geoDisplaySlices([z("Europe", 500), z("Amérique du Nord", 200), z("Chine", 100), z("Japon", 100), z("Reste du monde", 100)]);
    expect(slices.map((s) => s.label)).toEqual(["Europe", "Amérique du Nord", "Chine", "Japon", "Reste du monde"]);
    expect(slices[4].color).toBe("var(--data-seq-5)");
  });
});
