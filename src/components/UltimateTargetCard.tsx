import { useEffect, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { UltimateTarget, NetWorth, Projection, Property, PropertyUpdate } from "../types";
import { ProgressBar } from "./ProgressBar";
import { YearlyCheckpoints } from "./YearlyCheckpoints";
import { useMoney } from "../utils/money";
import { computeYearlyCheckpoints, computeSavingsMonthlyGrowth, computeMonthlyContributions, computeMonthlyCrdDelta, monthsToTargetWithInterest } from "../utils/projections";
import { PaceExclusionChip, type PaceExclusionItem } from "./PaceExclusionChip";
import "./UltimateTargetCard.css";
import { Icon } from "./icons/Icon";
import { fmtPct } from "../utils/format";

interface Props {
  ultimateTarget: UltimateTarget | null;
  netWorth: NetWorth | null;
  projection: Projection | null;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  onTargetSet: () => void;
  currency: string;
  interestEnabled: boolean;
  interestRate: number;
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

export function UltimateTargetCard({ ultimateTarget, netWorth, projection, properties, propertyUpdates, onTargetSet, currency, interestEnabled, interestRate }: Props) {
  const money = useMoney();
  const [interestOn, setInterestOn] = useState(interestEnabled);
  const [rate, setRate] = useState(interestRate);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");

  // Re-sync avec les props (source de vérité persistée) : un changement de profil
  // ou un reload de l'AppDataContext ne remonte pas ce composant, donc sans cet
  // effet l'état local resterait bloqué sur les valeurs de l'ancien profil.
  useEffect(() => {
    setInterestOn(interestEnabled);
    setRate(interestRate);
  }, [interestEnabled, interestRate]);

  if (!ultimateTarget) {
    return (
      <div className="ultimate-target-empty" data-tour="objectif-lt">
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
            <label className="ultimate-form-field">
              <span className="ultimate-form-label">Montant cible</span>
              <input type="number" placeholder="ex: 500000" value={amount}
                onChange={(e) => setAmount(e.target.value)} className="form-input" required />
            </label>
            <label className="ultimate-form-field">
              <span className="ultimate-form-label">Date cible (optionnel)</span>
              <input type="date" value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)} className="form-input" />
            </label>
            <button type="submit" className="form-submit">Définir</button>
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

  // Deux flux : le capital financier capitalise au taux, l'immo croît seulement via le CRD.
  // Avec un taux, versements seuls : les gains passés (intérêts des livrets)
  // feraient double emploi avec le rendement appliqué. Même règle que la courbe.
  const effectiveRate = interestOn ? rate : 0;
  const savingsMonthly = effectiveRate > 0 ? computeMonthlyContributions(projection) : computeSavingsMonthlyGrowth(projection);
  const realEstateMonthly = computeMonthlyCrdDelta(properties, propertyUpdates);
  const streams = {
    financialStart: netWorth?.total_savings ?? 0,
    savingsMonthly,
    realEstateStart: netWorth?.total_equity ?? 0,
    realEstateMonthly,
    target: ultimateTarget.amount,
    annualRate: effectiveRate,
  };
  const checkpoints = computeYearlyCheckpoints(streams);

  // Time remaining until target date (if set)
  const deadlineMonths = ultimateTarget.target_date
    ? (() => {
        const target = new Date(ultimateTarget.target_date);
        const now = new Date();
        return (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
      })()
    : null;

  // Estimated months at current pace
  const paceMonths = monthsToTargetWithInterest(streams);

  const paceItems: PaceExclusionItem[] = (projection?.per_account ?? []).flatMap((a) =>
    (a.pace_months ?? []).map((pm) => ({ accountId: a.account_id, pm })),
  );

  const persistInterest = (enabled: boolean, r: number) => {
    void invoke("set_projection_interest", { enabled, rate: r }).then(() => onTargetSet());
  };

  if (editing) {
    return (
      <div className="ultimate-target-content" data-tour="objectif-lt">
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
          <label className="ultimate-form-field">
            <span className="ultimate-form-label">Montant cible</span>
            <input type="number" placeholder="ex: 500000" value={amount}
              onChange={(e) => setAmount(e.target.value)} className="form-input" required />
          </label>
          <label className="ultimate-form-field">
            <span className="ultimate-form-label">Date cible (optionnel)</span>
            <input type="date" value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)} className="form-input" />
          </label>
          <div className="ultimate-form-actions">
            <button type="submit" className="form-submit">Enregistrer</button>
            <button type="button" className="form-cancel" onClick={() => setEditing(false)}>Annuler</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="ultimate-target-content">
      <div className="ultimate-balance">
        <span className="ultimate-current">{money(currentNW, currency)}</span>
        <span className="ultimate-sep"> / </span>
        <span className="ultimate-goal">{money(ultimateTarget.amount, currency)}</span>
        <button className="edit-btn" onClick={() => {
          setAmount(String(ultimateTarget.amount));
          setTargetDate(ultimateTarget.target_date ?? "");
          setEditing(true);
        }}><Icon name="edit" /></button>
        <button className="edit-btn" aria-label="Supprimer l'objectif long terme" onClick={async () => {
          await invoke("clear_ultimate_target");
          onTargetSet();
        }}><Icon name="close" /></button>
      </div>

      <ProgressBar value={progressPct} color="var(--violet)" showMilestones />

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
              ? <span style={{ color: "var(--green)" }}> <Icon name="check" /></span>
              : <span style={{ color: "var(--orange)" }}> <Icon name="alert" /></span>
          )}
        </div>
      )}

      <PaceExclusionChip items={paceItems} currency={currency} onChange={onTargetSet} />

      <div className="interest-toggle-row">
        <label className="interest-toggle-label">
          <input
            type="checkbox"
            className="interest-checkbox"
            checked={interestOn}
            onChange={(e) => {
              const on = e.target.checked;
              setInterestOn(on);
              persistInterest(on, rate);
            }}
          />
          <span className="interest-switch" aria-hidden="true" />
          Intérêts composés
        </label>
      </div>
      {interestOn && (
        <div className="interest-slider-row">
          <input
            type="range"
            className="interest-slider"
            min={0}
            max={8}
            step={0.5}
            value={rate * 100}
            onChange={(e) => setRate(Number(e.target.value) / 100)}
            onPointerUp={() => persistInterest(true, rate)}
          />
          <span className="interest-rate-value">{fmtPct(rate, { ratio: true })}/an</span>
        </div>
      )}

      <YearlyCheckpoints checkpoints={checkpoints} currency={currency} max={5} />
    </div>
  );
}
