import { describe, it, expect } from "vitest";
import type { Account, DividendReceived, Entry, EnvelopeSummary, Projection } from "../../types";
import rules from "../../rules/regulated_rates.json";
import camilleJson from "./fixtures/camille.all.json";
import {
  incomeByMonth, isRated, lastMonths, livretStreams, monthlyInterest, regulatedRate, valueDate, yearInterest,
} from "../livrets";

const acc = (over: Partial<Account> = {}): Account => ({
  id: "la", label: "Livret A", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "livret_a", ...over,
});
const e = (date: string, contribution: number, balance: number, account_id = "la"): Entry => ({
  id: `${account_id}-${date}-${balance}`, account_id, date, contribution, balance,
});

describe("règles datées et sourcées", () => {
  it("chaque taux a une période triée, et le fichier ses sources", () => {
    expect(rules.sources.length).toBeGreaterThan(0);
    for (const s of rules.sources) expect(s.url).toMatch(/^https:\/\//);
    for (const periods of Object.values(rules.rates)) {
      const froms = periods.map((p) => p.from);
      expect([...froms].sort()).toEqual(froms);
      for (const p of periods) expect(p.rate).toBeGreaterThan(0);
    }
  });
});

describe("regulatedRate — le taux en vigueur à une date", () => {
  it("Livret A et LDDS : 1,5 % au 1er semestre 2026, 1,7 % depuis le 1er août 2026", () => {
    expect(regulatedRate("livret_a", "2026-07-31")).toEqual({ rate: 0.015, from: "2026-02-01" });
    expect(regulatedRate("livret_a", "2026-08-01")).toEqual({ rate: 0.017, from: "2026-08-01" });
    expect(regulatedRate("ldds", "2026-11-12")).toEqual({ rate: 0.017, from: "2026-08-01" });
  });
  it("LEP : 2,5 % depuis le 1er février 2026, 2,7 % avant", () => {
    expect(regulatedRate("lep", "2026-11-12")).toEqual({ rate: 0.025, from: "2026-02-01" });
    expect(regulatedRate("lep", "2026-01-31")?.rate).toBe(0.027);
  });
  it("historique 2025 : Livret A 3 % en janvier, 2,4 % au 1er semestre, 1,7 % au second", () => {
    expect(regulatedRate("livret_a", "2025-01-15")?.rate).toBe(0.03);
    expect(regulatedRate("livret_a", "2025-03-01")?.rate).toBe(0.024);
    expect(regulatedRate("livret_a", "2025-12-31")?.rate).toBe(0.017);
  });
  it("PEL, PEA… : pas de taux réglementé connu ; avant l'historique : null", () => {
    expect(regulatedRate("pel", "2026-11-12")).toBeNull();
    expect(regulatedRate("pea", "2026-11-12")).toBeNull();
    expect(regulatedRate("lep", "2020-01-01")).toBeNull();
    expect(isRated("pel")).toBe(false);
    expect(isRated("ldds")).toBe(true);
  });
});

describe("valueDate — règle des quinzaines", () => {
  it("un versement compte à partir du 1er ou du 16 qui suit", () => {
    expect(valueDate("2026-03-01", 100)).toBe("2026-03-16");
    expect(valueDate("2026-03-15", 100)).toBe("2026-03-16");
    expect(valueDate("2026-03-16", 100)).toBe("2026-04-01");
    expect(valueDate("2026-12-20", 100)).toBe("2027-01-01");
  });
  it("un retrait cesse de rapporter dès le début de sa quinzaine", () => {
    expect(valueDate("2026-03-10", -100)).toBe("2026-03-01");
    expect(valueDate("2026-03-31", -100)).toBe("2026-03-16");
  });
});

describe("yearInterest — intérêts de l'année, versés le 31/12", () => {
  it("solde constant toute l'année 2026 : 12 quinzaines à 1,7 % (janvier, août-décembre) et 12 à 1,5 %", () => {
    const i = yearInterest(acc({ initial_balance: 10000 }), [], 2026)!;
    expect(i).toBeCloseTo(10000 * (12 * 0.017 + 12 * 0.015) / 24, 6); // 160 €
  });
  it("un versement le 3 mars rapporte à partir du 16 mars", () => {
    const base = yearInterest(acc({ initial_balance: 1000 }), [], 2026)!;
    const withDeposit = yearInterest(acc({ initial_balance: 1000 }), [e("2026-03-03", 2400, 3400)], 2026)!;
    // 2 400 € du 16/03 au 31/12 : 9 quinzaines à 1,5 % (16/03 → 31/07) puis 10 à 1,7 %.
    expect(withDeposit - base).toBeCloseTo(2400 * (9 * 0.015 + 10 * 0.017) / 24, 6);
  });
  it("un retrait le 10 juin ne rapporte plus depuis le 1er juin", () => {
    const base = yearInterest(acc({ initial_balance: 5000 }), [], 2026)!;
    const after = yearInterest(acc({ initial_balance: 5000 }), [e("2026-06-10", -2400, 2600)], 2026)!;
    // 2 400 € de moins du 01/06 au 31/12 : 4 quinzaines à 1,5 % puis 10 à 1,7 %.
    expect(base - after).toBeCloseTo(2400 * (4 * 0.015 + 10 * 0.017) / 24, 6);
  });
  it("les intérêts capitalisés relevés en janvier comptent dès le 1er janvier", () => {
    const i = yearInterest(acc({ initial_balance: 10000 }), [e("2026-01-05", 0, 10170)], 2026)!;
    expect(i).toBeCloseTo(10170 * (12 * 0.017 + 12 * 0.015) / 24, 6);
  });
  it("un livret pas encore ouvert ne rapporte rien avant sa première quinzaine", () => {
    const i = yearInterest(acc({ initial_balance: 0 }), [e("2026-10-20", 1000, 1000)], 2026)!;
    expect(i).toBeCloseTo(1000 * 4 * 0.017 / 24, 6); // du 01/11 au 31/12
  });
  it("hors livret réglementé : null", () => {
    expect(yearInterest(acc({ envelope_type: "pel", initial_balance: 10000 }), [], 2026)).toBeNull();
  });
});

describe("monthlyInterest — intérêts courus par mois", () => {
  it("deux quinzaines par mois, au taux de chacune", () => {
    const [jan25, jan26, aug26] = monthlyInterest(acc({ initial_balance: 24000 }), [], ["2025-01", "2026-01", "2026-08"]);
    expect(jan25).toBeCloseTo(24000 * 0.03 / 12, 6);
    expect(jan26).toBeCloseTo(24000 * 0.017 / 12, 6);
    expect(aug26).toBeCloseTo(24000 * 0.017 / 12, 6);
  });
  it("la somme des 12 mois de l'année = intérêts de l'année", () => {
    const a = acc({ initial_balance: 8000 });
    const entries = [e("2026-02-10", 500, 8500), e("2026-07-20", -1000, 7500)];
    const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
    const sum = monthlyInterest(a, entries, months).reduce((t, v) => t + v, 0);
    expect(sum).toBeCloseTo(yearInterest(a, entries, 2026)!, 6);
  });
});

describe("lastMonths", () => {
  it("les 12 mois qui finissent au mois courant", () => {
    const m = lastMonths("2026-11-12");
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2025-12");
    expect(m[11]).toBe("2026-11");
  });
});

describe("incomeByMonth — dividendes reçus et intérêts courus", () => {
  it("additionne les dividendes de chaque mois et les intérêts des livrets", () => {
    const accounts = [acc({ initial_balance: 12000 }), acc({ id: "pea", label: "PEA", envelope_type: "pea" })];
    const dividends: DividendReceived[] = [
      { account_id: "pea", ticker: "AI.PA", date: "2026-05-18", amount: 37 },
      { account_id: "pea", ticker: "MC.PA", date: "2026-05-02", amount: 3 },
      { account_id: "pea", ticker: "MC.PA", date: "2024-05-02", amount: 99 },
    ];
    const rows = incomeByMonth({ accounts, entries: [], dividends }, ["2026-04", "2026-05"]);
    expect(rows[1].dividends).toBe(40);
    expect(rows[0].dividends).toBe(0);
    expect(rows[1].interest).toBeCloseTo(12000 * 0.015 / 12, 6);
  });
  it("ignore les comptes hors périmètre (dividendes compris)", () => {
    const dividends: DividendReceived[] = [{ account_id: "autre", ticker: "X", date: "2026-05-02", amount: 50 }];
    const rows = incomeByMonth({ accounts: [acc({ initial_balance: 0 })], entries: [], dividends }, ["2026-05"]);
    expect(rows[0]).toEqual({ month: "2026-05", dividends: 0, interest: 0 });
  });
  it("fixture Camille : des intérêts tous les mois, ses dividendes AI.PA en mai", () => {
    const d = camilleJson as unknown as { accounts: Account[]; entries: Entry[]; dividends_received: DividendReceived[] };
    const rows = incomeByMonth({ accounts: d.accounts, entries: d.entries, dividends: d.dividends_received }, lastMonths("2026-11-12"));
    expect(rows.every((r) => r.interest > 0)).toBe(true);
    expect(rows.find((r) => r.month === "2026-05")!.dividends).toBeCloseTo(37, 0);
  });
});

describe("livretStreams — les livrets de la projection", () => {
  const projection: Projection = {
    per_account: [
      { account_id: "la", current_balance: 22000, target: 0, monthly_avg_contribution: 300, monthly_avg_gain: 20, estimated_target_date: null, on_track: true },
      { account_id: "pel", current_balance: 5000, target: 0, monthly_avg_contribution: 45, monthly_avg_gain: 0, estimated_target_date: null, on_track: true },
    ],
    total_current: 27000, total_target: 0, estimated_target_date: null,
  };
  const summaries = [{ account_id: "la", plafond: 22950 }] as EnvelopeSummary[];
  it("solde, versements, taux en vigueur et plafond ; PEL exclu (taux propre au plan)", () => {
    const s = livretStreams([acc(), acc({ id: "pel", envelope_type: "pel" })], projection, summaries, "2026-11-12");
    expect(s).toEqual([{ balance: 22000, monthly: 300, rate: 0.017, ceiling: 22950 }]);
  });
});
