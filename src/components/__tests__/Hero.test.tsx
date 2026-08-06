import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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

  it("hides the brut/net toggle when there is no latent exit tax", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" />,
    );
    expect(container.querySelector(".hero-netmode")).toBeNull();
  });

  it("defaults to brut and shows the toggle when latent tax exists", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    expect(container.querySelector(".hero-netmode")).toBeTruthy();
    expect(screen.getByText(/1\s*000/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")).toBeNull();
  });

  it("switches to net (total − tax) with the honesty note, and back", () => {
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Net\*/i }));
    expect(screen.getByText(/700/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")?.textContent).toMatch(/estimée sur les titres/);
    expect(localStorage.getItem("scrat.networth.net")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Brut$/i }));
    expect(screen.getByText(/1\s*000/)).toBeInTheDocument();
    expect(container.querySelector(".hero-net-note")).toBeNull();
  });

  it("restores the persisted net mode from localStorage", () => {
    localStorage.clear();
    localStorage.setItem("scrat.networth.net", "true");
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    expect(screen.getByText(/700/)).toBeInTheDocument();
  });

  const longPerf = { gain_eur: 8240, gain_pct: 5.8, return_cumulative: 26, return_annualized: 8, return_span_days: 730 };
  const shortPerf = { gain_eur: 8240, gain_pct: 5.8, return_cumulative: 5.8, return_annualized: 35, return_span_days: 62 };

  it("titre cumulé + span court : pas de %/an, caveat présent", () => {
    render(<Hero netWorth={1000} currency="EUR" annualPctText="—" perf={shortPerf} perfLabel="depuis le 28 mai" period="1A" />);
    expect(screen.getByText(/\+5,8 %/)).toBeInTheDocument();
    expect(screen.queryByText(/%\/an/)).not.toBeInTheDocument();       // annualisé masqué < 1 an
    expect(screen.getByText(/recul/i)).toBeInTheDocument();            // caveat span-aware
    expect(screen.queryByText("Annualisé")).not.toBeInTheDocument();   // toggle supprimé
    expect(screen.getByText(/depuis le 28 mai/)).toBeInTheDocument();  // perfLabel toujours visible
  });
  it("span pluriannuel : cumulé en titre + ligne secondaire ≈ %/an, pas de caveat", () => {
    render(<Hero netWorth={1000} currency="EUR" annualPctText="—" perf={longPerf} perfLabel="depuis l'origine" period="Tout" />);
    expect(screen.getByText(/\+26,0 %/)).toBeInTheDocument();
    expect(screen.getByText(/≈ \+8 %\/an/)).toBeInTheDocument();
    expect(screen.queryByText(/recul/i)).not.toBeInTheDocument();
  });
});
