import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { UltimateTarget, NetWorth, MonthlySnapshot } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatCurrency } from "../utils";
import "./UltimateTargetCard.css";

interface Props {
  ultimateTarget: UltimateTarget | null;
  netWorth: NetWorth | null;
  snapshots: MonthlySnapshot[];
  onTargetSet: () => void;
  currency: string;
  portfolioTotalValue: number;
}

function formatDuration(months: number): string {
  if (months >= 24) {
    const years = Math.floor(months / 12);
    const rem = months % 12;
    return rem > 0
      ? `${years} an${years > 1 ? "s" : ""} ${rem} mois`
      : `${years} an${years > 1 ? "s" : ""}`;
  }
  return `${months} mois`;
}

function computeYearlyCheckpoints(
  currentNetWorth: number,
  monthlyAvg: number,
  target: number,
): { year: number; projected: number }[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: { year: number; projected: number }[] = [];
  let accumulated = currentNetWorth;
  for (let y = currentYear; accumulated < target && y <= currentYear + 20; y++) {
    const monthsInYear = y === currentYear ? (12 - now.getMonth()) : 12;
    accumulated += monthlyAvg * monthsInYear;
    checkpoints.push({ year: y, projected: Math.min(accumulated, target) });
    if (accumulated >= target) break;
  }
  return checkpoints;
}

export function UltimateTargetCard({ ultimateTarget, netWorth, snapshots, onTargetSet, currency, portfolioTotalValue }: Props) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");

  if (!ultimateTarget) {
    return (
      <div className="ultimate-target-empty">
        {editing ? (
          <form className="ultimate-form" onSubmit={async (e) => {
            e.preventDefault();
            const parsedAmount = parseFloat(amount);
            if (!parsedAmount) return;
            await invoke("set_ultimate_target", {
              amount: parsedAmount,
              targetDate: targetDate || null,
            });
            setEditing(false);
            onTargetSet();
          }}>
            <input type="number" placeholder="Montant (ex: 500000)" value={amount}
              onChange={(e) => setAmount(e.target.value)} className="form-input" required />
            <input type="date" value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)} className="form-input" />
            <button type="submit" className="form-submit">DEFINIR</button>
          </form>
        ) : (
          <button className="ultimate-set-btn" onClick={() => setEditing(true)}>
            + Definir un objectif long terme
          </button>
        )}
      </div>
    );
  }

  const currentNW = (netWorth?.total ?? 0) + portfolioTotalValue;
  const progressPct = (currentNW / ultimateTarget.amount) * 100;

  // Rolling 3-month avg from all snapshots
  // Snapshot capital_gain is distorted for accounts with positions (cash used to buy
  // stocks appears as a loss). portfolioTotalValue corrects this: it covers
  // cost basis that "left" cash + actual market gains.
  const monthSet = new Set(snapshots.map(s => s.month));
  const months = Array.from(monthSet).sort().reverse().slice(0, 3);
  const recentSnapshots = snapshots.filter(s => months.includes(s.month));
  const monthlyAvg = months.length > 0
    ? (recentSnapshots.reduce((sum, s) => sum + s.total_contributions + s.capital_gain, 0) + portfolioTotalValue) / months.length
    : 0;

  const checkpoints = computeYearlyCheckpoints(currentNW, monthlyAvg, ultimateTarget.amount);

  // Time remaining until target date (if set)
  const deadlineMonths = ultimateTarget.target_date
    ? (() => {
        const target = new Date(ultimateTarget.target_date);
        const now = new Date();
        return (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
      })()
    : null;

  // Estimated months at current pace
  const paceMonths = monthlyAvg > 0 ? Math.ceil((ultimateTarget.amount - currentNW) / monthlyAvg) : null;

  if (editing) {
    return (
      <div className="ultimate-target-content">
        <form className="ultimate-form" onSubmit={async (e) => {
          e.preventDefault();
          const parsedAmount = parseFloat(amount);
          if (!parsedAmount) return;
          await invoke("set_ultimate_target", {
            amount: parsedAmount,
            targetDate: targetDate || null,
          });
          setEditing(false);
          onTargetSet();
        }}>
          <input type="number" placeholder="Montant" value={amount}
            onChange={(e) => setAmount(e.target.value)} className="form-input" required />
          <input type="date" value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)} className="form-input" />
          <button type="submit" className="form-submit">OK</button>
          <button type="button" className="form-cancel" onClick={() => setEditing(false)}>✕</button>
        </form>
      </div>
    );
  }

  return (
    <div className="ultimate-target-content">
      <div className="total-balance">
        <span className="total-current">{formatCurrency(currentNW, currency)}</span>
        <span className="total-separator"> / </span>
        <span className="total-target">{formatCurrency(ultimateTarget.amount, currency)}</span>
        <button className="edit-btn" onClick={() => {
          setAmount(String(ultimateTarget.amount));
          setTargetDate(ultimateTarget.target_date ?? "");
          setEditing(true);
        }}>✎</button>
      </div>

      <ProgressBar value={progressPct} color="var(--violet)" showMilestones />

      {deadlineMonths !== null && deadlineMonths > 0 && (
        <div className="ultimate-countdown">
          {formatDuration(deadlineMonths)} restants
        </div>
      )}
      {deadlineMonths !== null && deadlineMonths <= 0 && (
        <div className="ultimate-countdown">Echeance depassee</div>
      )}
      {paceMonths !== null && paceMonths > 0 && (
        <div className="ultimate-pace">
          Au rythme actuel : {formatDuration(paceMonths)}
          {deadlineMonths !== null && deadlineMonths > 0 && (
            paceMonths <= deadlineMonths
              ? <span style={{ color: "var(--green)" }}> ✓</span>
              : <span style={{ color: "var(--orange)" }}> ⚠</span>
          )}
        </div>
      )}

      {checkpoints.length > 0 && (
        <div className="ultimate-checkpoints">
          {checkpoints.slice(0, 5).map((cp) => (
            <div key={cp.year} className="checkpoint">
              <span className="checkpoint-year">{cp.year}</span>
              <span className="checkpoint-value">{formatCurrency(cp.projected, currency)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
