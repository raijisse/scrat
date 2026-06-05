import { useState } from "react";
import { useMoney } from "../utils/money";
import "./CompactBarChart.css";

export interface ChartPoint {
  label: string;
  value: number;
}

interface Props {
  data: ChartPoint[];
  currency?: string;
  ariaLabel?: string;
}

export function CompactBarChart({ data, currency = "EUR", ariaLabel }: Props) {
  const money = useMoney();
  const [hovered, setHovered] = useState<number | null>(null);

  if (data.length === 0) {
    return <div className="compact-bar-empty">Pas encore de données</div>;
  }
  const max = Math.max(...data.map((d) => d.value), 1);
  const active = hovered != null ? data[hovered] : null;
  const prev = hovered != null && hovered > 0 ? data[hovered - 1] : null;
  const diff = active && prev ? active.value - prev.value : null;

  return (
    <div className="compact-bar-wrap">
      {active && (
        <div
          className="compact-bar-tooltip"
          style={{ left: `${((hovered! + 0.5) / data.length) * 100}%` }}
        >
          <div className="compact-bar-tooltip-label">{active.label}</div>
          <div className="compact-bar-tooltip-value">{money(active.value, currency)}</div>
          {diff !== null && prev && (
            <div className={`compact-bar-tooltip-diff ${diff >= 0 ? "positive" : "negative"}`}>
              {diff >= 0 ? "+" : ""}{money(diff, currency)} <span>vs {prev.label}</span>
            </div>
          )}
        </div>
      )}
      <div
        className="compact-bar-chart"
        role="img"
        aria-label={ariaLabel}
        onMouseLeave={() => setHovered(null)}
      >
        {data.map((d, i) => {
          const isLast = i === data.length - 1;
          const isHovered = hovered === i;
          const h = max > 0 ? Math.max(2, (d.value / max) * 100) : 2;
          return (
            <div
              key={i}
              className={`compact-bar${isLast ? " compact-bar-last" : ""}${isHovered ? " compact-bar-hover" : ""}`}
              style={{ height: `${h}%` }}
              onMouseEnter={() => setHovered(i)}
              aria-label={`${d.label}: ${money(d.value, currency)}`}
            />
          );
        })}
      </div>
    </div>
  );
}
