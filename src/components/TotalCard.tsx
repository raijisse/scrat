import type { Projection, MonthlySnapshot } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatCurrency } from "../utils";
import "./TotalCard.css";

function computeStreak(snapshots: MonthlySnapshot[]): number {
  const monthSet = new Set(snapshots.map((s) => s.month));
  const months = Array.from(monthSet).sort().reverse();
  let streak = 0;
  for (const month of months) {
    const monthSnapshots = snapshots.filter((s) => s.month === month);
    const totalContrib = monthSnapshots.reduce((sum, s) => sum + s.total_contributions, 0);
    if (totalContrib > 0) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

function formatCountdown(dateStr: string | null): string | null {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) return "Objectif atteint !";
  const totalMonths = Math.ceil(diffMs / (1000 * 60 * 60 * 24 * 30.44));
  if (totalMonths >= 24) {
    const years = Math.floor(totalMonths / 12);
    const months = totalMonths % 12;
    return months > 0
      ? `${years} an${years > 1 ? "s" : ""} ${months} mois`
      : `${years} an${years > 1 ? "s" : ""}`;
  }
  return `${totalMonths} mois`;
}

interface Props {
  projection: Projection;
  snapshots: MonthlySnapshot[];
  currency: string;
}

export function TotalCard({ projection, snapshots, currency }: Props) {
  const streak = computeStreak(snapshots);
  const progressPct = (projection.total_current / projection.total_target) * 100;

  const onTrack = projection.estimated_target_date
    ? new Date(projection.estimated_target_date) <= new Date("2026-12-31")
    : false;

  const countdown = formatCountdown(projection.estimated_target_date);

  return (
    <div className="total-card-content">
      <div className="total-balance">
        <span className="total-current">{formatCurrency(projection.total_current, currency)}</span>
        <span className="total-separator"> / </span>
        <span className="total-target">{formatCurrency(projection.total_target, currency)}</span>
      </div>

      <ProgressBar value={progressPct} color={onTrack ? "var(--green)" : "var(--orange)"} />

      <div className="total-stats">
        <div className="total-projection">
          {countdown ? (
            <span style={{ color: onTrack ? "var(--green)" : "var(--orange)" }}>
              {countdown} {onTrack ? "✓" : "⚠"}
            </span>
          ) : (
            <span style={{ color: "var(--text-secondary)" }}>
              Pas assez de donnees pour projeter
            </span>
          )}
        </div>
        {streak > 0 && (
          <div className="total-streak">
            {streak} mois consecutif{streak > 1 ? "s" : ""}
          </div>
        )}
      </div>
    </div>
  );
}
