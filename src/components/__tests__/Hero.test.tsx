import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Hero } from "../Hero";

describe("Hero", () => {
  it("renders the net worth, annual progress, objective target year and period delta", () => {
    render(
      <Hero
        netWorth={142380}
        currency="EUR"
        annualPctText="+68%"
        objectiveLabel="2031"
        periodDelta={12480}
        periodDeltaLabel="sur 1 an"
      />,
    );
    expect(screen.getByText(/142\s*380/)).toBeInTheDocument();
    expect(screen.getByText(/\+68%/)).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
    expect(screen.getByText(/12\s*480/)).toBeInTheDocument();
    expect(screen.getByText(/sur 1 an/)).toBeInTheDocument();
  });

  it("renders without period delta when not provided", () => {
    render(
      <Hero
        netWorth={1000}
        currency="EUR"
        annualPctText="—"
        objectiveLabel="—"
      />,
    );
    expect(screen.queryByText(/sur la période/)).not.toBeInTheDocument();
  });

  it("falls back to 'sur la période' when delta is set without a label", () => {
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" periodDelta={50} />,
    );
    expect(screen.getByText(/sur la période/)).toBeInTheDocument();
  });

  it("renders chart and period tabs slots with the with-chart variant", () => {
    const { container } = render(
      <Hero
        netWorth={1000}
        currency="EUR"
        annualPctText="—"
        chart={<div data-testid="hero-chart-slot" />}
        periodTabs={<div data-testid="hero-tabs-slot" />}
      />,
    );
    expect(container.querySelector(".hero-with-chart")).toBeTruthy();
    expect(screen.getByTestId("hero-chart-slot")).toBeInTheDocument();
    expect(screen.getByTestId("hero-tabs-slot")).toBeInTheDocument();
  });

  it("does not use the with-chart variant when no chart is given", () => {
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" />,
    );
    expect(container.querySelector(".hero-with-chart")).toBeNull();
    expect(container.querySelector(".hero")).toBeTruthy();
  });
});
