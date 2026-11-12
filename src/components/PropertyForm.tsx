import { useState, type FormEvent } from "react";
import type { PropertyUpdate } from "../types";
import { parseAmount } from "../utils/parseAmount";
import { todayLocalIso } from "../utils/dates";
import { applyOps, operationError, valuationOp } from "../utils/operations";
import { statementCrd } from "../utils/propertyEquity";
import { AmountInput, Button, Money, Sheet } from "./ui";
import "./patrimoine/patrimoine.css";

/** Nouvelle estimation d'un bien : valeur estimée et capital restant dû,
 *  datés, en une opération (relevé de bien). Avec un prêt, l'échéancier
 *  donne le restant dû : seule la valeur est demandée. */
export function PropertyUpdateSheet({
  profileId, propertyId, label, last, loanCrd = null, currency, onClose, onSaved,
}: {
  /** Profil qui détient le bien (id local `propertyId`). */
  profileId: string;
  propertyId: string;
  label: string;
  last: PropertyUpdate | null;
  /** Restant dû du jour selon les prêts du bien ; null sans prêt. */
  loanCrd?: number | null;
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(todayLocalIso());
  const [value, setValue] = useState(last ? String(Math.round(last.estimated_value)) : "");
  const [crd, setCrd] = useState(last ? String(Math.round(statementCrd(last))) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = parseAmount(value);
  const c = loanCrd ?? parseAmount(crd);
  const invalid = !Number.isFinite(v) || v <= 0 || !Number.isFinite(c) || c < 0 || !date;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const owed = loanCrd == null ? { crd: c } : {};
      await applyOps([valuationOp({ date, value: v, ...owed, targets: [{ profile_id: profileId, property_id: propertyId }] })], { profileId });
      onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "L'estimation n'a pas été enregistrée. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Mettre à jour le bien"
      description={label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="property-update" disabled={invalid || busy}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="property-update" className="pat-form" onSubmit={submit}>
        <label className="pat-field">
          <span>Date de l'estimation</span>
          <input className="pat-input" type="date" value={date} max={todayLocalIso()} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Valeur estimée du bien</span>
            <AmountInput className="pat-input" value={value} onChange={(raw) => setValue(raw)} enterKeyHint="next" data-autofocus />
          </label>
          {loanCrd == null && (
            <label className="pat-field">
              <span>Capital restant dû</span>
              <AmountInput className="pat-input" value={crd} onChange={(raw) => setCrd(raw)} />
            </label>
          )}
        </div>
        {loanCrd != null ? (
          <p className="pat-field-hint">
            Restant dû selon ton prêt : <Money value={loanCrd} currency={currency} />.
          </p>
        ) : last && (
          <p className="pat-field-hint">
            Dernière estimation : <Money value={last.estimated_value} currency={currency} /> · reste dû <Money value={statementCrd(last)} currency={currency} />.
          </p>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
