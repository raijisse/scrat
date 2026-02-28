import type { Projection } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatEuro } from "../utils";
import "./TotalCard.css";

interface Props {
  projection: Projection;
  animationDelay?: number;
}

export function TotalCard({ projection, animationDelay = 0 }: Props) {
  const progressPct = (projection.total_current / projection.total_target) * 100;

  const estimatedDate = projection.estimated_target_date
    ? new Date(projection.estimated_target_date).toLocaleDateString("fr-FR", {
        month: "long",
        year: "numeric",
      })
    : null;

  const onTrack = projection.estimated_target_date
    ? new Date(projection.estimated_target_date) <= new Date("2026-12-31")
    : false;

  return (
    <div className="total-card-content">
      <div className="total-balance">
        <span className="total-current">{formatEuro(projection.total_current)}</span>
        <span className="total-separator"> / </span>
        <span className="total-target">{formatEuro(projection.total_target)}</span>
      </div>

      <ProgressBar value={progressPct} color={onTrack ? "var(--green)" : "var(--orange)"} delay={animationDelay} />

      <div className="total-projection">
        {estimatedDate ? (
          <span style={{ color: onTrack ? "var(--green)" : "var(--orange)" }}>
            Projection: target atteint en {estimatedDate} {onTrack ? "✓" : "⚠"}
          </span>
        ) : (
          <span style={{ color: "var(--text-secondary)" }}>
            Pas assez de données pour projeter
          </span>
        )}
      </div>
    </div>
  );
}
