import { useEffect, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { SearchResult } from "../../types";
import { operationError } from "../../utils/operations";
import { Sheet } from "../ui";
import "../patrimoine/patrimoine.css";

/** Suivre un titre : recherche par nom ou ticker, un toucher pour suivre. */
export function FollowSheet({ profileId, onClose, onSaved }: { profileId: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      invoke<SearchResult[]>("search_ticker", { query: q })
        .then((r) => live && setResults(r ?? []))
        .catch(() => live && setResults([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const follow = async (r: SearchResult) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("follow_stock", { profileId, ticker: r.symbol, label: r.name });
      await onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "Le titre n'a pas été ajouté. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Suivre un titre" dismissible={!busy}>
      <div className="pat-form">
        <label className="pat-field">
          <span>Titre</span>
          <input
            className="ui-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Schneider, SU.PA"
            autoComplete="off"
            data-autofocus
          />
        </label>
        <ul className="mk-results">
          {results.map((r) => (
            <li key={r.symbol}>
              <button type="button" className="mk-result" disabled={busy} onClick={() => void follow(r)}>
                <span className="mk-label">{r.name}</span>
                <span className="mk-sub"><span className="num">{r.symbol}</span> · {r.exchange}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
