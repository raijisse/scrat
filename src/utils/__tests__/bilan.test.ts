import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../types";
import camilleJson from "./fixtures/camille.all.json";
import samJson from "./fixtures/sam.all.json";
import { mergeProfiles } from "../mergeProfiles";
import { decompose, splitParts, valueAt } from "../growth";
import { bilanWindow, bilanYears, computeBilan, januaryBilanYear, monthTitle, perTaxSaving } from "../bilan";
import type { Household, TaxSaving } from "../../types";

// Foyer FICTIF de démo (Camille & Sam) : historique du 3 janvier 2025 au 11 novembre 2026.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const TODAY = "2026-11-25";
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();

describe("bilanWindow", () => {
  const h = [{ date: "2025-01-03" }, { date: "2026-11-11" }];
  it("part du 31 décembre de l'année d'avant quand l'historique la couvre", () => {
    expect(bilanWindow([{ date: "2024-06-01" }], 2025, TODAY)).toEqual({
      year: 2025, from: "2024-12-31", to: "2025-12-31", startsLate: false, ongoing: false,
    });
  });
  it("part du premier jour suivi quand l'historique commence pendant l'année", () => {
    expect(bilanWindow(h, 2025, TODAY)).toMatchObject({ from: "2025-01-03", to: "2025-12-31", startsLate: true, ongoing: false });
  });
  it("s'arrête à aujourd'hui pour l'année en cours", () => {
    expect(bilanWindow(h, 2026, TODAY)).toMatchObject({ from: "2025-12-31", to: TODAY, startsLate: false, ongoing: true });
  });
  it("rien pour une année future, d'avant l'historique, ou sans historique", () => {
    expect(bilanWindow(h, 2027, TODAY)).toBeNull();
    expect(bilanWindow(h, 2024, TODAY)).toBeNull();
    expect(bilanWindow([], 2025, TODAY)).toBeNull();
  });
  it("les années couvertes, la plus récente d'abord", () => {
    expect(bilanYears(h, TODAY)).toEqual([2026, 2025]);
  });
});

describe("januaryBilanYear — le point de janvier propose l'année écoulée", () => {
  const h = [{ date: "2025-01-03" }];
  it("en janvier : l'année d'avant", () => {
    expect(januaryBilanYear("2026-01-04", h)).toBe(2025);
  });
  it("hors janvier : rien", () => {
    expect(januaryBilanYear("2026-02-01", h)).toBeNull();
    expect(januaryBilanYear("2025-12-31", h)).toBeNull();
  });
  it("rien si l'historique ne couvre pas l'année écoulée", () => {
    expect(januaryBilanYear("2025-01-10", [{ date: "2025-01-03" }])).toBeNull();
  });
});

