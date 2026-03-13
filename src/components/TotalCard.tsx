import { useState } from "react";
import type { Projection, MonthlySnapshot } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatCurrency, computeStreak } from "../utils";
import "./TotalCard.css";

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

function formatMonthYear(d: Date): string {
  const months = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
  ];
  return `${months[d.getMonth()]} ${d.getFullYear()}`;
}

interface Props {
  projection: Projection;
  snapshots: MonthlySnapshot[];
  currency: string;
}

export function TotalCard({ projection, snapshots, currency }: Props) {
  const streak = computeStreak(snapshots);
  const totalCurrent = projection.total_current;
  const progressPct = (totalCurrent / projection.total_target) * 100;

  const yearEnd = new Date(new Date().getFullYear(), 11, 31);
  const onTrack = projection.estimated_target_date
    ? new Date(projection.estimated_target_date) <= yearEnd
    : false;

  const countdown = formatCountdown(projection.estimated_target_date);

  // Simulator
  const [simOpen, setSimOpen] = useState(false);
  const avgMonthly = projection.per_account.reduce(
    (sum, a) => sum + a.monthly_avg_contribution, 0
  );
  const defaultAmount = Math.round(avgMonthly / 50) * 50 || 200;
  const [simAmount, setSimAmount] = useState(defaultAmount);

  const remaining = projection.total_target - totalCurrent;
  const monthsToAnnual = simAmount > 0 ? Math.ceil(Math.max(remaining, 0) / simAmount) : null;
  const annualDate = monthsToAnnual !== null
    ? new Date(Date.now() + monthsToAnnual * 30.44 * 24 * 60 * 60 * 1000)
    : null;

  return (
    <div className="total-card-content">
      <div className="total-balance">
        <span className="total-current">{formatCurrency(totalCurrent, currency)}</span>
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

      <div className="sim-toggle" onClick={() => setSimOpen(!simOpen)}>
        Simuler {simOpen ? "\u25BE" : "\u25B8"}
      </div>

      {simOpen && (
        <div className="sim-panel">
          <div className="sim-slider-row">
            <input
              type="range"
              className="sim-slider"
              min={50}
              max={2000}
              step={50}
              value={simAmount}
              onChange={(e) => setSimAmount(Number(e.target.value))}
            />
            <span className="sim-amount">{formatCurrency(simAmount, currency)}/mois</span>
          </div>
          <div className="sim-results">
            {remaining <= 0 ? (
              <div className="sim-line sim-line-green">Objectif annuel déjà atteint</div>
            ) : annualDate ? (
              <div className="sim-line">
                Objectif en <strong>{formatMonthYear(annualDate)}</strong>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
