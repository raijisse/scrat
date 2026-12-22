import { describe, it, expect, vi, afterEach } from "vitest";
import { createDemoInvoke, type DemoSeed } from "../demoInvoke";
import { DEMO_APARTMENT, DEMO_LOANS, DEMO_PLANS, DEMO_PROFILES, DEMO_PROPERTIES, DEMO_SUBSCRIPTIONS, demoMarket, demoProjects } from "../seed";
import { WEB_COMMANDS } from "../../command-map";
import type {
  ConfirmedOccurrence, DashboardData, Entry, LoanAdjustment, OperationRecord, PlanFields, Position, Profile, PropertyOwners,
  Project, ProjectPart, PropertySeen, RecurringPlan, Subscription,
} from "../../types";
import { loanView } from "../../utils/loans";
import { round2 } from "../../utils/operations";
import { exitTaxes, propertyExitTax, totalExitTax } from "../../utils/exitTax";
import { ApiError } from "../../api-error";
import camille from "../fixtures/camille.json";
import sam from "../fixtures/sam.json";

const TODAY = "2026-11-12";

function seed(withLoans = false): DemoSeed {
  return {
    profiles: DEMO_PROFILES,
    data: { camille: camille as unknown as DashboardData, sam: sam as unknown as DashboardData },
    ...(withLoans ? { loans: DEMO_LOANS } : {}),
  };
}

function demo(withLoans = false) {
  return createDemoInvoke(seed(withLoans), { today: () => TODAY });
}

/** Ce que la fiche « Modifier le bien » renvoie de sa lecture. */
function seenOf(read: PropertyOwners): PropertySeen {
  return { copies: read.owners.map((o) => ({ profile_id: o.profile_id, property_id: o.property_id })), modified_at: read.modified_at };
}

async function all(invoke: ReturnType<typeof demo>, profileId = "camille"): Promise<DashboardData> {
  return invoke("get_all_data", { profileId });
}

const balanceOf = (d: DashboardData, accountId: string) =>
  d.projection.per_account.find((p) => p.account_id === accountId)!.current_balance;
const last = <T,>(xs: T[]) => xs[xs.length - 1];

afterEach(() => vi.restoreAllMocks());

describe("démo : lectures", () => {
  it("sert les deux profils fictifs et leurs données", async () => {
    const invoke = demo();
    const profiles: Profile[] = await invoke("get_profiles");
    expect(profiles.map((p) => p.name)).toEqual(["Camille", "Sam"]);
    expect((await all(invoke, "sam")).accounts.length).toBeGreaterThan(0);
  });

  it("chaque lecture est une copie : modifier le résultat ne touche pas la démo", async () => {
    const invoke = demo();
    const d = await all(invoke);
    d.accounts.length = 0;
    expect((await all(invoke)).accounts.length).toBeGreaterThan(0);
  });

  it("un profil inconnu est refusé, comme par le serveur", async () => {
    await expect(demo()("get_all_data", { profileId: "inconnu" })).rejects.toThrow();
  });

  it("la recherche de titres reste locale", async () => {
    const res = await demo()("search_ticker", { query: "world" });
    expect(res.map((r: { symbol: string }) => r.symbol)).toContain("CW8.PA");
  });
});

describe("démo : écritures simulées en mémoire", () => {
  it("un relevé plus récent déplace solde, patrimoine et courbes du même écart", async () => {
    const invoke = demo();
    await invoke("set_current_profile", { profileId: "camille" });
    const before = await all(invoke);
    const delta = 500;
    const entry: Entry = await invoke("add_entry", {
      accountId: "livret-a", date: TODAY, contribution: 500, balance: balanceOf(before, "livret-a") + delta,
    });
    expect(entry.id).toBeTruthy();

    const after = await all(invoke);
    expect(after.entries.some((e) => e.id === entry.id)).toBe(true);
    expect(balanceOf(after, "livret-a")).toBeCloseTo(balanceOf(before, "livret-a") + delta, 6);
    expect(after.projection.total_current).toBeCloseTo(before.projection.total_current + delta, 6);
    expect(after.net_worth.total).toBeCloseTo(before.net_worth.total + delta, 6);
    expect(last(after.history)).toEqual({ date: TODAY, total: last(before.history).total + delta });
    expect(last(after.account_history["livret-a"]).total).toBeCloseTo(balanceOf(before, "livret-a") + delta, 6);
    // Le passé ne bouge pas.
    expect(after.history[0]).toEqual(before.history[0]);
  });

  it("un relevé antérieur au dernier ne change pas le solde actuel", async () => {
    const invoke = demo();
    const before = await all(invoke);
    await invoke("add_entry", { accountId: "livret-a", date: "2025-02-10", contribution: 0, balance: 1 });
    const after = await all(invoke);
    expect(balanceOf(after, "livret-a")).toBe(balanceOf(before, "livret-a"));
    expect(after.net_worth.total).toBe(before.net_worth.total);
  });

  it("supprimer le relevé ajouté rétablit le solde", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const e: Entry = await invoke("add_entry", { accountId: "ldds", date: TODAY, contribution: 0, balance: 9999 });
    await invoke("delete_entry", { entryId: e.id });
    const after = await all(invoke);
    expect(balanceOf(after, "ldds")).toBeCloseTo(balanceOf(before, "ldds"), 6);
    expect(after.net_worth.total).toBeCloseTo(before.net_worth.total, 6);
  });

  it("un compte inconnu est refusé, sans rien écrire", async () => {
    const invoke = demo();
    await expect(invoke("add_entry", { accountId: "camille:pea", date: TODAY, contribution: 0, balance: 1 })).rejects.toThrow(/Compte inconnu/);
  });

  it("ajouter puis supprimer un compte", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const acc = await invoke("add_account", { label: "Livret jeune", envelopeType: "other", initialBalance: 1200, target: 1600 });
    let d = await all(invoke);
    expect(d.accounts.map((a) => a.label)).toContain("Livret jeune");
    expect(balanceOf(d, acc.id)).toBe(1200);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 1200, 6);

    await invoke("delete_account", { accountId: "livret-a" });
    d = await all(invoke);
    expect(d.accounts.some((a) => a.id === "livret-a")).toBe(false);
    expect(d.entries.some((e) => e.account_id === "livret-a")).toBe(false);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 1200 - balanceOf(before, "livret-a"), 6);
    // La courbe perd la contribution du compte supprimé, point par point.
    const first = before.account_history["livret-a"][0];
    const h = d.history.find((p) => p.date === first.date)!;
    const h0 = before.history.find((p) => p.date === first.date)!;
    expect(h.total).toBeCloseTo(h0.total - first.total, 6);
  });

  it("objectifs et réglages du profil", async () => {
    const invoke = demo();
    await invoke("set_account_target", { accountId: "pea", target: 50000 });
    await invoke("set_ultimate_target", { amount: 300000, targetDate: "2035-12-31" });
    await invoke("set_projection_interest", { enabled: false, rate: 0.05 });
    await invoke("set_currency", { currency: "USD" });
    const d = await all(invoke);
    expect(d.accounts.find((a) => a.id === "pea")!.target).toBe(50000);
    expect(d.projection.per_account.find((p) => p.account_id === "pea")!.target).toBe(50000);
    expect(d.ultimate_target).toEqual({ amount: 300000, target_date: "2035-12-31" });
    expect(d.projection_interest_enabled).toBe(false);
    expect(d.projection_interest_rate).toBe(0.05);
    expect(d.currency).toBe("USD");
    await invoke("clear_ultimate_target");
    expect((await all(invoke)).ultimate_target).toBeNull();
  });

  it("une position ajoutée est valorisée au cours figé du titre", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const line = before.portfolios.pea.lines.find((l) => l.position.ticker === "CW8.PA")!;
    const pos: Position = await invoke("add_position", { accountId: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 2, avgCost: 500 });
    const d = await all(invoke);
    const mv = 2 * line.current_price!;
    expect(d.positions.some((p) => p.id === pos.id)).toBe(true);
    expect(d.portfolios.pea.total_value).toBeCloseTo(before.portfolios.pea.total_value + mv, 6);
    expect(balanceOf(d, "pea")).toBeCloseTo(balanceOf(before, "pea") + mv, 6);
    expect(await invoke("get_portfolio", { accountId: "pea" })).toEqual(d.portfolios.pea);
    await invoke("delete_position", { positionId: pos.id });
    expect(balanceOf(await all(invoke), "pea")).toBeCloseTo(balanceOf(before, "pea"), 6);
  });

  it("une réestimation du bien change la valeur nette", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const prop = before.net_worth.properties[0];
    await invoke("add_property_update", { propertyId: prop.property_id, date: TODAY, estimatedValue: prop.estimated_value + 10000, crd: prop.crd });
    const d = await all(invoke);
    expect(d.net_worth.total_equity).toBeCloseTo(before.net_worth.total_equity + 10000 * prop.share, 6);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total + 10000 * prop.share, 6);
  });

  it("le foyer est commun aux deux profils", async () => {
    const invoke = demo();
    const hh = (await all(invoke)).households[0];
    await invoke("set_household", { household: { ...hh, parts: 3 } });
    expect((await all(invoke, "sam")).households[0].parts).toBe(3);
    await invoke("delete_household", { householdId: hh.id });
    expect((await all(invoke, "sam")).households).toEqual([]);
  });

  it("en couple : chaque profil reçoit son foyer fiscal, sa TMI, sans mutualisation", async () => {
    const invoke = demo();
    const hh = (await all(invoke)).households[0];
    expect((await all(invoke)).tax_savings.map((s) => [s.household_id, s.marginal_rate])).toEqual([["foyer-demo", 0.3]]);
    const declarants = hh.declarants.map((d) => (d.profile_id === "sam" ? { ...d, taxable_income: 25_000 } : { ...d, children: 1 }));
    await invoke("set_household", { household: { ...hh, status: "cohabiting", declarants } });
    const camille = await all(invoke, "camille");
    const sam = await all(invoke, "sam");
    expect(camille.tax_savings.map((s) => [s.household_id, s.marginal_rate])).toEqual([["foyer-demo/camille", 0.3]]);
    expect(sam.tax_savings.map((s) => [s.household_id, s.marginal_rate])).toEqual([["foyer-demo/sam", 0.11]]);
    expect([...camille.ceiling_status, ...sam.ceiling_status].map((c) => c.mutualized)).toEqual([false, false]);
    const sim = await invoke("simulate_per_contribution", { householdId: "foyer-demo/sam", extra: 1000 });
    expect(sim).toEqual({ saving: 110, marginal_rate: 0.11, deductible_capped: false });
  });

  it("simulation PER : économie = versement × taux marginal du foyer", async () => {
    const invoke = demo();
    const res = await invoke("simulate_per_contribution", { householdId: "foyer-demo", extra: 1000 });
    expect(res).toEqual({ saving: 300, marginal_rate: 0.3, deductible_capped: false });
  });

  it("profils : ajout (vide, lisible), renommage, jamais le dernier supprimé", async () => {
    const invoke = demo();
    await invoke("add_profile", { id: "alex", name: "Alex", color: "#000" });
    const empty = await all(invoke, "alex");
    expect(empty.accounts).toEqual([]);
    expect(empty.net_worth.total).toBe(0);
    await invoke("rename_profile", { profileId: "alex", name: "Alexis" });
    expect((await invoke("get_profiles")).map((p: Profile) => p.name)).toContain("Alexis");
    await invoke("delete_profile", { profileId: "alex" });
    await invoke("delete_profile", { profileId: "sam" });
    await expect(invoke("delete_profile", { profileId: "camille" })).rejects.toThrow(/dernier profil/);
  });

  it("import CSV : les doublons sont ignorés", async () => {
    const invoke = demo();
    const d = await all(invoke);
    const existing = d.entries.find((e) => e.account_id === "ldds")!;
    const res = await invoke("import_entries", {
      entries: [
        { accountId: "ldds", date: existing.date, contribution: 0, balance: existing.balance },
        { accountId: "ldds", date: TODAY, contribution: 0, balance: 7000 },
        { accountId: "ldds", date: TODAY, contribution: 0, balance: 7000 },
      ],
    });
    expect(res).toEqual({ added: 1, skipped: 2 });
  });

  it("restaurer une sauvegarde est refusé, avec un message clair", async () => {
    await expect(demo()("import_data", { bundle: {} })).rejects.toThrow(/démo/i);
  });

  it("rien n'est enregistré : une nouvelle démo repart des données d'origine", async () => {
    const a = demo();
    await a("set_account_target", { accountId: "pea", target: 1 });
    const b = demo();
    expect((await all(b)).accounts.find((x) => x.id === "pea")!.target).not.toBe(1);
  });
});

