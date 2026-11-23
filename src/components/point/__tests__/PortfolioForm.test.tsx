import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { PortfolioStep } from "../pointModel";
import { initialDraft, PortfolioForm, type StepDraft } from "../PointStepForms";

// CTO FICTIF : « Valeur du plan » s'affichait aussi pour un CTO ou la crypto,
// qui ne sont pas des plans (audit du 23/11/2026, S2).
const cto: PortfolioStep = {
  kind: "portfolio", key: "cto", label: "CTO Trade Republic", owners: ["sam"], lastDate: "2026-10-03", value: 5500,
  accountId: "cto", localId: "cto", profileId: "sam", envelope: "cto", lastCash: 500,
  positions: [{ id: "aapl", localId: "aapl", ticker: "AAPL", label: "Apple", shares: 10, avgCost: 400, price: 500 }],
};

describe("PortfolioForm — libellés", () => {
  it("le total s'appelle « Valeur », quelle que soit l'enveloppe", () => {
    const draft = initialDraft(cto) as Extract<StepDraft, { kind: "portfolio" }>;
    render(<PortfolioForm step={cto} draft={draft} onDraft={() => {}} today="2026-11-12" currency="EUR" />);
    expect(screen.getByText("Valeur", { selector: ".pt-total span" })).toBeInTheDocument();
    expect(screen.queryByText(/Valeur du plan/)).toBeNull();
  });
});
