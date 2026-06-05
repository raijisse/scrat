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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const payload = accounts.map((a) => ({
      account_id: a.id,
      target: parseFloat(targets[a.id]) || a.target,
    }));
    await invoke("set_yearly_targets", {
      archiveYear: previousYear,
      targets: payload,
    });
    setSubmitting(false);
    onComplete();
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
        <button type="submit" className="form-submit" disabled={submitting}>
          {submitting ? "..." : "VALIDER"}
        </button>
      </form>
    </div>
  );
}
