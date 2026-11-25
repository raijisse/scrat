import { describe, it, expect } from "vitest";
import type { Account, Entry } from "../../types";
import { accountRate, euroFundRate, incomeByMonth, livretStreams, yearInterest } from "../livrets";
import { cashLabel, hasEuroFund } from "../cash";
import { asIsin, validIsin } from "../isin";

const acc = (over: Partial<Account>): Account => ({
  id: "av", label: "AV", initial_balance: 10_000, target: 0, color: "", target_history: {}, envelope_type: "assurance_vie",
  opening_date: "2020-01-01", ...over,
});

describe("cashLabel — « Fonds euros » sur une assurance-vie ou un PER", () => {
  it.each([
    ["assurance_vie", "Fonds euros"],
    ["per", "Fonds euros"],
    ["pea", "Liquidités"],
    ["cto", "Liquidités"],
    ["pee", "Liquidités"],
  ] as const)("%s → %s", (t, label) => {
    expect(cashLabel(t)).toBe(label);
    expect(hasEuroFund(t)).toBe(label === "Fonds euros");
  });
  it("dans une phrase, en minuscules", () => {
    expect(cashLabel("per", { lower: true })).toBe("fonds euros");
  });
});

describe("taux du fonds euros", () => {
  it("vaut sur une AV ou un PER seulement, et seulement s'il est saisi", () => {
    expect(euroFundRate(acc({ euro_fund_rate: 0.025 }))).toBe(0.025);
    expect(euroFundRate(acc({ euro_fund_rate: null }))).toBeNull();
    expect(euroFundRate(acc({ envelope_type: "pea", euro_fund_rate: 0.025 }))).toBeNull();
    expect(accountRate(acc({ envelope_type: "livret_a" }), "2026-03-01")).toBeGreaterThan(0);
  });

  it("intérêts estimés de l'année, crédités le 31/12, comme un livret", () => {
    // 10 000 € toute l'année à 2,5 % : 250 €.
    expect(yearInterest(acc({ euro_fund_rate: 0.025 }), [], 2026)).toBeCloseTo(250, 6);
    expect(yearInterest(acc({}), [], 2026)).toBeNull();
  });

  it("courent sur la part en euros : les saisies d'espèces du contrat", () => {
    // Le fonds euros tombe à 4 000 € le 30 juin (arbitrage vers les UC) : règle
    // des quinzaines, la sortie cesse de rapporter dès le 16 juin.
    const entries: Entry[] = [{ id: "e", account_id: "av", date: "2026-06-30", contribution: 0, balance: 4_000 }];
    const v = yearInterest(acc({ euro_fund_rate: 0.025 }), entries, 2026)!;
    expect(v).toBeCloseTo((10_000 * 0.025 * 11) / 24 + (4_000 * 0.025 * 13) / 24, 6);
  });

  it("revenus du mois : le fonds euros s'ajoute aux intérêts", () => {
    const rows = incomeByMonth({ accounts: [acc({ euro_fund_rate: 0.024 })], entries: [], dividends: [] }, ["2026-01"]);
    expect(rows[0].interest).toBeCloseTo(20, 6);
  });

  it("projection : la part en fonds euros capitalise à son taux, sans versement", () => {
    const projection = {
      per_account: [{ account_id: "av", current_balance: 25_000, target: 0, monthly_avg_contribution: 300, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }],
      total_current: 25_000, total_target: 0, estimated_target_date: null,
    };
    const streams = livretStreams([acc({ euro_fund_rate: 0.025 })], projection, [], "2026-11-25", () => 10_000);
    expect(streams).toEqual([{ balance: 10_000, monthly: 0, rate: 0.025, ceiling: null }]);
    expect(livretStreams([acc({})], projection, [], "2026-11-25", () => 10_000)).toEqual([]);
  });
});

describe("ISIN", () => {
  it("clé de contrôle, comme isin.rs", () => {
    for (const ok of ["LU1681043599", "FR0000120073", "IE000BI8OT95", "FR0010148981", "FR0010135103"]) expect(validIsin(ok)).toBe(true);
    for (const bad of ["LU1681043598", "FR000012007", "fr0000120073", "CW8", "1E00BK5BQT80"]) expect(validIsin(bad)).toBe(false);
  });
  it("une saisie tolérante : minuscules et espaces", () => {
    expect(asIsin(" fr0010 148981 ")).toBe("FR0010148981");
    expect(asIsin("Carmignac")).toBeNull();
  });
});
