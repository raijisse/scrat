import { describe, it, expect } from "vitest";
import { mergeProfiles, normalizeLabel } from "../mergeProfiles";
import type { Account, DashboardData, PerfStat, PropertySummary } from "../../types";

const account = (id: string, label = id): Account => ({
  id,
  label,
  initial_balance: 0,
  target: 0,
  color: "#000",
  target_history: {},
  envelope_type: "pea",
});

const emptyPerf = { m1: null, m3: null, y1: null, ytd: null, all: null };

/** DashboardData minimal valide ; `balance` = solde du compte "pea". */
function fixture(overrides: Partial<DashboardData> = {}, balance = 1000): DashboardData {
  return {
    accounts: [account("pea")],
    entries: [],
    projection: {
      per_account: [
        {
          account_id: "pea",
          current_balance: balance,
          target: 0,
          monthly_avg_contribution: 0,
          monthly_avg_gain: 0,
          estimated_target_date: "2030-01-01",
          on_track: true,
        },
      ],
      total_current: balance,
      total_target: 100,
      estimated_target_date: "2030-01-01",
    },
    snapshots: [],
    properties: [],
    net_worth: { total_savings: balance, total_equity: 0, total: balance, latent_exit_tax: 0, properties: [] },
    ultimate_target: null,
    currency: "EUR",
    badges: {},
    positions: [],
    portfolios: {},
    property_updates: [],
    portfolio_snapshots: {},
    envelope_summaries: [],
    tax_savings: [],
    households: [],
    ceiling_status: [],
    maturities: [],
    history: [],
    account_history: {},
    account_returns: {},
    period_perf: { ...emptyPerf },
    dividends_received: [],
    ...overrides,
  };
}

const merge = (...parts: [string, DashboardData][]) => {
  const r = mergeProfiles(parts.map(([profileId, data]) => ({ profileId, data })));
  if (!r.ok) throw new Error("merge refusé");
  return r.data;
};

describe("normalizeLabel", () => {
  it("trim, minuscules, sans accents", () => {
    expect(normalizeLabel("  Épargne Été ")).toBe("epargne ete");
  });
});

