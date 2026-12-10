import { ymLabel } from "../../utils/projects";
import type { PlanRange, ProjectPlan } from "../../utils/projectPlan";
import { Money } from "../ui";
import "./ProjectHead.css";

interface Props {
  plan: ProjectPlan;
  currency?: string;
  /** Sans les leviers (liste). */
  compact?: boolean;
}

/** 0,03 → « 3 % », 0,035 → « 3,5 % » (espace fine insécable). */
function pct(rate: number): string {
  return `${String(Math.round(rate * 1e4) / 100).replace(".", ",")} %`;
}

/**
 * La tête d'un projet : le chiffre qui compte selon ce qui est saisi. Budget
 * (date seule), date possible (prix seul), ou écart (les deux) avec les
 * leviers pour le combler.
 */
export function ProjectHead({ plan, currency, compact }: Props) {
  const { head, rates } = plan;
  if (!head) return null;
  const money = (v: number, o: { signed?: boolean; tone?: "pos" | "neg" } = {}) => (
    <Money value={v} currency={currency} compact {...o} />
  );
  const amounts = (r: PlanRange | null) =>
    r && rates ? (
      <p className="ph-range">
        entre {money(r.low)} ({pct(rates.up)}) et {money(r.high)} ({pct(rates.down)})
      </p>
    ) : null;

  if (head.kind === "budget") {
    return (
      <div className="ph">
        <p className="ph-main">
          <span className="ph-label">Budget d'achat</span> <span className="ph-fig">{money(head.value)}</span>
        </p>
        {amounts(head.range)}
      </div>
    );
  }
  if (head.kind === "date") {
    return (
      <div className="ph">
        <p className="ph-main">
          {head.month === null ? (
            <span className="ph-fig">—</span>
          ) : (
            <span className="ph-label">
              Possible en <span className="ph-fig">{ymLabel(head.month)}</span>
            </span>
          )}
        </p>
        {head.month !== null && head.early && head.late && rates && (
          <p className="ph-range">
            entre {ymLabel(head.early)} ({pct(rates.down)}) et {ymLabel(head.late)} ({pct(rates.up)})
          </p>
        )}
      </div>
    );
  }
  const ok = head.value >= 0;
  const l = head.levers;
  return (
    <div className="ph">
      <p className="ph-main">
        <span className={`ph-label ${ok ? "ph-ok" : "ph-short"}`}>{ok ? "Ça passe" : "Il manque"}</span>{" "}
        <span className="ph-fig">{ok ? money(head.value, { signed: true, tone: "pos" }) : money(-head.value, { tone: "neg" })}</span>
      </p>
      {amounts(head.range)}
      {!compact && l && (
        <dl className="ph-levers">
          <div>
            <dt>Épargne en plus</dt>
            <dd>{money(l.monthly)}/mois</dd>
          </div>
          {l.payment !== null && (
            <div>
              <dt>ou mensualité</dt>
              <dd>{money(l.payment)}/mois</dd>
            </div>
          )}
          {l.payment === null && l.principal !== null && (
            <div>
              <dt>ou emprunt</dt>
              <dd>{money(l.principal)}</dd>
            </div>
          )}
          {l.month && (
            <div>
              <dt>ou date</dt>
              <dd>{ymLabel(l.month)}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
