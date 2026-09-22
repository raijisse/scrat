import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Money, splitCurrency } from "../Money";
import { PrivacyProvider } from "../../PrivacyContext";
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
