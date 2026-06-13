import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Hero } from "../Hero";

describe("Hero", () => {
  it("renders net worth, annual progress, objective, and the unified perf line (€ · %)", () => {
    render(
      <Hero
        netWorth={142380}
        currency="EUR"
        annualPctText="+68%"
        objectiveLabel="2031"
        perf={{ gain_eur: 12480, gain_pct: 9.3 }}
        perfLabel="depuis l'origine"
      />,
    );
    expect(screen.getByText(/142\s*380/)).toBeInTheDocument();
    expect(screen.getByText(/\+68%/)).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
    expect(screen.getByText(/12\s*480/)).toBeInTheDocument(); // €
    expect(screen.getByText(/\+9,3\s*%/)).toBeInTheDocument(); // %, same line/source as the €
    expect(screen.getByText(/depuis l'origine/)).toBeInTheDocument();
  });

  it("renders only the € amount when gain_pct is null", () => {
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" perf={{ gain_eur: 50, gain_pct: null }} perfLabel="sur 1 mois" />,
    );
    expect(screen.getByText(/\+50/)).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("renders no perf line when perf is not provided", () => {
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" objectiveLabel="—" />,
    );
    expect(container.querySelector(".hero-sub")).toBeNull();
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
