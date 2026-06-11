import { useEffect, useRef, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Household, Profile } from "../types";
import "./EntryFormModal.css";
import "./HouseholdModal.css";

interface Props {
  profiles: Profile[];
  household: Household | null;
  onClose: () => void;
  onSaved: () => void;
}

export function HouseholdModal({ profiles, household, onClose, onSaved }: Props) {
  const [label, setLabel] = useState(household?.label ?? "Mon foyer");
  const [picked, setPicked] = useState<Record<string, boolean>>(
    Object.fromEntries((household?.declarants ?? []).map((d) => [d.profile_id, true])),
  );
  const [income, setIncome] = useState<Record<string, string>>(
    Object.fromEntries(
      (household?.declarants ?? []).map((d) => [d.profile_id, String(d.taxable_income)]),
    ),
  );
  const [children, setChildren] = useState("0");
  const [partsOverride, setPartsOverride] = useState<string>(
    household ? String(household.parts) : "",
  );
  const [error, setError] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const pickedIds = profiles.filter((p) => picked[p.id]).map((p) => p.id);

  const derivedParts = (() => {
    let parts = pickedIds.length || 1;
    const n = parseInt(children) || 0;
    for (let i = 0; i < n; i++) parts += i < 2 ? 0.5 : 1.0;
    return parts;
  })();

  const parts = partsOverride !== "" ? parseFloat(partsOverride) : derivedParts;

  const handleSave = async () => {
    const declarants = pickedIds.map((id) => ({
      profile_id: id,
      taxable_income: parseFloat(income[id] || "0"),
    }));
    const payload: Household = {
      id: household?.id ?? `foyer-${pickedIds.join("-") || "1"}`,
      label,
      parts,
      declarants,
    };
    setError(null);
    try {
      await invoke("set_household", { household: payload });
      onSaved();
      onClose();
    } catch (err) {
      // Keep the modal open and surface the backend rejection (e.g. negative
      // income, parts ≤ 0) rather than silently closing.
      setError(typeof err === "string" ? err : "Enregistrement refusé");
    }
  };

  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Foyer fiscal">
        <div className="modal-header">
          <button className="modal-close" aria-label="Fermer" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <h2 className="household-modal-title">Foyer fiscal</h2>

          <div className="household-modal-field">
            <label className="household-modal-label" htmlFor="hh-label">
              Nom du foyer
            </label>
            <input
              id="hh-label"
              className="form-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <fieldset className="household-modal-fieldset">
            <legend>Déclarants</legend>
            {profiles.map((p) => (
              <div key={p.id} className="household-modal-declarant">
                <label className="household-modal-checkbox-label">
                  <input
                    type="checkbox"
                    aria-label={p.name}
                    checked={!!picked[p.id]}
                    onChange={(e) =>
                      setPicked({ ...picked, [p.id]: e.target.checked })
                    }
                  />
                  {p.name}
                </label>
                {picked[p.id] && (
                  <input
                    className="form-input"
                    type="number"
                    min="0"
                    aria-label={`Revenu imposable de ${p.name}`}
                    placeholder="Revenu net imposable (barème)"
                    value={income[p.id] ?? ""}
                    onChange={(e) =>
                      setIncome({ ...income, [p.id]: e.target.value })
                    }
                  />
                )}
              </div>
            ))}
          </fieldset>

          <div className="household-modal-field">
            <label className="household-modal-label" htmlFor="hh-children">
              Enfants à charge
            </label>
            <input
              id="hh-children"
              className="form-input"
              type="number"
              min="0"
              value={children}
              onChange={(e) => setChildren(e.target.value)}
            />
          </div>

          <div className="household-modal-field">
            <label className="household-modal-label" htmlFor="hh-parts">
              Parts (quotient familial)
            </label>
            <input
              id="hh-parts"
              className="form-input"
              type="number"
              min="0.5"
              step="0.5"
              value={partsOverride !== "" ? partsOverride : String(derivedParts)}
              onChange={(e) => setPartsOverride(e.target.value)}
            />
          </div>

          <p className="household-modal-hint">
            Estimation : décote, plafonnement du quotient et CEHR non pris en compte.
          </p>

          {error && (
            <p className="household-modal-error" role="alert">
              {error}
            </p>
          )}

          <div className="household-modal-actions">
            <button className="household-modal-cancel" onClick={onClose}>
              Annuler
            </button>
            <button className="household-modal-submit" onClick={handleSave}>
              Enregistrer
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
