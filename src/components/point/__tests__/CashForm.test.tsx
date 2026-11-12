import { describe, it, expect } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CashStep } from "../pointModel";
import { CashForm, initialDraft, readDraft, type StepDraft } from "../PointStepForms";

const TODAY = "2026-11-12";
// PEE à une prime annuelle : ambigu, pas de versement régulier, 889 €/mois en moyenne.
const pee: CashStep = {
  kind: "cash", key: "pee", label: "PEE", owners: ["sam"], lastDate: "2026-10-12", value: 12000,
  accountId: "pee", localId: "pee", profileId: "sam", envelope: "pee", valuation: "placements",
  lastCash: 12000, ambiguous: true, regularMonthly: 0, habitualMonthly: 889, ceilingPct: null,
};

function Harness({ onRead, step = pee }: { onRead: (d: StepDraft) => void; step?: CashStep }) {
  const [draft, setDraft] = useState(initialDraft(step, TODAY) as Extract<StepDraft, { kind: "cash" }>);
  onRead(draft);
  return <CashForm step={step} draft={draft} onDraft={setDraft} today={TODAY} currency="EUR" />;
}

describe("CashForm — versé d'un compte ambigu", () => {
  it("taper le seul solde n'enregistre aucun versement ; le versement habituel se propose", () => {
    let draft!: StepDraft;
    render(<Harness onRead={(d) => (draft = d)} />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "12 400" } });
    expect(readDraft(pee, draft, TODAY)).toEqual({ kind: "cash", balance: 12400, contribution: 0 });
    const offer = screen.getByRole("button", { name: /Versement habituel/ });
    expect(offer.textContent?.replace(/\s/g, "")).toMatch(/889€/);
    fireEvent.click(offer);
    expect(readDraft(pee, draft, TODAY)).toEqual({ kind: "cash", balance: 12400, contribution: 889 });
    expect(screen.queryByRole("button", { name: /Versement habituel/ })).toBeNull();
  });
});

describe("CashForm — plafond réglementaire", () => {
  const lep: CashStep = {
    ...pee, key: "lep", label: "LEP", envelope: "lep", valuation: "livrets", lastCash: 10000, value: 10000,
    ambiguous: false, habitualMonthly: 0, ceilingPct: 100, ceiling: { plafond: 10000, basis: "balance", amount: 10000 },
  };
  it("un versement au-delà du plafond est signalé, sans bloquer la saisie", () => {
    let draft!: StepDraft;
    render(<Harness step={lep} onRead={(d) => (draft = d)} />);
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "10 100" } });
    const note = screen.getByRole("note");
    expect(note.textContent?.replace(/\s/g, "")).toMatch(/au-delàduplafondde10000€\(de100€\)/);
    expect(readDraft(lep, draft, TODAY)).toEqual({ kind: "cash", balance: 10100, contribution: 100 });
  });
});
