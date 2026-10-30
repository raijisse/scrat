import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { Hero } from "../Hero";
import { MASK, useMoney } from "../../utils/money";

function renderHero() {
  return render(
    <PrivacyProvider>
      <Hero netWorth={142350} currency="EUR" annualPctText="67%" />
    </PrivacyProvider>,
  );
}

describe("Hero privacy", () => {
  beforeEach(() => { localStorage.clear(); });

  it("shows the real amount when visible", () => {
    renderHero();
    expect(screen.getByText(/142/)).toBeInTheDocument();
    expect(screen.queryByText(MASK)).not.toBeInTheDocument();
  });

  it("shows the mask when privacy is enabled", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { container } = renderHero();
    // <Money> isole le symbole monétaire dans son propre <span> pour pouvoir le
    // déclasser typographiquement : le masque est donc réparti sur deux nœuds et
    // getByText, qui compare nœud par nœud, ne le voit plus d'un bloc.
    // On assemble le texte rendu. La vérification porte sur le MONTANT, pas sur
    // tous les chiffres : le pourcentage annuel n'est pas monétaire et doit
    // rester visible — c'est l'objet du test suivant.
    expect(container.textContent).toContain(MASK.replace(/\s/g, ""));
    expect(container.textContent).not.toMatch(/142/);
  });

  it("keeps non-monetary values visible when hidden", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHero();
    expect(screen.getByText("67%")).toBeInTheDocument();
  });
});

describe("Hero privacy — ligne de projection", () => {
  it("la ligne construite avec useMoney est masquée en mode confidentialité", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    function Wrapper() {
      const money = useMoney();
      return (
        <Hero
          netWorth={1000}
          currency="EUR"
          annualPctText="—"
          projectionText={`≈ ${money(98765, "EUR")} en mars 2031`}
        />
      );
    }
    const { container } = render(<PrivacyProvider><Wrapper /></PrivacyProvider>);
    expect(container.querySelector(".hero-projection")!.textContent).not.toMatch(/98/);
  });
});
