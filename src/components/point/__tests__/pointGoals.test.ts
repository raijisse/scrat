import { describe, it, expect } from "vitest";
import type { Project } from "../../../types";
import { projectPlan, type ProjectPlan } from "../../../utils/projectPlan";
import type { ProjectLine } from "../../../utils/projects";
import type { GoalRow } from "../../home/GoalsCard";
import { pinnedFigure, pinnedFigures, pointGoals } from "../pointGoals";

const TODAY = "2026-12-10";
const project = (id: string, extra: Partial<Project> = {}): Project => ({
  id, label: id, amount: null, kind: "other", month: null, shared: false, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z", ...extra,
});
const line = (profileId: string, p: Project): ProjectLine => ({
  key: `${profileId}:${p.id}`, profileId, project: p, saved: 0, byPerson: {}, monthly: 0, needed: null, arrival: null,
  late: false, due: false, pinned: true,
});
/** Épargne qui grandit de 1 000 € par mois à partir de `start`. */
const grows = (start: number) => Array.from({ length: 1201 }, (_, k) => start + 1_000 * k);
const planOf = (p: Project, savings: number[], notaryRate = 0): ProjectPlan =>
  projectPlan({ price: p.amount, month: p.month, notaryRate, loan: null, savings, resale: [], today: TODAY });

const million = project("objectif-patrimoine", { label: "Objectif patrimoine", kind: "net_worth", amount: 1_000_000, month: "2040-12" });
const maison = project("maison", { label: "Maison", kind: "property", amount: 600_000, month: "2029-06" });
const montre = project("montre", { label: "Montre", amount: 5_000, month: "2027-06" });

describe("pinnedFigure — le chiffre du projet épinglé dans le récap", () => {
  it("Patrimoine : la mesure d'aujourd'hui (budget(0))", () => {
    expect(pinnedFigure(million, planOf(million, grows(150_000)), TODAY)).toBe(150_000);
  });

  it("Immobilier ou Autre avec prix : le budget au mois de référence", () => {
    // déc. 2026 → juin 2029 : 30 mois.
    const plan = planOf(maison, grows(400_000), 0.075);
    expect(plan.refMonth).toBe("2029-06");
    expect(pinnedFigure(maison, plan, TODAY)).toBeCloseTo(430_000 / 1.075, 6);
    expect(pinnedFigure(montre, planOf(montre, grows(1_000)), TODAY)).toBe(7_000);
  });

  it("prix sans date (Immobilier ou Autre épinglé) : le budget d'aujourd'hui, pas celui de la date possible", () => {
    const sansDate = project("maison", { kind: "property", amount: 600_000 });
    const plan = planOf(sansDate, grows(400_000), 0.075);
    expect(plan.head).toMatchObject({ kind: "date" });
    expect(plan.refMonth).not.toBe(TODAY.slice(0, 7));
    expect(pinnedFigure(sansDate, plan, TODAY)).toBeCloseTo(400_000 / 1.075, 6);
    const montreSansDate = project("montre", { amount: 5_000 });
    expect(pinnedFigure(montreSansDate, planOf(montreSansDate, grows(1_000)), TODAY)).toBe(1_000);
  });

  it("date passée : le mois en cours, jamais un indice négatif", () => {
    const old = project("vieux", { amount: 5_000, month: "2025-01" });
    expect(pinnedFigure(old, planOf(old, grows(2_000)), TODAY)).toBe(2_000);
  });

  it("sans prix : pas de chiffre", () => {
    const sansPrix = project("maison", { kind: "property", month: "2029-06" });
    expect(pinnedFigure(sansPrix, planOf(sansPrix, grows(1)), TODAY)).toBeNull();
  });
});

describe("pointGoals — avant / après du projet épinglé", () => {
  const row = (id: string, name: string, p: Project, owner = id, savings = grows(150_000)): GoalRow => ({
    id, name, line: line(owner, p), plan: planOf(p, savings),
  });

  it("profil : une ligne au libellé du projet, cible = prix, date = mois, avant pris dans l'instantané", () => {
    const rows = [row("camille", "Camille", million)];
    const before = pinnedFigures([row("camille", "Camille", million, "camille", grows(140_000))], TODAY);
    expect(before).toEqual({ camille: 140_000 });
    expect(pointGoals({ rows, before, today: TODAY, isFoyer: false })).toEqual([
      { label: "Objectif patrimoine", target: 1_000_000, targetDate: "2040-12", before: 140_000, after: 150_000 },
    ]);
  });

  it("sans prix, sans épingle, pas encore lu, ou sans « avant » : pas de ligne", () => {
    const sansPrix = project("maison", { kind: "property", month: "2029-06" });
    const rows: GoalRow[] = [
      row("camille", "Camille", sansPrix),
      { id: "sam", name: "Sam", line: null, plan: null },
      { id: "eva", name: "Eva", line: undefined, plan: null },
    ];
    expect(pointGoals({ rows, before: { camille: 1, sam: 1, eva: 1 }, today: TODAY, isFoyer: true })).toEqual([]);
    expect(pointGoals({ rows: [row("camille", "Camille", million)], before: {}, today: TODAY, isFoyer: false })).toEqual([]);
  });

  it("foyer : chacun sa ligne, son versé sur la période", () => {
    const rows = [row("camille", "Camille", maison), row("sam", "Sam", million)];
    const before = { camille: 100, sam: 200 };
    const goals = pointGoals({ rows, before, today: TODAY, isFoyer: true, saved: (id) => (id === "camille" ? 300 : undefined) });
    expect(goals.map((g) => [g.profileId, g.name, g.label, g.saved, g.before])).toEqual([
      ["camille", "Camille", "Maison", 300, 100],
      ["sam", "Sam", "Objectif patrimoine", undefined, 200],
    ]);
  });

  it("projet commun épinglé par les deux : une seule ligne, le versé des deux", () => {
    const shared = { ...maison, shared: true };
    const plan = planOf(shared, grows(400_000));
    const rows: GoalRow[] = [
      { id: "camille", name: "Camille", line: line("camille", shared), plan },
      { id: "sam", name: "Sam", line: line("camille", shared), plan },
    ];
    const before = pinnedFigures(rows, TODAY);
    const goals = pointGoals({ rows, before, today: TODAY, isFoyer: true, saved: (id) => (id === "camille" ? 300 : 200) });
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ profileId: undefined, name: "Camille & Sam", label: "Maison", saved: 500, target: 600_000 });
  });
});
