import { useState } from "react";
import type { Account } from "../types";
import { EnvelopeEditModal } from "./EnvelopeEditModal";
import "./EnvelopeTypingBanner.css";

interface Props {
  accounts: Account[];
  onChanged: () => void;
}

export function EnvelopeTypingBanner({ accounts, onChanged }: Props) {
  const [editing, setEditing] = useState<Account | null>(null);
  const untyped = accounts.filter((a) => a.needs_typing);

  if (untyped.length === 0) return null;

  return (
    <>
      <div className="envelope-typing-banner" role="alert">
        <span className="envelope-typing-badge">{untyped.length}</span>
        <span className="envelope-typing-text">
          {untyped.length === 1
            ? "1 compte à typer (enveloppe fiscale)"
            : `${untyped.length} comptes à typer (enveloppe fiscale)`}
        </span>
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
      </div>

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
