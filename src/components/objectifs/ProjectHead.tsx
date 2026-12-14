import { fmtRate } from "../../utils/format";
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
  const amounts = (r: PlanRange | null, signed = false) =>
    r && rates ? (
      <p className="ph-range">
        entre {money(r.low, { signed })} ({fmtRate(rates.up)}) et {money(r.high, { signed })} ({fmtRate(rates.down)})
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
        {head.month !== null && head.early && head.late && rates && !(head.early === head.month && head.late === head.month) && (
          <p className="ph-range">
            entre {ymLabel(head.early)} ({fmtRate(rates.down)}) et {ymLabel(head.late)} ({fmtRate(rates.up)})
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
      {amounts(head.range, true)}
      {!compact && <SavingsLine plan={plan} currency={currency} />}
      {!compact && l && (l.payment !== null || l.principal !== null || l.month) && (
        <dl className="ph-levers">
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

/**
 * Ce qu'il faut verser chaque mois pour tenir la date, et ce qui est versé
 * aujourd'hui (le même €/mois que la liste des projets). Rien sans l'un ni l'autre.
 */
export function SavingsLine({ plan, currency }: { plan: ProjectPlan; currency?: string }) {
  const needed = plan.monthlyNeeded;
  const pace = plan.monthly >= 1 ? plan.monthly : null;
  if (needed === null && pace === null) return null;
  const perMonth = (v: number) => (
    <>
      <Money value={v} currency={currency} />/mois
    </>
  );
  return (
    <p className="ph-save">
      {needed !== null ? (
        <>
          <span className="ph-save-label">Épargne</span> {perMonth(needed)}
          {pace !== null && <> · tu mets {perMonth(pace)}</>}
        </>
      ) : (
        <>Tu mets {perMonth(pace as number)}</>
      )}
    </p>
  );
}