describe("computeBilan — profil", () => {
  const b = computeBilan(camille, 2025, TODAY)!;

  it("départ et arrivée : les valeurs tenues aux bornes", () => {
    expect(b.start).toBeCloseTo(valueAt(camille.history, "2025-01-03"), 6);
    expect(b.end).toBeCloseTo(valueAt(camille.history, "2025-12-31"), 6);
  });

  it("la variation se décompose comme partout ailleurs (decompose + splitParts)", () => {
    expect(b.parts).toEqual(splitParts(decompose(camille, "2025-01-03", "2025-12-31", TODAY)));
    expect(b.parts.epargne + b.parts.pret + b.parts.ajoutes + b.parts.valorisation).toBe(b.parts.delta);
    expect(b.parts.delta).toBe(Math.round(b.end - b.start));
  });

  it("douze mois, dont la somme refait l'année ; le mois fort est celui qui a le plus fait progresser", () => {
    expect(b.months.map((m) => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`));
    const sum = b.months.reduce((t, m) => t + m.delta, 0);
    expect(Math.abs(sum - b.parts.delta)).toBeLessThanOrEqual(12); // un euro d'arrondi par mois au plus
    expect(b.bestMonth!.progress).toBe(Math.max(...b.months.map((m) => m.progress)));
  });

  it("le mois fort ignore les comptes ajoutés au suivi (ni épargne ni gain)", () => {
    // Février 2025 : le Livret A entre dans le suivi (+17 200 €), ce n'est pas un record.
    const feb = b.months.find((m) => m.month === "2025-02")!;
    expect(feb.ajoutes).toBeGreaterThan(15_000);
    expect(b.bestMonth!.month).not.toBe("2025-02");
    for (const m of b.months) expect(m.progress).toBe(m.epargne + m.pret + m.valorisation);
  });

  it("« Épargne versée » : les versements seuls ; le capital remboursé est à part (lot E)", () => {
    const whole = decompose(camille, "2025-01-03", "2025-12-31", TODAY);
    expect(whole.capitalRembourse).toBeGreaterThan(0); // l'appartement de Lyon, prêt amorti
    expect(Math.abs(b.parts.epargne - whole.versements)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.parts.pret - whole.capitalRembourse)).toBeLessThanOrEqual(1);
  });

  it("le compte qui a le plus porté : le plus gros gain hors versements", () => {
    const whole = decompose(camille, "2025-01-03", "2025-12-31", TODAY);
    const best = whole.perAccount.reduce((x, y) => (y.marche > x.marche ? y : x));
    expect(b.topAccount!.account.id).toBe(best.accountId);
    expect(b.topAccount!.gain).toBe(Math.round(best.marche));
  });

  it("PER déductible : les versements déduits de l'année seulement", () => {
    expect(b.hasPer).toBe(true);
    expect(b.perDeductible).toBe(800); // 4 × 200 € en 2025 ; ceux de 2026 n'y sont pas
  });

  it("revenus : dividendes de l'année et intérêts courus des livrets", () => {
    expect(b.income.dividends).toBeCloseTo(24, 6); // Air Liquide, mai 2025
    expect(b.income.interest).toBeGreaterThan(0);
  });

  it("plafonds : la plus remplie d'abord, jamais au-delà de 100 %", () => {
    // Le LDDS n'est suivi qu'à partir de 2026 : absent du bilan 2025.
    expect(b.ceilings.map((c) => c.account.id)).toEqual(["livret-a", "pea"]);
    for (let i = 1; i < b.ceilings.length; i++) expect(b.ceilings[i - 1].ratio).toBeGreaterThanOrEqual(b.ceilings[i].ratio);
    expect(b.ceilings.every((c) => c.ratio <= 1)).toBe(true);
  });

  it("douze mois relevés en 2025", () => {
    expect(b.pointMonths.filter(Boolean)).toHaveLength(12);
  });

  it("la courbe part de la valeur de départ et reste dans la fenêtre", () => {
    expect(b.curve[0]).toEqual({ date: "2025-01-03", total: b.start });
    expect(b.curve.every((p) => p.date >= "2025-01-03" && p.date <= "2025-12-31")).toBe(true);
  });
});

describe("computeBilan — cas limites", () => {
  it("année en cours : les mois s'arrêtent à aujourd'hui", () => {
    const b = computeBilan(camille, 2026, TODAY)!;
    expect(b.window.ongoing).toBe(true);
    expect(b.months[b.months.length - 1].month).toBe("2026-11");
  });
  it("un plafond atteint se dit (LEP de Sam, intérêts au-delà du plafond)", () => {
    const b = computeBilan(sam, 2026, TODAY)!;
    const lep = b.ceilings.find((c) => c.account.id === "lep")!;
    expect(lep.reached).toBe(true);
    expect(lep.ratio).toBe(1);
  });
  it("pas de bilan hors historique", () => {
    expect(computeBilan(camille, 2024, TODAY)).toBeNull();
  });
});

describe("computeBilan — foyer", () => {
  it("le foyer additionne les profils (départ, arrivée, épargne)", () => {
    const f = computeBilan(foyer, 2025, TODAY)!;
    const c = computeBilan(camille, 2025, TODAY)!;
    const s = computeBilan(sam, 2025, TODAY)!;
    expect(f.start).toBeCloseTo(c.start + s.start, 0);
    expect(f.end).toBeCloseTo(c.end + s.end, 0);
    expect(Math.abs(f.parts.epargne - (c.parts.epargne + s.parts.epargne))).toBeLessThanOrEqual(1);
  });
  it("le compte qui a le plus porté garde son id préfixé (le titulaire)", () => {
    const f = computeBilan(foyer, 2025, TODAY)!;
    expect(f.topAccount!.account.id).toMatch(/^(camille|sam):/);
  });
});

describe("perTaxSaving — l'impôt en moins des versements PER, à la TMI de chacun", () => {
  const household = (status?: "married" | "cohabiting"): Household => ({
    id: "f", label: "Foyer", parts: 2,
    declarants: [{ profile_id: "camille", taxable_income: 46_000 }, { profile_id: "sam", taxable_income: 38_500 }],
    ...(status ? { status } : {}),
  });
  const saving = (id: string, rate: number, complete = true): TaxSaving =>
    ({ household_id: id, total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: rate, complete });
  const accounts = [
    { id: "camille:per", label: "PER", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "per" as const },
    { id: "sam:per", label: "PER", initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "per" as const },
  ];
  const b = { perByAccount: { "camille:per": 1000, "sam:per": 500 } };

  it("mariés ou pacsés : un foyer fiscal, une TMI", () => {
    expect(perTaxSaving(b, accounts, [household()], [saving("f", 0.3)], null)).toBe(450);
  });
  it("en couple : chacun à la sienne", () => {
    const savings = [saving("f/camille", 0.3), saving("f/sam", 0.11)];
    expect(perTaxSaving(b, accounts, [household("cohabiting")], savings, null)).toBe(355); // 300 + 55
  });
  it("vue profil : la TMI du foyer fiscal du profil vu", () => {
    const own = [{ ...accounts[0], id: "per" }];
    expect(perTaxSaving({ perByAccount: { per: 1000 } }, own, [household("cohabiting")], [saving("f/camille", 0.3), saving("f/sam", 0.11)], "camille")).toBe(300);
  });
  it("TMI inconnue (revenus non renseignés) : rien", () => {
    expect(perTaxSaving(b, accounts, [household()], [saving("f", 0.3, false)], null)).toBeNull();
  });
});

describe("monthTitle", () => {
  it("le mois en toutes lettres, capitale", () => {
    expect(monthTitle("2025-03")).toBe("Mars");
    expect(monthTitle("2025-08")).toBe("Août");
  });
});
