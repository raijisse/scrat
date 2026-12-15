import type { Account, AccountProjection, Entry, Project, ProjectKind, ProjectPart, ProjectPin } from "../types";
import { currentBalanceOf, lastReadingDate } from "./accountRows";
import { round2 } from "./operations";

/**
 * Projets : répartition de l'argent déclaré d'une personne entre sa réserve,
 * ses parts mises de côté et ce qui reste disponible (spec projets §5.2).
 *
 * Rien n'est stocké ici : tout se recalcule à l'affichage depuis les soldes
 * du moment. La réserve se compte d'abord, sur le groupe des livrets (pas
 * compte par compte) ; puis les parts, du projet le plus proche au plus
 * lointain, jamais au-delà de l'argent déclaré. Ce qui manque est rendu à
 * part (`shortfall`), sans choisir quel projet réduire. Aucun montant n'est
 * négatif.
 */

/** Comptes où vit la réserve : livrets réglementés et « autre » en espèces. Pas le PEL (bloqué). */
export function inReserve(a: Pick<Account, "envelope_type" | "asset_class">): boolean {
  if (a.envelope_type === "livret_a" || a.envelope_type === "ldds" || a.envelope_type === "lep") return true;
  return a.envelope_type === "other" && a.asset_class === "cash";
}

/** L'argent du compte sert aux projets : le choix de la personne, sinon tout compte sauf un PER (retraite). */
export function forProjects(a: Pick<Account, "envelope_type" | "for_projects">): boolean {
  return a.for_projects ?? a.envelope_type !== "per";
}

/** Clé d'un projet, de la même forme que les ids du foyer (« profil:id »). */
export function projectKey(profileId: string, projectId: string): string {
  return `${profileId}:${projectId}`;
}

/** Mois entiers de « AAAA-MM » à « AAAA-MM », jamais moins de 0. */
export function monthsBetween(from: string, to: string): number {
  const n = (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7));
  return Math.max(0, n);
}

/** Part prévue : le montant de départ, plus la mise de côté mensuelle de
 *  chaque mois écoulé jusqu'à la dernière saisie du compte (pas au-delà :
 *  l'argent non déclaré n'est pas disponible). */
export function plannedPart(
  part: Pick<ProjectPart, "base_amount" | "base_month" | "monthly">,
  lastReading: string | null,
): number {
  if (!lastReading) return part.base_amount;
  return round2(part.base_amount + part.monthly * monthsBetween(part.base_month, lastReading.slice(0, 7)));
}

/** Ce qu'un projet demande sur un compte. */
export interface Claim {
  projectKey: string;
  accountId: string;
  planned: number;
}

/** Ce que porte un compte : réserve, parts par projet, et le reste. */
export interface AccountSplit {
  reserve: number;
  parts: Record<string, number>;
  available: number;
}

/** Répartition d'une personne, et ce qui manque (réserve et parts des
 *  livrets ensemble, puis par compte hors livrets). */
export interface PersonSplit {
  accounts: Record<string, AccountSplit>;
  shortfall: { livrets: number; byAccount: Record<string, number> };
}

/** Répartit l'argent d'une personne. `claims` arrivent par priorité (le
 *  projet le plus proche d'abord). */
export function allocate(input: {
  accounts: Pick<Account, "id" | "envelope_type" | "asset_class">[];
  balance: Record<string, number>;
  reserve: number;
  claims: Claim[];
}): PersonSplit {
  const reserve = Math.max(0, input.reserve);
  const left: Record<string, number> = {};
  const parts: Record<string, Record<string, number>> = {};
  const group = new Set<string>();
  for (const a of input.accounts) {
    left[a.id] = Math.max(0, input.balance[a.id] ?? 0);
    parts[a.id] = {};
    if (inReserve(a)) group.add(a.id);
  }
  const groupTotal = [...group].reduce((t, id) => t + left[id], 0);
  let budget = Math.max(0, groupTotal - reserve);
  const shortfall = { livrets: 0, byAccount: {} as Record<string, number> };

  for (const c of input.claims) {
    if (!(c.accountId in left)) continue;
    const inGroup = group.has(c.accountId);
    const planned = Math.max(0, c.planned);
    const amount = Math.min(planned, left[c.accountId], inGroup ? budget : Infinity);
    left[c.accountId] -= amount;
    if (inGroup) budget -= amount;
    parts[c.accountId][c.projectKey] = (parts[c.accountId][c.projectKey] ?? 0) + amount;
    const missing = planned - amount;
    if (missing > 0) {
      if (inGroup) shortfall.livrets += missing;
      else shortfall.byAccount[c.accountId] = (shortfall.byAccount[c.accountId] ?? 0) + missing;
    }
  }

  const toCover = Math.min(reserve, groupTotal);
  shortfall.livrets += reserve - toCover;
  let remaining = toCover;
  const reserveOf: Record<string, number> = {};
  for (const a of input.accounts) {
    if (!group.has(a.id)) continue;
    const r = Math.min(left[a.id], remaining);
    reserveOf[a.id] = r;
    left[a.id] -= r;
    remaining -= r;
  }

  const accounts: Record<string, AccountSplit> = {};
  for (const a of input.accounts) {
    accounts[a.id] = {
      reserve: round2(reserveOf[a.id] ?? 0),
      parts: Object.fromEntries(Object.entries(parts[a.id]).map(([k, v]) => [k, round2(v)])),
      available: round2(left[a.id]),
    };
  }
  shortfall.livrets = round2(shortfall.livrets);
  for (const k of Object.keys(shortfall.byAccount)) shortfall.byAccount[k] = round2(shortfall.byAccount[k]);
  return { accounts, shortfall };
}

