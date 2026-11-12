import { describe, it, expect } from "vitest";
import type { Account } from "../../types";
import { annualObjectives, goalModel, goalSentence, progressLabel } from "../objectives";

const acc = (id: string, target: number, extra: Partial<Account> = {}): Account => ({
  id, label: id, initial_balance: 0, target, color: "", target_history: {}, envelope_type: "pea", ...extra,
});

describe("annualObjectives (calc03 / ux-d08)", () => {
  it("base = valeur tenue au 31 décembre (titres valorisés), un seul pourcentage", () => {
    const s = annualObjectives(
      {
        accounts: [acc("pea", 43000)],
        entries: [],
        account_history: { pea: [{ date: "2025-06-01", total: 30000 }, { date: "2025-12-31", total: 34335 }, { date: "2026-11-10", total: 43689 }] },
      },
      2026,
    );
    const r = s.rows[0];
    expect(r).toMatchObject({ base: 34335, current: 43689, done: 9354, planned: 8665, baseSince: null });
    expect(r.pct).toBeCloseTo(107.95, 1);
    expect(r.reached).toBe(true);
    expect(s.total?.pct).toBeCloseTo(r.pct!, 6);
  });

  it("compte ouvert l'an dernier mais suivi depuis mars : on part de son entrée dans le suivi, pas de 0", () => {
    const s = annualObjectives(
      {
        accounts: [acc("av", 4000, { initial_balance: 0, opening_date: "2025-07-08" })],
        entries: [{ id: "e", account_id: "av", date: "2026-03-12", contribution: 100, balance: 1760 }],
        account_history: { av: [{ date: "2026-03-12", total: 1760 }, { date: "2026-11-10", total: 2070 }] },
      },
      2026,
    );
    expect(s.rows[0]).toMatchObject({ base: 1660, baseSince: "2026-03-12", done: 410 });
  });

  it("pas d'objectif → pas de % ; base déjà au-dessus de la cible → atteint, sans % absurde", () => {
    const s = annualObjectives(
      {
        accounts: [acc("a", 0), acc("b", 1000)],
        entries: [],
        account_history: { a: [{ date: "2025-01-01", total: 500 }], b: [{ date: "2025-01-01", total: 2000 }] },
      },
      2026,
    );
    expect(s.rows[0].pct).toBeNull();
    expect(s.rows[1]).toMatchObject({ pct: null, reached: true });
    expect(s.total).toMatchObject({ target: 1000, planned: 0, reached: true });
  });

  it("libellé : pas de « 14 600 % » quand la base touchait déjà la cible", () => {
    const f = (n: number) => `${Math.round(n)} %`;
    expect(progressLabel(60, false, f)).toBe("60 %");
    expect(progressLabel(112, true, f)).toBe("112 % · atteint");
    expect(progressLabel(14600, true, f)).toBe("atteint");
    expect(progressLabel(null, true, f)).toBe("atteint dès janvier");
  });

  it("aucun objectif : pas de total", () => {
    expect(annualObjectives({ accounts: [acc("a", 0)], entries: [], account_history: {} }, 2026).total).toBeNull();
  });
});

describe("goalSentence (calc09)", () => {
  const now = new Date(2026, 10, 12);
  it("une phrase : date d'atteinte, mode, et écart à l'échéance", () => {
    expect(goalSentence({ paceMonths: 20, deadlineMonths: 45, rate: null, now }).text).toBe(
      "Atteint vers juil. 2028 au rythme actuel, 2 ans 1 mois avant l'échéance (août 2030).",
    );
    expect(goalSentence({ paceMonths: 60, deadlineMonths: 45, rate: 0.04, rateLabel: "4 %/an", now })).toEqual({
      text: "Atteint vers nov. 2031 avec 4 %/an, 15 mois après l'échéance (août 2030).",
      tone: "late",
    });
    expect(goalSentence({ paceMonths: 20, deadlineMonths: null, rate: null, now }).text).toBe("Atteint vers juil. 2028 au rythme actuel.");
  });

  it("déjà atteint, ou hors d'atteinte", () => {
    expect(goalSentence({ paceMonths: 0, deadlineMonths: 10, rate: null, now })).toEqual({ text: "Objectif atteint.", tone: "reached" });
    expect(goalSentence({ paceMonths: null, deadlineMonths: null, rate: null, now }).tone).toBe("none");
  });
});

describe("goalModel", () => {
  it("avec un taux, versements seuls (les gains passés feraient double emploi)", () => {
    const projection = {
      per_account: [{ account_id: "a", current_balance: 0, target: 0, monthly_avg_contribution: 1000, monthly_avg_gain: 500, estimated_target_date: null, on_track: true }],
      total_current: 0, total_target: 0, estimated_target_date: null,
    };
    const base = {
      target: { amount: 100000, target_date: "2030-08-31" },
      netWorth: { total: 40000, total_savings: 40000, total_equity: 0 },
      projection, properties: [], propertyUpdates: [], now: new Date(2026, 10, 12),
    };
    const linear = goalModel({ ...base, rate: null });
    expect(linear.paceMonths).toBe(40); // 60 000 / 1 500
    expect(linear.pct).toBe(40);
    expect(linear.deadlineMonths).toBe(45);
    const compound = goalModel({ ...base, rate: 0.04 });
    expect(compound.paceMonths!).toBeGreaterThan(40); // 1 000 €/mois + 4 %/an < 1 500 €/mois
  });
});
