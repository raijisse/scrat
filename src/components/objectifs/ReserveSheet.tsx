import { useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import { operationError } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Button, Sheet } from "../ui";
import "../patrimoine/patrimoine.css";

interface Props {
  amount: number;
  profileId: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

/** Réserve de précaution : la somme que les projets ne touchent pas. */
export function ReserveSheet({ amount, profileId, onClose, onSaved }: Props) {
  const [value, setValue] = useState(Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(".", ","));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const x = parseAmount(value);
  const invalid = busy || !(x >= 0);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("set_project_reserve", { profileId, amount: x });
      await onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "La réserve n'a pas été enregistrée. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Réserve"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="reserve-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="reserve-form" className="pat-form" onSubmit={submit} noValidate>
        <label className="pat-field">
          <span>Réserve</span>
          <AmountInput className="ui-input" value={value} onChange={(raw) => setValue(raw)} placeholder="0" data-autofocus />
        </label>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
