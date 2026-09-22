import { useEffect, useRef, useState } from "react";
import "./EntryFormModal.css";
import "./DeleteAccountModal.css";
import { Icon } from "./icons/Icon";

interface Props { accountLabel: string; onConfirm: () => void; onClose: () => void; }

export function DeleteAccountModal({ accountLabel, onConfirm, onClose }: Props) {
  const [text, setText] = useState("");
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const canDelete = text.trim().toLowerCase() === "supprimer";
  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Supprimer le compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}><Icon name="close" /></button></div>
        <div className="modal-body">
          <h2 className="envelope-modal-title">Supprimer {accountLabel} ?</h2>
          <p className="delete-modal-warn">Cette action est irréversible et efface tout l'historique du compte (opérations, positions).</p>
          <label className="envelope-modal-label" htmlFor="delete-confirm-input">Tape « supprimer » pour confirmer</label>
          <input id="delete-confirm-input" className="form-input" type="text" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="delete-modal-actions">
            <button className="form-submit form-submit-danger" disabled={!canDelete} onClick={() => canDelete && onConfirm()}>Supprimer</button>
            <button className="form-cancel" onClick={onClose}>Annuler</button>
          </div>
        </div>
      </div>
    </>
  );
}