// ─── Vue des projets : plusieurs personnes, projets communs ─────────────────

/** Ce qu'il faut d'une personne pour répartir son argent. */
export interface PersonData {
  profileId: string;
  accounts: Account[];
  entries: Entry[];
  perAccount: AccountProjection[];
  projects: Project[];
  parts: ProjectPart[];
  reserve: number;
  /** Projet épinglé (format 12), tel que stocké : pas encore vérifié. */
  pin?: ProjectPin | null;
}

/** Épingles valides, par profil → clé du projet (spec §5.3, Review Focus 5) :
 *  le projet existe chez une personne chargée, il est en cours, et c'est le
 *  sien ou un projet commun d'un autre. Les autres épingles sont ignorées. */
export function pinsOf(people: PersonData[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of people) {
    if (!p.pin) continue;
    const owner = p.pin.project_profile_id ?? p.profileId;
    const target = people.find((x) => x.profileId === owner)?.projects.find((x) => x.id === p.pin!.project_id);
    if (!target || target.status !== "active" || (owner !== p.profileId && !target.shared)) continue;
    out[p.profileId] = projectKey(owner, target.id);
  }
  return out;
}

/** Une part compte pour son projet : projet en cours, compte de la personne,
 *  et le projet d'un autre seulement s'il est commun. Seule règle, pour la
 *  vue des projets et leurs plans : un euro n'est compté qu'une fois. */
export function countsPart(
  person: Pick<PersonData, "profileId" | "accounts">,
  part: Pick<ProjectPart, "project_profile_id" | "account_id">,
  project: Pick<Project, "status" | "shared"> | undefined,
): boolean {
  if (!project || project.status !== "active") return false;
  if (!person.accounts.some((a) => a.id === part.account_id)) return false;
  return part.project_profile_id === person.profileId || project.shared;
}

/** Un projet en cours, tel qu'affiché. `arrival` / `needed` : « AAAA-MM » et €/mois. */
export interface ProjectLine {
  key: string;
  /** Profil qui stocke le projet. */
  profileId: string;
  project: Project;
  saved: number;
  /** Ce que chacun a de côté pour lui (personnes qui y mettent de l'argent). */
  byPerson: Record<string, number>;
  monthly: number;
  needed: number | null;
  arrival: string | null;
  late: boolean;
  due: boolean;
  /** Épinglé par une des personnes chargées. */
  pinned: boolean;
}

