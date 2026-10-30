import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Hero } from "../Hero";

describe("Hero", () => {
  it("affiche le rendement implicite et, intérêts composés actifs, le taux", () => {
    const { container, rerender } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" projectionText="≈ 2 000 €" projectionReturn={{ implied: 0.084, hypothesis: 0.05 }} />,
    );
    expect(screen.getByText(/Rendement implicite sur 12 mois/)).toBeInTheDocument();
    expect(container.querySelector(".hero-projection b.positive")?.textContent).toBe("+8,4 %/an");
    expect(screen.getByText(/intérêts composés 5 %\/an/)).toBeInTheDocument();
    rerender(<Hero netWorth={1000} currency="EUR" annualPctText="—" projectionText="≈ 2 000 €" projectionReturn={{ implied: -0.02, hypothesis: null }} />);
    expect(container.querySelector(".hero-projection b.negative")).not.toBeNull();
    expect(screen.queryByText(/intérêts composés/)).toBeNull();
    // pas de projection (horizon Off) → pas de ligne
    rerender(<Hero netWorth={1000} currency="EUR" annualPctText="—" projectionReturn={{ implied: 0.084, hypothesis: null }} />);
    expect(screen.queryByText(/Rendement implicite/)).toBeNull();
  });

  it("renders net worth, annual progress, and the unified perf line (€ · %)", () => {
    render(
      <Hero
        netWorth={142380}
        currency="EUR"
        annualPctText="+68%"
        perf={{ gain_eur: 12480, gain_pct: 9.3 }}
        perfLabel="depuis l'origine"
      />,
    );
    expect(screen.getByText(/142\s*380/)).toBeInTheDocument();
    expect(screen.getByText(/\+68%/)).toBeInTheDocument();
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
      <Hero netWorth={1000} currency="EUR" annualPctText="—" />,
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
  });

  it("porte la note de fiscalité en infobulle sur le bouton Net* (plus en note permanente)", () => {
    // Lot 2 : la note occupait 3 lignes en permanence dès que le mode Net était
    // actif. L'astérisque promet déjà une définition — le title la fournit sans
    // coûter de hauteur dans le bloc le plus dense du hero.
    localStorage.clear();
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    const net = screen.getByRole("button", { name: /Net\*/i });
    expect(net.getAttribute("title")).toMatch(/fiscalité de sortie estimée sur les titres/);
    expect(container.querySelector(".hero-net-note")).toBeNull();
  });

  it("switches to net (total − tax) and back", () => {
    localStorage.clear();
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" latentExitTax={300} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Net\*/i }));
    expect(screen.getByText(/700/)).toBeInTheDocument();
    expect(localStorage.getItem("scrat.networth.net")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Brut$/i }));
    expect(screen.getByText(/1\s*000/)).toBeInTheDocument();
    expect(localStorage.getItem("scrat.networth.net")).toBe("false");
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

  it("span court : ni rythme annuel ni recul — le libellé de période porte l'info", () => {
    // Lot 2 : le caveat « Basé sur ~N mois de recul » disait une troisième fois
    // ce que le libellé de période (« depuis le 28 mai ») et le point de
    // troncature sur l'onglet (PeriodTabs) indiquent déjà.
    render(<Hero netWorth={1000} currency="EUR" annualPctText="—" perf={shortPerf} perfLabel="depuis le 28 mai" />);
    expect(screen.getByText(/\+5,8 %/)).toBeInTheDocument();
    expect(screen.queryByText(/%\/an/)).not.toBeInTheDocument();      // annualisé masqué < 1 an
    expect(screen.queryByText(/recul/i)).not.toBeInTheDocument();     // caveat supprimé
    expect(screen.getByText(/depuis le 28 mai/)).toBeInTheDocument();
  });

  it("span pluriannuel : cumulé, recul et rythme annuel sur UNE seule ligne", () => {
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" perf={longPerf} perfLabel="depuis l'origine" />,
    );
    const subs = container.querySelectorAll(".hero-sub");
    expect(subs).toHaveLength(1);                                     // plus de ligne secondaire
    expect(screen.getByText(/\+26,0 %/)).toBeInTheDocument();
    expect(subs[0].textContent).toMatch(/2 ans/);
    expect(subs[0].textContent).toMatch(/≈ \+8 %\/an/);
  });

  it("n'affiche pas le recul quand il répéterait le libellé de période", () => {
    // Onglet 1A avec un an de données pleines : returnSpanLabel renvoie « 1 an »
    // alors que perfLabel dit déjà « sur 1 an » → on lisait « sur 1 an · 1 an ».
    // Le recul n'est désormais affiché que s'il qualifie un rythme annuel.
    const yearPerf = { gain_eur: 8240, gain_pct: 4.1, return_cumulative: 4.1, return_annualized: 4.1, return_span_days: 365 };
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" perf={yearPerf} perfLabel="sur 1 an" />,
    );
    const sub = container.querySelector(".hero-sub");
    expect(sub?.textContent).toMatch(/sur 1 an/);
    expect(sub?.textContent).not.toMatch(/sur 1 an · 1 an/);
    expect(sub?.textContent).not.toMatch(/%\/an/); // <= 365 j : pas de rythme annuel
  });

  it("n'affiche plus de ligne « Depuis l'origine » (c'est le rôle de l'onglet Tout)", () => {
    // Lot 2 : la ligne permanente dupliquait l'onglet Tout et mettait deux
    // %/an différents à l'écran (période vs origine) sans les distinguer.
    render(
      <Hero netWorth={1000} currency="EUR" annualPctText="—" perf={longPerf} perfLabel="sur 1 an" />,
    );
    expect(screen.queryByText(/Depuis l'origine/)).not.toBeInTheDocument();
  });

  it("affiche la ligne de projection et les onglets d'horizon", () => {
    const { container } = render(
      <Hero
        netWorth={1000}
        currency="EUR"
        annualPctText="—"
        periodTabs={<span>PERIODES</span>}
        projectionTabs={<span>HORIZONS</span>}
        projectionText="≈ 50 000 € en mars 2031 · rythme +800 €/mois"
      />,
    );
    expect(container.querySelector(".hero-projection")).toHaveTextContent("≈ 50 000 € en mars 2031");
    expect(container.querySelector(".hero-period-tabs")).toHaveTextContent("PERIODESHORIZONS");
  });

  it("n'affiche pas de ligne de projection sans texte", () => {
    const { container } = render(<Hero netWorth={1000} currency="EUR" annualPctText="—" />);
    expect(container.querySelector(".hero-projection")).toBeNull();
  });
});
