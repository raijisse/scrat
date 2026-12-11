import { describe, it, expect } from "vitest";
import { allocate, ceil10, countsPart, inReserve, kindOf, ymAdd, monthsBetween, pinsOf, plannedPart, projectKey, projectsView, ymLabel, type PersonData } from "../projects";
import type { Account, Entry, Project, ProjectPart, ProjectPin } from "../../types";

const la = { id: "la", envelope_type: "livret_a" } as const;
const ldds = { id: "ldds", envelope_type: "ldds" } as const;
const pea = { id: "pea", envelope_type: "pea" } as const;

describe("allocate", () => {
  it("splits Régis's example: reserve, montre, maison, nothing available", () => {
    const s = allocate({
      accounts: [la], balance: { la: 22950 }, reserve: 20000,
      claims: [{ projectKey: "r:montre", accountId: "la", planned: 1000 }, { projectKey: "r:maison", accountId: "la", planned: 1950 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 20000, parts: { "r:montre": 1000, "r:maison": 1950 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 0, byAccount: {} });
  });

  it("counts the reserve on the savings group, not account by account", () => {
    const s = allocate({
      accounts: [la, ldds], balance: { la: 15000, ldds: 10000 }, reserve: 20000,
      claims: [{ projectKey: "r:m", accountId: "la", planned: 3000 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 12000, parts: { "r:m": 3000 }, available: 0 });
    expect(s.accounts.ldds).toEqual({ reserve: 8000, parts: {}, available: 2000 });
  });

  it("serves the nearest project first and reports what is missing", () => {
    const s = allocate({
      accounts: [la], balance: { la: 21200 }, reserve: 20000,
      claims: [{ projectKey: "r:near", accountId: "la", planned: 1000 }, { projectKey: "r:far", accountId: "la", planned: 400 }],
    });
    expect(s.accounts.la.parts).toEqual({ "r:near": 1000, "r:far": 200 });
    expect(s.shortfall.livrets).toBe(200);
  });

  it("keeps the reserve whole before any project when money drops", () => {
    const s = allocate({ accounts: [la], balance: { la: 19000 }, reserve: 20000, claims: [{ projectKey: "r:m", accountId: "la", planned: 1000 }] });
    expect(s.accounts.la).toEqual({ reserve: 19000, parts: { "r:m": 0 }, available: 0 });
    expect(s.shortfall.livrets).toBe(2000);
  });

  it("gives no reserve role to a PEA and reports its own shortfall", () => {
    const s = allocate({ accounts: [pea], balance: { pea: 500 }, reserve: 20000, claims: [{ projectKey: "r:m", accountId: "pea", planned: 800 }] });
    expect(s.accounts.pea).toEqual({ reserve: 0, parts: { "r:m": 500 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 20000, byAccount: { pea: 300 } });
  });

  it("never goes below zero", () => {
    const s = allocate({
      accounts: [la, pea], balance: { la: -50, pea: -10 }, reserve: 0,
      claims: [{ projectKey: "r:m", accountId: "la", planned: 100 }, { projectKey: "r:n", accountId: "pea", planned: 100 }],
    });
    expect(s.accounts.la).toEqual({ reserve: 0, parts: { "r:m": 0 }, available: 0 });
    expect(s.accounts.pea).toEqual({ reserve: 0, parts: { "r:n": 0 }, available: 0 });
    expect(s.shortfall).toEqual({ livrets: 100, byAccount: { pea: 100 } });
  });

  it("skips claims on unknown accounts", () => {
    const s = allocate({ accounts: [la], balance: { la: 1000 }, reserve: 0, claims: [{ projectKey: "r:m", accountId: "gone", planned: 500 }] });
    expect(Object.keys(s.accounts)).toEqual(["la"]);
    expect(s.accounts.la).toEqual({ reserve: 0, parts: {}, available: 1000 });
    expect(s.shortfall).toEqual({ livrets: 0, byAccount: {} });
  });

  it("rounds every amount to the cent", () => {
    const s = allocate({ accounts: [la], balance: { la: 100.005 }, reserve: 0, claims: [{ projectKey: "r:m", accountId: "la", planned: 33.333 }] });
    expect(s.accounts.la).toEqual({ reserve: 0, parts: { "r:m": 33.33 }, available: 66.67 });
  });
});

describe("plannedPart", () => {
  it("plans the monthly only up to the account's last reading", () => {
    const part = { base_amount: 1000, base_month: "2026-12", monthly: 200 };
    expect(plannedPart(part, "2026-12-15")).toBe(1000);
    expect(plannedPart(part, "2027-01-20")).toBe(1200);
    expect(plannedPart(part, "2027-02-03")).toBe(1400);
    expect(plannedPart(part, "2026-10-01")).toBe(1000);
    expect(plannedPart(part, null)).toBe(1000);
  });
});

describe("helpers", () => {
  it("counts livrets and cash 'other' accounts in the reserve, not the PEL", () => {
    expect(inReserve({ envelope_type: "livret_a" })).toBe(true);
    expect(inReserve({ envelope_type: "ldds" })).toBe(true);
    expect(inReserve({ envelope_type: "lep" })).toBe(true);
    expect(inReserve({ envelope_type: "other", asset_class: "cash" })).toBe(true);
    expect(inReserve({ envelope_type: "other", asset_class: "stocks" })).toBe(false);
    expect(inReserve({ envelope_type: "other" })).toBe(false);
    expect(inReserve({ envelope_type: "pel" })).toBe(false);
    expect(inReserve({ envelope_type: "pea" })).toBe(false);
  });

  it("counts whole months between two « AAAA-MM », never below 0", () => {
    expect(monthsBetween("2026-11", "2027-02")).toBe(3);
    expect(monthsBetween("2026-11", "2026-11")).toBe(0);
    expect(monthsBetween("2027-02", "2026-11")).toBe(0);
  });

  it("keys a project by its profile like foyer ids", () => {
    expect(projectKey("sam", "p1")).toBe("sam:p1");
  });
});

const TODAY = "2026-12-03";

const project = (id: string, amount: number | null, month: string | null, extra: Partial<Project> = {}): Project => ({
  id, label: id, amount, month, shared: false, keeps_value: true, status: "active", done_at: null, modified_at: "2026-12-01T00:00:00Z", ...extra,
});

const part = (projectProfile: string, projectId: string, accountId: string, base: number, monthly = 0): ProjectPart => ({
  project_profile_id: projectProfile, project_id: projectId, account_id: accountId, base_amount: base, base_month: "2026-12",
  monthly, modified_at: "2026-12-01T00:00:00Z",
});

/** Une personne : un Livret A par solde donné, une saisie du jour sur chacun. */
function person(
  profileId: string,
  o: { balances: Record<string, number>; projects?: Project[]; parts?: ProjectPart[]; reserve?: number; pin?: ProjectPin | null },
): PersonData {
  const accounts = Object.keys(o.balances).map(
    (id): Account => ({ id, label: id, initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "livret_a" }),
  );
  const entries = accounts.map((a): Entry => ({ id: `e-${a.id}`, account_id: a.id, date: TODAY, contribution: 0, balance: o.balances[a.id] }));
  const perAccount = accounts.map((a) => ({
    account_id: a.id, current_balance: o.balances[a.id], target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0,
    estimated_target_date: null, on_track: true,
  }));
  return { profileId, accounts, entries, perAccount, projects: o.projects ?? [], parts: o.parts ?? [], reserve: o.reserve ?? 0, pin: o.pin ?? null };
}

const line = (v: ReturnType<typeof projectsView>, key: string) => v.projects.find((l) => l.key === key)!;

describe("projectsView", () => {
  it("gives the €/month that meets the date, rounded up to 10 €", () => {
    const v = projectsView([person("sam", { balances: { la: 1000 }, projects: [project("montre", 5000, "2028-12")], parts: [part("sam", "montre", "la", 1000)] })], TODAY);
    expect(line(v, "sam:montre")).toMatchObject({ saved: 1000, needed: 170, arrival: null, late: true, due: false });
  });

  it("dates arrival at the chosen pace and flags lateness", () => {
    const v = projectsView([person("sam", { balances: { la: 1000 }, projects: [project("montre", 5000, "2028-12")], parts: [part("sam", "montre", "la", 1000, 100)] })], TODAY);
    expect(line(v, "sam:montre")).toMatchObject({ saved: 1000, monthly: 100, arrival: "2030-04", late: true });
    const onTime = projectsView([person("sam", { balances: { la: 1000 }, projects: [project("montre", 5000, "2030-06")], parts: [part("sam", "montre", "la", 1000, 100)] })], TODAY);
    expect(line(onTime, "sam:montre")).toMatchObject({ arrival: "2030-04", late: false });
  });

  it('asks "C\'est fait ?" at the date, or when an undated project is funded', () => {
    const v = projectsView([person("sam", {
      balances: { la: 3000 },
      projects: [project("now", 5000, "2026-12"), project("later", 5000, "2027-06"), project("funded", 1000, null), project("open", 1000, null)],
      parts: [part("sam", "funded", "la", 1000)],
    })], TODAY);
    expect(["now", "later", "funded", "open"].map((id) => line(v, `sam:${id}`).due)).toEqual([true, false, true, false]);
  });

  it("never asks « C'est fait ? » of a net-worth project, whatever its date", () => {
    const v = projectsView([person("sam", {
      balances: { la: 3000 },
      projects: [project("nw", 5000, "2026-01", { kind: "net_worth" }), project("house", 5000, "2026-01", { kind: "property" })],
      parts: [],
    })], TODAY);
    expect(line(v, "sam:nw").due).toBe(false);
    expect(line(v, "sam:house").due).toBe(true);
  });

  it("sums a shared project over both people and keeps each contribution", () => {
    const v = projectsView([
      person("camille", { balances: { la: 5000 }, projects: [project("cuisine", 10000, "2028-06", { shared: true })], parts: [part("camille", "cuisine", "la", 1000)] }),
      person("sam", { balances: { la: 5000 }, parts: [part("camille", "cuisine", "la", 400)] }),
    ], TODAY);
    expect(v.projects).toHaveLength(1);
    expect(line(v, "camille:cuisine")).toMatchObject({ profileId: "camille", saved: 1400, byPerson: { camille: 1000, sam: 400 } });
    expect(v.people.sam.accounts.la.parts).toEqual({ "camille:cuisine": 400 });
  });

  it("caps planned parts at the project amount", () => {
    const v = projectsView([
      person("sam", { balances: { la: 5000 }, parts: [part("camille", "p", "la", 600)] }),
      person("camille", { balances: { la: 5000 }, projects: [project("p", 1000, "2028-06", { shared: true })], parts: [part("camille", "p", "la", 800)] }),
    ], TODAY);
    expect(line(v, "camille:p")).toMatchObject({ saved: 1000, byPerson: { camille: 800, sam: 200 }, needed: null, arrival: "2026-12", due: false });
    expect(v.people.sam.accounts.la).toEqual({ reserve: 0, parts: { "camille:p": 200 }, available: 4800 });
  });

  it("ignores parts whose project is unknown or done", () => {
    const v = projectsView([person("sam", {
      balances: { la: 2000 },
      projects: [project("old", 1000, null, { status: "done", done_at: "2026-11-30" })],
      parts: [part("camille", "cuisine", "la", 500), part("sam", "old", "la", 1000)],
    })], TODAY);
    expect(v.projects).toEqual([]);
    expect(v.people.sam.accounts.la).toEqual({ reserve: 0, parts: {}, available: 2000 });
  });

  it("orders an undated project after dated ones on the same money", () => {
    const v = projectsView([person("sam", {
      balances: { la: 1500 },
      projects: [project("someday", 1000, null), project("soon", 1000, "2027-03")],
      parts: [part("sam", "someday", "la", 1000), part("sam", "soon", "la", 1000)],
    })], TODAY);
    expect(v.projects.map((l) => l.key)).toEqual(["sam:soon", "sam:someday"]);
    expect([line(v, "sam:soon").saved, line(v, "sam:someday").saved]).toEqual([1000, 500]);
  });

  it("a month without an entry is neither late nor short, and the next entry catches up (spec §6)", () => {
    // Livret 21 000 € saisi le 15/12/2026, réserve 20 000 €, montre 5 000 € : 1 000 € + 200 €/mois, pile pour août 2028.
    const withReading = (date: string, balance: number) => {
      const p = person("sam", {
        balances: { la: balance }, reserve: 20000,
        projects: [project("montre", 5000, "2028-08")],
        parts: [{ ...part("sam", "montre", "la", 1000, 200), base_month: "2026-12" }],
      });
      return { ...p, entries: [{ id: "e", account_id: "la", date, contribution: 0, balance }] };
    };
    const dec = line(projectsView([withReading("2026-12-15", 21000)], "2026-12-20"), "sam:montre");
    expect(dec).toMatchObject({ saved: 1000, arrival: "2028-08", late: false, needed: 200 });
    const jan = line(projectsView([withReading("2026-12-15", 21000)], "2027-01-20"), "sam:montre");
    expect(jan).toMatchObject({ saved: 1000, arrival: "2028-08", late: false, needed: 200 });
    expect(projectsView([withReading("2026-12-15", 21000)], "2027-01-20").people.sam.shortfall.livrets).toBe(0);
    const feb = line(projectsView([withReading("2027-02-03", 21400)], "2027-02-10"), "sam:montre");
    expect(feb).toMatchObject({ saved: 1400, arrival: "2028-08", late: false });
  });

  it("ignores a partner's part on a project that is no longer shared", () => {
    const v = projectsView([
      person("camille", { balances: { la: 5000 }, projects: [project("cuisine", 10000, "2028-06")], parts: [part("camille", "cuisine", "la", 1000)] }),
      person("sam", { balances: { la: 1000 }, parts: [part("camille", "cuisine", "la", 400)] }),
    ], TODAY);
    expect(line(v, "camille:cuisine")).toMatchObject({ saved: 1000, byPerson: { camille: 1000 } });
    expect(v.people.sam.accounts.la).toEqual({ reserve: 0, parts: {}, available: 1000 });
  });

  it("labels months with the year and rounds €/month up to 10", () => {
    expect(ymLabel("2028-12")).toBe("déc. 2028");
    expect(ymLabel("2027-06")).toBe("juin 2027");
    expect([ceil10(160), ceil10(160.01), ceil10(166.67)]).toEqual([160, 170, 170]);
  });
});

describe("épinglage (spec §5.3)", () => {
  it("puts the pinned project first and leaves its figures to the engine, allocation unchanged", () => {
    const people = [person("sam", {
      balances: { la: 1500 },
      projects: [project("montre", 5000, "2027-06"), project("maison", 300000, "2029-06")],
      parts: [part("sam", "montre", "la", 1000), part("sam", "maison", "la", 1000)],
    })];
    const plain = projectsView(people, TODAY);
    expect(plain.projects.map((l) => l.key)).toEqual(["sam:montre", "sam:maison"]);
    expect(line(plain, "sam:maison")).toMatchObject({ pinned: false, saved: 500, needed: 9990, late: true });

    const v = projectsView(people, TODAY, new Set(["sam:maison"]));
    expect(v.projects.map((l) => l.key)).toEqual(["sam:maison", "sam:montre"]);
    expect(v.projects[0]).toMatchObject({ pinned: true, saved: 500, needed: null, arrival: null, late: false, due: false });
    expect(line(v, "sam:montre")).toMatchObject({ pinned: false, saved: 1000, needed: 670, late: true });
    expect(v.people).toEqual(plain.people);
  });

  it("an unpinned property or net-worth project goes to the engine too: no needed, no arrival, never late", () => {
    const v = projectsView([person("sam", {
      balances: { la: 3000 },
      projects: [
        project("maison", null, "2027-06", { kind: "property" }),
        project("million", 1_000_000, "2040-01", { kind: "net_worth" }),
        project("velo", 2000, "2027-06"),
      ],
      parts: [part("sam", "maison", "la", 1000)],
    })], TODAY);
    expect(line(v, "sam:maison")).toMatchObject({ pinned: false, saved: 1000, needed: null, arrival: null, late: false, due: false });
    expect(line(v, "sam:million")).toMatchObject({ needed: null, arrival: null, late: false, due: false });
    expect(line(v, "sam:velo")).toMatchObject({ needed: 340, late: true });
  });

  it("keeps an undated pinned project first, then the others by date", () => {
    const v = projectsView([person("sam", {
      balances: { la: 0 },
      projects: [project("b", 1000, "2028-01"), project("someday", 1000, null), project("a", 1000, "2027-01")],
    })], TODAY, new Set(["sam:someday"]));
    expect(v.projects.map((l) => [l.key, l.pinned])).toEqual([["sam:someday", true], ["sam:a", false], ["sam:b", false]]);
  });
});

describe("countsPart", () => {
  const sam = { profileId: "sam", accounts: [{ id: "la" }] as Account[] };
  const own = { project_profile_id: "sam", account_id: "la" };
  it("counts a part on one's own active project, or on another's shared one, from a known account", () => {
    expect(countsPart(sam, own, { status: "active", shared: false })).toBe(true);
    expect(countsPart(sam, { project_profile_id: "camille", account_id: "la" }, { status: "active", shared: true })).toBe(true);
  });
  it("skips an unknown or done project, an unknown account, and another's project that isn't shared", () => {
    expect(countsPart(sam, own, undefined)).toBe(false);
    expect(countsPart(sam, own, { status: "done", shared: false })).toBe(false);
    expect(countsPart(sam, { project_profile_id: "sam", account_id: "gone" }, { status: "active", shared: false })).toBe(false);
    expect(countsPart(sam, { project_profile_id: "camille", account_id: "la" }, { status: "active", shared: false })).toBe(false);
  });
});

describe("pinsOf (Review Focus 5)", () => {
  const own = (id: string): ProjectPin => ({ project_profile_id: null, project_id: id });
  const other = (profile: string, id: string): ProjectPin => ({ project_profile_id: profile, project_id: id });

  it("keeps a pin on one's own active project, or on another's shared one", () => {
    const pins = pinsOf([
      person("camille", { balances: {}, projects: [project("maison", null, "2029-06", { kind: "property", shared: true })], pin: own("maison") }),
      person("sam", { balances: {}, pin: other("camille", "maison") }),
      person("lea", { balances: {}, projects: [project("velo", 800, null)], pin: other("lea", "velo") }),
    ]);
    expect(pins).toEqual({ camille: "camille:maison", sam: "camille:maison", lea: "lea:velo" });
  });

  it("ignores a pin on a missing project, a done one, or another's project that isn't shared", () => {
    const pins = pinsOf([
      person("camille", {
        balances: {},
        projects: [project("secret", 1000, null), project("vieux", 1000, null, { status: "done", done_at: "2026-11-30" })],
        pin: own("vieux"),
      }),
      person("sam", { balances: {}, pin: other("camille", "secret") }),
      person("lea", { balances: {}, pin: own("supprime") }),
      person("tom", { balances: {}, pin: other("absent", "maison") }),
      person("zoe", { balances: {} }),
    ]);
    expect(pins).toEqual({});
  });
});

describe("kindOf et ymAdd", () => {
  it("un projet sans type est « other »", () => {
    expect(kindOf({})).toBe("other");
    expect(kindOf({ kind: "property" })).toBe("property");
  });
  it("ymAdd avance de n mois en passant l'année", () => {
    expect(ymAdd("2026-12", 30)).toBe("2029-06");
    expect(ymAdd("2026-12", 1)).toBe("2027-01");
  });
});
