import { joinNames } from "../../ScopeContext";
import type { Project } from "../../types";
import type { ProjectPlan } from "../../utils/projectPlan";
import { kindOf, monthsBetween } from "../../utils/projects";
import { goalGroups, type GoalRow } from "../home/GoalsCard";
import type { GoalLine } from "./PointRecap";

/**
 * Le chiffre du projet épinglé que le récap compare avant / après : un projet
 * Patrimoine, sa mesure d'aujourd'hui ; un projet Immobilier ou Autre avec un
 * prix, son budget à sa date, ou d'aujourd'hui sans date (au mois possible, il
 * vaudrait toujours le prix). Sans prix : rien.
 */
export function pinnedFigure(project: Project, plan: ProjectPlan, today: string): number | null {
  if (project.amount === null) return null;
  if (kindOf(project) === "net_worth" || project.month === null) return plan.budget(0);
  return plan.budget(monthsBetween(today.slice(0, 7), project.month));
}

/** L'instantané « avant » du point : le chiffre du projet épinglé de chacun, par profil. */
export function pinnedFigures(rows: GoalRow[], today: string): Record<string, number> {
  return Object.fromEntries(
    rows.flatMap((r) => {
      const v = r.line && r.plan ? pinnedFigure(r.line.project, r.plan, today) : null;
      return v === null ? [] : [[r.id, v] as const];
    }),
  );
}

/**
 * Les lignes du récap : une par projet épinglé (un projet commun épinglé par
 * les deux, une seule), son chiffre avant (instantané) et après (relu). Pas de
 * chiffre, ou pas d'« avant » : pas de ligne, jamais un chiffre partiel.
 */
export function pointGoals(o: {
  rows: GoalRow[];
  before: Record<string, number>;
  today: string;
  isFoyer: boolean;
  /** Foyer : ce que la personne a versé sur la période. */
  saved?: (profileId: string) => number | undefined;
}): GoalLine[] {
  return goalGroups(o.rows).flatMap((g): GoalLine[] => {
    if (!g.line || !g.plan) return [];
    const { project } = g.line;
    const after = pinnedFigure(project, g.plan, o.today);
    const before = g.ids.map((id) => o.before[id]).find((v) => v !== undefined);
    if (after === null || before === undefined || project.amount === null) return [];
    const line: GoalLine = { label: project.label, target: project.amount, targetDate: project.month, before, after };
    if (!o.isFoyer) return [line];
    const saved = g.ids.map((id) => o.saved?.(id)).filter((v): v is number => v !== undefined);
    return [{
      ...line,
      profileId: g.ids.length === 1 ? g.ids[0] : undefined,
      name: joinNames(g.names),
      saved: saved.length ? saved.reduce((t, v) => t + v, 0) : undefined,
    }];
  });
}
