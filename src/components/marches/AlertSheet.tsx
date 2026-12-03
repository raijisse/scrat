import { useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { PriceAlert } from "../../types";
import { operationError } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Button, Segmented, Sheet } from "../ui";
import "../patrimoine/patrimoine.css";

/** Régler l'alerte de prix d'un titre : sous ou au-dessus d'un seuil. */
export function AlertSheet({ ticker, profileId, alert, price, onClose, onSaved }: {
  ticker: string;
  profileId: string;
  alert?: PriceAlert;
  /** Cours du moment : sens proposé par défaut (sous si le seuil est plus bas). */
  price: number | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [direction, setDirection] = useState<PriceAlert["direction"]>(alert?.direction ?? "below");
  const [value, setValue] = useState(alert ? String(alert.price).replace(".", ",") : price != null ? String(Math.round(price * 0.95 * 100) / 100).replace(".", ",") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const x = parseAmount(value);
  const invalid = busy || !(x > 0);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("set_price_alert", { profileId, ticker, direction, price: x });
      await onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "L'alerte n'a pas été enregistrée. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Alerte"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="alert-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="alert-form" className="pat-form" onSubmit={submit} noValidate>
        <Segmented<PriceAlert["direction"]>
          label="Cours"
          variant="ui"
          block
          value={direction}
          onChange={setDirection}
          options={[{ value: "below", label: "Sous" }, { value: "above", label: "Au-dessus de" }]}
        />
        <label className="pat-field">
          <span>Seuil</span>
          <AmountInput className="ui-input" value={value} onChange={(raw) => setValue(raw)} placeholder="0" data-autofocus />
        </label>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
