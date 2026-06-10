import { useState } from "react";
import type { Account } from "../types";
import { isTauri } from "../platform";
import { EnvelopeEditModal } from "./EnvelopeEditModal";
import "./EnvelopeTypingBanner.css";

interface Props {
  accounts: Account[];
  onChanged: () => void;
  /** Whether envelope editing is available. Defaults to `isTauri` (desktop only). */
  canEdit?: boolean;
}

export function EnvelopeTypingBanner({ accounts, onChanged, canEdit = isTauri }: Props) {
  const [editing, setEditing] = useState<Account | null>(null);
  const untyped = accounts.filter((a) => a.needs_typing);

  // Keep the modal alive even if the untyped list empties during a background reload
  // mid-edit: the modal is driven by `editing` state, not by `untyped`, so the user
  // can still confirm their choice before the banner itself disappears.
  if (untyped.length === 0 && !editing) return null;

  return (
    <>
      {untyped.length > 0 && (
        <div className="envelope-typing-banner" role="alert">
          <span className="envelope-typing-badge">{untyped.length}</span>
          <span className="envelope-typing-text">
            {untyped.length === 1
              ? "1 compte à typer (enveloppe fiscale)"
              : `${untyped.length} comptes à typer (enveloppe fiscale)`}
          </span>
          {canEdit ? (
            <span className="envelope-typing-buttons">
              {untyped.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="envelope-typing-btn"
                  onClick={() => setEditing(a)}
                >
                  {a.label}
                </button>
              ))}
            </span>
          ) : (
            <span className="envelope-banner-hint">à typer depuis l'app desktop</span>
          )}
        </div>
      )}

      {editing && (
        <EnvelopeEditModal
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}