describe("démo : opérations, sans réseau", () => {
  const cashOf = (d: DashboardData, accountId: string) =>
    d.entries.filter((e) => e.account_id === accountId).sort((a, b) => a.date.localeCompare(b.date)).pop()!.balance;

  it("un versement : solde calculé, saisie liée à l'opération, journal ; le supprimer rend l'état d'avant", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const [op]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "deposit", account_id: "pea", date: TODAY, amount: 100 }], expectedCash: 130 });
    let d = await all(invoke);
    expect(cashOf(d, "pea")).toBe(230);
    expect(d.entries.find((e) => e.operation_id === op.id)).toMatchObject({ contribution: 100, balance: 230 });
    expect(d.operations?.map((o) => o.id)).toEqual([op.id]);
    expect(balanceOf(d, "pea")).toBeCloseTo(balanceOf(before, "pea") + 100, 6);
    await invoke("delete_operation", { operationId: op.id });
    d = await all(invoke);
    expect(d.entries).toEqual(before.entries);
    expect(d.operations).toEqual([]);
    expect(d.net_worth.total).toBeCloseTo(before.net_worth.total, 6);
  });

  it("modifier rejoue l'opération sous le même id", async () => {
    const invoke = demo();
    const [op]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "deposit", account_id: "pea", date: TODAY, amount: 100 }] });
    const next: OperationRecord = await invoke("update_operation", { operationId: op.id, op: { kind: "withdrawal", account_id: "pea", date: TODAY, amount: 30 } });
    expect(next.id).toBe(op.id);
    const d = await all(invoke);
    expect(cashOf(d, "pea")).toBe(100);
    expect(d.entries.filter((e) => e.operation_id === op.id)).toHaveLength(1);
  });

  it("achat d'une nouvelle ligne avec versement préalable, puis suppression", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const [op]: OperationRecord[] = await invoke("apply_operation", {
      ops: [{ kind: "buy", account_id: "pea", date: TODAY, new_line: { ticker: "MC.PA", label: "LVMH" }, shares: 1, price: 600, deposit: 500, paid: true }],
    });
    let d = await all(invoke);
    expect(d.positions.find((p) => p.ticker === "MC.PA")).toMatchObject({ shares: 1, avg_cost: 600 });
    expect(cashOf(d, "pea")).toBe(30);
    await invoke("delete_operation", { operationId: op.id });
    d = await all(invoke);
    expect(d.positions.some((p) => p.ticker === "MC.PA")).toBe(false);
    expect(cashOf(d, "pea")).toBe(130);
    expect(balanceOf(d, "pea")).toBeCloseTo(balanceOf(before, "pea"), 6);
  });

  it("achat avec frais : réglés avec l'ordre et comptés dans le PRU, comme le serveur", async () => {
    const invoke = demo();
    const [op]: OperationRecord[] = await invoke("apply_operation", {
      ops: [{ kind: "buy", account_id: "pea", date: TODAY, new_line: { ticker: "MC.PA", label: "LVMH" }, shares: 1, price: 600, deposit: 500, paid: true, fees: 3 }],
    });
    const d = await all(invoke);
    expect(d.positions.find((p) => p.ticker === "MC.PA")).toMatchObject({ shares: 1, avg_cost: 603 });
    expect(cashOf(d, "pea")).toBe(27);
    await invoke("delete_operation", { operationId: op.id });
    expect(cashOf(await all(invoke), "pea")).toBe(130);
  });

  it("refus comme le serveur : espèces vues périmées (409), mouvement avant le dernier relevé (400), lot invalide sans écriture", async () => {
    const invoke = demo();
    const before = await all(invoke);
    const stale = invoke("apply_operation", { ops: [{ kind: "deposit", account_id: "pea", date: TODAY, amount: 1 }], expectedCash: 99 });
    await expect(stale).rejects.toBeInstanceOf(ApiError);
    await expect(stale).rejects.toMatchObject({ status: 409 });
    await expect(invoke("apply_operation", { ops: [{ kind: "deposit", account_id: "pea", date: "2026-09-01", amount: 1 }] }))
      .rejects.toMatchObject({ status: 400, message: "Date antérieure au dernier relevé du compte (le 03/10/2026)" });
    await expect(invoke("apply_operation", {
      ops: [{ kind: "deposit", account_id: "pea", date: TODAY, amount: 10 }, { kind: "withdrawal", account_id: "pea", date: TODAY, amount: 10000 }],
    })).rejects.toMatchObject({ status: 409 });
    expect(await all(invoke)).toEqual(before);
  });

  it("étape refaite : `replaces` défait l'ancien relevé dans la même écriture", async () => {
    const invoke = demo();
    const [first]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "releve", account_id: "ldds", date: TODAY, balance: 7000, contribution: 400 }] });
    await invoke("apply_operation", { ops: [{ kind: "releve", account_id: "ldds", date: TODAY, balance: 7100, contribution: 500 }], replaces: [first.id] });
    const d = await all(invoke);
    expect(d.entries.filter((e) => e.account_id === "ldds" && e.date === TODAY).map((e) => e.balance)).toEqual([7100]);
    expect(d.operations).toHaveLength(1);
  });

  it("relevé d'un bien commun : une opération, une copie par profil, supprimée partout", async () => {
    const invoke = demo();
    const apt = (await all(invoke)).properties[0].id;
    const targets = [{ profile_id: "camille", property_id: apt }, { profile_id: "sam", property_id: apt }];
    const [op]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 400000, crd: 150000, targets }] });
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect(d.property_updates.find((u) => u.operation_id === op.id)).toMatchObject({ estimated_value: 400000, crd: 150000 });
      expect(d.operations?.map((o) => o.id)).toEqual([op.id]);
    }
    await invoke("delete_operation", { operationId: op.id });
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect(d.property_updates.some((u) => u.operation_id === op.id)).toBe(false);
      expect(d.operations).toEqual([]);
    }
  });
});

describe("démo : un relevé par bien et par jour (comme le serveur)", () => {
  const today = (d: DashboardData, propertyId: string) =>
    d.property_updates.filter((u) => u.property_id === propertyId && u.date === TODAY).map((u) => [u.crd, u.operation_id]);

  it("un second relevé le même jour remplace le premier dans chaque copie ; l'annuler le rend", async () => {
    const invoke = demo();
    const apt = (await all(invoke)).properties[0].id;
    const targets = [{ profile_id: "camille", property_id: apt }, { profile_id: "sam", property_id: apt }];
    const valuation = (crd: number) => ({ ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 323000, crd, targets }] });
    const [first]: OperationRecord[] = await invoke("apply_operation", valuation(199000));
    const counts = (await all(invoke)).property_updates.length;
    const [second]: OperationRecord[] = await invoke("apply_operation", valuation(199500));
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect(today(d, apt)).toEqual([[199500, second.id]]);
      expect(d.net_worth.properties[0].crd).toBe(199500);
    }
    expect((await all(invoke)).property_updates).toHaveLength(counts);
    await invoke("delete_operation", { operationId: second.id });
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect(today(d, apt)).toEqual([[199000, first.id]]);
      expect(d.net_worth.properties[0].crd).toBe(199000);
    }
  });

  it("deux appareils : A remplacé par B, A annulé puis B : le jour revient tel qu'avant A (rien d'orphelin)", async () => {
    const invoke = demo();
    const apt = (await all(invoke)).properties[0].id;
    const targets = [{ profile_id: "camille", property_id: apt }, { profile_id: "sam", property_id: apt }];
    const valuation = (crd: number) => ({ ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 323000, crd, targets }] });
    const statements = (d: DashboardData) => d.property_updates.map((u) => [u.id, u.date, u.estimated_value, u.crd]);
    const before = await Promise.all(["camille", "sam"].map(async (p) => statements(await all(invoke, p))));
    const [a]: OperationRecord[] = await invoke("apply_operation", valuation(199000));
    const [b]: OperationRecord[] = await invoke("apply_operation", { ...valuation(199500), profileId: "sam" });
    await invoke("delete_operation", { operationId: a.id });
    await invoke("delete_operation", { profileId: "sam", operationId: b.id });
    for (const [i, p] of ["camille", "sam"].entries()) {
      const d = await all(invoke, p);
      expect(today(d, apt)).toEqual([]);
      expect(statements(d)).toEqual(before[i]);
      expect(d.operations).toEqual([]);
    }
  });

  it("l'ancienne route aussi : la dernière saisie du jour, seule", async () => {
    const invoke = demo();
    const apt = (await all(invoke)).properties[0].id;
    await invoke("add_property_update", { propertyId: apt, date: TODAY, estimatedValue: 323000, crd: 199000 });
    await invoke("add_property_update", { propertyId: apt, date: TODAY, estimatedValue: 324000, crd: 198900 });
    const d = await all(invoke);
    expect(d.property_updates.filter((u) => u.date === TODAY).map((u) => [u.estimated_value, u.crd])).toEqual([[324000, 198900]]);
  });
});

