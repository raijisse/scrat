import { describe, it, expect } from "vitest";
import { computePeriodPerf, subMonthsIso, xirr } from "../householdPerf";
import type { Account, DailyPoint, Entry } from "../../types";

const acc = (id: string, envelope_type: Account["envelope_type"] = "pea"): Account => ({
  id, label: id, initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type,
});
const entry = (account_id: string, date: string, contribution: number): Entry => ({
  id: `${account_id}-${date}`, account_id, date, contribution, balance: 0,
});
/** Série journalière linéaire de `from` à `to` (bornes incluses). */
function daily(start: string, end: string, from: number, to: number): DailyPoint[] {
  const out: DailyPoint[] = [];
  const t0 = Date.parse(`${start}T00:00:00Z`);
  const t1 = Date.parse(`${end}T00:00:00Z`);
  const n = Math.round((t1 - t0) / 86_400_000);
  for (let i = 0; i <= n; i++) {
    out.push({ date: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10), total: from + ((to - from) * i) / n });
  }
  return out;
}

describe("xirr", () => {
  it("+10 % sur un an", () => {
    expect(xirr([["2025-01-01", -100], ["2026-01-01", 110]])!).toBeCloseTo(0.1, 6);
  });
  it("aucun changement de signe → null", () => {
    expect(xirr([["2025-01-01", 100], ["2026-01-01", 110]])).toBeNull();
  });
  it("tous les flux le même jour → null", () => {
    expect(xirr([["2025-01-01", -100], ["2025-01-01", 110]])).toBeNull();
  });
});

describe("subMonthsIso (= chrono checked_sub_months)", () => {
  it("borne le jour à la fin du mois cible", () => {
    expect(subMonthsIso("2026-03-31", 1)).toBe("2026-02-28");
    expect(subMonthsIso("2024-03-31", 1)).toBe("2024-02-29");
  });
  it("traverse l'année", () => {
    expect(subMonthsIso("2026-01-15", 3)).toBe("2025-10-15");
    expect(subMonthsIso("2026-11-11", 12)).toBe("2025-11-11");
  });
});

describe("computePeriodPerf", () => {
  it("aucun compte d'investissement → null", () => {
    expect(computePeriodPerf({ accounts: [acc("la", "livret_a")], entries: [], account_history: {} })).toBeNull();
  });

  it("compte d'investissement sans série → null (rien d'inventé)", () => {
    expect(computePeriodPerf({ accounts: [acc("pea")], entries: [], account_history: {} })).toBeNull();
  });

  it("un versement en cours de fenêtre n'est pas du rendement", () => {
    // 1 000 € le 01/01/2025, +500 € versés le 01/07/2025, 1 500 € au 01/01/2026 : gain nul.
    const series = [...daily("2025-01-01", "2025-06-30", 1000, 1000), ...daily("2025-07-01", "2026-01-01", 1500, 1500)];
    const perf = computePeriodPerf({
      accounts: [acc("pea")],
      entries: [entry("pea", "2025-07-01", 500)],
      account_history: { pea: series },
    })!;
    expect(perf.all!.gain_eur).toBeCloseTo(0, 6);
    expect(perf.all!.return_cumulative!).toBeCloseTo(0, 4);
  });

  it("un compte entré pendant la fenêtre compte sa 1re valeur comme versement", () => {
    const perf = computePeriodPerf({
      accounts: [acc("a"), acc("b", "cto")],
      entries: [],
      account_history: {
        a: daily("2025-01-01", "2026-01-01", 1000, 1000),
        b: daily("2025-07-01", "2026-01-01", 5000, 5000),
      },
    })!;
    // Fenêtre « Tout » depuis le 01/01/2025 : b n'apporte aucun gain.
    expect(perf.all!.gain_eur).toBeCloseTo(0, 6);
    expect(perf.all!.return_span_days).toBe(365);
  });

  it("ytd démarre au 1er janvier de l'année du dernier point", () => {
    const perf = computePeriodPerf({
      accounts: [acc("pea")],
      entries: [],
      account_history: { pea: daily("2025-06-01", "2026-03-01", 1000, 1100) },
    })!;
    expect(perf.ytd!.return_span_days).toBe(59); // 01/01 → 01/03/2026
    expect(perf.all!.return_span_days).toBe(273);
  });
});
