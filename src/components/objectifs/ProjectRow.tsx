import { planProgress, type ProjectPlan } from "../../utils/projectPlan";
import { kindOf, ymLabel, type ProjectLine } from "../../utils/projects";
import { Gauge, Money } from "../ui";
import "./ProjectsCard.css";

/** Prix d'achat arrondi au plus proche 5 000 € : le budget d'aujourd'hui est une estimation. */
const roundBudget = (x: number) => Math.round(x / 5000) * 5000;

/** Chiffre en haut à droite d'un projet du second moteur. `null` : la carte d'accueil, sans plan. */
export function ProjectFigure({ line, plan, currency }: { line: ProjectLine; plan?: ProjectPlan | null; currency?: string }) {
  if (!plan) return <>…</>;
  const { project } = line;
  const kind = kindOf(project);
  if (kind === "property") {
    if (plan.need !== null) {
      return (
        <>
          <Money value={plan.now} currency={currency} compact />
          <span className="projects-row-of">
            {" "}/ <Money value={plan.need} currency={currency} compact />
          </span>
        </>
      );
    }
    return <>{project.month ? ymLabel(project.month) : null}</>;
  }
  if (kind === "net_worth") {
    return (
      <>
        <Money value={plan.now} currency={currency} compact />
        {project.amount !== null && (
          <span className="projects-row-of">
            {" "}/ <Money value={project.amount} currency={currency} compact />
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <Money value={plan.now} currency={currency} bare={project.amount !== null} />
      {project.amount !== null && (
        <span className="projects-row-of">
          {" "}/ <Money value={project.amount} currency={currency} />
        </span>
      )}
    </>
  );
}

/** Sous le titre : la barre, le €/mois qui tient la date, ou (sans date, avec un objectif) la date possible et le rythme, puis le budget d'achat. */
export function ProjectBody({ line, plan, currency }: { line: ProjectLine; plan?: ProjectPlan | null; currency?: string }) {
  if (!plan) return null;
  const { project } = line;
  const pct = planProgress(plan);
  const month = project.month;
  const needed = plan.monthlyNeeded !== null && month ? plan.monthlyNeeded : null;
  const rhythm = !month && plan.need !== null && (plan.monthly > 0 || plan.possible);
  return (
    <>
      {pct !== null && <Gauge value={pct} size={8} label={project.label} />}
      {needed !== null && month && (
        <p className="projects-row-pace">
          <Money value={needed} currency={currency} />/mois · {ymLabel(month)}
        </p>
      )}
      {rhythm && (
        <p className="projects-row-pace">
          {plan.possible && `${ymLabel(plan.possible)} · `}
          <Money value={plan.monthly} currency={currency} />/mois
        </p>
      )}
      {kindOf(project) === "property" && (
        <p className="projects-row-pace">
          Budget aujourd'hui ≈ <Money value={roundBudget(plan.budget(0))} currency={currency} compact />
          {project.amount !== null && (
            <>
              {" "}/ <Money value={project.amount} currency={currency} compact />
            </>
          )}
        </p>
      )}
    </>
  );
}
