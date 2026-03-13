import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { UltimateTarget, NetWorth, Projection, Property, PropertyUpdate } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatCurrency } from "../utils";
import "./UltimateTargetCard.css";

interface Props {
  ultimateTarget: UltimateTarget | null;
  netWorth: NetWorth | null;
  projection: Projection | null;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  onTargetSet: () => void;
  currency: string;
}

function computeMonthlyCrdDelta(properties: Property[], updates: PropertyUpdate[]): number {
  let totalMonthlyDelta = 0;
  for (const prop of properties) {
    const propUpdates = updates
      .filter((u) => u.property_id === prop.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (propUpdates.length < 2) continue;
    const prev = propUpdates[propUpdates.length - 2];
    const last = propUpdates[propUpdates.length - 1];
    const crdDrop = prev.crd - last.crd;
    if (crdDrop <= 0) continue;
    const d0 = new Date(prev.date);
    const d1 = new Date(last.date);
    const months = (d1.getFullYear() - d0.getFullYear()) * 12 + (d1.getMonth() - d0.getMonth());
    if (months <= 0) continue;
    totalMonthlyDelta += (crdDrop / months) * prop.share;
  }
  return totalMonthlyDelta;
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

export function UltimateTargetCard({ ultimateTarget, netWorth, projection, properties, propertyUpdates, onTargetSet, currency }: Props) {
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

  // netWorth.total already includes portfolio values from backend
  const currentNW = netWorth?.total ?? 0;
  const progressPct = (currentNW / ultimateTarget.amount) * 100;

  // Monthly growth = savings contributions + capital gains + equity gained from CRD repayment
  const savingsMonthly = projection
    ? projection.per_account.reduce((sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain, 0)
    : 0;
  const crdMonthly = computeMonthlyCrdDelta(properties, propertyUpdates);
  const monthlyAvg = savingsMonthly + crdMonthly;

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
      <div className="ultimate-balance">
        <span className="ultimate-current">{formatCurrency(currentNW, currency)}</span>
        <span className="ultimate-sep"> / </span>
        <span className="ultimate-goal">{formatCurrency(ultimateTarget.amount, currency)}</span>
        <button className="edit-btn" onClick={() => {
          setAmount(String(ultimateTarget.amount));
          setTargetDate(ultimateTarget.target_date ?? "");
          setEditing(true);
        }}>✎</button>
      </div>

      <ProgressBar value={progressPct} color="var(--gold)" showMilestones />

      {deadlineMonths !== null && deadlineMonths > 0 && (
        <div className="ultimate-countdown">
          {formatDuration(deadlineMonths)} restants
          <span className="ultimate-deadline-date">
            {new Date(ultimateTarget.target_date!).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}
          </span>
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
