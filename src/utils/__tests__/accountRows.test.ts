import { describe, it, expect } from "vitest";
import type { Account, DashboardData, Entry, EnvelopeSummary, PerfStat, Portfolio } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import {
  buildAccountRows, ceilingOf, currentBalanceOf, exitTaxOf, lastReadingDate, maturityOf, perfViewOf, versedNet,
} from "../accountRows";

const acc = (over: Partial<Account> = {}): Account => ({
  id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "pea", ...over,
});
const e = (date: string, contribution: number, balance: number, account_id = "pea"): Entry => ({
  id: `${account_id}-${date}-${balance}`, account_id, date, contribution, balance,
});

describe("versedNet — une seule définition du versé", () => {
  it("solde initial + versements − retraits", () => {
    expect(versedNet(acc({ initial_balance: 1000 }), [e("2026-01-01", 500, 1500), e("2026-02-01", -200, 1300), e("2026-02-01", 50, 50, "autre")])).toBe(1300);
  });
  it("le total versé déclaré l'emporte", () => {
    expect(versedNet(acc({ initial_balance: 1000, total_deposits: 4200 }), [e("2026-01-01", 500, 1500)])).toBe(4200);
  });
});

describe("solde et relevé", () => {
  it("solde du serveur, sinon solde initial", () => {
    const per = [{ account_id: "pea", current_balance: 900, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }];
    expect(currentBalanceOf(acc(), per)).toBe(900);
    expect(currentBalanceOf(acc({ id: "x", initial_balance: 12 }), per)).toBe(12);
  });
  it("dernier relevé = dernière saisie du compte", () => {
    expect(lastReadingDate("pea", [e("2026-03-01", 0, 1), e("2026-05-01", 0, 1), e("2026-09-01", 0, 1, "autre")])).toBe("2026-05-01");
    expect(lastReadingDate("pea", [])).toBeNull();
  });
  it("buildAccountRows garde le solde et la progression (Accueil)", () => {
    const rows = buildAccountRows([acc({ target: 2000 })], [{ account_id: "pea", current_balance: 500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }]);
    expect(rows[0]).toMatchObject({ currentBalance: 500, progressPct: 25 });
  });
});

describe("ceilingOf — plafonds réglementaires visibles (marc00, calc10)", () => {
  const s = (over: Partial<EnvelopeSummary>): EnvelopeSummary => ({
    account_id: "lep", envelope_type: "lep", label: "LEP", plafond: 10000, basis: "balance", basis_amount: 10300, remaining: 0, pct: 100, near_limit: true, ...over,
  });
  it("au-delà du plafond : % non borné (calc15), plein, reste 0", () => {
    const c = ceilingOf(s({}))!;
    expect(c.pct).toBeCloseTo(103);
    expect(c.full).toBe(true);
    expect(c.remaining).toBe(0);
  });
  it("PEA : base versements", () => {
    const c = ceilingOf(s({ plafond: 150000, basis: "deposits", basis_amount: 17751 }))!;
    expect(c).toMatchObject({ basis: "deposits", full: false, remaining: 132249 });
  });
  it("sans plafond : null", () => {
    expect(ceilingOf(s({ plafond: null, basis: null }))).toBeNull();
    expect(ceilingOf(undefined)).toBeNull();
  });
});

describe("exitTaxOf — même modèle que le serveur", () => {
  it("PEA de plus de 5 ans : prélèvements sociaux sur (valeur − versé)", () => {
    const t = exitTaxOf(acc(), { value: 23602.38, versed: 17674, lineGain: 0, matured: true })!;
    expect(t.socialOnly).toBe(true);
    expect(t.tax).toBeCloseTo(5928.38 * 0.186, 2);
  });
  it("PEA récent : flat tax", () => {
    expect(exitTaxOf(acc(), { value: 2000, versed: 1000, lineGain: 0, matured: false })!.tax).toBeCloseTo(314);
  });
  it("CTO : plus-value latente des lignes ; moins-value = 0 €", () => {
    expect(exitTaxOf(acc({ envelope_type: "cto" }), { value: 0, versed: 0, lineGain: 1000, matured: false })!.tax).toBeCloseTo(314);
    expect(exitTaxOf(acc({ envelope_type: "cto" }), { value: 0, versed: 0, lineGain: -50, matured: false })!.tax).toBe(0);
  });
  it("assurance-vie, PER, livret : non estimé", () => {
    for (const t of ["assurance_vie", "per", "livret_a"] as const) expect(exitTaxOf(acc({ envelope_type: t }), { value: 1, versed: 0, lineGain: 0, matured: false })).toBeNull();
  });
  it("la somme par compte égale net_worth.latent_exit_tax des fixtures", () => {
    for (const d of [camilleJson, samJson] as unknown as DashboardData[]) {
      const matured = new Set(d.maturities.filter((m) => m.matured).map((m) => m.account_id));
      const sum = d.accounts.reduce((t, a) => {
        const x = exitTaxOf(a, {
          value: currentBalanceOf(a, d.projection.per_account),
          versed: versedNet(a, d.entries),
          lineGain: d.portfolios[a.id]?.total_gain ?? 0,
          matured: matured.has(a.id),
        });
        return t + (x?.tax ?? 0);
      }, 0);
      expect(sum).toBeCloseTo(d.net_worth.latent_exit_tax, 1);
    }
  });
});

describe("perfViewOf — quelle mesure de rendement afficher", () => {
  const stat: PerfStat = { gain_eur: 5544, gain_pct: 30, return_cumulative: 39, return_span_days: 677, return_annualized: 19.4 };
  it("le XIRR du serveur d'abord", () => {
    expect(perfViewOf(acc(), stat, null, "2026-10-03")).toEqual({ kind: "stat", stat });
  });
  it("livret : le taux en vigueur, daté", () => {
    expect(perfViewOf(acc({ envelope_type: "livret_a" }), undefined, null, null, "2026-11-12")).toEqual({ kind: "rate", rate: 0.017, from: "2026-08-01" });
    expect(perfViewOf(acc({ envelope_type: "lep" }), undefined, null, null, "2026-11-12")).toEqual({ kind: "rate", rate: 0.025, from: "2026-02-01" });
  });
  it("PEL : taux propre au plan, « taux réglementé »", () => {
    expect(perfViewOf(acc({ envelope_type: "pel" }), undefined, null, null, "2026-11-12")).toMatchObject({ kind: "none", reason: "regulated" });
  });
  it("placement jamais réévalué : « non réévalué depuis le … » (rend06)", () => {
    expect(perfViewOf(acc({ envelope_type: "per" }), undefined, null, "2026-05-31")).toEqual({ kind: "none", reason: "stale", since: "2026-05-31" });
  });
  it("crypto : plus-value vs prix de revient, nommée comme telle", () => {
    const pf = { lines: [{}], total_cost: 1000, total_value: 900, total_gain: -100, total_gain_pct: -10 } as unknown as Portfolio;
    expect(perfViewOf(acc({ envelope_type: "other", asset_class: "crypto" }), undefined, pf, null)).toEqual({ kind: "pru", pct: -10, gain: -100 });
  });
});

describe("maturityOf", () => {
  it("PEE sans date d'adhésion : à renseigner", () => {
    expect(maturityOf(acc({ envelope_type: "pee" }), undefined)).toMatchObject({ missingDate: true, years: 5 });
    expect(maturityOf(acc({ envelope_type: "pee", opening_date: "2022-01-01" }), undefined)).toBeNull();
  });
});
