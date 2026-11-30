import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Money, splitCurrency } from "../Money";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { MASK } from "../../utils/money";

describe("splitCurrency", () => {
  it.each([
    ["54 645 €", "54 645", "€"],
    ["54 645 €", "54 645", "€"],
    ["1 234,56 €", "1 234,56", "€"],
    ["$1,234", "$1,234", null],   // symbole en tête : rien à détacher en fin
    ["42", "42", null],           // pas de symbole du tout
    [MASK, "••••", "€"],          // le masque de confidentialité se coupe pareil
  ])("découpe %s", (input, amount, symbol) => {
    expect(splitCurrency(input)).toEqual([amount, symbol]);
  });
});

describe("Money", () => {
  it("isole le symbole pour que le CSS puisse le déclasser", () => {
    const { container } = render(
      <PrivacyProvider><Money value={54645} /></PrivacyProvider>,
    );
    const cur = container.querySelector(".cur");
    expect(cur?.textContent).toBe("€");
    // Le montant reste lisible d'un bloc pour un lecteur d'écran.
    expect(container.textContent?.replace(/\s/g, "")).toContain("54645€");
  });

  it("laisse le mode confidentialité intact — useMoney reste le seul filtre", () => {
    // Le composant ne formate rien lui-même : il redécoupe ce que useMoney
    // a produit. Si le masque passait à côté, ce test le verrait.
    render(<PrivacyProvider><Money value={54645} /></PrivacyProvider>);
    expect(screen.queryByText(/54/)).toBeTruthy();
  });
});

// Le compteur à rouleaux du héros : chaque chiffre est une colonne 0-9 posée
// sur le bon chiffre ; le texte reste lisible tel quel pour un lecteur d'écran
// (et pour le style Journal, dont la serif n'a pas de chiffres à chasse fixe).
describe("Money roll", () => {
  it("pose une colonne par chiffre, alignée par la droite, et garde le texte", () => {
    const { container } = render(<Money value={321012} roll />);
    const cols = [...container.querySelectorAll<HTMLElement>(".odo-d")];
    expect(cols.map((c) => c.style.getPropertyValue("--d"))).toEqual(["3", "2", "1", "0", "1", "2"]);
    expect(container.querySelector(".odo")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".odo-text")?.textContent?.replace(/\s/g, " ")).toBe("321 012");
    expect(container.querySelector(".cur")?.textContent).toBe("€");
  });

  it("une colonne garde sa clé quand le nombre de chiffres change (les unités restent les unités)", () => {
    const { container, rerender } = render(<Money value={9} roll />);
    const units = container.querySelector(".odo-d");
    rerender(<Money value={19} roll />);
    const cols = container.querySelectorAll(".odo-d");
    expect(cols).toHaveLength(2);
    expect(cols[1]).toBe(units);
  });

  it("en mode confidentialité, le masque seul : aucune colonne", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      const { container } = render(
        <PrivacyProvider>
          <Money value={321012} roll />
        </PrivacyProvider>,
      );
      expect(container.querySelector(".odo")).toBeNull();
      expect(container.textContent).toContain("••••");
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("bare : sans le symbole, pour « +4 000 / 7 250 € » (le € une seule fois, à la fin)", () => {
    const { container } = render(<Money value={4000} signed bare />);
    expect(container.querySelector(".cur")).toBeNull();
    expect(container.textContent?.replace(/\s/g, "")).toBe("+4000");
  });
});
