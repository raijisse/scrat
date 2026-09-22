import { useEffect, useRef, type ReactNode } from "react";
import "./EntryFormModal.css";
import { Icon } from "./icons/Icon";

interface Props {
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
}

export function EntryFormModal({ open, onClose, children }: Props) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <>
      <div
        className="modal-backdrop"
        data-testid="modal-backdrop"
        onClick={onClose}
      />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Ajouter une entrée">
        <div className="modal-header">
          <button
            className="modal-close"
            aria-label="Fermer"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </>
  );
}
