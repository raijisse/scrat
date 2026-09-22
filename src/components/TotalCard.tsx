import { useState } from "react";
import type { Projection, MonthlySnapshot, Account, Position } from "../types";
import { ProgressBar } from "./ProgressBar";
import { computeStreak, startOfYearBalance, categoryOf } from "../utils";
import { useMoney } from "../utils/money";
import { computeMonthlyGains } from "../utils/monthlyGains";
import "./TotalCard.css";
import { Icon } from "./icons/Icon";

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

function computeMonthlySummary(
  snapshots: MonthlySnapshot[],
  accounts: Account[],
  totalTarget: number,
  portfolioSnapshots: Record<string, number>,
  livePortfolioValues: Record<string, number>,
): { month: string; contributions: number; gains: number; deltaPct: number } | null {
  const months = [...new Set(snapshots.map((s) => s.month))].sort();
  if (months.length < 2) return null;

  const currentMonth = months[months.length - 1];
  const prevMonth = months[months.length - 2];

  const currentSnaps = snapshots.filter((s) => s.month === currentMonth);

  const contributions = currentSnaps.reduce((sum, s) => sum + s.total_contributions, 0);
  const gains = computeMonthlyGains(
    currentMonth,
    prevMonth,
    snapshots,
    accounts,
    portfolioSnapshots,
    livePortfolioValues,
  );

  function totalAtMonth(upToMonth: string, isCurrentMonth: boolean): number {
    let total = 0;
    for (const account of accounts) {
      const accountSnaps = snapshots
        .filter((s) => s.account_id === account.id && s.month <= upToMonth)
        .sort((a, b) => a.month.localeCompare(b.month));
      total += accountSnaps.length > 0
        ? accountSnaps[accountSnaps.length - 1].balance
        : account.initial_balance;
      // Add portfolio value
      if (isCurrentMonth) {
        total += livePortfolioValues[account.id] ?? 0;
      } else {
        const key = `${upToMonth}_${account.id}`;
        total += portfolioSnapshots[key] ?? 0;
      }
    }
    return total;
  }

  const currentTotal = totalAtMonth(currentMonth, true);
  const prevTotal = totalAtMonth(prevMonth, false);

  const currentPct = totalTarget > 0 ? (currentTotal / totalTarget) * 100 : 100;
  const prevPct = totalTarget > 0 ? (prevTotal / totalTarget) * 100 : 100;
  const deltaPct = currentPct - prevPct;

  const [, m] = currentMonth.split("-");
  const names = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
  const month = names[parseInt(m) - 1];

  return { month, contributions, gains, deltaPct };
}

interface Props {
  projection: Projection;
  snapshots: MonthlySnapshot[];
  currency: string;
  accounts: Account[];
  portfolioSnapshots: Record<string, number>;
  livePortfolioValues: Record<string, number>;
  positions: Position[];
}

