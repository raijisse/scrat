import { ProgressBar } from "./ProgressBar";
import { useMoney } from "../utils/money";
import type { AnnualProgress } from "../utils";
import { Money } from "./Money";
import "./AnnualTargetCard.css";

interface Props {
  progress: AnnualProgress;
  currency: string;
  year: number;
}

/** Aggregate "objectif court terme" card: sum of every account's annual objective
 *  and the progress toward it — the same figure the Hero shows on the dashboard. */
export function AnnualTargetCard({ progress, currency, year }: Props) {
  const money = useMoney();
  const remaining = progress.target - progress.current;

  return (
    <div className="annual-target-content">
      <div className="annual-target-balance">
        <Money value={progress.current} currency={currency} className="annual-target-current" />
        <span className="annual-target-sep"> / </span>
        <Money value={progress.target} currency={currency} className="annual-target-goal" />
        <span className="annual-target-year">fin {year}</span>
      </div>

      <ProgressBar value={progress.pct} color="var(--section-invest)" />

      {/* « pour atteindre l'objectif », pas « à épargner » : la cible est un SOLDE
          à atteindre (projection.rs compare total_target au solde courant), pas
          un montant à verser. Les gains de marché y contribuent autant que
          l'épargne — promettre un effort d'épargne serait faux. */}
      <div className="annual-target-caption">
        {remaining > 0
          ? `Reste ${money(remaining, currency)} pour atteindre l'objectif`
          : "Objectif de l'année atteint 🎉"}
      </div>
    </div>
  );
}
