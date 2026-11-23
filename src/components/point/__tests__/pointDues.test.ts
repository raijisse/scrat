import { describe, it, expect } from "vitest";
import type { DueOccurrence } from "../../../types";
import type { CashStep, PortfolioStep, PropertyStep } from "../pointModel";
import { initialDraft, type StepDraft } from "../PointStepForms";
import { duesOfStep, rebaseDraft, refreshedStep } from "../pointDues";

const NOW = new Date(2026, 10, 23);

const cash = (over: Partial<CashStep> = {}): CashStep => ({
  kind: "cash", key: "av", label: "AV", owners: ["c"], lastDate: "2026-10-03", value: 10000,
  accountId: "av", localId: "av", profileId: "c", envelope: "assurance_vie", valuation: "placements",
  lastCash: 10000, ambiguous: true, regularMonthly: 150, habitualMonthly: 150, ceilingPct: null, ceiling: null, ...over,
});

const pea = (shares: number[], lastCash: number): PortfolioStep => ({
  kind: "portfolio", key: "pea", label: "PEA", owners: ["c"], lastDate: "2026-10-03", value: 0,
  accountId: "pea", localId: "pea", profileId: "c", envelope: "pea", lastCash,
  positions: shares.map((s, i) => ({ id: `l${i}`, localId: `l${i}`, ticker: `T${i}`, label: `T${i}`, shares: s, avgCost: 10, price: 12 })),
});

const due = (account_id: string, covered = false): DueOccurrence => ({
  plan_id: `p-${account_id}`, account_id, kind: "deposit", date: "2026-11-10", amount: 150,
  proposal: { price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: 150 },
  ...(covered ? { covered_by: { kind: "statement" as const, date: "2026-11-12" } } : {}),
});

describe("duesOfStep", () => {
  it("les échéances à confirmer du compte de l'étape, pas celles déjà dans un relevé ni d'un autre compte", () => {
    const list = [due("av"), due("av", true), due("pea")];
    expect(duesOfStep(cash(), list).map((d) => d.account_id)).toEqual(["av"]);
    expect(duesOfStep({ kind: "property" } as PropertyStep, list)).toEqual([]);
  });
});

describe("refreshedStep", () => {
  it("une écriture de ce mois (l'échéance confirmée) : le versement régulier ne se propose plus en plus", () => {
    const s = refreshedStep(cash({ lastDate: "2026-11-10", lastCash: 10150 }), NOW);
    expect(s).toMatchObject({ regularMonthly: 0, habitualMonthly: 0, lastCash: 10150 });
  });
  it("échéance annulée (rien ce mois-ci) : l'étape d'origine, versement régulier compris", () => {
    expect(refreshedStep(cash(), NOW)).toMatchObject({ regularMonthly: 150, habitualMonthly: 150 });
  });
});

describe("rebaseDraft", () => {
  it("sans saisie : rien, l'étape part du pré-rempli relu", () => {
    expect(rebaseDraft(cash(), cash({ lastCash: 10150 }), undefined)).toBeUndefined();
  });

  it("compte : le solde tapé reste, « dont versé » est recalculé", () => {
    const draft: StepDraft = { kind: "cash", balance: "10 400", contribution: "400", touched: true };
    expect(rebaseDraft(cash(), cash({ lastCash: 10150 }), draft)).toEqual({ ...initialDraft(cash({ lastCash: 10150 })), balance: "10 400" });
  });

  it("compte : un solde non touché suit la relecture", () => {
    const old = cash();
    const draft = { ...initialDraft(old), contribution: "50", touched: true } as StepDraft;
    expect(rebaseDraft(old, cash({ lastCash: 10150 }), draft)).toEqual(initialDraft(cash({ lastCash: 10150 })));
  });

  it("compte à positions : parts tapées gardées par ligne, les autres et les liquidités suivent la relecture", () => {
    const old = pea([10, 5], 100);
    const fresh = pea([11, 5], 118.1);
    const was = initialDraft(old) as Extract<StepDraft, { kind: "portfolio" }>;
    const draft: StepDraft = { ...was, open: true, shares: [was.shares[0], "7"] };
    const next = rebaseDraft(old, fresh, draft) as Extract<StepDraft, { kind: "portfolio" }>;
    const now = initialDraft(fresh) as Extract<StepDraft, { kind: "portfolio" }>;
    expect(next).toEqual({ ...now, open: true, shares: [now.shares[0], "7"] });
  });
});
