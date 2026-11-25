import { describe, it, expect } from "vitest";
import type { Account, DueOccurrence } from "../../../types";
import { buildPointSteps, withDues, type CashStep, type PortfolioStep } from "../pointModel";
import { initialDraft, readDraft, type StepDraft } from "../PointStepForms";
import { rebaseDraft } from "../pointDues";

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

describe("D1 : l'étape compte ses échéances", () => {
  const account = (id: string, envelope_type: Account["envelope_type"]): Account => ({
    id, label: id.toUpperCase(), initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type,
  });
  const input = (dues: DueOccurrence[]) => ({
    accounts: [account("av", "assurance_vie"), account("pea", "pea")], entries: [], positions: [], portfolios: {},
    properties: [], propertyUpdates: [], dues,
  });

  it("celles du compte, pas celles déjà dans un relevé ni d'un autre compte", () => {
    const steps = buildPointSteps(input([due("av"), due("av", true), due("pea")]), { isFoyer: false, profileId: "c", memberOrder: ["c"] }, NOW);
    expect(steps.map((s) => [s.key, s.kind === "property" ? [] : (s.dues ?? []).map((d) => d.account_id)])).toEqual([["pea", ["pea"]], ["av", ["av"]]]);
  });

  it("achat : les parts à la ligne, le reste du montant aux liquidités, PRU frais compris ; le dernier relevé reste affiché", () => {
    const buy: DueOccurrence = {
      plan_id: "dca", account_id: "pea", kind: "buy", date: "2026-11-05", amount: 750,
      proposal: { position_id: "l0", price: 711.81, price_date: "2026-11-05", shares: 1, fees: 1.9, cost: 713.71, remainder: 36.29 },
    };
    const s = withDues(pea([25, 4], 130), [{ due: buy, view: buy.proposal }]);
    expect(s.positions.map((p) => p.shares)).toEqual([26, 4]);
    expect(s.positions[0].avgCost).toBeCloseTo((25 * 10 + 713.71) / 26, 9);
    expect([s.lastCash, s.recordedCash]).toEqual([166.29, 130]);
    // Enregistrer sans rien toucher : liquidités et parts comptent l'achat, rien n'est « versé » en plus.
    expect(readDraft(s, initialDraft(s), "2026-11-25")).toEqual({ kind: "portfolio", cash: 166.29, contribution: 0, shares: [26, 4] });
  });

  it("versement (AV) : le montant aux espèces, le versement régulier ne se propose plus en plus", () => {
    const s = withDues(cash(), [{ due: due("av"), view: due("av").proposal }]);
    expect(s).toMatchObject({ lastCash: 10150, recordedCash: 10000, regularMonthly: 0, habitualMonthly: 0 });
    expect(readDraft(s, initialDraft(s), "2026-11-25")).toEqual({ kind: "cash", balance: 10150, contribution: 0 });
  });

  it("correction illisible : rien n'est compté", () => {
    expect(withDues(cash(), [{ due: due("av"), view: null }])).toMatchObject({ lastCash: 10000 });
    expect(withDues(cash(), [])).toEqual(cash());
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
