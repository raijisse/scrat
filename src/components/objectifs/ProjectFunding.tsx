import { useState, type ReactNode } from "react";
import type { Project } from "../../types";
import { fmtLoanYears, fmtRate } from "../../utils/format";
import { fundingOf } from "../../utils/projectFunding";
import type { ProjectPlan } from "../../utils/projectPlan";
import { ymLabel } from "../../utils/projects";
import { Legend, Money, StackedBar, type BarSegment, type LegendItem } from "../ui";
import { SavingsLine, type Who } from "./ProjectHead";
import "./ProjectHead.css";
import "./ProjectFunding.css";

interface Props {
  project: Project;
  plan: ProjectPlan;
  /** Mois du plan, compté depuis ce mois-ci (0 = aujourd'hui). */
  k: number;
  /** Revente détaillée : valeur retenue et restant dû au mois du plan ; null sans détail. */
  sale: { value: number; crd: number } | null;
  currency?: string;
  who?: Who;
}

/**
 * La carte d'un projet Immobilier : d'où vient l'argent (crédit, revente,
 * épargne) face à ce qu'il faut réunir (prix + frais), ce qui manque, et
 * l'épargne par mois. Le détail du crédit et de la revente s'ouvre au toucher.
 */
export function ProjectFunding({ project, plan, k, sale, currency, who }: Props) {
  const [open, setOpen] = useState<"credit" | "resale" | null>(null);
  const f = fundingOf(plan, project.amount ?? null);
  const head = plan.head;
  const loan = project.loan ?? null;
  const money = (v: number, o: { signed?: boolean; tone?: "pos" | "neg" } = {}) => (
    <Money value={v} currency={currency} compact {...o} />
  );
  const toggle = (which: "credit" | "resale") => setOpen((o) => (o === which ? null : which));
  const tap = (which: "credit" | "resale", label: string) => (
    <button type="button" className="pf-tap" aria-expanded={open === which} onClick={() => toggle(which)}>
      {label}
    </button>
  );

  // Le chiffre qui compte : l'écart en argent (prix et date), la date possible (prix seul), le budget (sans prix).
  let verdict: ReactNode;
  if (f.gap !== null && project.month) {
    const short = f.gap > 0;
    verdict = (
      <>
        <span className={`ph-label ${short ? "ph-short" : "ph-ok"}`}>{short ? "Il manque" : "Ça passe"}</span>{" "}
        <span className="ph-fig">{short ? money(f.gap, { tone: "neg" }) : money(-f.gap, { signed: true, tone: "pos" })}</span>
      </>
    );
  } else if (f.total !== null) {
    const month = head?.kind === "date" ? head.month : null;
    verdict =
      month === null ? (
        <span className="ph-fig">—</span>
      ) : (
        <span className="ph-label">
          Possible en <span className="ph-fig">{ymLabel(month)}</span>
        </span>
      );
  } else {
    verdict = (
      <>
        <span className="ph-label">Budget d'achat</span> <span className="ph-fig">{money(plan.budget(k))}</span>
      </>
    );
  }

  const segments: BarSegment[] = [
    { value: f.loan, kind: "seq-5", label: "Crédit" },
    { value: f.resale, kind: "savings2", label: "Revente" },
    { value: f.savings, kind: "savings", label: "Épargne" },
    ...(f.gap !== null && f.gap > 0 ? [{ value: f.gap, kind: "added" as const, label: "Manque" }] : []),
  ];
  const legend: LegendItem[] = [
    ...(f.loan > 0 ? [{ kind: "seq-5" as const, label: tap("credit", "Crédit"), amount: f.loan, compact: true }] : []),
    ...(project.sale ? [{ kind: "savings2" as const, label: sale ? tap("resale", "Revente") : "Revente", amount: f.resale, compact: true }] : []),
    { kind: "savings", label: "Épargne", amount: f.savings, compact: true },
  ];

  // La fourchette à ±1 point de taux, sous le crédit : en argent (prix et date), en dates (prix seul), en budget (sans prix).
  let range: ReactNode = null;
  if (plan.rates) {
    const { up, down } = plan.rates;
    if (f.range && project.month) {
      range = <> · entre {money(f.range.low, { signed: true })} ({fmtRate(up)}) et {money(f.range.high, { signed: true })} ({fmtRate(down)})</>;
    } else if (head?.kind === "date" && head.early && head.late && head.month) {
      range = <> · entre {ymLabel(head.early)} ({fmtRate(down)}) et {ymLabel(head.late)} ({fmtRate(up)})</>;
    } else if (head?.kind === "budget" && head.range) {
      range = <> · entre {money(head.range.low)} ({fmtRate(up)}) et {money(head.range.high)} ({fmtRate(down)})</>;
    } else if (plan.paymentRange) {
      range = <> · mensualité entre {money(plan.paymentRange.low)} ({fmtRate(down)}) et {money(plan.paymentRange.high)} ({fmtRate(up)})</>;
    }
  }

  const levers = head?.kind === "gap" && f.gap !== null && f.gap > 0 ? head.levers : null;
  const leverParts: ReactNode[] = [];
  if (levers?.payment != null) leverParts.push(<>ou mensualité <Money value={levers.payment} currency={currency} />/mois</>);
  if (levers && levers.payment === null && levers.principal !== null) leverParts.push(<>ou emprunt {money(levers.principal)}</>);
  if (levers?.month) leverParts.push(<>ou {ymLabel(levers.month)}</>);

  return (
    <div className="ph pf">
      <p className="ph-main">{verdict}</p>
      {f.total !== null && f.price !== null ? (
        <p className="pf-total">
          À réunir {money(f.total)} · prix {money(f.price)} + frais {money(f.notary)}
        </p>
      ) : (
        <p className="pf-total">Frais de notaire {money(f.notary)}</p>
      )}
      <StackedBar segments={segments} height={10} label={segments.filter((s) => s.value > 0).map((s) => s.label).join(", ")} className="pf-bar" />
      <Legend items={legend} currency={currency} className="pf-legend" />
      {open === "credit" && loan && (
        <p className="pf-detail">
          <Money value={plan.payment} currency={currency} />/mois · {fmtRate(loan.rate)} · {fmtLoanYears(loan.months)}
          {range}
        </p>
      )}
      {open === "resale" && sale && (
        <p className="pf-detail">
          <Money value={sale.value} currency={currency} /> − <Money value={sale.crd} currency={currency} /> dû en {ymLabel(plan.refMonth)}
        </p>
      )}
      <SavingsLine plan={plan} currency={currency} who={who} gather={f.toSave !== null ? { toSave: f.toSave, saved: f.saved } : null} />
      {leverParts.length > 0 && (
        <p className="pf-levers">
          {leverParts.map((p, i) => (
            <span key={i}>
              {i > 0 && " · "}
              {p}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
