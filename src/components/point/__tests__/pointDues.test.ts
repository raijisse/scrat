import { describe, it, expect } from "vitest";
import type { Account, DueOccurrence } from "../../../types";
import { awaitedDividends, buildPointSteps, isAccountStep, withDues, withIncome, type CashStep, type PortfolioStep } from "../pointModel";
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
    expect(steps.map((s) => [s.key, isAccountStep(s) ? (s.dues ?? []).map((d) => d.account_id) : []])).toEqual([["pea", ["pea"]], ["av", ["av"]]]);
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
    expect(readDraft(s, initialDraft(s), "2026-11-25")).toMatchObject({ kind: "portfolio", cash: 166.29, contribution: 0, shares: [26, 4] });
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

describe("S4 : les dividendes non saisis, reconnus dans le point", () => {
  const cto = { id: "cto", envelope_type: "cto" as const };
  const releve = (date: string) => ({ id: `r@${date}`, account_id: "cto", date, balance: 75, contribution: 0 });
  const div = (date: string, amount = 22.5) => ({ account_id: "cto", ticker: "MC.PA", date, amount });

  it("depuis le dernier relevé, net du PFU sur un CTO : « Dividende MC.PA · 15,44 € net »", () => {
    const got = awaitedDividends(cto, { entries: [releve("2026-10-03")], dividends: [div("2026-04-28"), div("2026-11-04"), div("2026-12-02")] }, "2026-11-25");
    expect(got).toEqual([{ key: "dividende:cto:MC.PA:2026-11-04", kind: "dividend", label: "Dividende MC.PA", date: "2026-11-04", amount: 15.44 }]);
    // PEA : le brut arrive sur le compte.
    expect(awaitedDividends({ id: "cto", envelope_type: "pea" }, { entries: [releve("2026-10-03")], dividends: [div("2026-11-04")] }, "2026-11-25")[0].amount).toBe(22.5);
  });

  it("déjà saisi (bouton « Dividende ») : rien ; un seul saisi pour deux attendus : le second reste", () => {
    const op = (id: string, date: string) => ({ id, kind: "dividend" as const, date, account_id: "cto" });
    const input = { entries: [releve("2026-10-03")], dividends: [div("2026-11-04")] };
    expect(awaitedDividends(cto, { ...input, operations: [op("d1", "2026-11-06")] }, "2026-11-25")).toEqual([]);
    const two = { entries: [releve("2026-10-03")], dividends: [div("2026-10-20", 10), div("2026-11-04")], operations: [op("d1", "2026-10-22")] };
    expect(awaitedDividends(cto, two, "2026-11-25").map((d) => d.date)).toEqual(["2026-11-04"]);
    // Jamais relevé : pas de point de départ, rien.
    expect(awaitedDividends(cto, { entries: [], dividends: [div("2026-11-04")] }, "2026-11-25")).toEqual([]);
  });

  it("coché, il est compté dans les liquidités : le versé n'en compte rien ; décoché, il redevient du versé", () => {
    const item = { key: "d", kind: "dividend" as const, label: "Dividende MC.PA", date: "2026-11-04", amount: 15.44 };
    const step = { ...pea([3], 75), income: [item] };
    const on = withIncome(step, [{ item, amount: 15.44 }]);
    expect([on.lastCash, on.recordedCash]).toEqual([90.44, 75]);
    expect(readDraft(on, { ...initialDraft(on), cash: "90,44" } as StepDraft, "2026-11-25")).toMatchObject({ contribution: 0 });
    const off = withIncome(step, [{ item, amount: null }]);
    expect(readDraft(off, { ...initialDraft(off), cash: "90,44" } as StepDraft, "2026-11-25")).toMatchObject({ contribution: 15.44 });
  });
});

describe("S2 : les intérêts du 31/12 dans l'étape du livret", () => {
  it("comptés, l'écart n'est plus ambigu : tout le reste est versé ; décochés, rien n'est pris pour un versement", () => {
    const item = { key: "i", kind: "interest" as const, label: "Intérêts 2026", date: "2026-12-31", amount: 259.12 };
    const lep = cash({ envelope: "lep", valuation: "livrets", lastDate: "2026-10-03", lastCash: 10300, ambiguous: true, regularMonthly: 0, habitualMonthly: 0 });
    const on = withIncome({ ...lep, income: [item] }, [{ item, amount: 259.12 }]);
    expect(on).toMatchObject({ lastCash: 10559.12, recordedCash: 10300, ambiguous: false });
    expect(readDraft(on, { ...initialDraft(on), balance: "10 659,12" } as StepDraft, "2027-01-05")).toEqual({ kind: "cash", balance: 10659.12, contribution: 100 });
    const off = withIncome({ ...lep, income: [item] }, [{ item, amount: null }]);
    expect(readDraft(off, { ...initialDraft(off), balance: "10 659,12" } as StepDraft, "2027-01-05")).toMatchObject({ contribution: 0 });
  });
});
