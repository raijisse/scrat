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

function Harness({ onRead }: { onRead: (d: StepDraft) => void }) {
  const [draft, setDraft] = useState(initialDraft(pee, TODAY) as Extract<StepDraft, { kind: "cash" }>);
  onRead(draft);
  return <CashForm step={pee} draft={draft} onDraft={setDraft} today={TODAY} currency="EUR" />;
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
