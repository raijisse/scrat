import { useState } from "react";
import type { Available, ProjectPlan } from "../../utils/projects";
import { useMoney } from "../../utils/money";
import { Avatar, AvatarStack, Button, Card, CardHeader, EmptyState, Glyph, IconButton, Legend, Money, Sheet, StackedBar, type BarKind } from "../ui";
import "./ProjectsCard.css";

/**
 * Les projets, sur la page Objectifs : ce qui peut sortir aujourd'hui, net
 * d'impôt ; puis chaque projet à sa date, couvert ou non. Sa fiche dit la
 * part de chacun, d'où vient l'argent, l'impôt, et ce qui ne compte pas.
 */

export interface Person {
  id: string;
  name: string;
}

interface Props {
  available: Available;
  plans: ProjectPlan[];
  people: Person[];
  isFoyer: boolean;
  currency: string;
  /** Absent : lecture seule (lien de partage, hors ligne). */
  onAdd?: () => void;
  onEdit?: (plan: ProjectPlan) => void;
  onEditReserve?: () => void;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthOf = (ym: string) => MONTHS[+ym.slice(5, 7) - 1];
const yearOf = (ym: string) => ym.slice(0, 4);
const PERSON_KIND: BarKind[] = ["seq-3", "seq-5", "seq-4", "seq-6"];

/** Qui paie : les deux pour un projet commun (en foyer), sinon son titulaire. */
function payersOf(plan: ProjectPlan, people: Person[]): Person[] {
  if (plan.project.shared) return people;
  return people.filter((p) => p.id === plan.project.owner);
}

export function ProjectsCard({ available, plans, people, isFoyer, currency, onAdd, onEdit, onEditReserve }: Props) {
  const [open, setOpen] = useState<ProjectPlan | null>(null);
  const money = useMoney();
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const segments = [
    { value: available.livrets, kind: "seq-2" as const, label: "Livrets" },
    { value: available.placements, kind: "seq-4" as const, label: "Placements" },
    { value: available.reserve, kind: "seq-6" as const, label: "Réserve" },
    { value: available.blocked, kind: "added" as const, label: "Non comptés" },
  ];
  return (
    <Card className="prj">
      <CardHeader
        title="Projets"
        action={onAdd && <Button variant="secondary" icon="plus" onClick={onAdd}>Ajouter</Button>}
      />
      <div className="prj-avail">
        <span className="label-micro">Disponible aujourd'hui</span>
        <span className="prj-avail-main">
          <Money value={available.total} currency={currency} size="lg" />
          <span className="u-muted">net d'impôt</span>
        </span>
      </div>
      <StackedBar
        className="prj-bar"
        height={10}
        segments={segments}
        label={segments.filter((s) => s.value > 0).map((s) => `${s.label} ${money(s.value, currency, { text: true })}`).join(", ")}
      />
      <div className="prj-legend-row">
        <Legend className="prj-legend" currency={currency} items={segments.filter((s) => s.value > 0.5).map((s) => ({ kind: s.kind, label: s.label, amount: s.value }))} />
        {onEditReserve && (
          <IconButton icon="pencil" label="Modifier la réserve" variant="ghost" onClick={onEditReserve} />
        )}
      </div>
      {isFoyer && people.length > 1 && (
        <ul className="prj-people">
          {people.map((p, i) => (
            <li key={p.id}>
              <Avatar name={p.name} size={22} variant={i === 0 ? "solid" : "soft"} />
              <Money value={available.byOwner[p.id] ?? 0} currency={currency} />
            </li>
          ))}
        </ul>
      )}

      {plans.length === 0 ? (
        <EmptyState compact icon="target" title="Aucun projet" />
      ) : (
        <ul className="prj-list">
          {plans.map((plan) => {
            const p = plan.project;
            const payers = payersOf(plan, people);
            const status = plan.past ? "passé" : plan.short > 0 ? `il manque ${money(plan.short, currency, { text: true })}` : "couvert";
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className={plan.past ? "prj-row prj-row--past" : "prj-row"}
                  aria-label={`${p.label}, ${money(p.amount, currency, { text: true })}, ${monthOf(p.month)} ${yearOf(p.month)}, ${status}`}
                  onClick={() => setOpen(plan)}
                >
                  <span className="prj-date">
                    <span>{monthOf(p.month)}</span>
                    <span className="num">{yearOf(p.month)}</span>
                  </span>
                  <span className="prj-main">
                    <span className="prj-label">{p.label}</span>
                    <span className="prj-sub">
                      {isFoyer && payers.length > 0 && <AvatarStack names={payers.map((x) => x.name)} size={22} />}
                      {plan.past ? null : plan.tax >= 0.5 ? (
                        <span><Money value={plan.tax} currency={currency} /> d'impôt</span>
                      ) : (
                        <span>sans impôt</span>
                      )}
                    </span>
                  </span>
                  <span className="prj-end">
                    <Money value={p.amount} currency={currency} />
                    {plan.past ? (
                      <span className="prj-status">passé</span>
                    ) : plan.short > 0 ? (
                      <span className="prj-status prj-status--short">
                        <Glyph name="alert" size={14} /> Il manque <Money value={plan.short} currency={currency} />
                      </span>
                    ) : (
                      <span className="prj-status prj-status--ok">
                        <Glyph name="check" size={14} /> Couvert
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open && (
        <Sheet
          open
          onClose={() => setOpen(null)}
          title={open.project.label}
          description={
            <>
              {money(open.project.amount, currency, { text: true })} · {monthOf(open.project.month)} {yearOf(open.project.month)}
              {open.project.shared && " · commun"}
              {open.project.keeps_value && " · reste dans le patrimoine"}
            </>
          }
          footer={
            onEdit && (
              <Button variant="secondary" icon="pencil" onClick={() => { const p = open; setOpen(null); onEdit(p); }}>
                Modifier
              </Button>
            )
          }
        >
          <ProjectDetail plan={open} nameOf={nameOf} isFoyer={isFoyer} currency={currency} />
        </Sheet>
      )}
    </Card>
  );
}

function ProjectDetail({ plan, nameOf, isFoyer, currency }: { plan: ProjectPlan; nameOf: (id: string) => string; isFoyer: boolean; currency: string }) {
  if (plan.past) return <p className="u-muted">Mois passé.</p>;
  const total = plan.lines.reduce((s, l) => s + l.gross, 0);
  return (
    <div className="prj-detail">
      {plan.short > 0 ? (
        <div className="prj-verdict prj-verdict--short">
          <span className="prj-verdict-main">
            <Glyph name="alert" size={18} /> Il manque <Money value={plan.short} currency={currency} />
          </span>
          {plan.effort != null && (
            <span className="prj-verdict-sub">
              soit <Money value={plan.effort} currency={currency} signed />/mois
            </span>
          )}
        </div>
      ) : (
        <div className="prj-verdict prj-verdict--ok">
          <span className="prj-verdict-main">
            <Glyph name="checkc" size={18} /> Couvert
          </span>
          <span className="prj-verdict-sub">
            marge <Money value={plan.margin} currency={currency} />
          </span>
        </div>
      )}

      {isFoyer && plan.shares.length > 1 && (
        <div className="prj-shares">
          <StackedBar
            height={6}
            label={plan.shares.map((s) => `${nameOf(s.owner)} ${Math.round((s.net / Math.max(1, plan.due)) * 100)} %`).join(", ")}
            segments={plan.shares.map((s, i) => ({ value: Math.max(0, s.net), kind: PERSON_KIND[i % PERSON_KIND.length], label: nameOf(s.owner) }))}
          />
          <Legend
            currency={currency}
            items={plan.shares.map((s, i) => ({ kind: PERSON_KIND[i % PERSON_KIND.length], label: nameOf(s.owner), amount: s.net }))}
          />
        </div>
      )}

      {plan.lines.length > 0 && (
        <table className="prj-from" aria-label="D'où vient l'argent">
          <thead>
            <tr>
              <th scope="col" className="label-micro">D'où vient l'argent</th>
              <th scope="col" className="label-micro">Retiré</th>
              <th scope="col" className="label-micro">Impôt</th>
            </tr>
          </thead>
          <tbody>
            {plan.lines.map((l) => (
              <tr key={l.accountId}>
                <th scope="row">
                  {isFoyer && <Avatar name={nameOf(l.owner)} size={22} />}
                  <span>{l.label}</span>
                </th>
                <td><Money value={l.gross} currency={currency} /></td>
                <td>{l.tax >= 0.5 ? <Money value={l.tax} currency={currency} /> : <span className="u-faint">—</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td><Money value={total} currency={currency} /></td>
              <td><Money value={plan.tax} currency={currency} /></td>
            </tr>
          </tfoot>
        </table>
      )}

      {plan.excluded.length > 0 && (
        <div className="prj-excluded">
          <span className="label-micro">Non comptés</span>
          <ul>
            {plan.excluded.map((x) => (
              <li key={x.accountId}>
                <span className="prj-ex-name">
                  {isFoyer && <Avatar name={nameOf(x.owner)} size={22} />}
                  <span>{x.label}</span>
                  <span className="u-muted">{x.reason}</span>
                </span>
                <Money value={x.value} currency={currency} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
