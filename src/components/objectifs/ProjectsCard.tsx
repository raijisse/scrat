import type { ReactNode } from "react";
import type { WriteProfile } from "../../ScopeContext";
import { fmtLoanYears, fmtRate } from "../../utils/format";
import type { ProjectPlan } from "../../utils/projectPlan";
import { kindOf, ymLabel, type ProjectLine, type ProjectsView } from "../../utils/projects";
import { Button, Card, CardHeader, Gauge, Money } from "../ui";
import { ProjectGauge } from "./ProjectGauge";
import { ProjectHead } from "./ProjectHead";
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
  write: Pick<WriteProfile, "canWrite">;
  onNew: () => void;
  onEdit: (key: string) => void;
  onDone: (key: string) => void;
  onReserve: () => void;
  currency?: string;
}

/**
 * Objectifs, 3e bloc : les projets en cours, du plus proche au plus lointain.
 * Chacun : ce qui est de côté sur le montant, la date atteinte au rythme
 * choisi, et le €/mois qui tient la date s'il est en retard. La vue foyer
 * se lit seulement.
 */
export function ProjectsCard({ view, plans = {}, onOpen, selfId, isFoyer, reserve, write, onNew, onEdit, onDone, onReserve, currency }: Props) {
  const empty = view.projects.length === 0;
  // La réserve se règle même sans projet ; en lecture, seulement si elle existe.
  const reserveNode = write.canWrite ? (
    <Button variant="ghost" onClick={onReserve}>
      Réserve <Money value={reserve} currency={currency} />
    </Button>
  ) : reserve > 0 ? (
    <span className="projects-reserve">
      Réserve <Money value={reserve} currency={currency} />
    </span>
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
  const kind = kindOf(project);
  const done = l.due && canWrite && <DoneButton onClick={() => onDone(l.key)} />;
  if (kind !== "other") return <EngineRow l={l} plan={plan} onOpen={onOpen} currency={currency} done={done} />;
  const pct = project.amount !== null && project.amount > 0 ? Math.min(100, (l.saved / project.amount) * 100) : 0;
  // Épinglé sans parts : il reçoit le disponible, la tête dit tout (comme la feuille sans « Mis de côté »).
  const pace = !l.pinned || l.saved > 0 || l.monthly > 0 || Object.keys(l.byPerson).length > 0;
  return (
    <li className="projects-row">
      <div className="projects-row-top">
        {canWrite || (l.pinned && onOpen) ? (
          <button type="button" className="projects-row-label projects-row-edit" onClick={() => (l.pinned && onOpen ? onOpen(l) : onEdit(l.key))}>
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
      {l.pinned && (plan ? <ProjectHead plan={plan} currency={currency} compact /> : <p className="projects-row-pace">…</p>)}
      {pace && (
        <>
          <Gauge value={pct} size={8} label={project.label} />
          <p className="projects-row-pace">
            {l.arrival && `${ymLabel(l.arrival)} · `}
            <Money value={l.monthly} currency={currency} />/mois
          </p>
        </>
      )}
      {l.late && l.needed != null && project.month && (
        <p className="projects-row-late">
          <Money value={l.needed} currency={currency} />/mois pour {ymLabel(project.month)}
        </p>
      )}
      {!isFoyer && project.shared && (
        <p className="projects-row-share">
          Ta part <Money value={l.byPerson[selfId] ?? 0} currency={currency} />
        </p>
      )}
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

/** Ligne Immobilier ou Patrimoine : la tête du plan, puis le crédit, l'apport et les frais. */
function EngineRow({ l, plan, onOpen, currency, done }: {
  l: ProjectLine;
  plan?: ProjectPlan;
  onOpen?: (l: ProjectLine) => void;
  currency?: string;
  /** « C'est fait ? », à la date d'un projet Immobilier. */
  done?: ReactNode;
}) {
  const { project } = l;
  const property = kindOf(project) === "property";
  const loan = project.loan ?? null;
  return (
    <li className="projects-row">
      <div className="projects-row-top">
        <button type="button" className="projects-row-label projects-row-edit" onClick={() => onOpen?.(l)}>
          {project.label}
        </button>
        <span className="projects-row-fig">
          {plan ? (
            property ? (
              <>
                {project.month && ymLabel(project.month)}
                {project.month && project.amount !== null && " · "}
                {project.amount !== null && <Money value={project.amount} currency={currency} compact />}
              </>
            ) : (
              <>
                <Money value={plan.now} currency={currency} compact />
                {project.amount !== null && (
                  <span className="projects-row-of">
                    {" "}/ <Money value={project.amount} currency={currency} compact />
                  </span>
                )}
              </>
            )
          ) : (
            "…"
          )}
        </span>
      </div>
      {plan ? <ProjectHead plan={plan} currency={currency} compact /> : <p className="projects-row-pace">…</p>}
      {/* Patrimoine : les chiffres sont déjà en haut à droite. */}
      {plan && <ProjectGauge plan={plan} property={property} label={project.label} currency={currency} figures={property} />}
      {plan && property && (
        <dl className="projects-row-facts">
          {loan && (
            <div>
              <dt>Crédit</dt>
              <dd>
                <Money value={plan.payment} currency={currency} />/mois · {fmtRate(loan.rate)} · {fmtLoanYears(loan.months)}
              </dd>
            </div>
          )}
          <div>
            <dt>Apport</dt>
            <dd>
              <Money value={plan.resale + plan.savings} currency={currency} compact />
            </dd>
          </div>
          <div>
            <dt>Frais de notaire</dt>
            <dd>
              <Money value={plan.notary} currency={currency} compact />
            </dd>
          </div>
        </dl>
      )}
      {done}
    </li>
  );
}
