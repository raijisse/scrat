import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GeoDonut } from "../GeoDonut";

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
