import type { WriteProfile } from "../../ScopeContext";
import type { ProjectPlan } from "../../utils/projectPlan";
import { kindOf, ymLabel, type ProjectLine, type ProjectsView } from "../../utils/projects";
import { Button, Card, CardHeader, Gauge, Money } from "../ui";
import { ProjectBody, ProjectFigure } from "./ProjectRow";
import "./ProjectsCard.css";

interface Props {
  view: ProjectsView;
  /** Plan des lignes du second moteur, par clé ; absent tant que les données de l'autre ne sont pas lues. */
  plans?: Record<string, ProjectPlan>;
  /** Ouvre la page d'un projet (Immobilier, Patrimoine, épinglé). */
  onOpen?: (l: ProjectLine) => void;
  /** Personne de la vue perso (sa part d'un projet commun). */
  selfId: string;
  isFoyer: boolean;
  /** Réserve de précaution (somme des personnes en foyer). */
  reserve: number;
  /** Comptes qui ne servent pas aux projets (libellés), à côté de la réserve. */
  outside?: string[];
  write: Pick<WriteProfile, "canWrite">;
  onNew: () => void;
  onEdit: (key: string) => void;
  onDone: (key: string) => void;
  onReserve: () => void;
  currency?: string;
}

/**
 * Objectifs, 3e bloc : les projets en cours, du plus proche au plus lointain.
 * Chacun : ce qui est de côté sur le montant, la barre, le €/mois et la date.
 * Immobilier, Patrimoine et projet épinglé suivent le plan du second moteur
 * (le €/mois qui tient la date) ; les autres, leur rythme et leur retard.
 * La vue foyer se lit seulement.
 */
export function ProjectsCard({ view, plans = {}, onOpen, selfId, isFoyer, reserve, outside = [], write, onNew, onEdit, onDone, onReserve, currency }: Props) {
  const empty = view.projects.length === 0;
  // Ce que les projets ne touchent pas : la réserve, puis le compte à part (ou leur nombre).
  const kept = (
    <>
      Réserve <Money value={reserve} currency={currency} />
      {outside.length > 0 && ` + ${outside.length === 1 ? outside[0] : `${outside.length} comptes`}`}
    </>
  );
  // La réserve se règle même sans projet ; en lecture, seulement s'il y a quelque chose à part.
  const reserveNode = write.canWrite ? (
    <Button variant="ghost" onClick={onReserve}>{kept}</Button>
  ) : reserve > 0 || outside.length > 0 ? (
    <span className="projects-reserve">{kept}</span>
  ) : undefined;
  return (
    <Card className="projects-card">
      <CardHeader title="Projets" action={reserveNode} />
      {!empty && (
        <ul className="projects-rows" aria-label="Projets en cours">
          {view.projects.map((l) => (
            <Row key={l.key} l={l} plan={plans[l.key]} onOpen={onOpen} selfId={selfId} isFoyer={isFoyer} canWrite={write.canWrite} onEdit={onEdit} onDone={onDone} currency={currency} />
          ))}
        </ul>
      )}
      {write.canWrite && (
        <div className="projects-foot">
          <Button variant="ghost" icon="plus" onClick={onNew}>
            Nouveau projet
          </Button>
        </div>
      )}
    </Card>
  );
}

function Row({ l, plan, onOpen, selfId, isFoyer, canWrite, onEdit, onDone, currency }: {
  l: ProjectLine;
  plan?: ProjectPlan;
  onOpen?: (l: ProjectLine) => void;
  selfId: string;
  isFoyer: boolean;
  canWrite: boolean;
  onEdit: (key: string) => void;
  onDone: (key: string) => void;
  currency?: string;
}) {
  const { project } = l;
  const done = l.due && canWrite && <DoneButton onClick={() => onDone(l.key)} />;
  const share = !isFoyer && project.shared && kindOf(project) === "other" && (
    <p className="projects-row-share">
      Ta part <Money value={l.byPerson[selfId] ?? 0} currency={currency} />
    </p>
  );
  // Immobilier, Patrimoine ou épinglé : le plan dit l'avancée et le €/mois ; le verdict reste sur la page.
  if (kindOf(project) !== "other" || l.pinned) {
    return (
      <li className="projects-row">
        <div className="projects-row-top">
          {onOpen || canWrite ? (
            <button type="button" className="projects-row-label projects-row-edit" onClick={() => (onOpen ? onOpen(l) : onEdit(l.key))}>
              {project.label}
            </button>
          ) : (
            <span className="projects-row-label">{project.label}</span>
          )}
          <span className="projects-row-fig">
            <ProjectFigure line={l} plan={plan} currency={currency} />
          </span>
        </div>
        <ProjectBody line={l} plan={plan} currency={currency} />
        {share}
        {done}
      </li>
    );
  }
  const pct = project.amount !== null && project.amount > 0 ? Math.min(100, (l.saved / project.amount) * 100) : 0;
  return (
    <li className="projects-row">
      <div className="projects-row-top">
        {canWrite ? (
          <button type="button" className="projects-row-label projects-row-edit" onClick={() => onEdit(l.key)}>
            {project.label}
          </button>
        ) : (
          <span className="projects-row-label">{project.label}</span>
        )}
        <span className="projects-row-fig">
          <Money value={l.saved} currency={currency} bare />
          {project.amount !== null && (
            <span className="projects-row-of">
              {" "}/ <Money value={project.amount} currency={currency} />
            </span>
          )}
        </span>
      </div>
      <Gauge value={pct} size={8} label={project.label} />
      <p className="projects-row-pace">
        {l.arrival && `${ymLabel(l.arrival)} · `}
        <Money value={l.monthly} currency={currency} />/mois
      </p>
      {l.late && l.needed != null && project.month && (
        <p className="projects-row-late">
          <Money value={l.needed} currency={currency} />/mois pour {ymLabel(project.month)}
        </p>
      )}
      {share}
      {done}
    </li>
  );
}

/** « C'est fait ? » d'une ligne à sa date. */
function DoneButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="projects-row-done">
      <Button variant="primary" onClick={onClick}>
        C'est fait ?
      </Button>
    </div>
  );
}