describe("démo : bien sans prêt relevé chaque mois (incident du 12/11/2026)", () => {
  const studio = DEMO_PROPERTIES[0];

  it("le studio de Camille : relevés mensuels le 28, CRD en baisse à chaque échéance, sans prêt", async () => {
    const invoke = createDemoInvoke({ ...seed(true), properties: DEMO_PROPERTIES }, { today: () => TODAY });
    const d = await all(invoke);
    expect(d.properties.map((p) => p.label)).toContain(studio.label);
    expect((d.loans ?? []).some((l) => l.loan.property_id === studio.id)).toBe(false);
    const ups = d.property_updates.filter((u) => u.property_id === studio.id);
    expect(ups.map((u) => u.date.slice(8))).toEqual(ups.map(() => "28"));
    expect(ups.every((u, i) => i === 0 || u.crd < ups[i - 1].crd)).toBe(true);
    expect(ups.every((u) => u.crd_source === "releve")).toBe(true);
    const s = d.net_worth.properties.find((p) => p.property_id === studio.id)!;
    expect(s.crd).toBe(last(ups).crd);
    expect(s.equity).toBeCloseTo((s.estimated_value - s.crd) * s.share, 6);
    // Le patrimoine et la courbe le comptent.
    const without = await all(demo(true));
    expect(d.net_worth.total).toBeCloseTo(without.net_worth.total + s.equity, 6);
    expect(last(d.history).total).toBeCloseTo(last(without.history).total + s.equity, 6);
    expect((await all(invoke, "sam")).properties.map((p) => p.id)).not.toContain(studio.id);
  });

  it("loué depuis 2018 : sa plus-value s'ajoute à l'impôt latent ; en résidence principale, plus rien", async () => {
    const invoke = createDemoInvoke({ ...seed(true), properties: DEMO_PROPERTIES }, { today: () => TODAY });
    const d = await all(invoke);
    const without = await all(demo(true));
    const pv = propertyExitTax(d.properties.find((p) => p.id === studio.id)!, 187_000, TODAY)!;
    expect(pv.tax).toBeGreaterThan(0);
    expect(d.net_worth.latent_exit_tax).toBeCloseTo(without.net_worth.latent_exit_tax + pv.tax, 6);
    const owners = (await invoke("get_property_owners", { propertyId: studio.id })) as PropertyOwners;
    expect(owners).toMatchObject({ purchase_date: "2018-03-01", usage: "locatif" });
    await invoke("update_property", {
      propertyId: studio.id, label: studio.label, purchasePrice: studio.purchase_price, owners: [{ profile_id: "camille", share: 1 }],
      seen: { copies: owners.owners.map((o) => ({ profile_id: o.profile_id, property_id: o.property_id })), modified_at: owners.modified_at },
      usage: "principale",
    });
    expect((await all(invoke)).net_worth.latent_exit_tax).toBeCloseTo(without.net_worth.latent_exit_tax, 6);
  });

  it("l'impôt latent des comptes se calcule comme dans Patrimoine et Fiscalité, pas figé par le jeu de données", async () => {
    const d = await all(demo(true));
    const live = totalExitTax(exitTaxes(d, () => "camille"));
    expect(d.net_worth.latent_exit_tax).toBeCloseTo(live, 6);
    // Le jeu de données date d'avant le PER dans l'impôt latent.
    expect(live).toBeGreaterThan((camille as unknown as DashboardData).net_worth.latent_exit_tax);
  });
});

