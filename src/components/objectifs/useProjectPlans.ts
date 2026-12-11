import { useMemo } from "react";
import type { DashboardData, Project, PropertyRef } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { earmarkCurve, idleStreams, measureCurve, PLAN_MONTHS, projectPlan, type Earmark, type PartPlan, type ProjectPlan } from "../../utils/projectPlan";
import { countsPart, kindOf, pinsOf, projectKey, type PersonData, type ProjectLine } from "../../utils/projects";
import { resaleCurve, type EquityData } from "../../utils/propertyEquity";
import { memberStreams, projectionMemberOf } from "./useProjectionMembers";
import { useProjectsView } from "./useProjectsView";

/** Frais de notaire d'un projet Immobilier sans taux saisi. */
const NOTARY_RATE = 0.075;

/** Somme terme à terme ; aucune courbe : [] (0 à chaque mois pour le moteur). */
function addCurves(curves: number[][]): number[] {
  if (curves.length === 0) return [];
  return curves[0].map((_, k) => curves.reduce((t, c) => t + c[k], 0));
}

export const equityOf = (d: DashboardData): EquityData => ({
  properties: d.properties ?? [], property_updates: d.property_updates ?? [], loans: d.loans,
});

/**
 * Les copies du bien vendu que la revente additionne : celle du propriétaire
 * et, pour un projet commun, celles des autres (même libellé). Le plan et la
 * page du projet lisent la même liste.
 */
export function saleCopies(sale: PropertyRef, shared: boolean, data: Record<string, DashboardData>): { data: DashboardData; propertyId: string }[] {
  const owner = data[sale.profile_id];
  if (!owner) return [];
  const copies = [{ data: owner, propertyId: sale.property_id }];
  const sold = (owner.properties ?? []).find((p) => p.id === sale.property_id);
  if (shared && sold) {
    const label = normalizeLabel(sold.label);
    for (const [pid, d] of Object.entries(data)) {
      if (pid === sale.profile_id) continue;
      const copy = (d.properties ?? []).find((p) => normalizeLabel(p.label) === label);
      if (copy) copies.push({ data: d, propertyId: copy.id });
    }
  }
  return copies;
}

/**
 * Un plan par projet du second moteur (spec §5.2, §5.3, §5.8) : épinglé par
 * quelqu'un, Immobilier ou Patrimoine. Un projet Autre non épinglé n'en a pas
 * (ses parts, comme avant). Aucun plan tant qu'il dépend d'une personne pas
 * encore lue : jamais de budget partiel (Review Focus 1).
 */
