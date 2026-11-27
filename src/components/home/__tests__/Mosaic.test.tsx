import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Group } from "../../patrimoine/patrimoineModel";
import { Mosaic } from "../Mosaic";
import { ApportsChart } from "../ApportsChart";

const line = (id: string, balance: number) => ({ kind: "account", id, ownerId: "camille", balance, account: { label: id } });
const groups = [
  { key: "livrets", label: "Livrets", short: "Livrets", desc: "", glyph: "coin", total: 60_000, share: 60, lines: [line("livret", 40_000), line("ldds", 20_000)] },
  { key: "bourse", label: "Bourse", short: "Bourse", desc: "", glyph: "trend", total: 40_000, share: 40, lines: [line("pea", 40_000)] },
] as unknown as Group[];

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("--ui-zoom");
});

describe("mosaïque", () => {
  // Réglages › Taille « Compact » : zoom 0,92 sur <body>. getBoundingClientRect
  // rend la largeur à l'écran (358 × 0,92) ; les tuiles se posent en px CSS.
  it("sous un zoom d'interface, les tuiles prennent toute la largeur du cadre", () => {
    document.documentElement.style.setProperty("--ui-zoom", "0.92");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 358 * 0.92, height: 300, top: 0, left: 0, right: 358 * 0.92, bottom: 300, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const { container } = render(
      <MemoryRouter>
        <Mosaic groups={groups} total={100_000} currency="EUR" initialOf={null} phone />
      </MemoryRouter>,
    );
    const right = Math.max(...[...container.querySelectorAll<HTMLElement>(".mz-tile")].map((t) => parseFloat(t.style.left) + parseFloat(t.style.width)));
    expect(right).toBeCloseTo(358, 6);
  });

  it("la courbe de croissance aussi : sa largeur en px CSS, pas à l'écran", () => {
    document.documentElement.style.setProperty("--ui-zoom", "0.92");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 358 * 0.92, height: 200, top: 0, left: 0, right: 358 * 0.92, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const series = [{ date: "2026-01-01", total: 100 }, { date: "2026-06-01", total: 120 }];
    const { container } = render(<ApportsChart series={series as never} events={[]} />);
    expect(container.querySelector("svg")!.getAttribute("width")).toBe("358");
  });
});
