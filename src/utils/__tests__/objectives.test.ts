import { describe, it, expect } from "vitest";
import type { Account, DashboardData } from "../../types";
import { annualObjectives, annualPace, goalModel, goalSentence, goalTone, paceTone, progressLabel } from "../objectives";
import { decompose } from "../growth";
import { mergeProfiles } from "../mergeProfiles";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";

const acc = (id: string, target: number, extra: Partial<Account> = {}): Account => ({
  id, label: id, initial_balance: 0, target, color: "", target_history: {}, envelope_type: "pea", ...extra,
});

describe("annualObjectives (calc03 / ux-d08)", () => {
  it("base = valeur tenue au 1er janvier (titres valorisés), un seul pourcentage", () => {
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
    // Un seul solde : le dépassement compte dans la progression.
    expect(s.total).toMatchObject({ planned: 8665, done: 9354, remaining: 0, reached: true });
    expect(s.total?.pct).toBeCloseTo(107.95, 1);
  });

  it("un seul solde : l'avance d'un compte compense le retard d'un autre", () => {
    // Régis (30/11) : être au-dessus de sa cible, c'est permis, mais ça compte.
    const h = (base: number, now: number) => [{ date: "2025-12-31", total: base }, { date: "2026-11-10", total: now }];
    const s = annualObjectives(
      {
        accounts: [acc("a", 1000), acc("b", 2000), acc("lep", 10000, { envelope_type: "lep" })],
        entries: [],
        account_history: { a: h(500, 1300), b: h(1000, 1500), lep: h(10300, 10300) },
      },
      2026,
    );
    // Σ cibles 13 000, Σ au 1er janvier 11 800, Σ aujourd'hui 13 100.
    expect(s.total).toMatchObject({ target: 13000, base: 11800, current: 13100, planned: 1200, done: 1300, remaining: 0, reached: true });
    expect(s.total).not.toHaveProperty("beyond");
  });

  it("un compte au-dessus de sa cible qui baisse : sa baisse compte (plus de « non compté »)", () => {
    const h = (base: number, now: number) => [{ date: "2025-12-31", total: base }, { date: "2026-11-10", total: now }];
    const s = annualObjectives(
      {
        accounts: [acc("pea", 5000), acc("lep", 10000, { envelope_type: "lep" })],
        entries: [],
        account_history: { pea: h(1000, 1800), lep: h(12000, 10929) },
      },
      2026,
    );
    const t = s.total!;
    expect(t).toMatchObject({ planned: 2000, done: -271, remaining: 2271, reached: false });
    expect(t.done + t.remaining).toBe(t.planned);
    expect(t.pct).toBeCloseTo(-13.55, 2);
    // La ligne du compte garde sa cible : au-dessus, donc atteinte, sans % absurde.
    expect(s.rows[1]).toMatchObject({ done: -1071, pct: null, reached: true });
  });

  it("même base et même effet marché que la décomposition de l'année (decompose, 2026)", () => {
    // Le crypto valait 16 € de plus au 1er janvier qu'au 31 décembre : l'objectif
    // partait du 31, la décomposition du 1er. Une seule définition.
    const r = mergeProfiles([
      { profileId: "camille", data: camilleJson as unknown as DashboardData },
      { profileId: "sam", data: samJson as unknown as DashboardData },
    ]);
    if (!r.ok) throw new Error("fusion impossible");
    const data = r.data;
    const s = annualObjectives({ accounts: data.accounts, entries: data.entries, account_history: data.account_history, projection: data.projection }, 2026);
    const b = decompose(data, "2026-01-01", "2026-12-31");
    for (const row of s.rows) {
      const a = b.perAccount.find((x) => x.accountId === row.accountId);
      if (!a) continue;
      expect([row.accountId, row.base]).toEqual([row.accountId, a.start + a.ajoute]);
      expect([row.accountId, row.saved]).toEqual([row.accountId, a.versements]);
      expect(row.done - row.saved).toBeCloseTo(a.marche, 6);
    }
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
    expect(s.total).toMatchObject({ target: 1000, planned: -1000, remaining: 0, reached: true, pct: null });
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

describe("rythme de l'année (couleur de « +X / Y »)", () => {
  it("paceTone : atteint au rythme actuel, proche (il manque ≤ 10 % du prévu), loin", () => {
    expect(paceTone(16200, 16162, 16162)).toBe("ok");
    expect(paceTone(16162, 16162, 16162)).toBe("ok");
    expect(paceTone(14600, 16162, 16162)).toBe("near"); // manque 1 562 ≤ 1 616
    expect(paceTone(14500, 16162, 16162)).toBe("far"); // manque 1 662
    // Prévu nul ou négatif : rien n'est « proche », c'est atteint ou loin.
    expect(paceTone(900, 1000, -500)).toBe("far");
  });

  it("annualPace : le rythme de la projection (versements + gains moyens) des seuls comptes visés, prolongé au 31 décembre", () => {
    const h = (base: number, now: number) => [{ date: "2025-12-31", total: base }, { date: "2026-11-10", total: now }];
    const summary = annualObjectives(
      {
        accounts: [acc("pea", 20000), acc("lep", 10000, { envelope_type: "lep" }), acc("cto", 0)],
        entries: [],
        account_history: { pea: h(10000, 18000), lep: h(8000, 9000), cto: h(5000, 6000) },
      },
      2026,
    );
    const pa = (account_id: string, monthly_avg_contribution: number, monthly_avg_gain: number) => ({
      account_id, current_balance: 0, target: 0, monthly_avg_contribution, monthly_avg_gain, estimated_target_date: null, on_track: false,
    });
    const projection = {
      per_account: [pa("pea", 600, 150), pa("lep", 100, 20), pa("cto", 5000, 0)],
      total_current: 0, total_target: 0, estimated_target_date: null,
    };
    // 30/11 → 31/12 : 31 jours, soit 31 / 30,4375 mois. Le CTO, sans objectif, ne compte pas.
    const p = annualPace(summary, projection, "2026-11-30");
    expect(p.monthly).toBe(870);
    expect(p.expected).toBeCloseTo(27000 + 870 * (31 / 30.4375), 6);
    // Visé 30 000, prévu 12 000 : il manquera ≈ 2 114 > 1 200.
    expect(p.tone).toBe("far");
    expect(annualPace(summary, projection, "2026-03-01").tone).toBe("ok");
  });

  it("annualPace : déjà atteint, c'est vert ; sans projection, le rythme est nul", () => {
    const summary = annualObjectives(
      { accounts: [acc("pea", 1000)], entries: [], account_history: { pea: [{ date: "2025-12-31", total: 500 }, { date: "2026-06-01", total: 1200 }] } },
      2026,
    );
    expect(annualPace(summary, null, "2026-06-02")).toMatchObject({ monthly: 0, expected: 1200, tone: "ok" });
  });
});

describe("goalSentence (calc09)", () => {
  const now = new Date(2026, 10, 12);
  it("une phrase : date d'atteinte, mode, et écart à l'échéance", () => {
    expect(goalSentence({ paceMonths: 20, deadlineMonths: 45, rate: null, now }).text).toBe(
      // L'échéance est affichée à côté de la phrase : pas redite entre parenthèses.
      "Atteint vers juil. 2028 au rythme actuel, 2 ans 1 mois avant l'échéance.",
    );
    expect(goalSentence({ paceMonths: 60, deadlineMonths: 45, rate: 0.04, rateLabel: "4 %/an", now })).toEqual({
      text: "Atteint vers nov. 2031 avec 4 %/an, 15 mois après l'échéance.",
      tone: "late",
    });
    expect(goalSentence({ paceMonths: 20, deadlineMonths: null, rate: null, now }).text).toBe("Atteint vers juil. 2028 au rythme actuel.");
  });

  it("déjà atteint, ou hors d'atteinte", () => {
    expect(goalSentence({ paceMonths: 0, deadlineMonths: 10, rate: null, now })).toEqual({ text: "Objectif atteint.", tone: "reached" });
    expect(goalSentence({ paceMonths: null, deadlineMonths: null, rate: null, now }).tone).toBe("none");
  });

  it("sans le mode (page Objectifs : le taux est dans la ligne Hypothèses, juste dessous)", () => {
    expect(goalSentence({ paceMonths: 20, deadlineMonths: 45, rate: 0.04, rateLabel: "4 %/an", now, how: false }).text).toBe(
      "Atteint vers juil. 2028, 2 ans 1 mois avant l'échéance.",
    );
    expect(goalSentence({ paceMonths: 20, deadlineMonths: null, rate: null, now, how: false }).text).toBe("Atteint vers juil. 2028.");
    expect(goalSentence({ paceMonths: null, deadlineMonths: 30, rate: null, now, how: false }).text).toBe("Hors d'atteinte d'ici mai 2029.");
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

describe("goalTone : la couleur de l'objectif long terme (même règle que l'année)", () => {
  const projection = (monthly: number) => ({
    per_account: [{ account_id: "a", current_balance: 0, target: 0, monthly_avg_contribution: monthly, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
    total_current: 0, total_target: 0, estimated_target_date: null,
  });
  const model = (monthly: number, target_date: string | null, total = 40000) =>
    goalModel({
      target: { amount: 100000, target_date }, netWorth: { total, total_savings: total, total_equity: 0 },
      projection: projection(monthly), properties: [], propertyUpdates: [], rate: null, now: new Date(2026, 10, 12),
    });
  it("atteint avant l'échéance : vert ; il manquera ≤ 10 % du chemin à faire : ambre ; au-delà : rouge", () => {
    // 45 mois jusqu'au 31/08/2030 ; 60 000 à faire.
    expect(goalTone(model(1500, "2030-08-31"))).toBe("ok"); // 67 500 en 45 mois
    expect(goalTone(model(1250, "2030-08-31"))).toBe("near"); // 56 250 : manque 3 750 ≤ 6 000
    expect(goalTone(model(1000, "2030-08-31"))).toBe("far"); // 45 000 : manque 15 000
  });
  it("sans échéance : vert s'il est atteignable, rouge sinon ; déjà atteint : vert", () => {
    expect(goalTone(model(500, null))).toBe("ok");
    expect(goalTone(model(0, null))).toBe("far");
    expect(goalTone(model(0, "2027-01-31", 120000))).toBe("ok");
  });
});