function buildPlans(o: {
  lines: ProjectLine[];
  people: PersonData[];
  data: Record<string, DashboardData>;
  incomplete: boolean;
  today: string;
  now: Date;
}): Record<string, ProjectPlan> {
  const { people, data, today } = o;
  const pins = pinsOf(people);
  const active = new Map<string, Project>();
  for (const p of people) {
    for (const project of p.projects) if (project.status === "active") active.set(projectKey(p.profileId, project.id), project);
  }

  // Parts qui comptent (même règle que projectsView), par personne puis par projet.
  const partsOf = new Map<string, Map<string, PartPlan[]>>();
  for (const p of people) {
    const byKey = new Map<string, PartPlan[]>();
    for (const part of p.parts) {
      const key = projectKey(part.project_profile_id, part.project_id);
      if (!countsPart(p, part, active.get(key))) continue;
      const plan = { base_amount: part.base_amount, base_month: part.base_month, monthly: part.monthly };
      byKey.set(key, [...(byKey.get(key) ?? []), plan]);
    }
    partsOf.set(p.profileId, byKey);
  }
  const earmarks = (pid: string, keep: (key: string, project: Project) => boolean): Earmark[] =>
    [...(partsOf.get(pid) ?? [])].flatMap(([key, parts]) => {
      const project = active.get(key)!;
      return keep(key, project) ? [{ cap: project.amount ?? Infinity, until: project.month, parts }] : [];
    });

  // Flux et courbes lus une fois par personne, quel que soit le nombre de projets.
  const cache = new Map<string, unknown>();
  const once = <T,>(id: string, f: () => T): T => {
    if (!cache.has(id)) cache.set(id, f());
    return cache.get(id) as T;
  };
  const streamsOf = (pid: string) =>
    once(`streams:${pid}`, () =>
      memberStreams(projectionMemberOf({ id: pid, name: "", data: data[pid], writable: false, today }), o.now));
  const reserveOf = (pid: string) => people.find((p) => p.profileId === pid)?.reserve ?? 0;
  /** Ce que reçoit le projet épinglé d'une personne (une épingle chacun) : tout
   *  sauf sa réserve et les parts de ses autres projets. */
  const pinnedSavings = (pid: string, key: string) =>
    once(`savings:${pid}`, () => measureCurve({
      start: data[pid].net_worth?.total_savings ?? 0, streams: streamsOf(pid).savings, minus: reserveOf(pid),
      earmarks: earmarks(pid, (k) => k !== key), months: PLAN_MONTHS, today,
    }));
  /** Idem sans nouvelle épargne : flux sans versements, mêmes mises de côté et réserve. */
  const idleSavings = (pid: string, key: string) =>
    once(`idleSavings:${pid}`, () => measureCurve({
      start: data[pid].net_worth?.total_savings ?? 0, streams: idleStreams(streamsOf(pid).savings), minus: reserveOf(pid),
      earmarks: earmarks(pid, (k) => k !== key), months: PLAN_MONTHS, today,
    }));
  /** Patrimoine durable : patrimoine net moins les parts des projets Autre. */
  const durable = (pid: string) =>
    once(`durable:${pid}`, () => measureCurve({
      start: data[pid].net_worth?.total ?? 0, streams: streamsOf(pid).netWorth, minus: 0,
      earmarks: earmarks(pid, (_, p) => kindOf(p) === "other"), months: PLAN_MONTHS, today,
    }));
  const idleDurable = (pid: string) =>
    once(`idleDurable:${pid}`, () => measureCurve({
      start: data[pid].net_worth?.total ?? 0, streams: idleStreams(streamsOf(pid).netWorth), minus: 0,
      earmarks: earmarks(pid, (_, p) => kindOf(p) === "other"), months: PLAN_MONTHS, today,
    }));
  /** Les parts d'une personne sur un projet, sans plafond, figées à sa date. */
  const partsCurve = (pid: string, key: string, until: string | null): number[][] => {
    const parts = partsOf.get(pid)?.get(key);
    return parts ? [earmarkCurve({ cap: Infinity, parts, until }, PLAN_MONTHS, today)] : [];
  };
  /** Revente du bien : la somme des copies de `saleCopies`. */
  const resaleOf = (sale: PropertyRef, shared: boolean): number[] =>
    addCurves(saleCopies(sale, shared, data).map((c) => resaleCurve(equityOf(c.data), c.propertyId, PLAN_MONTHS, today)));
  /** Parts qui visent le projet d'une personne pas encore lue. */
  const refersUnread = (pid: string) => (people.find((p) => p.profileId === pid)?.parts ?? []).some((x) => !(x.project_profile_id in data));

  const plans: Record<string, ProjectPlan> = {};
  for (const { key, profileId, project } of o.lines) {
    const kind = kindOf(project);
    const pinners = Object.keys(pins).filter((pid) => pins[pid] === key);
    if (kind === "other" && pinners.length === 0) continue;
    const sale = kind === "property" ? (project.sale ?? null) : null;
    if (sale && !(sale.profile_id in data)) continue;
    const members = kind === "net_worth" ? (project.shared ? people.map((p) => p.profileId) : [profileId]) : pinners;
    if (o.incomplete && (project.shared || members.some(refersUnread))) continue;

    const savings =
      kind === "net_worth"
        ? addCurves(members.map(durable))
        : addCurves([
            ...pinners.map((pid) => pinnedSavings(pid, key)),
            ...people.filter((p) => !pinners.includes(p.profileId)).flatMap((p) => partsCurve(p.profileId, key, project.month)),
          ]);
    const idle =
      kind === "net_worth"
        ? addCurves(members.map(idleDurable))
        : addCurves([
            ...pinners.map((pid) => idleSavings(pid, key)),
            ...people.filter((p) => !pinners.includes(p.profileId)).flatMap((p) => partsCurve(p.profileId, key, today.slice(0, 7))),
          ]);
    const ratePid = members[0] ?? profileId;
    plans[key] = projectPlan({
      price: project.amount,
      month: project.month,
      notaryRate: kind === "property" ? (project.notary_rate ?? NOTARY_RATE) : 0,
      loan: kind === "property" ? (project.loan ?? null) : null,
      savings,
      idle,
      annualRate: streamsOf(ratePid).savings.annualRate ?? 0,
      resale: sale ? resaleOf(sale, project.shared) : [],
      today,
    });
  }
  return plans;
}

/**
 * Le plan de chaque projet affiché qui relève du moteur, par `ProjectLine.key` :
 * épargne retenue (disponible des personnes qui l'ont épinglé, parts des
 * autres), revente, crédit et frais. Mêmes hypothèses que la courbe du
 * patrimoine. `incomplete` : un membre du foyer attendu n'est pas encore lu.
 */
export function usePlansOf(v: ReturnType<typeof useProjectsView>): { plans: Record<string, ProjectPlan>; incomplete: boolean } {
  const { view, people, data, incomplete } = v;
  const plans = useMemo(
    () => buildPlans({ lines: view.projects, people, data, incomplete, today: todayLocalIso(), now: new Date() }),
    [view, people, data, incomplete],
  );
  return { plans, incomplete };
}

export function useProjectPlans(): { plans: Record<string, ProjectPlan>; incomplete: boolean } {
  return usePlansOf(useProjectsView());
}
