import { describe, it, expect } from "vitest";
import type { Account, Entry, EnvelopeSummary, MaturityStatus, RecurringPlan } from "../../types";
import { buildInsights, endedSeenKeys, unseenInsights } from "../alerts";

// Tri de « À surveiller » (quiz du 03/12/2026, spec 2026-12-03-a-surveiller-design.md).
const TODAY = "2026-11-15";

const acc = (id: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label: id.toUpperCase(), initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type, ...extra,
});
const entry = (account_id: string, date: string, contribution: number, balance: number): Entry => ({
  id: `${account_id}-${date}-${contribution}`, account_id, date, contribution, balance,
});
const plan = (account_id: string, extra: Partial<RecurringPlan> = {}): RecurringPlan => ({
  id: `plan-${account_id}`, account_id, kind: "deposit", amount: 200, day_of_month: 5, start_date: "2026-01-05", paused: false,
  modified_at: "2026-01-01T00:00:00Z", ...extra,
} as RecurringPlan);

type Data = Parameters<typeof buildInsights>[0];
const base: Data = {
  accounts: [], entries: [], positions: [], envelope_summaries: [], maturities: [], ceiling_status: [], tax_savings: [], households: [],
  projection: { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
};

/** Un foyer « h » avec un PER et du plafond restant (camille seule). */
function withPer(over: Partial<Data> = {}): Data {
  return {
    ...base,
    accounts: [acc("per", "per")],
    tax_savings: [{ household_id: "h", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: 0.3, complete: true }],
    ceiling_status: [{
      household_id: "h", mutualized: false, pool_ceiling: null, pool_remaining: null,
      per_declarant: [{ profile_id: "camille", mode: "estimated", ceiling: 4710, used: 600, remaining: 4110, estimated: false }],
    }] as unknown as Data["ceiling_status"],
    ...over,
  };
}
const ids = (d: Data, today = TODAY) => buildInsights(d, { today, profileId: "camille" }).map((i) => i.id);
const perShown = (d: Data, today = TODAY) => ids(d, today).some((id) => id.startsWith("per-remaining"));

describe("rappel PER (R1)", () => {
  it("the PER reminder waits 3 months after a payment", () => {
    expect(perShown(withPer({ entries: [entry("per", "2026-09-20", 500, 3000)] }))).toBe(false);
    expect(perShown(withPer({ entries: [entry("per", "2026-07-10", 500, 3000)] }))).toBe(true);
    expect(perShown(withPer())).toBe(true);
  });

  it("only an active plan silences the PER reminder", () => {
    expect(perShown(withPer({ plans: [plan("per")] }))).toBe(false);
    expect(perShown(withPer({ plans: [plan("per", { paused: true })] }))).toBe(true);
    expect(perShown(withPer({ plans: [plan("per", { end_date: "2026-10-31" })] }))).toBe(true);
    expect(perShown(withPer({ plans: [plan("per", { start_date: "2026-12-05" })] }))).toBe(true);
    expect(perShown(withPer({ plans: [plan("ldds")] }))).toBe(true);
  });

  it("the PER reminder ignores a household without PER", () => {
    expect(() => ids({ ...withPer(), accounts: [] })).not.toThrow();
    expect(ids({ ...withPer(), accounts: [] }).some((id) => id.startsWith("per"))).toBe(false);
  });

  it("the reminder without a known ceiling follows the same two rules", () => {
    const noCeiling = (over: Partial<Data> = {}) => ({ ...withPer(over), ceiling_status: [] });
    const deadline = (d: Data) => ids(d).includes("per-deadline");
    expect(deadline(noCeiling())).toBe(true);
    expect(deadline(noCeiling({ plans: [plan("per")] }))).toBe(false);
    expect(deadline(noCeiling({ entries: [entry("per", "2026-10-01", 500, 3000)] }))).toBe(false);
  });
});

describe("soldes, livrets, échéances (R5, R7, R8)", () => {
  it("stale balances are no longer an alert", () => {
    const d = { ...base, accounts: [acc("ldds", "ldds")], entries: [entry("ldds", "2026-06-01", 0, 5000)] };
    expect(ids(d).filter((id) => id.startsWith("stale"))).toEqual([]);
  });

  it("a near-full livret shows only when full within 3 months", () => {
    const env: EnvelopeSummary = {
      account_id: "la", envelope_type: "livret_a", label: "Livret A", plafond: 22950, basis: "balance",
      basis_amount: 21150, remaining: 1800, pct: 92.2, near_limit: true,
    } as EnvelopeSummary;
    const at = (monthly: number) => ids({
      ...base, accounts: [acc("la", "livret_a")], envelope_summaries: [env],
      projection: {
        per_account: [{ account_id: "la", current_balance: 21150, target: 0, monthly_avg_contribution: monthly, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
        total_current: 21150, total_target: 0, estimated_target_date: null,
      },
    }).includes("ceiling-near:la");
    expect(at(900)).toBe(true);
    expect(at(225)).toBe(false);
    expect(at(0)).toBe(false);
  });

  it("maturities warn 3 months before", () => {
    const m = (months: number, date: string): MaturityStatus => ({
      account_id: "av", envelope_type: "assurance_vie", maturity_years: 8, matured: false, maturity_date: date,
      months_remaining: months, opening_year: 2019, needs_opening_date: false,
    });
    const soon = (months: number, date: string) => ids({ ...base, accounts: [acc("av", "assurance_vie")], maturities: [m(months, date)] }).includes("maturity-soon:av");
    expect(soon(3, "2027-02-10")).toBe(true);
    expect(soon(4, "2027-03-10")).toBe(false);
    const done = ids({ ...base, accounts: [acc("av", "assurance_vie")], maturities: [{ ...m(0, "2026-10-01"), matured: true, months_remaining: null }] });
    expect(done).toContain("maturity-done:av");
  });
});

describe("toute alerte touchée disparaît jusqu'à ce que la situation change (G1)", () => {
  const keys = (d: Data, today = TODAY, opts: Parameters<typeof buildInsights>[1] = {}) =>
    buildInsights(d, { today, profileId: "camille", ...opts }).map((i) => [i.id, i.seenKey] as const);

  it("every insight has a stable seen key", () => {
    const d: Data = {
      ...withPer(),
      accounts: [acc("per", "per"), acc("pea", "pea")],
      maturities: [{
        account_id: "pea", envelope_type: "pea", maturity_years: 5, matured: false, maturity_date: null,
        months_remaining: null, opening_year: null, needs_opening_date: true,
      }],
      households: [{ id: "h", label: "Foyer", parts: 1, declarants: [{ profile_id: "camille", taxable_income: 0, ceiling_mode: "manual" }] }] as unknown as Data["households"],
    };
    const first = keys(d, "2026-08-01");
    expect(first.length).toBeGreaterThan(2);
    for (const [id, key] of first) expect(key, id).toBeTruthy();
    expect(keys(d, "2026-08-01")).toEqual(first);
  });

  it("the PER reminder comes back each quarter, and each year", () => {
    const at = (today: string) => keys(withPer(), today).find(([id]) => id.startsWith("per-remaining"))![1];
    expect(at("2026-10-02")).toBe(at("2026-12-20"));
    expect(at("2026-09-20")).not.toBe(at("2026-10-02"));
    expect(at("2027-02-01")).not.toBe(at("2026-12-20"));
  });

  it("a project shortfall keeps its key while it lasts", () => {
    const short = (missing: number) =>
      keys(base, TODAY, { projects: { projects: [], people: { camille: { accounts: {}, shortfall: { livrets: missing, byAccount: {} } } } } })
        .find(([id]) => id.startsWith("projects-short"))![1];
    expect(short(2000)).toBe(short(2500));
  });
});

describe("infos à compléter regroupées (R9)", () => {
  const undated = (account_id: string): MaturityStatus => ({
    account_id, envelope_type: "pea", maturity_years: 5, matured: false, maturity_date: null,
    months_remaining: null, opening_year: null, needs_opening_date: true,
  });
  const three: Data = {
    ...base,
    accounts: [acc("per", "per"), acc("av", "assurance_vie"), acc("pea", "pea")],
    maturities: [undated("pea")],
    tax_savings: [{ household_id: "h", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: 0, complete: false }],
    projection: {
      per_account: [{ account_id: "av", current_balance: 1000, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
      total_current: 1000, total_target: 0, estimated_target_date: null,
    },
  };

  it("missing infos are grouped in one alert", () => {
    const out = buildInsights(three, { today: TODAY, profileId: "camille" });
    expect(out.filter((i) => i.id.startsWith("todo"))).toHaveLength(1);
    const todo = out.find((i) => i.id === "todo")!;
    expect(todo).toMatchObject({ tone: "warn", icon: "pencil", title: ["3 infos à compléter"], href: "/?a-completer" });
    expect(todo.items!.map((x) => x.id)).toEqual(["todo-versed:av", "todo-income", "todo-opening:pea"]);
    expect(todo.items![2]).toMatchObject({ title: ["PEA : date d'ouverture à compléter"], href: "/patrimoine/pea?action=modifier&champ=ouverture" });
    expect(todo.seenKeys).toEqual(["todo:camille:versed:av", "todo:camille:income:foyer", "todo:camille:opening:pea"]);
  });

  it("a single missing info keeps its own alert", () => {
    const out = buildInsights({ ...base, accounts: [acc("pea", "pea")], maturities: [undated("pea")] }, { today: TODAY, profileId: "camille" });
    const todo = out.filter((i) => i.id.startsWith("todo"));
    expect(todo).toHaveLength(1);
    expect(todo[0]).toMatchObject({
      id: "todo-opening:pea", title: ["PEA : date d'ouverture à compléter"], href: "/patrimoine/pea?action=modifier&champ=ouverture",
      seenKey: "todo:camille:opening:pea",
    });
    expect(todo[0].items).toBeUndefined();
  });

  it("in a foyer, both people's missing infos are grouped and named", () => {
    const out = buildInsights(
      { ...base, accounts: [acc("camille:pea", "pea", { label: "PEA" }), acc("sam:pea", "pea", { label: "PEA" })], maturities: [undated("camille:pea"), undated("sam:pea")] },
      { today: TODAY, profileId: "camille", profiles: [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }] },
    );
    const todo = out.find((i) => i.id === "todo")!;
    expect(todo.items!.map((x) => x.title)).toEqual([["PEA de Camille : date d'ouverture à compléter"], ["PEA de Sam : date d'ouverture à compléter"]]);
  });
});

describe("alerte de prix atteinte (Marchés)", () => {
  const market = (price: number) => ({
    alerts: [{ ticker: "TTE.PA", direction: "below" as const, price: 55, modified_at: "", profileId: "camille", label: "TotalEnergies" }],
    prices: { "TTE.PA": price },
  });

  it("a hit alert is a warn insight to the stock page, seen until the threshold changes", () => {
    const out = buildInsights(base, { today: TODAY, profileId: "camille", market: market(54.62) });
    const hit = out.find((i) => i.id === "price-alert:camille:TTE.PA")!;
    expect(hit).toMatchObject({ tone: "warn", href: "/marches/TTE.PA", seenKey: "price-alert:camille:TTE.PA#below55" });
    expect(hit.title).toEqual(["TotalEnergies sous ", { money: 55, decimals: 2 }]);
    expect(hit.body[0]).toEqual({ money: 54.62, decimals: 2 });
    expect(buildInsights(base, { today: TODAY, profileId: "camille", market: market(56) }).some((i) => i.id.startsWith("price-alert"))).toBe(false);
  });
});

describe("relecture finale : mêmes clés en vue perso et en foyer", () => {
  const undatedPea = (account_id: string): MaturityStatus => ({
    account_id, envelope_type: "pea", maturity_years: 5, matured: false, maturity_date: null,
    months_remaining: null, opening_year: null, needs_opening_date: true,
  });
  const profiles = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];

  it("missing infos keep one key per info and per person in both views", () => {
    const perso = buildInsights({ ...base, accounts: [acc("pea", "pea")], maturities: [undatedPea("pea")] }, { today: TODAY, profileId: "camille" });
    const single = perso.find((i) => i.id.startsWith("todo"))!;
    expect(single.seenKey).toBe("todo:camille:opening:pea");
    const foyer = buildInsights(
      { ...base, accounts: [acc("camille:pea", "pea"), acc("sam:pea", "pea")], maturities: [undatedPea("camille:pea"), undatedPea("sam:pea")] },
      { today: TODAY, profileId: "camille", profiles },
    );
    const grouped = foyer.find((i) => i.id === "todo")!;
    expect(grouped.seenKeys).toEqual(["todo:camille:opening:pea", "todo:sam:opening:pea"]);
    // Vue perso vue puis foyer : la clé de Camille reste vivante, rien n'est oublié.
    expect(endedSeenKeys(["todo:camille:opening:pea"], foyer, ["camille", "sam"])).toEqual([]);
    // Le groupe se cache quand toutes ses infos sont vues, revient pour une info en plus.
    expect(unseenInsights(foyer, new Set(["todo:camille:opening:pea", "todo:sam:opening:pea"])).some((i) => i.id === "todo")).toBe(false);
    expect(unseenInsights(foyer, new Set(["todo:camille:opening:pea"])).some((i) => i.id === "todo")).toBe(true);
  });

  it("the PER reminder key depends only on the year and the quarter, and is never forgotten for a view", () => {
    const key = (d: Data, today = TODAY) => buildInsights(d, { today, profileId: "camille" }).find((i) => i.id.startsWith("per-remaining"))?.seenKey;
    expect(key(withPer())).toBe("per-remaining:camille:h#2026#Q4");
    expect(key(withPer({ entries: [entry("per", "2026-03-10", 500, 3000)] }))).toBe("per-remaining:camille:h#2026#Q4");
    expect(key(withPer(), "2027-01-15")).toBe("per-remaining:camille:h#2027#Q1");
    // En foyer, le versement de l'autre peut le cacher : sa clé n'est pas oubliée pour autant.
    expect(endedSeenKeys(["per-remaining:camille:h#2026#Q4"], [], ["camille", "sam"])).toEqual([]);
  });

  it("a project shortfall stays dismissed while it lasts, whatever the amount", () => {
    const key = (missing: number) => buildInsights(base, {
      today: TODAY, profileId: "camille", projects: { projects: [], people: { camille: { accounts: {}, shortfall: { livrets: missing, byAccount: {} } } } },
    }).find((i) => i.id.startsWith("projects-short"))!.seenKey;
    expect(key(2000)).toBe(key(2350));
    expect(key(2000)).toBe("projects-short:camille:livrets");
  });

  it("a hit price alert shows cents, the stock's currency and the gap", () => {
    const out = buildInsights(base, {
      today: TODAY, profileId: "camille",
      market: { alerts: [{ ticker: "AAPL", direction: "below", price: 1.25, modified_at: "", profileId: "camille", label: "Apple", currency: "USD" }], prices: { AAPL: 1.2 } },
    });
    const hit = out.find((i) => i.id === "price-alert:camille:AAPL")!;
    expect(hit.title).toEqual(["Apple sous ", { money: 1.25, decimals: 2, currency: "USD" }]);
    expect(hit.body[0]).toEqual({ money: 1.2, decimals: 2, currency: "USD" });
    expect(hit.body.slice(1).join("")).toMatch(/^ · [−-]4,0[\s\u202f]%$/);
  });
});
