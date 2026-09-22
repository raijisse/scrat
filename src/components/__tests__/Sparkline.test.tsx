import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { Sparkline } from "../Sparkline";
import type { DailyPoint } from "../../types";

const series = (n: number, f: (i: number) => number): DailyPoint[] =>
  Array.from({ length: n }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, total: f(i) }));

describe("Sparkline", () => {
  it("ne rend rien de traçable en dessous de deux points", () => {
    const { container } = render(<Sparkline points={series(1, () => 10)} />);
    expect(container.querySelector("polyline")).toBeNull();
    // Mais il occupe sa place : sans ça la colonne se décale d'une ligne à l'autre.
    expect(container.querySelector(".sparkline-empty")).toBeTruthy();
  });

  it("échantillonne les longues séries — un compte peut avoir 3 650 jours", () => {
    const { container } = render(<Sparkline points={series(3650, (i) => i)} samples={32} />);
    const pts = container.querySelector("polyline")!.getAttribute("points")!.split(" ");
    expect(pts.length).toBeLessThanOrEqual(33);
    expect(pts.length).toBeGreaterThan(20);
  });

  it("tient dans son cadre, marge comprise, même sur une série plate", () => {
    const { container } = render(<Sparkline points={series(20, () => 42)} width={54} height={18} />);
    const coords = container.querySelector("polyline")!.getAttribute("points")!
      .split(" ").map((p) => p.split(",").map(Number));
    for (const [x, y] of coords) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(54);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(18);
    }
  });

  it("n'impose aucune couleur — la tendance se lit à la forme", () => {
    // Le trait suit currentColor : c'est le CSS parent qui décide, et il le
    // garde neutre pour que le vert/rouge reste réservé à la performance.
    const { container } = render(<Sparkline points={series(10, (i) => i)} />);
    expect(container.querySelector("polyline")).toHaveAttribute("stroke", "currentColor");
  });
});
