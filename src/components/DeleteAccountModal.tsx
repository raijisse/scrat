import { useState, type FormEvent } from "react";
import { Button, Field, Sheet } from "./ui";
import "./patrimoine/patrimoine.css";

interface Props {
  accountLabel: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

/** Supprimer un compte : il faut taper « supprimer ». */
export function DeleteAccountModal({ accountLabel, onConfirm, onClose }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const canDelete = text.trim().toLowerCase() === "supprimer" && !busy;
  const confirm = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canDelete) return;
    const pending = onConfirm();
    if (pending) {
      setBusy(true);
      void pending.finally(() => setBusy(false));
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Supprimer ${accountLabel} ?`}
      description="Irréversible : opérations et positions comprises."
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="danger" type="submit" form="account-delete-form" disabled={!canDelete}>
            {busy ? "…" : "Supprimer"}
          </Button>
        </div>
      }
    >
      <form id="account-delete-form" className="pat-form" onSubmit={confirm} noValidate>
        <Field label="Tape « supprimer » pour confirmer">
          <input className="ui-input" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}
