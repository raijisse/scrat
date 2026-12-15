import { useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account } from "../../types";
import { operationError } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { forProjects } from "../../utils/projects";
import { AmountInput, Button, Check, Sheet } from "../ui";
import "../patrimoine/patrimoine.css";
import "./ProjectsCard.css";

interface Props {
  amount: number;
  profileId: string;
  /** Comptes de la personne : ceux qui servent aux projets sont cochés. */
  accounts: Account[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

/** Le choix par défaut d'un compte, selon son type. */
const byType = (a: Account) => forProjects({ envelope_type: a.envelope_type, for_projects: null });

/** Ce que les projets ne touchent pas : la réserve de précaution, et les comptes décochés. */
export function ReserveSheet({ amount, profileId, accounts, onClose, onSaved }: Props) {
  const [value, setValue] = useState(Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(".", ","));
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(accounts.map((a) => [a.id, forProjects(a)])));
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
      for (const a of accounts) {
        const on = chosen[a.id];
        if (on === forProjects(a)) continue;
        // Revenu au choix du type : plus de choix stocké.
        await invoke("set_account_for_projects", { profileId, accountId: a.id, forProjects: on === byType(a) ? null : on });
      }
      if (x !== amount) await invoke("set_project_reserve", { profileId, amount: x });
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
        {accounts.length > 0 && (
          <fieldset className="reserve-accounts">
            <legend>Pour les projets</legend>
            {accounts.map((a) => (
              <Check key={a.id} checked={chosen[a.id]} onChange={(on) => setChosen((c) => ({ ...c, [a.id]: on }))}>
                {a.label}
              </Check>
            ))}
          </fieldset>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