describe("démo : couverture des commandes", () => {
  it("répond à toutes les commandes du front, sans aucun appel réseau", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invoke = demo(true);
    const d = await all(invoke);
    const pos = d.positions[0];
    const entry = d.entries[0];
    const hh = d.households[0];
    const [existing]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "deposit", account_id: "ldds", date: TODAY, amount: 5 }] });
    const car: Project = await invoke("add_project", {
      project: { label: "Voiture", amount: 15_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2027-09", shared: false, keeps_value: false },
    });
    const trip: Project = await invoke("add_project", {
      project: { label: "Voyage", amount: 3_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: null, shared: false, keeps_value: true },
    });
    const box: Subscription = await invoke("add_subscription", {
      subscription: { label: "Box", amount: 39.99, every_months: 1, debit_date: TODAY, shared: true },
    });
    const loanFields = { ...DEMO_LOANS[0].loan, label: "Second prêt", principal: 20_000, annual_rate: 0 };
    const second = await invoke("add_loan", { loan: loanFields, targets: [{ profile_id: "camille", property_id: DEMO_APARTMENT }] });
    const adj: LoanAdjustment = await invoke("add_loan_adjustment", { loanId: "demo-pret-appartement", date: "2025-01-10", outstanding: 212_000 });
    const period = { start_date: "2025-01-10", label: "Assureur", mode: "fixed" as const, monthly: 10 };
    const ins = await invoke("add_loan_insurance", { loanId: "demo-pret-appartement", period });
    const planFields: PlanFields = { account_id: "livret-a", kind: "deposit", amount: 50, day_of_month: 5, start_date: "2026-10-04", fees: { fixed: 0, pct: 0, min: 0 } };
    const [planA, planB, planC]: RecurringPlan[] = await Promise.all(
      [planFields, planFields, { ...planFields, day_of_month: 6 }].map((plan) => invoke("add_plan", { plan })),
    );
    const apartment: PropertyOwners = await invoke("get_property_owners", { propertyId: DEMO_APARTMENT });
    const ARGS: Record<string, Record<string, unknown> | undefined> = {
      set_current_profile: { profileId: "camille" },
      add_profile: { id: "zoe", name: "Zoé", color: "#111" },
      rename_profile: { profileId: "zoe", name: "Zoë" },
      set_birth_year: { profileId: "zoe", birthYear: 1956 },
      delete_profile: { profileId: "zoe" },
      get_all_data: { profileId: "camille" },
      import_entries: { entries: [] },
      add_entry: { accountId: "ldds", date: TODAY, contribution: 0, balance: 1 },
      delete_entry: { entryId: entry.id },
      delete_account: { accountId: "av" },
      add_account: { label: "X", envelopeType: "other", initialBalance: 0, target: 0 },
      update_account: { accountId: "ldds", label: "LDDS", envelopeType: "ldds", initialBalance: 6400 },
      set_account_target: { accountId: "ldds", target: 1 },
      set_projection_interest: { enabled: true, rate: 0.03 },
      set_pace_override: { accountId: "ldds", month: "2026-10", included: false },
      set_allocation_targets: { targets: [{ asset_class: "stocks", pct: 60 }, { asset_class: "money_market", pct: 40 }] },
      set_ticker_zones: { ticker: "CW8.PA", zones: [{ zone: "Europe", weight: 1 }] },
      get_seen_insights: { profileId: "camille" },
      mark_insights_seen: { profileId: "camille", add: ["ceiling-full:sam:lep"] },
      set_yearly_targets: { archiveYear: 2026, targets: [{ account_id: "ldds", target: 2 }] },
      set_currency: { currency: "EUR" },
      set_account_envelope: { accountId: "ldds", envelopeType: "ldds" },
      set_account_asset_class: { accountId: "ldds", assetClass: "cash" },
      set_account_euro_rate: { accountId: "per", rate: 0.025 },
      set_account_for_projects: { accountId: "per", forProjects: true },
      add_property: { label: "Studio", purchasePrice: 100000, owners: [{ profile_id: "camille", share: 1 }] },
      get_property_owners: { propertyId: DEMO_APARTMENT },
      update_property: {
        propertyId: DEMO_APARTMENT, label: "Appartement Lyon 7e", purchasePrice: 298_000,
        owners: [{ profile_id: "camille", share: 0.5 }, { profile_id: "sam", share: 0.5 }], seen: seenOf(apartment),
      },
      add_property_update: { propertyId: d.properties[0].id, date: TODAY, estimatedValue: 1, crd: 0 },
      unlock_badge: { badgeId: "b", date: TODAY },
      set_ultimate_target: { amount: 1 },
      add_position: { accountId: "pea", ticker: "NEW.PA", label: "Nouveau", shares: 1, avgCost: 10 },
      update_position: { positionId: pos.id, shares: 1, avgCost: 1 },
      set_position_asset_class: { positionId: pos.id, assetClass: "stocks" },
      delete_position: { positionId: pos.id },
      get_portfolio: { accountId: "pea" },
      search_ticker: { query: "a" },
      get_isin: { ticker: "CW8.PA" },
      apply_operation: { profileId: "camille", ops: [{ kind: "deposit", account_id: "ldds", date: TODAY, amount: 10 }] },
      update_operation: { operationId: existing.id, op: { kind: "deposit", account_id: "ldds", date: TODAY, amount: 7 } },
      delete_operation: { operationId: existing.id },
      add_loan: { loan: loanFields, targets: [{ profile_id: "camille", property_id: DEMO_APARTMENT }], insurance: [period] },
      update_loan: { loanId: second.id, loan: { ...loanFields, duration_months: 120 } },
      delete_loan: { loanId: second.id },
      add_loan_adjustment: { loanId: "demo-pret-appartement", date: "2025-01-10", outstanding: 210_000 },
      delete_loan_adjustment: { adjustmentId: adj.id },
      add_loan_insurance: { loanId: "demo-pret-appartement", period },
      update_loan_insurance: { periodId: "demo-assurance-banque", period: { ...period, monthly: 60 } },
      delete_loan_insurance: { periodId: ins.id },
      add_plan: { plan: planFields },
      update_plan: { planId: planA.id, plan: { ...planFields, paused: true } },
      delete_plan: { planId: planA.id },
      confirm_plan_occurrence: { planId: planB.id, date: "2026-11-05" },
      skip_plan_occurrence: { planId: planB.id, date: "2026-10-05" },
      unskip_plan_occurrence: { planId: planB.id, date: "2026-10-05" },
      confirm_plan_occurrences: { items: [{ plan_id: planC.id, date: "2026-10-06" }, { plan_id: planC.id, date: "2026-11-06" }] },
      add_subscription: { subscription: { label: "Canal+", amount: 24.99, every_months: 1, debit_date: TODAY, shared: false } },
      update_subscription: {
        subscriptionId: box.id,
        subscription: { label: "Box fibre", amount: 41.99, every_months: 1, debit_date: TODAY, shared: true },
      },
      delete_subscription: { subscriptionId: box.id },
      add_project: { project: { label: "Mariage", amount: 30_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2028-09", shared: true, keeps_value: false } },
      update_project: { projectId: car.id, project: { label: "Voiture", amount: 18_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2027-10", shared: false, keeps_value: false } },
      delete_project: { projectId: car.id },
      set_project_reserve: { amount: 5_000 },
      set_pinned_project: { pin: { project_profile_id: null, project_id: trip.id } },
      set_project_parts: {
        projectProfileId: "camille", projectId: trip.id,
        parts: [{ account_id: "livret-a", base_amount: 100, base_month: "2026-11", monthly: 0 }],
      },
      finish_project: { projectId: trip.id, request: { spent: false, date: TODAY, withdrawals: [] } },
      follow_stock: { ticker: "SU.PA", label: "Schneider Electric" },
      set_price_alert: { ticker: "SU.PA", direction: "below", price: 225 },
      delete_price_alert: { ticker: "SU.PA" },
      unfollow_stock: { ticker: "SU.PA" },
      get_candles: { ticker: "SU.PA" },
      set_household: { household: hh },
      delete_household: { householdId: hh.id },
      simulate_per_contribution: { householdId: hh.id, extra: 100 },
      import_data: { bundle: {} },
      create_share: { label: "Parents", profileId: "camille" },
      revoke_share: { id: "demo-share-1" },
      list_imports: { profileId: "camille" },
      undo_import: { id: "i1", profileId: "camille" },
    };
    for (const cmd of WEB_COMMANDS) {
      const run = invoke(cmd, ARGS[cmd]);
      if (cmd === "import_data") await expect(run).rejects.toThrow(/démo/i);
      else if (cmd === "undo_import") await expect(run).rejects.toThrow(/démo/i);
      else await expect(run, cmd).resolves.not.toBeUndefined();
    }
    await expect(invoke("commande_inconnue")).rejects.toThrow(/Unknown/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("l'export produit une sauvegarde Scrat des données fictives", async () => {
    const bundle = await demo()("export_data");
    expect(bundle.format).toBe("scrat-export");
    expect(bundle.profiles.map((p: Profile) => p.id)).toEqual(["camille", "sam"]);
    expect(bundle.data.camille.accounts.length).toBeGreaterThan(0);
    expect(bundle.data.camille.objective_deadline).toMatch(/^\d{4}-12-31$/);
  });
});

describe("démo : propriétaires de l'appartement", () => {
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);
  const APT = "Appartement Lyon 7e";
  const owners = (camilleShare: number, samShare?: number) => [
    { profile_id: "camille", share: camilleShare },
    ...(samShare != null ? [{ profile_id: "sam", share: samShare }] : []),
  ];
  /** « Modifier le bien » depuis une fiche à jour. */
  const edit = async (invoke: ReturnType<typeof demo>, label: string, list: { profile_id: string; share: number }[], profileId = "camille", propertyId = DEMO_APARTMENT) => {
    const seen = seenOf(await invoke("get_property_owners", { profileId, propertyId }));
    return invoke("update_property", { profileId, propertyId, label, purchasePrice: 298_000, owners: list, seen });
  };
  const foyerEquity = async (invoke: ReturnType<typeof demo>) => {
    let t = 0;
    for (const p of ["camille", "sam"]) t += (await all(invoke, p)).net_worth.properties.reduce((s, x) => s + x.equity, 0);
    return t;
  };

  it("lit les copies et le foyer", async () => {
    const res = await demo(true)("get_property_owners", { propertyId: DEMO_APARTMENT });
    expect([res.label, res.purchase_price]).toEqual([APT, 298_000]);
    expect(res.members).toEqual(["camille", "sam"]);
    expect(res.owners.map((o: { profile_id: string; share: number; loans: number }) => [o.profile_id, o.share, o.loans])).toEqual([["camille", 0.5, 1], ["sam", 0.5, 1]]);
  });

  it("une fiche périmée (propriétaires ou libellé changés depuis sa lecture) : 409, rien d'écrit", async () => {
    const invoke = demo(true);
    const opened = seenOf(await invoke("get_property_owners", { propertyId: DEMO_APARTMENT }));
    await edit(invoke, "Appart' Lyon", owners(0.5, 0.5), "sam");
    const before = [await all(invoke), await all(invoke, "sam")];
    await expect(
      invoke("update_property", { propertyId: DEMO_APARTMENT, label: APT, purchasePrice: 298_000, owners: owners(1), seen: opened }),
    ).rejects.toMatchObject({ status: 409, message: "Le bien a changé, rouvre la fiche." });
    expect([await all(invoke), await all(invoke, "sam")]).toEqual(before);
  });

  it("changer les parts puis revenir : patrimoine et courbe d'avant", async () => {
    const invoke = demo(true);
    const before = { camille: await all(invoke), sam: await all(invoke, "sam") };
    await edit(invoke, APT, owners(0.6, 0.4));
    const c = await all(invoke);
    expect(c.properties[0].share).toBe(0.6);
    near(c.net_worth.properties[0].equity, before.camille.net_worth.properties[0].equity / 0.5 * 0.6);
    await edit(invoke, APT, owners(0.5, 0.5), "sam");
    for (const p of ["camille", "sam"] as const) {
      const d = await all(invoke, p);
      near(d.net_worth.total, before[p].net_worth.total);
      d.history.forEach((pt, i) => near(pt.total, before[p].history[i].total));
    }
  });

  it("renommer renomme chaque copie : prêt et foyer restent liés", async () => {
    const invoke = demo(true);
    await edit(invoke, "Appart' Lyon", owners(0.5, 0.5));
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect([d.properties[0].label, d.net_worth.properties[0].label]).toEqual(["Appart' Lyon", "Appart' Lyon"]);
      expect(d.loans?.[0].loan.property_id).toBe(DEMO_APARTMENT);
    }
  });

  it("retirer Sam supprime sa copie, ses relevés et son prêt ; le remettre lui rend tout, compté une fois", async () => {
    const invoke = demo(true);
    const full = await foyerEquity(invoke);
    const res = await edit(invoke, APT, owners(1));
    expect(res.share).toBe(1);
    const sam = await all(invoke, "sam");
    expect([sam.properties, sam.property_updates, sam.loans, sam.net_worth.properties]).toEqual([[], [], [], []]);
    near(await foyerEquity(invoke), full);

    await edit(invoke, APT, owners(0.55, 0.45));
    const back = await all(invoke, "sam");
    const camille = await all(invoke);
    expect(back.properties.map((p) => [p.label, p.share])).toEqual([[APT, 0.45]]);
    expect(back.property_updates.map((u) => [u.date, u.estimated_value, u.crd])).toEqual(camille.property_updates.map((u) => [u.date, u.estimated_value, u.crd]));
    expect(back.loans?.map((l) => [l.loan.id, l.loan.property_id])).toEqual([[DEMO_LOANS[0].id, back.properties[0].id]]);
    near(await foyerEquity(invoke), full);
  });

  it("créer un bien que l'autre membre a déjà saisi : refus qui dit quoi faire, puis le bien rejoint avec sa part", async () => {
    const invoke = demo();
    await invoke("add_property", { label: "Maison de Bretagne", purchasePrice: 250_000, owners: owners(1) });
    await invoke("set_current_profile", { profileId: "sam" });
    const sam = (share: number) => [{ profile_id: "sam", share }];
    await expect(invoke("add_property", { label: "maison de bretagne", purchasePrice: 250_000, owners: sam(0.4) }))
      .rejects.toMatchObject({ status: 409, message: "Camille a déjà « Maison de Bretagne » : indique aussi sa part." });
    const joined = await invoke("add_property", { label: "Maison de Bretagne", purchasePrice: 250_000, owners: [...sam(0.4), { profile_id: "camille", share: 0.6 }] });
    expect(joined.share).toBe(0.4);
    const c = await all(invoke, "camille");
    expect(c.properties.filter((p) => p.label === "Maison de Bretagne").map((p) => p.share)).toEqual([0.6]);
    const read = await invoke("get_property_owners", { profileId: "sam", propertyId: joined.id });
    expect(read.owners.map((o: { profile_id: string; share: number }) => [o.profile_id, o.share])).toEqual([["sam", 0.4], ["camille", 0.6]]);
  });

  it("un relevé au journal copié chez un nouveau propriétaire suit son opération : la supprimer l'enlève de chaque copie", async () => {
    const invoke = demo(true);
    await edit(invoke, APT, owners(1));
    const [op]: OperationRecord[] = await invoke("apply_operation", {
      ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 400_000, targets: [{ profile_id: "camille", property_id: DEMO_APARTMENT }] }],
    });
    await edit(invoke, APT, owners(0.5, 0.5));
    const sam = await all(invoke, "sam");
    expect(sam.operations?.map((o) => o.id)).toEqual([op.id]);
    const values = (d: DashboardData) => d.property_updates.map((u) => [u.date, u.estimated_value]).sort();
    expect(values(sam)).toEqual(values(await all(invoke)));
    await invoke("delete_operation", { operationId: op.id });
    const [c, s2] = [await all(invoke), await all(invoke, "sam")];
    expect(values(s2)).toEqual(values(c));
    expect(values(c).some(([, v]) => v === 400_000)).toBe(false);
    expect([c.operations, s2.operations]).toEqual([[], []]);
  });

  it("Sam retiré : l'opération commune de Camille ne vise plus sa copie et se rejoue", async () => {
    const invoke = demo(true);
    const targets = [{ profile_id: "camille", property_id: DEMO_APARTMENT }, { profile_id: "sam", property_id: DEMO_APARTMENT }];
    const [op]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 400_000, targets }] });
    await edit(invoke, APT, owners(1));
    const kept = (await all(invoke)).operations!.find((o) => o.id === op.id)!;
    expect(kept.effects.every((e) => e.type !== "property_update" || e.profile_id === "camille")).toBe(true);
    expect(kept.request.kind === "property_valuation" && kept.request.targets).toEqual([targets[0]]);
    await invoke("update_operation", { operationId: op.id, op: { kind: "property_valuation", date: TODAY, estimated_value: 410_000, targets: [targets[0]] } });
    expect((await all(invoke)).property_updates.some((u) => u.estimated_value === 410_000)).toBe(true);
    expect((await all(invoke, "sam")).operations).toEqual([]);
  });

  it("« séparer » renomme la seule copie du profil, sur un nouveau nom", async () => {
    const invoke = demo(true);
    const seen = seenOf(await invoke("get_property_owners", { propertyId: DEMO_APARTMENT }));
    const separate = (label: string, list = owners(0.5)) =>
      invoke("update_property", { propertyId: DEMO_APARTMENT, label, purchasePrice: 298_000, owners: list, seen, detach: true });
    await expect(separate(APT.toUpperCase())).rejects.toThrow("Change le nom pour séparer les biens.");
    await expect(separate("Lyon 7e", owners(0.5, 0.5))).rejects.toThrow("Pour séparer, indique seulement ta part.");
    // Le prêt de l'appartement est le même chez Sam : il les lie encore.
    await expect(separate("Lyon 7e")).rejects.toMatchObject({ status: 409, message: "Prêt commun « Prêt immobilier » : supprime-le avant de séparer les biens." });
    await invoke("delete_loan", { loanId: DEMO_LOANS[0].id });
    const fresh = seenOf(await invoke("get_property_owners", { propertyId: DEMO_APARTMENT }));
    const done = await invoke("update_property", { propertyId: DEMO_APARTMENT, label: "Lyon 7e", purchasePrice: 298_000, owners: owners(0.5), seen: fresh, detach: true });
    expect([done.label, done.share]).toEqual(["Lyon 7e", 0.5]);
    const sam = await all(invoke, "sam");
    expect(sam.properties.map((p) => [p.label, p.share])).toEqual([[APT, 0.5]]);
    expect((await invoke("get_property_owners", { propertyId: DEMO_APARTMENT })).owners).toHaveLength(1);
  });

  it("créer à deux, refus du serveur, rien d'écrit sur un refus", async () => {
    const invoke = demo();
    const created = await invoke("add_property", { label: " Chalet ", purchasePrice: 200_000, owners: owners(0.5, 0.5) });
    expect([created.label, created.share]).toEqual(["Chalet", 0.5]);
    expect((await all(invoke, "sam")).properties.map((p) => p.label)).toContain("Chalet");
    const before = await all(invoke);
    await expect(invoke("add_property", { label: "chalet", purchasePrice: 1, owners: owners(1) })).rejects.toThrow("Camille a déjà un bien « Chalet ».");
    await expect(edit(invoke, APT, owners(0.6, 0.5))).rejects.toThrow("Total des parts : 110 %, au plus 100 %.");
    await expect(edit(invoke, "Chalet", owners(0.5, 0.5))).rejects.toMatchObject({ status: 409 });
    expect(await all(invoke)).toEqual(before);
  });
});

