import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { shareStep, type PortfolioStep } from "../pointModel";
import { initialDraft, PortfolioForm, readDraft, type StepDraft } from "../PointStepForms";

// CTO FICTIF : « Valeur du plan » s'affichait aussi pour un CTO ou la crypto,
// qui ne sont pas des plans (audit du 23/11/2026, S2).
const cto: PortfolioStep = {
  kind: "portfolio", key: "cto", label: "CTO Trade Republic", owners: ["sam"], lastDate: "2026-10-03", value: 5500,
  accountId: "cto", localId: "cto", profileId: "sam", envelope: "cto", lastCash: 500,
  positions: [{ id: "aapl", localId: "aapl", ticker: "AAPL", label: "Apple", shares: 10, avgCost: 400, price: 500 }],
};

// D6b : l'étape Crypto affichait « Rétablir » sans qu'on ait rien touché
// (0,024 relu ≠ 0,023999999999999997 stocké).
describe("PortfolioForm — parts à la précision de saisie", () => {
  const crypto: PortfolioStep = {
    ...cto, key: "crypto", label: "Crypto", envelope: "other", lastCash: 0,
    positions: [{ id: "btc", localId: "btc", ticker: "BTC-EUR", label: "Bitcoin", shares: 0.023999999999999997, avgCost: 78000, price: 80000 }],
  };

  it("une quantité stockée avec du bruit flottant : ni « Rétablir », ni recomptée, pas de 0,00000001", () => {
    const draft = initialDraft(crypto) as Extract<StepDraft, { kind: "portfolio" }>;
    expect(draft.shares).toEqual(["0,024"]);
    render(<PortfolioForm step={crypto} draft={draft} onDraft={() => {}} today="2026-11-12" currency="EUR" />);
    expect(screen.queryByRole("button", { name: "Rétablir" })).toBeNull();
    expect(screen.getByText("inchangées ?")).toBeInTheDocument();
    expect(readDraft(crypto, draft, "2026-11-12")).toMatchObject({ contribution: 0 });
    expect(shareStep(crypto.positions[0].shares)).toBeCloseTo(0.001, 12);
  });

  it("une part changée pour de vrai : « Rétablir »", () => {
    const draft = { ...(initialDraft(crypto) as Extract<StepDraft, { kind: "portfolio" }>), shares: ["0,025"] };
    render(<PortfolioForm step={crypto} draft={draft} onDraft={() => {}} today="2026-11-12" currency="EUR" />);
    expect(screen.getByRole("button", { name: "Rétablir" })).toBeInTheDocument();
  });
});

describe("PortfolioForm — libellés", () => {
  it("le total s'appelle « Valeur », quelle que soit l'enveloppe", () => {
    const draft = initialDraft(cto) as Extract<StepDraft, { kind: "portfolio" }>;
    render(<PortfolioForm step={cto} draft={draft} onDraft={() => {}} today="2026-11-12" currency="EUR" />);
    expect(screen.getByText("Valeur", { selector: ".pt-total span" })).toBeInTheDocument();
    expect(screen.queryByText(/Valeur du plan/)).toBeNull();
  });
});
