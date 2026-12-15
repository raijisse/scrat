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
  who?: Who;
}

/**
 * La tête d'un projet : le chiffre qui compte selon ce qui est saisi. Budget
 * (date seule), date possible (prix seul), ou écart (les deux) avec les
 * leviers pour le combler.
 */
export function ProjectHead({ plan, currency, compact, who }: Props) {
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
      {!compact && <SavingsLine plan={plan} currency={currency} who={who} />}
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

/** Qui lit la page : « toi » pour soi, le prénom des autres. */
export interface Who {
  selfId: string;
  nameOf: (id: string) => string;
}

/** Le sujet d'une phrase sur l'épargne : « tu » (soi seul), le prénom (un autre seul), « vous » (plusieurs). */
function subject(ids: string[], who?: Who): { kind: "tu" } | { kind: "vous" } | { kind: "name"; name: string } {
  if (ids.length > 1) return { kind: "vous" };
  if (ids.length === 1 && who && ids[0] !== who.selfId) return { kind: "name", name: who.nameOf(ids[0]) };
  return { kind: "tu" };
}
const conj = (s: ReturnType<typeof subject>, verb: { tu: string; vous: string; il: string }, cap = false) => {
  const text = s.kind === "tu" ? `tu ${verb.tu}` : s.kind === "vous" ? `vous ${verb.vous}` : `${s.name} ${verb.il}`;
  return cap ? text[0].toUpperCase() + text.slice(1) : text;
};

/**
 * Ce qu'il faut verser chaque mois pour tenir la date, et ce qui est versé
 * aujourd'hui (le même €/mois que la liste des projets), par personne quand
 * elles sont plusieurs. Avec `gather` (projet Immobilier) : d'abord ce que
 * l'épargne doit réunir à la date et ce qu'elle a déjà. Rien sans chiffre.
 */
export function SavingsLine({ plan, currency, who, gather }: {
  plan: ProjectPlan;
  currency?: string;
  who?: Who;
  gather?: { toSave: number; saved: number } | null;
}) {
  const needed = plan.monthlyNeeded;
  const pace = plan.monthly >= 1 ? plan.monthly : null;
  const self = who?.selfId;
  const bySelfFirst = [...plan.by].sort((a, b) => Number(b.id === self) - Number(a.id === self));
  const payers = bySelfFirst.filter((b) => b.monthly >= 1);
  const holders = bySelfFirst.filter((b) => b.now >= 1).map((b) => b.id);
  const perMonth = (v: number) => (
    <>
      <Money value={v} currency={currency} />/mois
    </>
  );
  const putting = (cap: boolean) => (
    <>
      {conj(subject(payers.map((b) => b.id), who), { tu: "mets", vous: "mettez", il: "met" }, cap)} {perMonth(pace as number)}
      {payers.length > 1 && (
        <>
          {" "}
          {payers.map((b, i) => (
            <span key={b.id}>
              {i > 0 && ", "}
              <span className="ph-who">
                {i === 0 && "("}
                {b.id === self ? "toi" : (who?.nameOf(b.id) ?? b.id)} <Money value={b.monthly} currency={currency} />
                {i === payers.length - 1 && ")"}
              </span>
            </span>
          ))}
        </>
      )}
    </>
  );
  const rhythm =
    needed === null && pace === null ? null : (
      <p className="ph-save">
        {needed !== null ? (
          <>
            <span className="ph-save-label">Épargne</span> {perMonth(needed)}
            {pace !== null && <> · {putting(false)}</>}
          </>
        ) : (
          putting(true)
        )}
      </p>
    );
  if (!gather || gather.toSave <= 0) return rhythm;
  return (
    <>
      <p className="ph-save">
        <span className="ph-save-label">Épargne</span> à réunir <Money value={gather.toSave} currency={currency} compact /> ·{" "}
        {conj(subject(holders, who), { tu: "as", vous: "avez", il: "a" })} <Money value={gather.saved} currency={currency} compact />
      </p>
      {rhythm}
    </>
  );
}
