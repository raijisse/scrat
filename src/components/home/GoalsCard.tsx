import { joinNames } from "../../ScopeContext";
import { jointMonth, planProgress, type ProjectPlan } from "../../utils/projectPlan";
import { kindOf, pinsOf, ymLabel, type ProjectLine } from "../../utils/projects";
import { ProjectHead } from "../objectifs/ProjectHead";
import type { useProjectsView } from "../objectifs/useProjectsView";
import { Avatar, AvatarStack, Callout, Card, CardHeader, Gauge, Money } from "../ui";
import { SeeAllLink } from "./WatchCard";
import "./GoalsCard.css";

/**
 * Le projet épinglé de chacun (spec §5.6) : profil, le sien ; foyer, celui de
 * chaque membre. Un projet commun épinglé par les deux : une ligne. Les deux
 * ont un projet Patrimoine personnel épinglé : « Ensemble », la date commune.
 * Aucune épingle : pas de carte.
 */
export interface GoalRow {
  id: string;
  name: string;
  /** undefined : pas encore lu (« … ») ; null : aucune épingle valide. */
  line: ProjectLine | null | undefined;
  /** null avec une ligne : pas de chiffre (données complètes, plan impossible). */
  plan: ProjectPlan | null;
}

/** Un projet affiché : un projet commun épinglé par plusieurs n'apparaît qu'une fois. */
export interface GoalGroup {
  ids: string[];
  names: string[];
  /** undefined : « … ». */
  line: ProjectLine | undefined;
  plan: ProjectPlan | null;
}

type ProjectsViewResult = ReturnType<typeof useProjectsView>;

/**
 * Chaque personne, son projet épinglé (`data[pid].pinned_project`) résolu sur
 * les lignes de la vue. Une épingle invalide (projet supprimé, terminé, de
 * l'autre sans être commun) est ignorée. « … » seulement tant qu'un membre
 * attendu n'est pas lu (`incomplete`) : données complètes, une épingle dont le
 * titulaire n'est pas lu (hors du foyer) est ignorée (Review Focus 5), et une
 * ligne sans plan garde son libellé, sans chiffre.
 */
export function pinnedGoalRows(
  persons: { id: string; name: string }[],
  v: Pick<ProjectsViewResult, "view" | "people" | "data" | "incomplete">,
  plans: Record<string, ProjectPlan>,
): GoalRow[] {
  const pins = pinsOf(v.people);
  return persons.map(({ id, name }): GoalRow => {
    const none: GoalRow = { id, name, line: null, plan: null };
    const unread: GoalRow = v.incomplete ? { id, name, line: undefined, plan: null } : none;
    const pin = v.data[id]?.pinned_project;
    if (!(id in v.data)) return unread;
    if (!pin) return none;
    if (!((pin.project_profile_id ?? id) in v.data)) return unread;
    const key = pins[id];
    const line = key ? v.view.projects.find((l) => l.key === key) : undefined;
    if (!line) return none;
    const plan = plans[key];
    if (plan) return { id, name, line, plan };
    return v.incomplete ? { id, name, line: undefined, plan: null } : { id, name, line, plan: null };
  });
}

/** Une ligne par projet affiché ; les personnes sans épingle n'en ont pas. */
export function goalGroups(rows: GoalRow[]): GoalGroup[] {
  const out: GoalGroup[] = [];
  for (const r of rows) {
    if (r.line === null) continue;
    const key = r.line?.key;
    const same = key ? out.find((g) => g.line?.key === key) : undefined;
    if (same) {
      same.ids.push(r.id);
      same.names.push(r.name);
    } else out.push({ ids: [r.id], names: [r.name], line: r.line, plan: r.plan });
  }
  return out;
}

/** « Ensemble » : chacun son projet Patrimoine personnel épinglé, la date où la somme atteint la somme des montants. */
function jointOf(groups: GoalGroup[], today: string): { amount: number; month: string | null } | null {
  const wealth = groups.flatMap((g) =>
    g.line && g.plan && kindOf(g.line.project) === "net_worth" && !g.line.project.shared && g.line.project.amount !== null
      ? [{ plan: g.plan, amount: g.line.project.amount }]
      : [],
  );
  if (wealth.length < 2) return null;
  const amount = wealth.reduce((t, w) => t + w.amount, 0);
  return { amount, month: jointMonth(wealth.map((w) => w.plan), amount, today) };
}

interface Props {
  /** Une par personne (pinnedGoalRows). */
  rows: GoalRow[];
  currency: string;
  isFoyer: boolean;
  /** « AAAA-MM-JJ ». */
  today: string;
  phone?: boolean;
  className?: string;
}

function GoalItem({ group, rank, currency, showName }: { group: GoalGroup; rank: number; currency: string; showName: boolean }) {
  const { line, plan, names } = group;
  const label = line?.project.label;
  return (
    <li className="goal">
      {(showName || label) && (
        <div className="goal-top">
          {showName &&
            (names.length > 1 ? (
              <AvatarStack names={names} size={22} />
            ) : (
              <Avatar name={names[0]} size={22} variant={rank % 2 === 0 ? "solid" : "soft"} />
            ))}
          <span className="goal-name">{showName ? joinNames(names) : label}</span>
          {showName && label && <span className="goal-label">{label}</span>}
        </div>
      )}
      {!line ? <p className="goal-none">…</p> : plan && <ProjectHead plan={plan} currency={currency} compact />}
      {line && plan && kindOf(line.project) !== "other" && planProgress(plan) !== null && plan.need !== null && (
        <Gauge
          value={planProgress(plan) ?? 0}
          size={8}
          label={line.project.label}
          className="goal-gauge"
          start={
            <>
              {kindOf(line.project) === "property" && "Apport réuni "}
              <Money value={plan.now} currency={currency} compact /> sur <Money value={plan.need} currency={currency} compact />
            </>
          }
        />
      )}
    </li>
  );
}

export function GoalsCard({ rows, currency, isFoyer, today, phone, className }: Props) {
  const groups = goalGroups(rows);
  if (groups.length === 0) return null;
  const joint = isFoyer ? jointOf(groups, today) : null;
  const cls = className ? `goals ${className}` : "goals";
  return (
    <Card stretch={!phone} className={cls}>
      {!phone && <CardHeader title="Projets" action={<SeeAllLink to="/objectifs">Tout voir</SeeAllLink>} />}
      <ul className="goals-list">
        {groups.map((g, i) => (
          <GoalItem key={g.line?.key ?? g.ids[0]} group={g} rank={i} currency={currency} showName={isFoyer} />
        ))}
      </ul>
      {joint && (
        <div className="goals-sum">
          <Callout>
            Ensemble : <b><Money value={joint.amount} currency={currency} compact /></b> ·{" "}
            {joint.month ? (
              <>
                possible en <b>{ymLabel(joint.month)}</b>
              </>
            ) : (
              "—"
            )}
          </Callout>
        </div>
      )}
    </Card>
  );
}
