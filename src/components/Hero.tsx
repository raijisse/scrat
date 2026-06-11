import { useMoney } from "../utils/money";
import "./Hero.css";

interface Props {
  netWorth: number;
  currency: string;
  annualPctText: string;
  objectiveLabel?: string;
  monthDelta?: number;
  perfText?: string;
  onPerfClick?: () => void;
}

export function Hero({ netWorth, currency, annualPctText, objectiveLabel, monthDelta, perfText, onPerfClick }: Props) {
  const money = useMoney();
  return (
    <section className="hero">
      <div className="hero-block hero-primary">
        <div className="hero-label">Patrimoine net</div>
        <div className="hero-num">{money(netWorth, currency)}</div>
        {monthDelta !== undefined && (
          <div className="hero-sub">
            <b className={monthDelta >= 0 ? "positive" : "negative"}>
              {monthDelta >= 0 ? "+" : ""}{money(monthDelta, currency)}
            </b> ce mois
          </div>
        )}
      </div>
      <div className="hero-block">
        <div className="hero-label">Progression annuelle</div>
        <div className="hero-kpi green">{annualPctText}</div>
      </div>
      {perfText !== undefined && (
        <button
          className="hero-block hero-perf-btn"
          onClick={onPerfClick}
          aria-label="Performance"
          type="button"
        >
          <div className="hero-label">Performance</div>
          <div className="hero-kpi violet">{perfText}</div>
        </button>
      )}
      {objectiveLabel && (
        <div className="hero-block">
          <div className="hero-label">Objectif</div>
          <div className="hero-kpi violet">{objectiveLabel}</div>
        </div>
      )}
    </section>
  );
}