describe("démo : prêt de l'appartement", () => {
  const LOAN = DEMO_LOANS[0];
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

  it("posé chez Camille et Sam sous le même id, l'échéancier fait le CRD partout", async () => {
    const invoke = demo(true);
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      expect(d.loans?.map((l) => l.loan.id)).toEqual([LOAN.id]);
      const l = d.loans![0];
      expect(l.view).toEqual(loanView(l.loan, l.adjustments, l.insurance_periods, TODAY));
      expect(l.view.monthly_payment).toBe(975.84);
      for (const u of d.property_updates) expect(u.crd_source).toBe("pret");
      const s = d.net_worth.properties[0];
      expect([s.crd, s.crd_source]).toEqual([l.view.crd_today, "pret"]);
      near(s.equity, (s.estimated_value - s.crd) * s.share);
    }
  });

  it("le changement d'assurance ne touche que la prime : 69,13 € avant, le taux sur le CRD après", async () => {
    const l = (await all(demo(true))).loans![0];
    const before = l.view.schedule.find((r) => r.date === "2025-02-05")!;
    const after = l.view.schedule.find((r) => r.date === "2025-03-05")!;
    expect(before.insurance).toBe(69.13);
    expect(after.insurance).toBe(Math.round((0.001 / 12) * l.view.schedule.find((r) => r.date === "2025-02-05")!.crd_after * 100) / 100);
    expect(l.view.current_insurance).toBeLessThan(20);
  });

  it("supprimer le prêt rend les CRD saisis, le patrimoine et la courbe d'avant", async () => {
    const plain = await all(demo());
    const invoke = demo(true);
    await invoke("delete_loan", { loanId: LOAN.id });
    for (const p of ["camille", "sam"]) {
      const d = await all(invoke, p);
      const ref = p === "camille" ? plain : await all(demo(), "sam");
      expect(d.loans).toEqual([]);
      expect(d.property_updates.map((u) => [u.id, u.crd])).toEqual(ref.property_updates.map((u) => [u.id, u.crd]));
      near(d.net_worth.total, ref.net_worth.total);
      d.history.forEach((pt, i) => near(pt.total, ref.history[i].total));
    }
  });

  it("une correction du restant dû recale l'échéancier dans chaque copie", async () => {
    const invoke = demo(true);
    const crd = (await all(invoke)).loans![0].view.crd_today;
    await invoke("add_loan_adjustment", { loanId: LOAN.id, date: "2026-01-05", outstanding: 200_000 });
    for (const p of ["camille", "sam"]) {
      const l = (await all(invoke, p)).loans![0];
      expect(l.adjustments.map((a) => a.outstanding)).toEqual([200_000]);
      expect(l.view.crd_today).toBeLessThan(crd);
    }
    await expect(invoke("add_loan_adjustment", { loanId: LOAN.id, date: "2030-01-01", outstanding: 1 })).rejects.toThrow(/futur/);
  });

  it("un relevé sous un prêt n'a pas de CRD : l'export n'en garde aucun", async () => {
    const invoke = demo(true);
    const targets = LOAN.targets;
    const [op]: OperationRecord[] = await invoke("apply_operation", { ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 330_000, targets }] });
    const d = await all(invoke);
    const u = d.property_updates.find((x) => x.operation_id === op.id)!;
    expect(u.crd).toBe(d.loans![0].view.crd_today);
    const bundle = await invoke("export_data");
    expect(bundle.schema_version).toBe(4);
    expect(bundle.data.camille.property_updates.find((x: { id: string }) => x.id === u.id).crd).toBeNull();
    expect(bundle.data.camille.loans.map((l: { id: string }) => l.id)).toEqual([LOAN.id]);
  });

  it("refuse ce que le serveur refuse, sans rien écrire", async () => {
    const invoke = demo(true);
    const before = await all(invoke);
    await expect(invoke("update_loan", { loanId: LOAN.id, loan: { ...LOAN.loan, annual_rate: 3.5 } })).rejects.toThrow(/entre 0/);
    await expect(invoke("add_loan", { loan: LOAN.loan, targets: [{ profile_id: "sam", property_id: DEMO_APARTMENT }] })).rejects.toThrow(/bien du profil/);
    await expect(invoke("delete_loan", { loanId: "inconnu" })).rejects.toThrow(/introuvable/);
    expect(await all(invoke)).toEqual(before);
  });
});

