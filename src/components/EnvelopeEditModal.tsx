import { useEffect, useRef, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import "./EntryFormModal.css";
import "./EnvelopeEditModal.css";
import { Icon } from "./icons/Icon";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
}

export function EnvelopeEditModal({ account, onClose, onSaved }: Props) {
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");
  const [submitting, setSubmitting] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const dated = DATED_TYPES.includes(envelopeType);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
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
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        className="modal-backdrop"
        data-testid="modal-backdrop"
        onClick={onClose}
      />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Modifier l'enveloppe">
        <div className="modal-header">
          <button className="modal-close" aria-label="Fermer" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">
          <form onSubmit={handleSubmit}>
            <h2 className="envelope-modal-title">Enveloppe — {account.label}</h2>

            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="envelope-type-select">
                Type d'enveloppe
              </label>
              <select
                id="envelope-type-select"
                className="form-input"
                value={envelopeType}
                onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}
              >
                {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((key) => (
                  <option key={key} value={key}>
                    {ENVELOPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            {dated && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="envelope-opening-date">
                  Date d'ouverture
                </label>
                <input
                  id="envelope-opening-date"
                  type="date"
                  className="form-input"
                  value={openingDate}
                  onChange={(e) => setOpeningDate(e.target.value)}
                />
              </div>
            )}

            <div className="envelope-modal-actions">
              <button
                type="button"
                className="envelope-modal-cancel"
                onClick={onClose}
              >
                Annuler
              </button>
              <button
                type="submit"
                className="envelope-modal-submit"
                disabled={submitting}
              >
                {submitting ? "..." : "Enregistrer"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
