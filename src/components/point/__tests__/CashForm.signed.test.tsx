import { describe, it, expect } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CashStep } from "../pointModel";
import { CashForm, initialDraft, readDraft, type StepDraft } from "../PointStepForms";

// Données FICTIVES. « Dont versé » du point : un retrait se saisit en négatif,
// au bouton ± (le clavier décimal d'iOS n'a pas de touche moins).
const TODAY = "2026-11-12";
const livret: CashStep = {
  kind: "cash", key: "livret", label: "Livret A", owners: ["sam"], lastDate: "2026-10-12", value: 5000,
  accountId: "livret", localId: "livret", profileId: "sam", envelope: "livret_a", valuation: "livrets",
  lastCash: 5000, ambiguous: false, regularMonthly: 0, habitualMonthly: 0, ceilingPct: null,
};

function Harness({ onRead }: { onRead: (d: StepDraft) => void }) {
  const [draft, setDraft] = useState(initialDraft(livret) as Extract<StepDraft, { kind: "cash" }>);
  onRead(draft);
  return <CashForm step={livret} draft={draft} onDraft={setDraft} today={TODAY} currency="EUR" />;
}

describe("CashForm — retrait au bouton ±", () => {
  it("± rend le versé négatif : un retrait", () => {
    let draft!: StepDraft;
    render(<Harness onRead={(d) => (draft = d)} />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "4 700" } });
    fireEvent.change(screen.getByLabelText(/^Dont versé/), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: "Montant négatif" }));
    expect(readDraft(livret, draft, TODAY)).toEqual({ kind: "cash", balance: 4700, contribution: -300 });
  });

  it("le solde n'a pas de ± (il n'est jamais négatif)", () => {
    render(<Harness onRead={() => {}} />);
    expect(screen.getAllByRole("button", { name: "Montant négatif" })).toHaveLength(1);
  });
});