describe("démo : versements programmés", () => {
  const DCA = "demo-dca-cw8";
  const AV = "demo-versement-av";
  const CW8 = "a0078465-cd06-5fd3-bcba-9e9c5e6c3fcd";
  const withPlans = (today = TODAY) => createDemoInvoke({ ...seed(), plans: DEMO_PLANS }, { today: () => today });
  const sharesOf = (d: DashboardData) => d.positions.find((p) => p.id === CW8)!.shares;
  const cashOf = (d: DashboardData, id: string) =>
    d.entries.filter((e) => e.account_id === id).sort((a, b) => a.date.localeCompare(b.date)).pop()?.balance ?? 0;

  it("à l'ouverture : un achat de CW8 et un versement sur l'assurance-vie, une échéance due chacun", async () => {
    const d = await all(withPlans());
    expect(d.plans!.map((p) => [p.id, p.account_id, p.kind, p.start_date])).toEqual([
      [DCA, "pea", "buy", "2026-11-05"],
      [AV, "av", "deposit", "2026-11-10"],
    ]);
    expect(d.due_occurrences!.map((o) => [o.plan_id, o.date])).toEqual([[DCA, "2026-11-05"], [AV, "2026-11-10"]]);
    // 750 € − 1,90 € de frais au cours figé de 711,81 € : une part, 36,29 € restent en espèces.
    expect(d.due_occurrences![0].proposal).toMatchObject({ position_id: CW8, shares: 1, fees: 1.9, cost: 713.71, remainder: 36.29 });
    expect(d.due_occurrences![1].proposal).toMatchObject({ price: null, shares: null, fees: 0, remainder: 150 });
    // Ouverte avant le jour du plan : l'échéance due est celle du mois d'avant.
    const early = await all(withPlans("2026-11-03"));
    expect(early.due_occurrences!.map((o) => o.date)).toEqual(["2026-10-05", "2026-10-10"]);
  });

  it("confirmer : un achat avec son versement et ses frais ; supprimer l'opération remet l'échéance", async () => {
    const invoke = withPlans();
    const before = await all(invoke);
    const done: ConfirmedOccurrence = await invoke("confirm_plan_occurrence", { planId: DCA, date: "2026-11-05" });
    expect(done.occurrence).toEqual({ plan_id: DCA, date: "2026-11-05", status: "confirmed", operation_id: done.operation.id });
    expect(done.operation.request).toMatchObject({ kind: "buy", position_id: CW8, shares: 1, fees: 1.9, deposit: 750, paid: true });
    const d = await all(invoke);
    expect(d.due_occurrences!.map((o) => o.plan_id)).toEqual([AV]);
    expect(sharesOf(d)).toBe(sharesOf(before) + 1);
    expect(cashOf(d, "pea")).toBeCloseTo(cashOf(before, "pea") + 36.29, 6);
    await expect(invoke("confirm_plan_occurrence", { planId: DCA, date: "2026-11-05" })).rejects.toMatchObject({ status: 409 });

    await invoke("delete_operation", { operationId: done.operation.id });
    const back = await all(invoke);
    expect(back.due_occurrences!.map((o) => o.plan_id)).toEqual([DCA, AV]);
    expect(sharesOf(back)).toBe(sharesOf(before));
  });

  it("une correction de cours recalcule les parts ; « Pas cette fois » n'écrit aucune opération", async () => {
    const invoke = withPlans();
    const done: ConfirmedOccurrence = await invoke("confirm_plan_occurrence", { planId: DCA, date: "2026-11-05", overrides: { price: 370 } });
    expect(done.operation.request).toMatchObject({ shares: 2, price: 370, fees: 1.9 });
    const ops = (await all(invoke)).operations!.length;
    const skipped = await invoke("skip_plan_occurrence", { planId: AV, date: "2026-11-10" });
    expect(skipped).toEqual({ plan_id: AV, date: "2026-11-10", status: "skipped" });
    const d = await all(invoke);
    expect(d.due_occurrences).toEqual([]);
    expect(d.operations!.length).toBe(ops);
  });

  it("tout confirmer : une requête, tout ou rien", async () => {
    const invoke = withPlans();
    const before = await all(invoke);
    const bad = [{ plan_id: DCA, date: "2026-11-05" }, { plan_id: AV, date: "2026-12-10" }];
    await expect(invoke("confirm_plan_occurrences", { items: bad })).rejects.toMatchObject({ status: 400 });
    expect(await all(invoke)).toEqual(before);
    const done: ConfirmedOccurrence[] = await invoke("confirm_plan_occurrences", {
      items: [{ plan_id: DCA, date: "2026-11-05" }, { profile_id: "camille", plan_id: AV, date: "2026-11-10" }],
    });
    expect(done.map((c) => c.operation.kind)).toEqual(["buy", "deposit"]);
    expect((await all(invoke)).due_occurrences).toEqual([]);
  });

  // S2, comme plan_ops.rs::interest_in : les intérêts de l'année passée au 31/12, dans « Tout confirmer ».
  it("tout confirmer en janvier : les intérêts 2026 du LEP de Sam au 31/12 ; refusés sur un PEA", async () => {
    const invoke = withPlans("2027-01-02");
    const before = cashOf(await invoke("get_all_data", { profileId: "sam" }), "lep");
    const done: ConfirmedOccurrence[] = await invoke("confirm_plan_occurrences", {
      items: [], interest: [{ profile_id: "sam", account_id: "lep", year: 2026, amount: 259.12 }],
    });
    expect(done.map((c) => [c.occurrence, c.operation.kind, c.operation.date])).toEqual([[undefined, "interest", "2026-12-31"]]);
    expect(cashOf(await invoke("get_all_data", { profileId: "sam" }), "lep")).toBeCloseTo(before + 259.12, 6);
    await expect(invoke("confirm_plan_occurrences", { items: [], interest: [{ account_id: "pea", year: 2026, amount: 10 }] }))
      .rejects.toMatchObject({ status: 400 });
  });

  // D1, comme plan_ops.rs::apply_with_confirms : le point confirme l'échéance puis écrit le relevé.
  it("faire le point : l'achat confirmé avec le relevé qui le contient, en une requête ; Annuler défait les deux", async () => {
    const invoke = withPlans();
    const before = await all(invoke);
    const cash = round2(cashOf(before, "pea") + 36.29);
    const releve = { kind: "releve", account_id: "pea", date: TODAY, balance: cash, contribution: 0, deductible: false };
    const confirms = [{ plan_id: DCA, date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } }];
    const created: OperationRecord[] = await invoke("apply_operation", { ops: [releve], confirms });
    expect(created.map((o) => o.kind)).toEqual(["buy", "releve"]);
    const d = await all(invoke);
    expect(sharesOf(d)).toBe(sharesOf(before) + 1);
    expect(d.due_occurrences!.map((o) => o.plan_id)).toEqual([AV]);
    await invoke("apply_operation", { ops: [], replaces: created.map((o) => o.id) });
    const back = await all(invoke);
    expect(sharesOf(back)).toBe(sharesOf(before));
    expect(back.due_occurrences!.map((o) => o.plan_id)).toEqual([DCA, AV]);
    // Une échéance d'un autre profil : refusée, rien d'écrit.
    await expect(invoke("apply_operation", { ops: [releve], confirms: [{ ...confirms[0], profile_id: "sam" }] })).rejects.toMatchObject({ status: 400 });
    expect(sharesOf(await all(invoke))).toBe(sharesOf(before));
  });

  // Revue lot 5, comme plan_ops.rs : déjà comptée, l'échéance se passe ; « Annuler » la remet.
  it("un relevé après l'échéance la dit comptée : refusée à la confirmation, passée puis remise", async () => {
    const invoke = withPlans();
    expect((await all(invoke)).due_occurrences!.every((o) => !o.covered_by && !o.statement_same_day)).toBe(true);
    const cash = cashOf(await all(invoke), "pea");
    await invoke("apply_operation", { ops: [{ kind: "releve", account_id: "pea", date: "2026-11-08", balance: cash, contribution: 0, deductible: false }] });
    const due = (await all(invoke)).due_occurrences!.find((o) => o.plan_id === DCA)!;
    expect(due.covered_by).toEqual({ kind: "statement", date: "2026-11-08" });
    await expect(invoke("confirm_plan_occurrence", { planId: DCA, date: "2026-11-05" })).rejects.toThrow(/déjà dans le relevé du 08\/11\/2026/);
    await invoke("skip_plan_occurrence", { planId: DCA, date: "2026-11-05" });
    expect((await all(invoke)).due_occurrences!.some((o) => o.plan_id === DCA)).toBe(false);
    await invoke("unskip_plan_occurrence", { planId: DCA, date: "2026-11-05" });
    expect((await all(invoke)).due_occurrences!.some((o) => o.plan_id === DCA)).toBe(true);
    await expect(invoke("unskip_plan_occurrence", { planId: DCA, date: "2026-11-05" })).rejects.toMatchObject({ status: 404 });
  });

  it("un relevé le jour même de l'échéance est signalé", async () => {
    const invoke = withPlans();
    const cash = cashOf(await all(invoke), "av");
    await invoke("apply_operation", { ops: [{ kind: "releve", account_id: "av", date: "2026-11-10", balance: cash, contribution: 0, deductible: false }] });
    const due = (await all(invoke)).due_occurrences!.find((o) => o.plan_id === AV)!;
    expect(due).toMatchObject({ statement_same_day: true });
    expect(due.covered_by).toBeUndefined();
  });

  it("la ligne ouverte par un achat part avec lui : son plan aussi", async () => {
    const invoke = withPlans();
    const [opened] = await invoke("apply_operation", {
      ops: [{ kind: "buy", account_id: "pea", date: TODAY, new_line: { ticker: "WLD.PA", label: "World" }, shares: 1, price: 100, deposit: 100, paid: true }],
    });
    const line = (await all(invoke)).positions.find((p) => p.ticker === "WLD.PA")!.id;
    const plan: RecurringPlan = await invoke("add_plan", {
      plan: { account_id: "pea", kind: "buy", amount: 100, day_of_month: 12, start_date: TODAY, position_id: line, fees: { fixed: 0, pct: 0, min: 0 } },
    });
    await invoke("delete_operation", { operationId: opened.id });
    const d = await all(invoke);
    expect(d.positions.some((p) => p.id === line)).toBe(false);
    expect(d.plans!.some((p) => p.id === plan.id)).toBe(false);
  });

  it("créer, mettre en pause, reprendre, supprimer ; la ligne supprimée emporte son plan", async () => {
    const invoke = withPlans();
    const fields: PlanFields = {
      account_id: "pea", kind: "buy", amount: 800, day_of_month: 0, start_date: "2026-10-01", position_id: CW8, fees: { fixed: 0, pct: 0, min: 0 },
    };
    await expect(invoke("add_plan", { plan: { ...fields, position_id: undefined } })).rejects.toThrow(/choisis une ligne/);
    await expect(invoke("add_plan", { plan: { ...fields, fees: { preset: "linxea-spirit-2", fixed: 0, pct: 0, min: 0 } } })).rejects.toThrow(/pas pour ce compte/);
    const plan: RecurringPlan = await invoke("add_plan", { plan: fields });
    expect((await all(invoke)).due_occurrences!.filter((o) => o.plan_id === plan.id).map((o) => o.date)).toEqual(["2026-10-31"]);
    await invoke("update_plan", { planId: plan.id, plan: { ...fields, paused: true } });
    expect((await all(invoke)).due_occurrences!.some((o) => o.plan_id === plan.id)).toBe(false);
    const resumed: RecurringPlan = await invoke("update_plan", { planId: plan.id, plan: fields });
    expect(resumed.start_date).toBe(TODAY);
    await invoke("delete_plan", { planId: plan.id });
    await expect(invoke("delete_plan", { planId: plan.id })).rejects.toMatchObject({ status: 404 });
    await invoke("skip_plan_occurrence", { planId: DCA, date: "2026-11-05" });
    await invoke("delete_position", { positionId: CW8 });
    const d = await all(invoke);
    expect(d.plans!.map((p) => p.id)).toEqual([AV]);
    const bundle = await invoke("export_data");
    expect(bundle.schema_version).toBe(4);
    expect(bundle.data.camille.plans.map((p: RecurringPlan) => p.id)).toEqual([AV]);
    expect(bundle.data.camille.plan_occurrences).toEqual([]);
  });
});

