import { useEffect, type ReactNode } from "react";
import "./EntryFormModal.css";

interface Props {
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
}

export function EntryFormModal({ open, onClose, children }: Props) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <div
        className="modal-backdrop"
        data-testid="modal-backdrop"
        onClick={onClose}
      />
      <div className="modal-panel" role="dialog" aria-modal="true">
        <div className="modal-header">
          <button
            className="modal-close"
            aria-label="Fermer"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </>
  );
}
