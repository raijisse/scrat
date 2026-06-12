import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { NetWorthAreaChart } from "../NetWorthAreaChart";

describe("NetWorthAreaChart", () => {
  it("renders without crashing on a single point", () => {
    const { container } = render(<NetWorthAreaChart data={[{ label: "Jan", value: 1000 }]} currency="EUR" />);
    expect(container).toBeTruthy();
  });
  it("renders without crashing on empty data", () => {
    const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" />);
    expect(container).toBeTruthy();
    expect(screen.getByText("Pas encore d'historique")).toBeInTheDocument();
  });

  describe("background mode", () => {
    it("returns null on empty data", () => {
      const { container } = render(<NetWorthAreaChart data={[]} currency="EUR" background />);
      expect(container.firstChild).toBeNull();
    });
    it("renders the bg wrapper and no x-axis", () => {
      const { container } = render(
        <NetWorthAreaChart
          data={[{ label: "1 juin", value: 1000 }, { label: "2 juin", value: 1100 }]}
          currency="EUR"
          background
        />,
      );
      expect(container.querySelector(".nwchart-bg")).toBeTruthy();
      expect(container.querySelector(".xAxis")).toBeNull();
      expect(container.querySelector(".recharts-xAxis")).toBeNull();
    });
  });
});
