import { describe, it, expect } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { DashboardData, Project, ProjectPin } from "../../../types";
import { jointMonth, projectPlan, type ProjectPlan } from "../../../utils/projectPlan";
import { pinsOf, projectsView, ymLabel } from "../../../utils/projects";
import { toPerson } from "../../objectifs/useProjectsView";
import { GoalsCard, goalGroups, pinnedGoalRows, type GoalRow } from "../GoalsCard";

const TODAY = "2026-12-10";
const CAMILLE = { id: "camille", name: "Camille" };
const SAM = { id: "sam", name: "Sam" };

const project = (id: string, extra: Partial<Project> = {}): Project => ({
  id, label: id, amount: null, kind: "other", month: null, shared: false, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z", ...extra,
});
const maison = (extra: Partial<Project> = {}) => project("maison", { label: "Maison", kind: "property", month: "2029-06", ...extra });
const million = (extra: Partial<Project> = {}) =>
  project("objectif-patrimoine", { label: "Objectif patrimoine", kind: "net_worth", amount: 1_000_000, ...extra });
const own = (id: string): ProjectPin => ({ project_profile_id: null, project_id: id });

/** Les morceaux de useProjectsView pour les personnes données (lues) ; `incomplete` : un membre attendu manque. */
function viewOf(persons: Record<string, { projects: Project[]; pin: ProjectPin | null }>, incomplete = false) {
  const data = Object.fromEntries(
    Object.entries(persons).map(([id, p]) => [
      id,
      { accounts: [], entries: [], projects: p.projects, project_parts: [], project_reserve: 0, pinned_project: p.pin } as unknown as DashboardData,
    ]),
  );
  const people = Object.keys(data).map((id) => toPerson(id, data[id]));
  return { data, people, incomplete, view: projectsView(people, TODAY, new Set(Object.values(pinsOf(people)))) };
}
const flat = (v: number) => Array.from({ length: 1201 }, () => v);
const grows = (start: number, monthly: number) => Array.from({ length: 1201 }, (_, k) => start + monthly * k);
const planOf = (p: Project, savings: number[]): ProjectPlan =>
  projectPlan({ price: p.amount, month: p.month, notaryRate: 0, loan: null, savings, resale: [], today: TODAY });

/** Texte sans espaces : Money sépare le chiffre et « € » par le CSS. */
const text = () => (document.body.textContent ?? "").replace(/[\s  ]+/g, "");
const renderCard = (rows: GoalRow[], isFoyer: boolean) =>
  render(
    <MemoryRouter>
      <GoalsCard rows={rows} currency="EUR" isFoyer={isFoyer} today={TODAY} />
    </MemoryRouter>,
  );

describe("pinnedGoalRows — le projet épinglé de chaque personne", () => {
  it("chaque personne, son projet épinglé et son plan", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") }, sam: { projects: [million()], pin: own("objectif-patrimoine") } });
    const plans = { "camille:maison": planOf(maison(), flat(300_000)), "sam:objectif-patrimoine": planOf(million(), flat(150_000)) };
    const rows = pinnedGoalRows([CAMILLE, SAM], v, plans);
    expect(rows.map((r) => [r.id, r.name, r.line?.key, r.plan])).toEqual([
      ["camille", "Camille", "camille:maison", plans["camille:maison"]],
      ["sam", "Sam", "sam:objectif-patrimoine", plans["sam:objectif-patrimoine"]],
    ]);
  });

  it("aucune épingle : null ; une épingle invalide (projet de l'autre non commun, ou terminé) : ignorée, null", () => {
    const v = viewOf({
      camille: { projects: [maison({ status: "done" })], pin: own("maison") },
      sam: { projects: [project("voiture", { amount: 20_000 })], pin: null },
    });
    expect(pinnedGoalRows([CAMILLE, SAM], v, {}).map((r) => r.line)).toEqual([null, null]);
    const w = viewOf({
      camille: { projects: [], pin: { project_profile_id: "sam", project_id: "voiture" } },
      sam: { projects: [project("voiture", { amount: 20_000 })], pin: null },
    });
    expect(pinnedGoalRows([CAMILLE], w, {})[0].line).toBeNull();
  });

  it("épingle sur le projet commun de l'autre, pas encore lu : undefined (« … »)", () => {
    const v = viewOf({ camille: { projects: [], pin: { project_profile_id: "sam", project_id: "maison" } } }, true);
    expect(pinnedGoalRows([CAMILLE], v, {})[0]).toMatchObject({ line: undefined, plan: null });
  });

  it("ligne épinglée sans plan (l'autre attendu pas encore lu) : undefined, jamais de chiffre partiel", () => {
    const v = viewOf({ camille: { projects: [maison({ shared: true })], pin: own("maison") } }, true);
    expect(pinnedGoalRows([CAMILLE], v, {})[0]).toMatchObject({ line: undefined, plan: null });
  });

  it("personne pas encore lue : undefined", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") } }, true);
    expect(pinnedGoalRows([CAMILLE, SAM], v, { "camille:maison": planOf(maison(), flat(1)) })[1].line).toBeUndefined();
  });

  it("données complètes : une épingle dont le titulaire ne sera jamais lu (hors du foyer) est ignorée, comme une personne absente", () => {
    const v = viewOf({ camille: { projects: [], pin: { project_profile_id: "eva", project_id: "maison" } } });
    expect(pinnedGoalRows([CAMILLE, SAM], v, {}).map((r) => r.line)).toEqual([null, null]);
  });

  it("données complètes, ligne épinglée sans plan : le projet, sans chiffre ni « … »", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") } });
    const [row] = pinnedGoalRows([CAMILLE], v, {});
    expect(row).toMatchObject({ line: { key: "camille:maison" }, plan: null });
  });
});

