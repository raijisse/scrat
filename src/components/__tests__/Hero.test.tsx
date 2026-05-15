import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Hero } from "../Hero";

describe("Hero", () => {
  it("renders the net worth, annual progress and objective target year", () => {
    render(
      <Hero
        netWorth={142380}
        currency="EUR"
        annualPctText="+68%"
        objectiveLabel="2031"
        monthDelta={12480}
      />,
    );
    expect(screen.getByText(/142\s*380/)).toBeInTheDocument();
    expect(screen.getByText(/\+68%/)).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
    expect(screen.getByText(/12\s*480/)).toBeInTheDocument();
  });

  it("renders without month delta when not provided", () => {
    render(
      <Hero
        netWorth={1000}
        currency="EUR"
        annualPctText="—"
        objectiveLabel="—"
      />,
    );
    expect(screen.queryByText(/ce mois/)).not.toBeInTheDocument();
  });
});
