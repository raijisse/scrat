import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { isTauri } from "../platform";
import { useMoney } from "../utils/money";
import { sidebarSection } from "../utils";
import type { Account } from "../types";
import "./AnnualObjectives.css";

interface Props {
  accounts: Account[];
  currency: string;
  onChanged: () => void;
}

/** Recap of every account's annual objective (account.target), editable inline.
 *  Lives on the Objectifs page (restores the objective-entry UI lost in the redesign). */
export function AnnualObjectives({ accounts, currency, onChanged }: Props) {
  const money = useMoney();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  if (accounts.length === 0) return null;

  const dotColor = (a: Account) =>
    sidebarSection(a.envelope_type) === "investissements" ? "var(--section-invest)" : "var(--section-livrets)";

  const save = async (id: string) => {
    const v = parseFloat(draft);
    if (!Number.isFinite(v) || v < 0) { setEditingId(null); return; }
    await invoke("set_account_target", { accountId: id, target: v });
    onChanged();
    setEditingId(null);
  };

  // Delete an objective = clear the target to 0 (reversible by re-entering one).
  const clear = async (id: string) => {
    await invoke("set_account_target", { accountId: id, target: 0 });
    onChanged();
  };

  return (
    <section className="dashboard-section">
      <header className="dashboard-divider"><span>Mes objectifs annuels</span></header>
      <div className="annual-objectives">
        {accounts.map((a) => (
          <div key={a.id} className="annual-objective-row">
            <span className="annual-objective-dot" style={{ background: dotColor(a) }} aria-hidden />
            <span className="annual-objective-label">{a.label}</span>
            {editingId === a.id ? (
              <span className="annual-objective-edit">
                <input
                  className="form-input"
                  type="number"
                  step="any"
                  aria-label={`Objectif ${a.label}`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <button className="form-submit" onClick={() => save(a.id)}>OK</button>
              </span>
            ) : (
              <span className="annual-objective-value">
                {money(a.target, currency)}
                {isTauri && (
                  <button
                    className="edit-btn"
                    aria-label={`Modifier l'objectif ${a.label}`}
                    onClick={() => { setDraft(String(a.target)); setEditingId(a.id); }}
                  >
                    ✎
                  </button>
                )}
                {isTauri && a.target > 0 && (
                  <button
                    className="edit-btn"
                    aria-label={`Supprimer l'objectif ${a.label}`}
                    onClick={() => clear(a.id)}
                  >
                    ✕
                  </button>
                )}
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
