import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account } from "../types";
import { useMoney } from "../utils/money";
import "./NewYearBanner.css";

interface Props {
  accounts: Account[];
  previousYear: number;
  onComplete: () => void;
  currency: string;
}

export function NewYearBanner({ accounts, previousYear, onComplete, currency }: Props) {
  const money = useMoney();
  const [targets, setTargets] = useState<Record<string, string>>(
    Object.fromEntries(accounts.map((a) => [a.id, String(a.target)]))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const payload = accounts.map((a) => ({
      account_id: a.id,
      target: parseFloat(targets[a.id]) || a.target,
    }));
    try {
      await invoke("set_yearly_targets", {
        archiveYear: previousYear,
        targets: payload,
      });
      onComplete();
    } catch (err) {
      console.error("[scrat] set_yearly_targets failed", err);
      setError("Échec de l'enregistrement — réessaie.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="new-year-banner">
      <div className="new-year-title">Objectifs {previousYear + 1}</div>
      <div className="new-year-subtitle">
        Targets {previousYear} archivees. Definir les objectifs pour cette annee :
      </div>
      <form className="new-year-form" onSubmit={handleSubmit}>
        {accounts.map((a) => (
          <label key={a.id} className="new-year-field">
            <span className="new-year-label">{a.label}</span>
            <span className="new-year-previous">
              {previousYear}: {money(a.target, currency)}
            </span>
            <input
              type="number"
              value={targets[a.id]}
              onChange={(e) => setTargets({ ...targets, [a.id]: e.target.value })}
              className="form-input"
              required
            />
          </label>
        ))}
        {error && <div className="new-year-error">{error}</div>}
        <div className="new-year-actions">
          <button type="button" className="form-cancel" onClick={onComplete}>Plus tard</button>
          <button type="submit" className="form-submit" disabled={submitting}>
            {submitting ? "..." : "VALIDER"}
          </button>
        </div>
      </form>
    </div>
  );
}