describe("mergeProfiles", () => {
  it('préfixe les ids — deux comptes "pea" restent distincts', () => {
    const regis = fixture({
      snapshots: [{ month: "2026-01", account_id: "pea", balance: 1, total_contributions: 1, capital_gain: 0, progress_pct: 0 }],
      account_history: { pea: [{ date: "2026-01-01", total: 1 }] },
    }, 1000);
    const eva = fixture({
      snapshots: [{ month: "2026-01", account_id: "pea", balance: 2, total_contributions: 2, capital_gain: 0, progress_pct: 0 }],
      account_history: { pea: [{ date: "2026-01-01", total: 2 }] },
    }, 2000);
    const d = merge(["regis", regis], ["eva", eva]);
    expect(d.accounts.map((a) => a.id)).toEqual(["regis:pea", "eva:pea"]);
    expect(d.projection.per_account.map((p) => p.account_id)).toEqual(["regis:pea", "eva:pea"]);
    expect(d.projection.total_current).toBe(3000);
    expect(d.projection.total_target).toBe(200);
    expect(d.projection.estimated_target_date).toBeNull();
    expect(Object.keys(d.account_history)).toEqual(["regis:pea", "eva:pea"]);
    expect(d.snapshots.map((s) => s.account_id)).toEqual(["regis:pea", "eva:pea"]);
  });

  it("history en step-hold, à partir du jour où tous les profils sont suivis", () => {
    const a = fixture({ history: [{ date: "2026-01-01", total: 100 }, { date: "2026-01-03", total: 120 }] });
    const b = fixture({ history: [{ date: "2026-01-02", total: 50 }] });
    // Le 01/01, b n'est pas encore suivi : compter 0 dessinerait une marche
    // fantôme à son arrivée (calc02). La série fusionnée démarre le 02/01.
    expect(merge(["regis", a], ["eva", b]).history).toEqual([
      { date: "2026-01-02", total: 150 },
      { date: "2026-01-03", total: 170 },
    ]);
  });

  it("history : un profil sans aucun point ne retarde pas le départ", () => {
    const a = fixture({ history: [{ date: "2026-01-01", total: 100 }] });
    const b = fixture({ history: [] });
    expect(merge(["regis", a], ["eva", b]).history).toEqual([{ date: "2026-01-01", total: 100 }]);
  });

  it("net_worth sommé", () => {
    const nw = (n: number) => ({ total_savings: n, total_equity: 10 * n, total: 11 * n, latent_exit_tax: n / 10, properties: [] });
    const d = merge(["regis", fixture({ net_worth: nw(100) })], ["eva", fixture({ net_worth: nw(200) })]);
    expect(d.net_worth).toMatchObject({ total_savings: 300, total_equity: 3000, total: 3300, latent_exit_tax: 30 });
  });

  describe("immobilier", () => {
    const prop = (id: string, label: string, over: Partial<PropertySummary> = {}): PropertySummary => ({
      property_id: id, label, purchase_price: 300_000, estimated_value: 400_000, crd: 200_000, share: 0.5, equity: 100_000, ...over,
    });
    it("fusionne un bien de même libellé normalisé", () => {
      const regis = fixture({
        net_worth: { ...fixture().net_worth, properties: [prop("p1", "Appart Toulouse", { estimated_value: 410_000, crd: 190_000 })] },
        property_updates: [{ id: "u1", property_id: "p1", date: "2026-01-01", estimated_value: 410_000, crd: 190_000 }],
      });
      const eva = fixture({
        net_worth: { ...fixture().net_worth, properties: [prop("p1", " appart toulouse ", { estimated_value: 420_000, crd: 180_000 })] },
        property_updates: [{ id: "u2", property_id: "p1", date: "2026-03-01", estimated_value: 420_000, crd: 180_000 }],
      });
      const props = merge(["regis", regis], ["eva", eva]).net_worth.properties;
      expect(props).toHaveLength(1);
      expect(props[0]).toMatchObject({ share: 1, equity: 200_000, estimated_value: 420_000, crd: 180_000, property_id: "eva:p1" });
    });
    it("bien présent chez un seul profil reste seul avec sa quote-part", () => {
      const regis = fixture({ net_worth: { ...fixture().net_worth, properties: [prop("p1", "Appart Toulouse")] } });
      const eva = fixture({ net_worth: { ...fixture().net_worth, properties: [prop("p9", "Garage")] } });
      const props = merge(["regis", regis], ["eva", eva]).net_worth.properties;
      expect(props.map((p) => [p.property_id, p.share])).toEqual([["regis:p1", 0.5], ["eva:p9", 0.5]]);
    });
  });

  it("allocation : montants sommés par classe, pct recalculé", () => {
    const regis = fixture({
      allocation: {
        slices: [{ asset_class: "stocks", amount: 60, pct: 60 }, { asset_class: "cash", amount: 40, pct: 40 }],
        unclassified: [{ id: "pea", kind: "account", label: "PEA", amount: 0 }],
        total: 100,
      },
    });
    const eva = fixture({
      allocation: { slices: [{ asset_class: "stocks", amount: 40, pct: 40 }, { asset_class: "cash", amount: 60, pct: 60 }], unclassified: [], total: 100 },
    });
    const a = merge(["regis", regis], ["eva", eva]).allocation!;
    expect(a.total).toBe(200);
    expect(a.slices).toEqual([
      { asset_class: "stocks", amount: 100, pct: 50 },
      { asset_class: "cash", amount: 100, pct: 50 },
    ]);
    expect(a.unclassified.map((u) => u.id)).toEqual(["regis:pea"]);
  });

  it("allocation absente chez tous → absente", () => {
    expect(merge(["regis", fixture()], ["eva", fixture()]).allocation).toBeUndefined();
  });

  describe("period_perf", () => {
    const stat = (gain_eur: number, gain_pct: number | null): PerfStat => ({
      gain_eur, gain_pct, return_annualized: 0.1, return_cumulative: 0.1, return_span_days: 365,
    });
    it("XIRR du foyer recalculé sur l'union des comptes (même nature que chaque profil)", () => {
      // regis : 1 000 € le 01/01/2025, 1 100 € un an plus tard (+10 %).
      // eva : 1 000 € puis 1 300 € (+30 %). Foyer : 2 000 puis 2 400, soit +20 %.
      const year = (from: number, to: number) => [
        { date: "2025-01-01", total: from },
        { date: "2026-01-01", total: to },
      ];
      const regis = fixture({ account_history: { pea: year(1000, 1100) }, period_perf: { ...emptyPerf, all: stat(100, 10) } });
      const eva = fixture({ account_history: { pea: year(1000, 1300) }, period_perf: { ...emptyPerf, all: stat(300, 30) } });
      const all = merge(["regis", regis], ["eva", eva]).period_perf.all!;
      expect(all.gain_eur).toBeCloseTo(400, 6);
      expect(all.return_cumulative!).toBeCloseTo(20, 3);
      expect(all.return_annualized!).toBeCloseTo(20, 3);
      expect(all.return_span_days).toBe(365);
    });
    it("XIRR impossible (compte d'investissement sans série) : gain sommé, % masqué", () => {
      const regis = fixture({ period_perf: { ...emptyPerf, y1: stat(100, 10) } });
      const eva = fixture({ period_perf: { ...emptyPerf, y1: stat(50, 5) } });
      const y1 = merge(["regis", regis], ["eva", eva]).period_perf.y1!;
      expect(y1.gain_eur).toBe(150);
      expect(y1.gain_pct).toBeNull();
      expect(y1.return_annualized).toBeNull();
      expect(y1.return_cumulative).toBeNull();
      expect(y1.return_span_days).toBeNull();
    });
    it("période null chez tous : null", () => {
      expect(merge(["regis", fixture()], ["eva", fixture()]).period_perf.m1).toBeNull();
    });
  });

  it("refuse des devises différentes", () => {
    const r = mergeProfiles([
      { profileId: "regis", data: fixture() },
      { profileId: "eva", data: fixture({ currency: "USD" }) },
    ]);
    expect(r).toEqual({ ok: false, reason: "currency", profileId: "eva", currency: "USD" });
  });

  it("concatène dividends_received, entries, positions (ids / account_id préfixés)", () => {
    const pos = (id: string) => ({ id, account_id: "pea", ticker: "AAPL", label: "Apple", shares: 1, avg_cost: 1, shares_history: [] });
    const entry = (id: string) => ({ id, account_id: "pea", date: "2026-01-01", contribution: 1, balance: 1 });
    const div = { account_id: "pea", ticker: "AAPL", date: "2026-01-01", amount: 1 };
    const d = merge(
      ["regis", fixture({ positions: [pos("x")], entries: [entry("e1")], dividends_received: [div] })],
      ["eva", fixture({ positions: [pos("x")], entries: [entry("e1")], dividends_received: [div] })],
    );
    expect(d.positions.map((p) => [p.id, p.account_id])).toEqual([["regis:x", "regis:pea"], ["eva:x", "eva:pea"]]);
    expect(d.entries.map((e) => [e.id, e.account_id])).toEqual([["regis:e1", "regis:pea"], ["eva:e1", "eva:pea"]]);
    expect(d.dividends_received.map((x) => x.account_id)).toEqual(["regis:pea", "eva:pea"]);
  });

  it("parts mises de côté : compte préfixé, projet visé tel quel", () => {
    const part = { project_profile_id: "camille", project_id: "p1", account_id: "livret-a", base_amount: 1000, base_month: "2026-11", monthly: 200, modified_at: "2026-11-30T00:00:00Z" };
    const d = merge(["camille", fixture()], ["sam", fixture({ project_parts: [part] })]);
    expect(d.project_parts).toEqual([{ ...part, account_id: "sam:livret-a" }]);
  });

  it("préfixe aussi portfolios, portfolio_snapshots, envelope_summaries, maturities, account_returns", () => {
    const d = merge(["regis", fixture({
      portfolios: { pea: { lines: [], total_cost: 0, total_value: 1, total_gain: 0, total_gain_pct: 0 } },
      portfolio_snapshots: { "2026-01_pea": 5 },
      envelope_summaries: [{ account_id: "pea", envelope_type: "pea", label: "PEA", plafond: null, basis: null, basis_amount: 0, remaining: 0, pct: 0, near_limit: false }],
      maturities: [{ account_id: "pea", envelope_type: "pea", maturity_years: 5, matured: false, maturity_date: null, months_remaining: null, opening_year: null, needs_opening_date: false }],
      account_returns: { pea: { gain_eur: 1, gain_pct: 1 } },
    })]);
    expect(Object.keys(d.portfolios)).toEqual(["regis:pea"]);
    expect(Object.keys(d.portfolio_snapshots)).toEqual(["2026-01_regis:pea"]);
    expect(d.envelope_summaries[0].account_id).toBe("regis:pea");
    expect(d.maturities[0].account_id).toBe("regis:pea");
    expect(Object.keys(d.account_returns)).toEqual(["regis:pea"]);
  });

  it("un seul profil → données inchangées à l'exception des préfixes", () => {
    const src = fixture({ history: [{ date: "2026-01-01", total: 7 }], currency: "EUR" });
    const d = merge(["regis", src]);
    expect(d.history).toEqual(src.history);
    expect(d.net_worth.total).toBe(src.net_worth.total);
    expect(d.accounts.map((a) => a.id)).toEqual(["regis:pea"]);
  });

  it("champs non fusionnés pris de parts[0]", () => {
    const d = merge(
      ["regis", fixture({ ultimate_target: { amount: 5, target_date: null }, badges: { a: { unlocked_at: "x" } }, projection_interest_rate: 0.03 })],
      ["eva", fixture({ ultimate_target: { amount: 9, target_date: null } })],
    );
    expect(d.ultimate_target).toEqual({ amount: 5, target_date: null });
    expect(d.badges).toEqual({ a: { unlocked_at: "x" } });
    expect(d.projection_interest_rate).toBe(0.03);
  });

  it("journal des opérations : ids préfixés comme les saisies et lignes qu'il vise ; le bien d'un relevé, par son profil", () => {
    const stamp = "2026-11-01T00:00:00Z";
    const regis = fixture({
      entries: [{ id: "e1", account_id: "pea", date: "2026-11-01", contribution: 0, balance: 1, operation_id: "op1" }],
      operations: [
        {
          id: "op1", kind: "buy", date: "2026-11-01", account_id: "pea",
          request: { kind: "buy", account_id: "pea", date: "2026-11-01", position_id: "p1", shares: 1, price: 1 },
          effects: [{ type: "shares", position_id: "p1", date: "2026-11-01", delta: 1, row_created: true }, { type: "entry", entry_id: "e1" }],
          created_at: stamp, modified_at: stamp,
        },
        {
          id: "v1", kind: "property_valuation", date: "2026-11-01", account_id: null,
          request: { kind: "property_valuation", date: "2026-11-01", estimated_value: 1, targets: [{ profile_id: "regis", property_id: "apt" }, { profile_id: "eva", property_id: "apt2" }] },
          effects: [{ type: "property_update", profile_id: "eva", update_id: "u2" }],
          created_at: stamp, modified_at: stamp,
        },
      ],
    });
    const d = merge(["regis", regis], ["eva", fixture()]);
    expect(d.entries.find((x) => x.id === "regis:e1")?.operation_id).toBe("regis:op1");
    const [buy, val] = d.operations!;
    expect(buy).toMatchObject({
      id: "regis:op1", account_id: "regis:pea",
      request: { account_id: "regis:pea", position_id: "regis:p1" },
      effects: [{ position_id: "regis:p1" }, { entry_id: "regis:e1" }],
    });
    expect(val.request).toMatchObject({ targets: [{ property_id: "regis:apt" }, { property_id: "eva:apt2" }] });
    expect(val.effects).toEqual([{ type: "property_update", profile_id: "eva", update_id: "eva:u2" }]);
  });

  it("versements programmés et échéances : ids préfixés, échéances du foyer par date", () => {
    const fees = { fixed: 0, pct: 0, min: 0 };
    const plan = (id: string, kind: "buy" | "deposit") => ({
      id, account_id: "pea", kind, amount: 100, day_of_month: 5, start_date: "2026-10-01", paused: false,
      ...(kind === "buy" ? { position_id: "cw8" } : {}), fees, label: "", modified_at: "2026-10-01T00:00:00Z",
    });
    const due = (plan_id: string, date: string, position_id?: string) => ({
      plan_id, account_id: "pea", kind: "buy" as const, date, amount: 100,
      proposal: { ...(position_id ? { position_id } : {}), price: 10, price_date: date, shares: 9, fees: 1, cost: 91, remainder: 9 },
    });
    const d = merge(
      ["regis", fixture({ plans: [plan("p1", "buy")], due_occurrences: [due("p1", "2026-11-05", "cw8")] })],
      ["eva", fixture({ plans: [plan("p1", "deposit")], due_occurrences: [due("p1", "2026-10-05")] })],
    );
    expect(d.plans!.map((p) => [p.id, p.account_id, p.position_id])).toEqual([
      ["regis:p1", "regis:pea", "regis:cw8"],
      ["eva:p1", "eva:pea", undefined],
    ]);
    expect(d.due_occurrences!.map((o) => [o.plan_id, o.account_id, o.date, o.proposal.position_id])).toEqual([
      ["eva:p1", "eva:pea", "2026-10-05", undefined],
      ["regis:p1", "regis:pea", "2026-11-05", "regis:cw8"],
    ]);
  });
  it("projets : ceux de chacun, ids préfixés ; la réserve du foyer est la somme", () => {
    const project = (id: string, label: string, shared: boolean) => ({
      id, label, amount: 1000, month: "2028-03", shared, keeps_value: false, status: "active" as const, done_at: null,
      modified_at: "2026-11-01T00:00:00Z",
    });
    const d = merge(
      ["regis", fixture({ projects: [project("p1", "Apport", true)], project_reserve: 5000 })],
      ["eva", fixture({ projects: [project("p1", "Voiture", false)], project_reserve: 2000 })],
      ["zoe", fixture({})],
    );
    expect(d.projects!.map((p) => [p.id, p.label, p.shared])).toEqual([
      ["regis:p1", "Apport", true],
      ["eva:p1", "Voiture", false],
    ]);
    expect(d.project_reserve).toBe(7000);
  });

  it("abonnements : ceux de chacun, ids préfixés par le profil qui les porte", () => {
    const sub = (id: string, label: string, shared: boolean) => ({
      id, label, amount: 10, every_months: 1, debit_date: "2026-11-05", shared, modified_at: "2026-11-01T00:00:00Z",
    });
    const d = merge(
      ["regis", fixture({ subscriptions: [sub("s1", "Box", true), sub("s2", "Spotify", false)] })],
      ["eva", fixture({ subscriptions: [sub("s1", "Deezer", false)] })],
      ["zoe", fixture({})],
    );
    expect(d.subscriptions!.map((s) => [s.id, s.label, s.shared])).toEqual([
      ["regis:s1", "Box", true],
      ["regis:s2", "Spotify", false],
      ["eva:s1", "Deezer", false],
    ]);
  });
});
