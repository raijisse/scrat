import { useState, type FormEvent } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import { operationError } from "../utils/operations";
import { Button, Field, Sheet } from "./ui";
import "./patrimoine/patrimoine.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
}

/** Typer un compte importé : son enveloppe fiscale et sa date d'ouverture. */
export function EnvelopeEditModal({ account, onClose, onSaved }: Props) {
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dated = DATED_TYPES.includes(envelopeType);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await invoke("set_account_envelope", {
        accountId: account.id,
        envelopeType,
        openingDate: dated && openingDate ? openingDate : null,
      });
      onSaved();
      onClose();
    } catch (err) {
      console.error("[scrat] set_account_envelope failed", err);
      setError(operationError(err, "L'enveloppe n'a pas été enregistrée. Réessaie."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Enveloppe"
      description={account.label}
      dismissible={!submitting}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="envelope-form" disabled={submitting}>
            {submitting ? "…" : "Enregistrer"}
          </Button>
        </div>
      }
    >
      <form id="envelope-form" className="pat-form" onSubmit={handleSubmit} noValidate>
        <Field label="Type d'enveloppe">
          <select className="ui-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
            {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((key) => (
              <option key={key} value={key}>
                {ENVELOPE_LABELS[key]}
              </option>
            ))}
          </select>
        </Field>
        {dated && (
          <Field label={envelopeType === "pee" ? "Date d'adhésion" : "Date d'ouverture"}>
            <input type="date" className="ui-input" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
          </Field>
        )}
        {error && <p className="ui-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
