import { useState, type FormEvent } from "react";
import { AmountInput, Button, Sheet, useToast } from "../ui";
import { operationError, settle, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { saveReserve } from "../../utils/projectInput";
import "../patrimoine/patrimoine.css";

/**
 * La réserve de précaution de chacun : ce que les projets ne touchent pas,
 * gardé sur les livrets. Une requête par personne dont la réserve change.
 */
interface Props {
  people: { id: string; name: string }[];
  reserves: Record<string, number>;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

const text = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(".", ","));

export function ReserveSheet({ people, reserves, onClose, onSaved }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(people.map((p) => [p.id, text(reserves[p.id] ?? 0)])),
  );
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = Object.fromEntries(people.map((p) => [p.id, values[p.id].trim() === "" ? 0 : parseAmount(values[p.id])]));
  const invalid = busy || people.some((p) => !(parsed[p.id] >= 0));
  const changed = people.filter((p) => Math.abs(parsed[p.id] - (reserves[p.id] ?? 0)) >= 0.005);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    if (changed.length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      for (const p of changed) await saveReserve(parsed[p.id], { profileId: p.id });
      const before = changed.map((p) => ({ id: p.id, amount: reserves[p.id] ?? 0 }));
      toast.show(
        writtenToast(
          "Réserve modifiée",
          async () => {
            for (const b of before) await saveReserve(b.amount, { profileId: b.id });
          },
          onSaved,
        ),
      );
      await settle(onSaved);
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
      title="Réserve de précaution"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="reserve-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="reserve-form" className="pat-form" onSubmit={submit} noValidate>
        {people.map((p) => (
          <label key={p.id} className="pat-field">
            <span>{p.name}</span>
            <AmountInput
              className="ui-input"
              value={values[p.id]}
              onChange={(raw) => setValues((v) => ({ ...v, [p.id]: raw }))}
              placeholder="0"
            />
          </label>
        ))}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
