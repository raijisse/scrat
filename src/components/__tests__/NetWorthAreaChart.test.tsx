import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { fittedDomain, NetWorthAreaChart, yAxisTick } from "../NetWorthAreaChart";

// Page Objectifs : en mode confidentialité, « 145 k · 295 k · 452 k » sur l'axe
// de la projection donnaient l'ordre de grandeur du patrimoine masqué.
describe("yAxisTick", () => {
  it("étiquette courte en temps normal", () => {
    expect(yAxisTick(false)(250_000)).toBe("250 k");
  });
  it("rien quand les montants sont cachés", () => {
    expect(yAxisTick(true)(250_000)).toBe("");
    expect(yAxisTick(true)(1_200_000)).toBe("");
  });
});

describe("fittedDomain", () => {
  it("serré sur les données, et la cible de l'objectif toujours dedans", () => {
    const [lo, hi] = fittedDomain();
    expect(lo(100_000)).toBeCloseTo(99_500, 6);
    expect(hi(200_000)).toBeCloseTo(201_000, 6);
    const [tlo, thi] = fittedDomain(250_000);
    expect(thi(200_000)).toBeCloseTo(251_250, 6);
    expect(tlo(100_000)).toBeCloseTo(99_500, 6);
    expect(fittedDomain(50_000)[0](100_000)).toBeCloseTo(49_750, 6);
  });
});

describe("NetWorthAreaChart", () => {
  it("renders without crashing on a single point", () => {
    const { container } = render(<NetWorthAreaChart data={[{ t: 1, label: "Jan", value: 1000 }]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
  it("renders without crashing on empty data", () => {
    const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" />);
    expect(container).toBeTruthy();
    expect(screen.getByText("Pas encore d'historique")).toBeInTheDocument();
  });

  it("keeps the fitted Y axis hidden in both modes", () => {
    const data = [{ t: 1, label: "1 juin", value: 1000 }, { t: 2, label: "2 juin", value: 1030 }];
    const card = render(<NetWorthAreaChart data={data} currency="EUR" />);
    expect(card.container.querySelector(".recharts-yAxis")).toBeNull();
    const bg = render(<NetWorthAreaChart data={data} currency="EUR" background />);
    expect(bg.container.querySelector(".recharts-yAxis")).toBeNull();
  });

  describe("background mode", () => {
    it("returns null on empty data", () => {
      const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" background />);
      expect(container.firstChild).toBeNull();
    });
    it("renders the bg wrapper and no visible x-axis", () => {
      const { container } = render(
        <NetWorthAreaChart
          data={[{ t: 1, label: "1 juin", value: 1000 }, { t: 2, label: "2 juin", value: 1100 }]}
          currency="EUR"
          background
        />,
      );
      expect(container.querySelector(".nwchart-bg")).toBeTruthy();
      expect(container.querySelector(".xAxis")).toBeNull();
      expect(container.querySelector(".recharts-xAxis")).toBeNull();
    });
  });

  it("accepte des points projetés sans planter, sans ligne pointillée sans projection", () => {
    const past = [{ t: 1, label: "1 juin", value: 1000 }, { t: 2, label: "2 juin", value: 1100, projected: 1100 }];
    const withProj = [...past, { t: 3, label: "juillet 2026", projected: 1200 }];
    const a = render(<NetWorthAreaChart data={past.map(({ projected: _p, ...r }) => r)} currency="EUR" />);
    expect(a.container.querySelector('[stroke-dasharray="4 4"]')).toBeNull();
    const b = render(<NetWorthAreaChart data={withProj} currency="EUR" />);
    expect(b.container).toBeTruthy();
  });
});