describe("GoalsCard — le projet épinglé de chacun sur l'Accueil", () => {
  it("profil : le libellé du projet et son chiffre de tête (ProjectHead compact), sans leviers", () => {
    const p = maison({ amount: 600_000 });
    const v = viewOf({ camille: { projects: [p], pin: own("maison") } });
    const rows = pinnedGoalRows([CAMILLE], v, { "camille:maison": planOf(p, flat(585_000)) });
    renderCard(rows, false);
    expect(screen.getByText("Maison")).toBeInTheDocument();
    expect(text()).toContain("Ilmanque15k€");
    expect(text()).not.toContain("Épargneenplus");
    expect(text()).not.toMatch(/objectif long terme/i);
    expect(screen.getByRole("link", { name: /Tout voir/ })).toHaveAttribute("href", "/objectifs");
  });

  it("barre : apport réuni aujourd'hui sur ce qu'il faut réunir (Immobilier avec prix), mesure sur montant (Patrimoine)", () => {
    const v = viewOf({ camille: { projects: [maison({ amount: 600_000 })], pin: own("maison") }, sam: { projects: [million()], pin: own("objectif-patrimoine") } });
    const rows = pinnedGoalRows([CAMILLE, SAM], v, {
      "camille:maison": planOf(maison({ amount: 600_000 }), flat(585_000)),
      "sam:objectif-patrimoine": planOf(million(), grows(150_000, 5_000)),
    });
    renderCard(rows, true);
    expect(screen.getByRole("progressbar", { name: "Maison" })).toHaveAttribute("aria-valuenow", "98");
    expect(text()).toContain("Apportréuni585k€sur600k€");
    expect(screen.getByRole("progressbar", { name: "Objectif patrimoine" })).toHaveAttribute("aria-valuenow", "15");
    expect(text()).toContain("150k€sur");
  });

  it("pas de barre pour un projet Immobilier sans prix ni pour un projet Autre", () => {
    const voyage = project("voyage", { label: "Voyage", amount: 3_000 });
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") }, sam: { projects: [voyage], pin: own("voyage") } });
    const rows = pinnedGoalRows([CAMILLE, SAM], v, {
      "camille:maison": planOf(maison(), flat(585_000)),
      "sam:voyage": planOf(voyage, flat(1_000)),
    });
    renderCard(rows, true);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("foyer : une ligne par personne, son prénom puis son projet", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") }, sam: { projects: [million()], pin: own("objectif-patrimoine") } });
    const rows = pinnedGoalRows([CAMILLE, SAM], v, {
      "camille:maison": planOf(maison(), flat(585_000)),
      "sam:objectif-patrimoine": planOf(million(), grows(150_000, 5_000)),
    });
    const { container } = renderCard(rows, true);
    expect(container.querySelectorAll(".goal")).toHaveLength(2);
    expect(text()).toContain("CamilleMaison");
    expect(text()).toContain("Budgetd'achat585k€");
    expect(text()).toContain("SamObjectifpatrimoine");
    expect(text()).toContain(`Possibleen${ymLabel("2041-02").replace(/\s/g, "")}`);
  });

  it("projet commun épinglé par les deux : une seule ligne, ses deux personnes", () => {
    const p = maison({ shared: true, amount: 600_000 });
    const v = viewOf({ camille: { projects: [p], pin: own("maison") }, sam: { projects: [], pin: { project_profile_id: "camille", project_id: "maison" } } });
    const plan = planOf(p, flat(620_000));
    const rows = pinnedGoalRows([CAMILLE, SAM], v, { "camille:maison": plan });
    expect(rows.map((r) => r.line?.key)).toEqual(["camille:maison", "camille:maison"]);
    expect(goalGroups(rows)).toEqual([{ ids: ["camille", "sam"], names: ["Camille", "Sam"], line: rows[0].line, plan }]);
    const { container } = renderCard(rows, true);
    expect(container.querySelectorAll(".goal")).toHaveLength(1);
    expect(screen.getAllByText("Maison")).toHaveLength(1);
    expect(text()).toContain("Camille&Sam");
    expect(text().match(/Çapasse/g)).toHaveLength(1);
  });

  it("données complètes : l'épingle d'un titulaire jamais lu ne donne pas de ligne ; seule, pas de carte", () => {
    const stray = { project_profile_id: "eva", project_id: "maison" };
    const alone = viewOf({ camille: { projects: [], pin: stray } });
    expect(renderCard(pinnedGoalRows([CAMILLE], alone, {}), false).container).toBeEmptyDOMElement();
    cleanup();
    const v = viewOf({ camille: { projects: [], pin: stray }, sam: { projects: [million()], pin: own("objectif-patrimoine") } });
    const { container } = renderCard(pinnedGoalRows([CAMILLE, SAM], v, { "sam:objectif-patrimoine": planOf(million(), flat(1)) }), true);
    expect(container.querySelectorAll(".goal")).toHaveLength(1);
    expect(text()).not.toContain("Camille");
    expect(text()).not.toContain("…");
  });

  it("données complètes, sans plan : le libellé seul, ni chiffre ni « … »", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: own("maison") } });
    renderCard(pinnedGoalRows([CAMILLE], v, {}), false);
    expect(screen.getByText("Maison")).toBeInTheDocument();
    expect(text()).not.toContain("…");
    expect(text()).not.toMatch(/\d/);
  });

  it("aucune épingle : la carte est absente", () => {
    const v = viewOf({ camille: { projects: [maison()], pin: null }, sam: { projects: [], pin: null } });
    const { container } = renderCard(pinnedGoalRows([CAMILLE, SAM], v, {}), true);
    expect(container).toBeEmptyDOMElement();
  });

  it("pas encore lu : « … », aucun chiffre", () => {
    const v = viewOf({ camille: { projects: [maison({ shared: true })], pin: own("maison") } }, true);
    renderCard(pinnedGoalRows([CAMILLE], v, {}), false);
    expect(screen.getByText("…")).toBeInTheDocument();
    expect(text()).not.toMatch(/\d/);
  });

  it("les deux ont un projet Patrimoine personnel épinglé : « Ensemble », date commune (jointMonth)", () => {
    const a = million({ amount: 300_000 });
    const b = million({ amount: 200_000 });
    const v = viewOf({ camille: { projects: [a], pin: own("objectif-patrimoine") }, sam: { projects: [b], pin: own("objectif-patrimoine") } });
    const pa = planOf(a, grows(150_000, 2_000));
    const pb = planOf(b, grows(100_000, 1_000));
    const rows = pinnedGoalRows([CAMILLE, SAM], v, { "camille:objectif-patrimoine": pa, "sam:objectif-patrimoine": pb });
    const month = jointMonth([pa, pb], 500_000, TODAY)!;
    expect(month).toBe("2033-12");
    const { container } = renderCard(rows, true);
    const sum = container.querySelector(".goals-sum") as HTMLElement;
    expect(sum.textContent?.replace(/[\s  ]+/g, "")).toBe(`Ensemble:500k€·possibleen${ymLabel(month).replace(/\s/g, "")}`);
  });

  it("pas de ligne « Ensemble » si l'un des projets Patrimoine est commun, ou en vue profil", () => {
    const a = million({ amount: 300_000, shared: true });
    const b = million({ amount: 200_000 });
    const v = viewOf({ camille: { projects: [a], pin: own("objectif-patrimoine") }, sam: { projects: [b], pin: own("objectif-patrimoine") } });
    const rows = pinnedGoalRows([CAMILLE, SAM], v, {
      "camille:objectif-patrimoine": planOf(a, flat(1)), "sam:objectif-patrimoine": planOf(b, flat(1)),
    });
    const { container, unmount } = renderCard(rows, true);
    expect(container.querySelector(".goals-sum")).toBeNull();
    unmount();
    const w = viewOf({ camille: { projects: [b], pin: own("objectif-patrimoine") } });
    const solo = renderCard(pinnedGoalRows([CAMILLE], w, { "camille:objectif-patrimoine": planOf(b, flat(1)) }), false);
    expect(solo.container.querySelector(".goals-sum")).toBeNull();
  });
});
