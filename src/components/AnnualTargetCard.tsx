import { ProgressBar } from "./ProgressBar";
import { useMoney } from "../utils/money";
import type { AnnualProgress } from "../utils";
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
        <span className="annual-target-current">{money(progress.current, currency)}</span>
        <span className="annual-target-sep"> / </span>
        <span className="annual-target-goal">{money(progress.target, currency)}</span>
        <span className="annual-target-year">fin {year}</span>
      </div>

      <ProgressBar value={progress.pct} color="var(--section-invest)" />

      <div className="annual-target-caption">
        {remaining > 0
          ? `Reste ${money(remaining, currency)} à épargner cette année`
          : "Objectif de l'année atteint 🎉"}
      </div>
    </div>
  );
}