describe("démo : abonnements", () => {
  const withSubs = () => createDemoInvoke({ ...seed(), subscriptions: DEMO_SUBSCRIPTIONS }, { today: () => TODAY });

  it("ceux du foyer fictif, chacun dans le profil qui l'a saisi", async () => {
    const invoke = withSubs();
    const camille: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(camille.subscriptions!.map((s) => s.label)).toContain("Netflix");
    expect(sam.subscriptions!.map((s) => s.label)).toContain("Amazon Prime");
    expect(camille.subscriptions!.length + sam.subscriptions!.length).toBe(DEMO_SUBSCRIPTIONS.length);
    expect(camille.subscriptions!.find((s) => s.id === "demo-abo-box")).toMatchObject({ shared: true, every_months: 1 });
  });

  it("ajouter, modifier, supprimer : comme le serveur, refus compris", async () => {
    const invoke = withSubs();
    const fields = { label: "  Canal+ ", amount: 24.994, every_months: 1, debit_date: TODAY, shared: false };
    const created: Subscription = await invoke("add_subscription", { profileId: "sam", subscription: fields });
    expect([created.label, created.amount]).toEqual(["Canal+", 24.99]);
    await expect(invoke("add_subscription", { subscription: { ...fields, label: " " } })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("add_subscription", { subscription: { ...fields, amount: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("add_subscription", { subscription: { ...fields, every_months: 5 } })).rejects.toMatchObject({ status: 400 });
    const edited: Subscription = await invoke("update_subscription", {
      profileId: "sam", subscriptionId: created.id, subscription: { ...fields, every_months: 12 },
    });
    expect(edited.every_months).toBe(12);
    await invoke("delete_subscription", { profileId: "sam", subscriptionId: created.id });
    await expect(invoke("delete_subscription", { profileId: "sam", subscriptionId: created.id })).rejects.toMatchObject({ status: 404 });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(sam.subscriptions!.some((s) => s.label === "Canal+")).toBe(false);
  });
});

// Projets (format 9) : mis de côté dans l'interface (27/11/2026) ; la démo
// garde les commandes du serveur.
describe("démo : projets", () => {
  const PROJECTS = [
    { profile_id: "camille", id: "p-apport", fields: { label: "Apport maison", amount: 100_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2028-03", shared: true, keeps_value: true } },
  ];
  const withProjects = () =>
    createDemoInvoke({ ...seed(), projects: PROJECTS, reserves: { camille: 5_000, sam: 5_000 } }, { today: () => TODAY });

  it("posés au démarrage, chacun dans le profil qui l'a saisi, et la réserve de chacun", async () => {
    const invoke = withProjects();
    const camille: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(camille.projects!.find((p) => p.label === "Apport maison")).toMatchObject({ shared: true, keeps_value: true });
    expect(sam.projects ?? []).toEqual([]);
    expect(camille.project_reserve).toBe(5_000);
  });

  it("ajouter, modifier, supprimer, régler la réserve : comme le serveur, refus compris", async () => {
    const invoke = withProjects();
    const fields = { label: "  Vélo cargo ", amount: 3_000.004, month: "2027-04", shared: false, keeps_value: false };
    const created: Project = await invoke("add_project", { profileId: "sam", project: fields });
    expect([created.label, created.amount]).toEqual(["Vélo cargo", 3_000]);
    await expect(invoke("add_project", { project: { ...fields, label: " " } })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("add_project", { project: { ...fields, amount: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("add_project", { project: { ...fields, month: "2027-13" } })).rejects.toMatchObject({ status: 400 });
    const edited: Project = await invoke("update_project", { profileId: "sam", projectId: created.id, project: { ...fields, month: "2027-06" } });
    expect(edited.month).toBe("2027-06");
    await invoke("delete_project", { profileId: "sam", projectId: created.id });
    await expect(invoke("delete_project", { profileId: "sam", projectId: created.id })).rejects.toMatchObject({ status: 404 });
    expect(await invoke("set_project_reserve", { profileId: "sam", amount: 2_500.004 })).toBe(2_500);
    await expect(invoke("set_project_reserve", { profileId: "sam", amount: -1 })).rejects.toMatchObject({ status: 400 });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(sam.projects!.some((p) => p.label === "Vélo cargo")).toBe(false);
    expect(sam.project_reserve).toBe(2_500);
  });

  it("set_pinned_project : l'épingle revient dans get_all_data, son propre projet sans profil", async () => {
    const invoke = withProjects();
    const mine: Project = await invoke("add_project", { profileId: "sam", project: { label: "Vélo", amount: 1_000, kind: "other", notary_rate: null, loan: null, sale: null, month: null, shared: false, keeps_value: true } });
    expect(await invoke("set_pinned_project", { profileId: "sam", pin: { project_profile_id: "sam", project_id: mine.id } })).toEqual({ project_profile_id: null, project_id: mine.id });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(sam.pinned_project).toEqual({ project_profile_id: null, project_id: mine.id });
    await expect(invoke("set_pinned_project", { profileId: "sam", pin: { project_profile_id: null, project_id: "nope" } })).rejects.toMatchObject({ status: 404 });
    expect(await invoke("set_pinned_project", { profileId: "sam", pin: null })).toBeNull();
    expect(((await invoke("get_all_data", { profileId: "sam" })) as DashboardData).pinned_project ?? null).toBeNull();
  });

  it("un bien sans prix mais avec un mois est accepté, frais de notaire 7,5 % par défaut", async () => {
    const invoke = withProjects();
    const home: Project = await invoke("add_project", {
      profileId: "sam",
      project: { label: "Maison", amount: null, kind: "property", notary_rate: null, loan: null, sale: null, month: "2029-06", shared: false, keeps_value: true },
    });
    expect(home).toMatchObject({ amount: null, kind: "property", notary_rate: 0.075 });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(sam.projects!.find((p) => p.id === home.id)).toMatchObject({ amount: null, month: "2029-06", notary_rate: 0.075 });
  });

  it("un projet « other » avec un crédit est refusé", async () => {
    const invoke = withProjects();
    const loan = { rate: 0.04, months: 240, payment: 1_000, principal: null };
    await expect(
      invoke("add_project", { profileId: "sam", project: { label: "Voiture", amount: 5_000, kind: "other", notary_rate: null, loan, sale: null, month: null, shared: false, keeps_value: true } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("un projet sans date est conservé par défaut et garde son état une fois terminé", async () => {
    const invoke = withProjects();
    const trip: Project = await invoke("add_project", { profileId: "sam", project: { label: "Voyage", amount: 3_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: null, shared: false } as never });
    expect([trip.month, trip.keeps_value, trip.status, trip.done_at]).toEqual([null, true, "active", null]);
    await invoke("finish_project", { profileId: "sam", projectId: trip.id, request: { spent: false, date: TODAY, withdrawals: [] } });
    const edited: Project = await invoke("update_project", {
      profileId: "sam", projectId: trip.id, project: { label: "Voyage Japon", amount: 3_500, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2027-04", shared: false, keeps_value: true },
    });
    expect([edited.status, edited.done_at]).toEqual(["done", TODAY]);
  });

  it("project parts and finish behave like the server", async () => {
    const invoke = withProjects();
    const part = (account_id: string, base_month = "2026-11") => ({ account_id, base_amount: 1_000, base_month, monthly: 200 });
    const stored: ProjectPart[] = await invoke("set_project_parts", {
      profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part("livret-a"), { ...part("lep"), base_amount: 0, monthly: 0 }],
    });
    expect(stored.map((p) => [p.project_profile_id, p.project_id, p.account_id, p.base_amount])).toEqual([["camille", "p-apport", "livret-a", 1_000]]);
    const samData: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(samData.project_parts).toHaveLength(1);

    const solo: Project = await invoke("add_project", {
      profileId: "camille", project: { label: "Montre", amount: 5_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2027-01", shared: false, keeps_value: true },
    });
    const refused = [
      [{ profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part("pea")] }, 404],
      [{ profileId: "sam", projectProfileId: "camille", projectId: "zzz", parts: [part("livret-a")] }, 404],
      [{ profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part("livret-a", "2026-13")] }, 400],
      [{ profileId: "sam", projectProfileId: "camille", projectId: solo.id, parts: [part("livret-a")] }, 400],
      [{ profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part("livret-a"), part("livret-a")] }, 400],
    ] as const;
    for (const [args, status] of refused) await expect(invoke("set_project_parts", args)).rejects.toMatchObject({ status });

    const before: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const tooMuch = { spent: true, date: TODAY, withdrawals: [{ profile_id: "camille", account_id: "livret-a", amount: 10 }, { profile_id: "sam", account_id: "livret-a", amount: 10_000_000 }] };
    await expect(invoke("finish_project", { profileId: "camille", projectId: "p-apport", request: tooMuch })).rejects.toMatchObject({ status: 409 });
    const after: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    expect(after.entries).toHaveLength(before.entries.length);
    expect(after.projects!.find((p) => p.id === "p-apport")!.status).toBe("active");

    const spent = { spent: true, date: TODAY, withdrawals: [{ profile_id: "camille", account_id: "livret-a", amount: 100 }, { profile_id: "sam", account_id: "livret-a", amount: 50 }] };
    const done: Project = await invoke("finish_project", { profileId: "camille", projectId: "p-apport", request: spent });
    expect([done.status, done.done_at]).toEqual(["done", TODAY]);
    for (const [pid, amount] of [["camille", 100], ["sam", 50]] as const) {
      const d: DashboardData = await invoke("get_all_data", { profileId: pid });
      const e = d.entries.find((x) => x.account_id === "livret-a" && x.date === TODAY && x.contribution === -amount);
      expect(e, pid).toBeDefined();
    }
    await expect(invoke("finish_project", { profileId: "camille", projectId: "p-apport", request: { spent: false, date: TODAY, withdrawals: [] } }))
      .rejects.toMatchObject({ status: 400 });
  });

  it("un projet qui n'est plus commun libère l'argent de l'autre ; un compte supprimé emporte ses parts", async () => {
    const invoke = withProjects();
    const part = (account_id: string) => ({ account_id, base_amount: 500, base_month: "2026-11", monthly: 0 });
    await invoke("set_project_parts", { profileId: "camille", projectProfileId: "camille", projectId: "p-apport", parts: [part("livret-a")] });
    await invoke("set_project_parts", { profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part("livret-a")] });
    await invoke("update_project", {
      profileId: "camille", projectId: "p-apport", project: { label: "Apport maison", amount: 100_000, kind: "other" as const, notary_rate: null, loan: null, sale: null, month: "2028-03", shared: false, keeps_value: true },
    });
    const sam: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(sam.project_parts ?? []).toEqual([]);
    const camilleData: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    expect(camilleData.project_parts).toHaveLength(1);
    await invoke("delete_account", { profileId: "camille", accountId: "livret-a" });
    const after: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    expect(after.project_parts ?? []).toEqual([]);
  });

  it("un objectif patrimoine n'a pas de parts : refusées, et retirées partout quand un projet le devient (project_ops.rs)", async () => {
    const invoke = withProjects();
    const part = { account_id: "livret-a", base_amount: 500, base_month: "2026-11", monthly: 0 };
    const nw = { label: "Le million", amount: 1_000_000, kind: "net_worth" as const, notary_rate: null, loan: null, sale: null, month: null, shared: true, keeps_value: true };
    const goal: Project = await invoke("add_project", { profileId: "camille", project: nw });
    await expect(invoke("set_project_parts", { profileId: "camille", projectProfileId: "camille", projectId: goal.id, parts: [] })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("set_project_parts", { profileId: "sam", projectProfileId: "camille", projectId: goal.id, parts: [part] })).rejects.toMatchObject({ status: 400 });

    await invoke("set_project_parts", { profileId: "camille", projectProfileId: "camille", projectId: "p-apport", parts: [part] });
    await invoke("set_project_parts", { profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part] });
    await invoke("update_project", { profileId: "camille", projectId: "p-apport", project: { ...nw, label: "Apport maison" } });
    for (const pid of ["camille", "sam"]) {
      const d: DashboardData = await invoke("get_all_data", { profileId: pid });
      expect(d.project_parts ?? [], pid).toEqual([]);
    }
  });

  it("la revente vise un bien du profil indiqué dont il détient une part ; un nom illisible est refusé ; crédit au centime", async () => {
    const invoke = withProjects();
    const APPART = "f838201f-5db6-5e16-a89e-a50bfc01f9c7";
    const loan = { rate: 0.04, months: 300, payment: 2_000.004, principal: null };
    const house = { label: "Maison", amount: null, kind: "property" as const, notary_rate: null, loan, sale: { profile_id: "camille", property_id: APPART }, month: "2029-06", shared: false, keeps_value: true };
    const ok: Project = await invoke("add_project", { profileId: "camille", project: house });
    expect(ok.loan).toEqual({ rate: 0.04, months: 300, payment: 2_000, principal: null });
    for (const sale of [{ profile_id: "camille", property_id: "nope" }, { profile_id: "inconnu", property_id: APPART }]) {
      await expect(invoke("add_project", { profileId: "camille", project: { ...house, sale } })).rejects.toMatchObject({ status: 400 });
      await expect(invoke("update_project", { profileId: "camille", projectId: ok.id, project: { ...house, sale } })).rejects.toMatchObject({ status: 400 });
    }
    await expect(invoke("add_project", { profileId: "camille", project: { ...house, loan: { ...loan, payment: 0.001 } } })).rejects.toMatchObject({ status: 400 });
    await expect(invoke("add_project", { profileId: "camille", project: { ...house, label: "Mai\u0007son" } })).rejects.toMatchObject({ status: 400 });
  });

  it("supprimer un projet commun retire ses parts dans chaque profil", async () => {
    const invoke = withProjects();
    const part = { account_id: "livret-a", base_amount: 500, base_month: "2026-11", monthly: 0 };
    await invoke("set_project_parts", { profileId: "camille", projectProfileId: "camille", projectId: "p-apport", parts: [part] });
    await invoke("set_project_parts", { profileId: "sam", projectProfileId: "camille", projectId: "p-apport", parts: [part] });
    await invoke("delete_project", { profileId: "camille", projectId: "p-apport" });
    for (const pid of ["camille", "sam"]) {
      const d: DashboardData = await invoke("get_all_data", { profileId: pid });
      expect(d.project_parts ?? [], pid).toEqual([]);
    }
  });
});

describe("démo : projets posés au démarrage", () => {
  it("camille : 4 projets (dont la maison), 3 parts, réserve 15 000 € ; sam : une part sur le projet commun de camille, rien ne manque", async () => {
    const invoke = createDemoInvoke({ ...seed(), ...demoProjects(TODAY) }, { today: () => TODAY });
    const c: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const s: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(c.projects!.map((p) => p.label)).toEqual(["Montre", "Voyage", "Cuisine", "Maison"]);
    expect(c.projects!.find((p) => p.label === "Voyage")!.month).toBeNull();
    expect(c.projects!.find((p) => p.label === "Cuisine")!.shared).toBe(true);
    expect(c.project_parts).toHaveLength(3);
    expect(c.project_reserve).toBe(15_000);
    expect(s.project_parts!.map((p) => p.project_profile_id)).toEqual(["camille"]);
    const { projectsView } = await import("../../utils/projects");
    const { toPerson } = await import("../../components/objectifs/useProjectsView");
    const view = projectsView([toPerson("camille", c), toPerson("sam", s)], TODAY);
    expect(Object.values(view.people).map((p) => p.shortfall)).toEqual([
      { livrets: 0, byAccount: {} }, { livrets: 0, byAccount: {} },
    ]);
  });
});

describe("démo : la maison et l'objectif patrimoine", () => {
  const withDemo = () => createDemoInvoke({ ...seed(), ...demoProjects(TODAY) }, { today: () => TODAY });

  it("camille : maison épinglée à +30 mois, crédit 2 000 € / 4 % / 25 ans, revente de son bien ; sam : objectif patrimoine épinglé", async () => {
    const invoke = withDemo();
    const c: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const s: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    const house = c.projects!.find((p) => p.label === "Maison")!;
    expect(house).toMatchObject({
      kind: "property", amount: null, notary_rate: 0.075, shared: false,
      loan: { rate: 0.04, months: 300, payment: 2_000, principal: null },
      sale: { profile_id: "camille" },
    });
    const m = TODAY.slice(0, 7);
    const i = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + 30;
    expect(house.month).toBe(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
    expect(c.properties.some((p) => p.id === house.sale!.property_id)).toBe(true);
    expect(c.pinned_project).toEqual({ project_profile_id: null, project_id: house.id });
    expect(c.projects!.filter((p) => p.label !== "Maison").every((p) => p.kind === "other")).toBe(true);
    const goal = s.projects!.find((p) => p.id === "objectif-patrimoine")!;
    expect(goal).toMatchObject({ kind: "net_worth", label: "Objectif patrimoine", amount: 200_000, month: "2033-12", loan: null, sale: null });
    expect(s.pinned_project).toEqual({ project_profile_id: null, project_id: "objectif-patrimoine" });
    expect(c.ultimate_target).toEqual({ amount: 250_000, target_date: "2032-12-31" });
  });

  it("set_pinned_project refuse un projet terminé", async () => {
    const invoke = withDemo();
    await invoke("finish_project", { profileId: "camille", projectId: "demo-projet-voyage", request: { date: TODAY, spent: false, withdrawals: [] } });
    await expect(invoke("set_pinned_project", { profileId: "camille", pin: { project_profile_id: null, project_id: "demo-projet-voyage" } })).rejects.toMatchObject({ status: 400 });
  });

  it("supprimer ou terminer son projet épinglé lâche l'épingle", async () => {
    const invoke = withDemo();
    const pinned = async (pid: string) => ((await invoke("get_all_data", { profileId: pid })) as DashboardData).pinned_project ?? null;
    await invoke("delete_project", { profileId: "sam", projectId: "objectif-patrimoine" });
    expect(await pinned("sam")).toBeNull();
    const c: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    const house = c.projects!.find((p) => p.label === "Maison")!;
    await invoke("finish_project", { profileId: "camille", projectId: house.id, request: { date: TODAY, spent: false, withdrawals: [] } });
    expect(await pinned("camille")).toBeNull();
  });
});

describe("démo : Marchés", () => {
  const market = () => createDemoInvoke({ ...seed(), ...demoMarket(TODAY) }, { today: () => TODAY });

  it("suivre, ne plus suivre, alertes : comme le serveur", async () => {
    const invoke = market();
    const before: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    const n = before.watchlist!.length;
    const item = await invoke("follow_stock", { profileId: "sam", ticker: " OR.PA ", label: " L'Oréal " });
    expect(item).toMatchObject({ ticker: "OR.PA", label: "L'Oréal", added_at: TODAY });
    await expect(invoke("follow_stock", { profileId: "sam", ticker: "OR.PA", label: "L'Oréal" })).rejects.toMatchObject({ status: 409 });
    for (let i = n + 1; i < 20; i++) await invoke("follow_stock", { profileId: "sam", ticker: `T${i}.PA`, label: "Titre" });
    await expect(invoke("follow_stock", { profileId: "sam", ticker: "X.PA", label: "Un de trop" })).rejects.toMatchObject({ status: 409 });
    await expect(invoke("set_price_alert", { profileId: "sam", ticker: "OR.PA", direction: "below", price: 0 })).rejects.toMatchObject({ status: 400 });
    await invoke("set_price_alert", { profileId: "sam", ticker: "OR.PA", direction: "above", price: 400 });
    await invoke("set_price_alert", { profileId: "sam", ticker: "MC.PA", direction: "below", price: 500 });
    await invoke("follow_stock", { profileId: "sam", ticker: "MC.PA", label: "LVMH" }).catch(() => undefined);
    await invoke("unfollow_stock", { profileId: "sam", ticker: "OR.PA" });
    const after: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(after.price_alerts!.map((a) => a.ticker)).toEqual(["SU.PA", "MC.PA"]);
    await expect(invoke("unfollow_stock", { profileId: "sam", ticker: "OR.PA" })).rejects.toMatchObject({ status: 404 });
    await expect(invoke("delete_price_alert", { profileId: "sam", ticker: "OR.PA" })).rejects.toMatchObject({ status: 404 });
  });

  it("une ligne vendue ne garde pas l'alerte ; un seuil arrondi à zéro est refusé", async () => {
    const base = seed();
    const samSold = structuredClone(base.data.sam);
    samSold.positions = samSold.positions.map((p) => (p.ticker === "MC.PA" ? { ...p, shares: 0 } : p));
    const invoke = createDemoInvoke({ ...base, data: { ...base.data, sam: samSold }, ...demoMarket(TODAY) }, { today: () => TODAY });
    await invoke("follow_stock", { profileId: "sam", ticker: "MC.PA", label: "LVMH" }).catch(() => undefined);
    await invoke("set_price_alert", { profileId: "sam", ticker: "MC.PA", direction: "below", price: 500 });
    await invoke("unfollow_stock", { profileId: "sam", ticker: "MC.PA" });
    const after: DashboardData = await invoke("get_all_data", { profileId: "sam" });
    expect(after.price_alerts!.some((a) => a.ticker === "MC.PA")).toBe(false);
    await expect(invoke("set_price_alert", { profileId: "sam", ticker: "MC.PA", direction: "below", price: 0.00001 })).rejects.toMatchObject({ status: 400 });
  });

  it("des bougies stables jusqu'au jour de la démo, et les cours des titres suivis", async () => {
    const invoke = market();
    const a = await invoke("get_candles", { ticker: "SU.PA" });
    const b = await invoke("get_candles", { ticker: "SU.PA" });
    expect(a).toEqual(b);
    expect(a.candles.length).toBeGreaterThan(240);
    expect(a.candles.at(-1)!.date <= TODAY).toBe(true);
    for (const c of a.candles) expect(c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close)).toBe(true);
    const camille: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    expect(camille.watchlist!.map((w) => w.ticker)).toEqual(["SU.PA", "TTE.PA", "ESE.PA", "ASML.AS"]);
    expect(camille.market_quotes!["SU.PA"].price).toBeCloseTo(a.candles.at(-1)!.close, 6);
    const tte = camille.price_alerts!.find((x) => x.ticker === "TTE.PA")!;
    expect(camille.market_quotes!["TTE.PA"].price).toBeLessThan(tte.price);
  });
});
