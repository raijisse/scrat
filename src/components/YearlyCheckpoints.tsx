import { formatCurrency } from "../utils";
import type { YearlyCheckpoint } from "../utils/projections";
import "./YearlyCheckpoints.css";

interface Props {
  checkpoints: YearlyCheckpoint[];
  currency: string;
  max?: number;
  emptyHint?: string;
}

export function YearlyCheckpoints({ checkpoints, currency, max = 5, emptyHint }: Props) {
  if (checkpoints.length === 0) {
    if (!emptyHint) return null;
    return <div className="yearly-checkpoints-empty">{emptyHint}</div>;
  }
  return (
    <div className="yearly-checkpoints">
      {checkpoints.slice(0, max).map((cp) => (
        <div key={cp.year} className="checkpoint">
          <span className="checkpoint-year">{cp.year}</span>
          <span className="checkpoint-value">{formatCurrency(cp.projected, currency)}</span>
        </div>
      ))}
    </div>
  );
}