export function TotalCard({ projection, snapshots, currency, accounts, portfolioSnapshots, livePortfolioValues, positions }: Props) {
  const money = useMoney();
  const streak = computeStreak(snapshots);
  const totalCurrent = projection.total_current;
  const progressPct = (totalCurrent / projection.total_target) * 100;

  // Annual progress
  const totalSoy = accounts.reduce((sum, a) => sum + startOfYearBalance(a.id, a.initial_balance, snapshots, portfolioSnapshots, positions), 0);
  const annualGap = projection.total_target - totalSoy;
  const annualDone = totalCurrent - totalSoy;
  const annualPct = annualGap > 0 ? (annualDone / annualGap) * 100 : (totalCurrent >= projection.total_target ? 100 : 0);

  // Simulator — based on annual remaining gap
  const [simOpen, setSimOpen] = useState(false);
  const avgMonthly = projection.per_account.reduce(
    (sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain, 0
  );
  const defaultAmount = Math.round(avgMonthly / 50) * 50 || 200;
  const [simAmount, setSimAmount] = useState(defaultAmount);

  const annualRemaining = Math.max(projection.total_target - totalCurrent, 0);
  const monthsToTarget = simAmount > 0 ? Math.ceil(annualRemaining / simAmount) : null;
  const remainingMonthsInYear = 12 - new Date().getMonth();
  const onTrack = annualRemaining <= 0 || (monthsToTarget !== null && monthsToTarget <= remainingMonthsInYear);
  const countdown = annualRemaining <= 0
    ? "Objectif atteint !"
    : monthsToTarget !== null
      ? formatCountdown(new Date(Date.now() + monthsToTarget * 30.44 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
      : null;

  return (
    <div className="total-card-content">
      <div className="total-annual">
        <span className="total-current">
          {annualDone >= 0 ? "+" : ""}{money(annualDone, currency)}
        </span>
        <span className="total-separator"> / </span>
        <span className="total-target">{money(Math.max(annualGap, 0), currency)} à faire</span>
      </div>

      <ProgressBar value={Math.min(annualPct, 100)} color={onTrack ? "var(--green)" : "var(--orange)"} />

      <div className="total-overall">
        {money(totalCurrent, currency)}
        <span className="total-separator"> / </span>
        {money(projection.total_target, currency)}
        <span className="total-overall-pct">({progressPct.toFixed(0)}%)</span>
      </div>

      {(() => {
        const summary = computeMonthlySummary(snapshots, accounts, projection.total_target, portfolioSnapshots, livePortfolioValues);
        if (!summary) return null;
        const gainsColor = summary.gains >= 0 ? "var(--green)" : "var(--red)";
        const deltaColor = summary.deltaPct >= 0 ? "var(--green)" : "var(--orange)";
        const deltaSign = summary.deltaPct >= 0 ? "+" : "";
        const gainsSign = summary.gains >= 0 ? "+" : "";
        const contribSign = summary.contributions >= 0 ? "+" : "";
        return (
          <div className="monthly-summary">
            {summary.month} : {contribSign}{money(summary.contributions, currency)} versés
            {" · "}<span style={{ color: gainsColor }}>{gainsSign}{money(summary.gains, currency)} gains</span>
            {" · "}<span style={{ color: deltaColor }}>{deltaSign}{summary.deltaPct.toFixed(1)}% vs mois préc.</span>
          </div>
        );
      })()}

      {(() => {
        const CATEGORIES: { key: string; label: string; color: string }[] = [
          { key: "safe", label: "Sécurisé", color: "var(--green)" },
          { key: "market", label: "Marchés", color: "var(--cyan)" },
          { key: "retirement", label: "Retraite", color: "var(--purple)" },
        ];

        const totals: Record<string, number> = {};
        for (const a of accounts) {
          const cat = categoryOf(a.envelope_type);
          const ap = projection.per_account.find((p) => p.account_id === a.id);
          totals[cat] = (totals[cat] || 0) + (ap?.current_balance ?? 0);
        }

        const grandTotal = Object.values(totals).reduce((a, b) => a + b, 0);
        if (grandTotal <= 0) return null;

        const active = CATEGORIES.filter((c) => (totals[c.key] || 0) > 0);
        if (active.length <= 1) return null;

        return (
          <div className="allocation-bars">
            {active.map((cat) => {
              const amount = totals[cat.key] || 0;
              const pct = (amount / grandTotal) * 100;
              return (
                <div key={cat.key} className="allocation-row">
                  <span className="allocation-label" style={{ color: cat.color }}>{cat.label}</span>
                  <div className="allocation-bar-track">
                    <div className="allocation-bar-fill" style={{ width: `${pct}%`, background: cat.color }} />
                  </div>
                  <span className="allocation-pct">{pct.toFixed(0)}%</span>
                  <span className="allocation-amount">{money(amount, currency)}</span>
                </div>
              );
            })}
          </div>
        );
      })()}

      <div className="total-stats">
        <div className="total-projection">
          {countdown ? (
            <span style={{ color: onTrack ? "var(--green)" : "var(--orange)" }}>
              {countdown} <Icon name={onTrack ? "check" : "alert"} size={13} />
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

      <button
        type="button"
        className="sim-toggle"
        aria-expanded={simOpen}
        onClick={() => setSimOpen(!simOpen)}
      >
        Simuler {simOpen ? "\u25BE" : "\u25B8"}
      </button>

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
            <span className="sim-amount">{money(simAmount, currency)}/mois</span>
          </div>
          <div className="sim-results">
            {annualRemaining <= 0 ? (
              <div className="sim-line sim-line-green">Objectif annuel déjà atteint</div>
            ) : monthsToTarget !== null ? (
              <div className="sim-line">
                Objectif en <strong>{formatMonthYear(new Date(Date.now() + monthsToTarget * 30.44 * 24 * 60 * 60 * 1000))}</strong>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
