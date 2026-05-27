import { useState } from "react";
import type { Zone, ZoneWeight } from "../utils/tickerGeo";
import { ZONE_ORDER } from "../utils/tickerGeo";

interface Props {
  ticker: string;
  current: ZoneWeight[];
  onSave: (ticker: string, weights: ZoneWeight[]) => void;
  onReset: (ticker: string) => void;
  onClose: () => void;
}

const EDITABLE_ZONES = ZONE_ORDER.filter((z) => z !== "Non classé");

export function GeoZoneEditor({ ticker, current, onSave, onReset, onClose }: Props) {
  const [advanced, setAdvanced] = useState(current.length > 1);
  const [single, setSingle] = useState<Zone>(current[0]?.zone ?? "Europe");
  const [rows, setRows] = useState<ZoneWeight[]>(
    current.length > 1 ? current : [{ zone: single, weight: 1 }],
  );

  // Keep the two editing modes in sync so a round-trip never silently drops edits.
  const toggleAdvanced = () => {
    if (advanced) {
      setSingle(rows[0]?.zone ?? single);
    } else {
      setRows([{ zone: single, weight: 1 }]);
    }
    setAdvanced((a) => !a);
  };

  const save = () => {
    if (!advanced) {
      onSave(ticker, [{ zone: single, weight: 1 }]);
    } else if (rows.length === 0) {
      // All rows removed: the user means "unclassified", not "no change".
      onSave(ticker, [{ zone: "Non classé", weight: 1 }]);
    } else {
      const total = rows.reduce((s, r) => s + r.weight, 0) || 1;
      onSave(ticker, rows.map((r) => ({ zone: r.zone, weight: r.weight / total })));
    }
    onClose();
  };

  return (
    <div className="geo-editor" role="dialog" aria-label={`Zones pour ${ticker}`}>
      <header className="geo-editor-head">
        <strong>{ticker}</strong>
        <button className="geo-editor-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>

      {!advanced ? (
        <label className="geo-editor-field">
          Zone
          <select value={single} onChange={(e) => setSingle(e.target.value as Zone)}>
            {EDITABLE_ZONES.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </label>
      ) : (
        <div className="geo-editor-rows">
          {rows.map((r, i) => (
            <div key={i} className="geo-editor-row">
              <select
                value={r.zone}
                onChange={(e) =>
                  setRows(rows.map((x, j) => (j === i ? { ...x, zone: e.target.value as Zone } : x)))
                }
              >
                {EDITABLE_ZONES.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(r.weight * 100)}
                onChange={(e) =>
                  setRows(rows.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) / 100 } : x)))
                }
              />
              <span>%</span>
              <button onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Retirer">−</button>
            </div>
          ))}
          <button className="geo-editor-add" onClick={() => setRows([...rows, { zone: "Europe", weight: 0 }])}>
            + Ajouter une zone
          </button>
        </div>
      )}

      <button className="geo-editor-toggle" onClick={toggleAdvanced}>
        {advanced ? "Revenir à une seule zone" : "Répartir sur plusieurs zones"}
      </button>

      <footer className="geo-editor-actions">
        <button onClick={() => { onReset(ticker); onClose(); }}>Réinitialiser</button>
        <button className="geo-editor-primary" onClick={save}>Enregistrer</button>
      </footer>
    </div>
  );
}
