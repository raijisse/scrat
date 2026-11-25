import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../../utils/mergeProfiles";
import { computeBilan, type Bilan } from "../../../utils/bilan";
import { bilanCards, type BilanCardsInput } from "../BilanCards";

// Foyer FICTIF de démo (Camille & Sam).
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-25";
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();

const input = (bilan: Bilan, over: Partial<BilanCardsInput> = {}): BilanCardsInput => ({
  year: 2025, bilan, scopeName: "Camille", people: [], currency: "EUR",
  names: (id) => ({ camille: "Camille", sam: "Sam" })[id] ?? id, perSaving: 240,
  years: [2026], onReplay: vi.fn(), onClose: vi.fn(), onYear: vi.fn(),
  ...over,
});

describe("bilanCards — ce que l'année raconte", () => {
  it("profil : couverture, patrimoine, variation, mois record, compte, revenus, PER, plafonds, mois relevés, fin", () => {
    const cards = bilanCards(input(computeBilan(camille, 2025, TODAY)!));
    expect(cards.map((c) => c.key)).toEqual(["cover", "patrimoine", "variation", "mois", "compte", "revenus", "per", "plafonds", "points", "fin"]);
  });

  it("sans PER, pas de carte PER", () => {
    const cards = bilanCards(input(computeBilan(sam, 2025, TODAY)!, { scopeName: "Sam" }));
    expect(cards.map((c) => c.key)).not.toContain("per");
  });

  it("foyer : chacun d'abord, puis ensemble", () => {
    const people = [
      { id: "camille", name: "Camille", rank: 0, bilan: computeBilan(camille, 2025, TODAY) },
      { id: "sam", name: "Sam", rank: 1, bilan: computeBilan(sam, 2025, TODAY) },
    ];
    const cards = bilanCards(input(computeBilan(foyer, 2025, TODAY)!, { people, scopeName: "Foyer Camille & Sam" }));
    expect(cards.slice(0, 4).map((c) => c.key)).toEqual(["cover", "person-camille", "person-sam", "patrimoine"]);
  });

  it("chaque carte se rend, avec son accroche et sans phrase d'aide", () => {
    for (const card of bilanCards(input(computeBilan(camille, 2025, TODAY)!))) {
      const { container, unmount } = render(<>{card.render({ next: () => {} })}</>);
      // Une accroche courte : aucun paragraphe dans une carte.
      expect(container.querySelectorAll("p")).toHaveLength(0);
      unmount();
    }
  });

  it("la variation se lit en trois parts, jamais verte d'office", () => {
    const b = computeBilan(camille, 2025, TODAY)!;
    const card = bilanCards(input(b)).find((c) => c.key === "variation")!;
    const { container } = render(<>{card.render({ next: () => {} })}</>);
    expect(screen.getByText("D'où vient la hausse")).toBeInTheDocument();
    expect(screen.getByText("Épargne versée")).toBeInTheDocument();
    expect(screen.getByText("Valorisation")).toBeInTheDocument();
    expect(screen.getByText("Comptes ajoutés")).toBeInTheDocument();
    // Le chiffre fort (la variation) reste neutre : seule la valorisation est verte.
    expect(container.querySelector(".bl-hero .money-pos")).toBeNull();
  });

  it("PER : l'impôt en moins estimé (perTaxSaving) se montre", () => {
    const b = computeBilan(camille, 2025, TODAY)!;
    const card = bilanCards(input(b)).find((c) => c.key === "per")!;
    render(<>{card.render({ next: () => {} })}</>);
    expect(screen.getByText("Impôt en moins, estimé")).toBeInTheDocument();
    expect(screen.getByText("240")).toBeInTheDocument(); // 800 € × 30 %
  });

  it("le prêt remboursé est une part à part, jamais dans « Épargne versée » (lot E)", () => {
    const b = computeBilan(camille, 2025, TODAY)!;
    const withLoan = { ...b, parts: { ...b.parts, pret: 1200, epargne: b.parts.epargne - 1200 } };
    const card = bilanCards(input(withLoan)).find((c) => c.key === "variation")!;
    render(<>{card.render({ next: () => {} })}</>);
    expect(screen.getByText("Prêt remboursé")).toBeInTheDocument();
    expect(screen.getByText("Épargne versée")).toBeInTheDocument();
  });
});