export interface ProjectsView {
  /** Projets en cours : les épinglés d'abord, puis du plus proche au plus lointain, sans date à la fin. */
  projects: ProjectLine[];
  /** Répartition de chaque personne, par profil. */
  people: Record<string, PersonSplit>;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « 2028-12 » → « déc. 2028 ». */
export function ymLabel(ym: string): string {
  return `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
}

/** Arrondi à la dizaine supérieure (au centime près, pour ne pas monter sur un 160,000001). */
export function ceil10(x: number): number {
  return Math.ceil(Math.round(x * 100) / 1000 - 1e-9) * 10;
}

/** Type d'un projet ; absent (projets d'avant le format 12) = « other ». */
export function kindOf(p: Pick<Project, "kind">): ProjectKind {
  return p.kind ?? "other";
}

export function ymAdd(ym: string, n: number): string {
  const i = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

interface Counted {
  person: number;
  key: string;
  accountId: string;
  planned: number;
  monthly: number;
  /** « AAAA-MM » d'où court la mise de côté pas encore déclarée (dernière saisie, ou départ de la part). */
  pendingFrom: string;
}

/** Tous les projets en cours des personnes données (soi, et l'autre pour
 *  les projets communs), leur argent mis de côté, le €/mois qui tient la date
 *  et la date atteinte au rythme choisi. Un projet épinglé (`pinned`, clés
 *  `projectKey`), Immobilier ou Patrimoine relève du moteur (`projectPlan`) :
 *  ni €/mois, ni date au rythme, jamais « en retard » ici (spec §5.2). */
export function projectsView(people: PersonData[], today: string, pinned: ReadonlySet<string> = new Set()): ProjectsView {
  const cur = today.slice(0, 7);
  const active = people.flatMap((p, person) =>
    p.projects
      .map((project, stored) => ({ key: projectKey(p.profileId, project.id), profileId: p.profileId, project, person, stored }))
      .filter((x) => x.project.status === "active"),
  );
  active.sort(
    (a, b) =>
      (a.project.month ?? "9999-99").localeCompare(b.project.month ?? "9999-99") || a.person - b.person || a.stored - b.stored,
  );
  const rank = new Map(active.map((a, i) => [a.key, i]));
  const byKey = new Map(active.map((a) => [a.key, a.project]));

  const counted: Counted[] = people.flatMap((p, person) =>
    p.parts.flatMap((part) => {
      const key = projectKey(part.project_profile_id, part.project_id);
      if (!countsPart(p, part, byKey.get(key))) return [];
      const last = lastReadingDate(part.account_id, p.entries);
      const planned = plannedPart(part, last);
      const lastMonth = last?.slice(0, 7) ?? part.base_month;
      const pendingFrom = lastMonth > part.base_month ? lastMonth : part.base_month;
      return [{ person, key, accountId: part.account_id, planned, monthly: part.monthly, pendingFrom }];
    }),
  );

  // Jamais plus que le montant du projet : les parts du titulaire d'abord.
  for (const a of active) {
    const mine = counted
      .filter((c) => c.key === a.key)
      .sort((x, y) => Number(x.person !== a.person) - Number(y.person !== a.person) || x.person - y.person);
    // Sans prix, pas de plafond.
    let room = a.project.amount ?? Infinity;
    for (const c of mine) {
      c.planned = Math.max(0, Math.min(c.planned, room));
      room -= c.planned;
    }
  }

  const splits: Record<string, PersonSplit> = {};
  people.forEach((p, person) => {
    const claims = counted
      .filter((c) => c.person === person)
      .sort((x, y) => rank.get(x.key)! - rank.get(y.key)!)
      .map((c) => ({ projectKey: c.key, accountId: c.accountId, planned: c.planned }));
    const balance = Object.fromEntries(p.accounts.map((a) => [a.id, currentBalanceOf(a, p.perAccount)]));
    splits[p.profileId] = allocate({ accounts: p.accounts, balance, reserve: p.reserve, claims });
  });

  // Les épinglés en tête de liste ; l'ordre de service des parts (rank) ne change pas.
  const listed = [...active].sort((a, b) => Number(pinned.has(b.key)) - Number(pinned.has(a.key)));
  const projects = listed.map(({ key, profileId, project }): ProjectLine => {
    const mine = counted.filter((c) => c.key === key);
    const byPerson: Record<string, number> = {};
    for (const c of mine) {
      const pid = people[c.person].profileId;
      if (pid in byPerson) continue;
      const accounts = Object.values(splits[pid].accounts);
      byPerson[pid] = round2(accounts.reduce((t, s) => t + (s.parts[key] ?? 0), 0));
    }
    const saved = round2(Math.min(project.amount ?? Infinity, Object.values(byPerson).reduce((t, x) => t + x, 0)));
    const monthly = round2(mine.reduce((t, c) => t + c.monthly, 0));
    const month = project.month;
    const isPinned = pinned.has(key);
    const due = kindOf(project) === "net_worth" ? false : month != null ? month <= cur : project.amount !== null && saved >= project.amount;
    // Second moteur : le plan du projet répond (date possible, écart à la date).
    if (isPinned || kindOf(project) !== "other") {
      return { key, profileId, project, saved, byPerson, monthly, needed: null, arrival: null, late: false, due, pinned: isPinned };
    }
    // La mise de côté des mois pas encore saisis compte pour le rythme (pas
    // de faux retard entre deux saisies), pas pour l'argent mis de côté.
    const pending = mine.reduce((t, c) => t + c.monthly * monthsBetween(c.pendingFrom, cur), 0);
    const missing = project.amount === null ? 0 : project.amount - Math.min(project.amount, saved + pending);
    const left = month ? monthsBetween(cur, month) : 0;
    const needed = month && missing > 0 && left > 0 ? ceil10(missing / left) : null;
    const arrival = missing <= 0 ? cur : monthly > 0 ? ymAdd(cur, Math.ceil(missing / monthly - 1e-9)) : null;
    const late = month != null && missing > 0 && (arrival == null || arrival > month);
    return { key, profileId, project, saved, byPerson, monthly, needed, arrival, late, due, pinned: false };
  });

  return { projects, people: splits };
}
