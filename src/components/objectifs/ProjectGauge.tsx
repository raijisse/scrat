import { planProgress, type ProjectPlan } from "../../utils/projectPlan";
import { Gauge, Money } from "../ui";

/**
 * Barre d'un projet Immobilier avec prix (apport réuni aujourd'hui sur prix et
 * frais moins l'emprunt) ou Patrimoine avec montant (mesure sur montant).
 * Rien sans prix. `figures` : la ligne de chiffres sous la barre.
 */
export function ProjectGauge({ plan, property, label, currency, figures = true, className }: {
  plan: ProjectPlan;
  property: boolean;
  label: string;
  currency?: string;
  figures?: boolean;
  className?: string;
}) {
  const pct = planProgress(plan);
  if (pct === null || plan.need === null) return null;
  const start = figures ? (
    <>
      {property && "Apport réuni "}
      <Money value={plan.now} currency={currency} compact /> sur <Money value={plan.need} currency={currency} compact />
    </>
  ) : undefined;
  return <Gauge value={pct} size={8} label={label} start={start} className={className} />;
}
