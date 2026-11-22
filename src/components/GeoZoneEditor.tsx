import { useState } from "react";
import type { Zone, ZoneWeight } from "../utils/tickerGeo";
import { ZONE_ORDER } from "../utils/tickerGeo";
import { Button, IconButton, Sheet } from "./ui";

interface Props {
  ticker: string;
  current: ZoneWeight[];
  onSave: (ticker: string, weights: ZoneWeight[]) => void;
  onReset: (ticker: string) => void;
  onClose: () => void;
}

const UNCLASSIFIED: Zone = "Non classé";
const EDITABLE_ZONES = ZONE_ORDER.filter((z) => z !== UNCLASSIFIED);

/**
 * Options of a zone select. "Non classé" is listed (disabled) only while it is
 * the value: a controlled <select> whose value matches no option shows its
 * first option instead, so the editor would display a zone it does not hold.
 */
function ZoneSelect({ value, onChange, ...rest }: { value: Zone; onChange: (z: Zone) => void; "aria-label"?: string }) {
  return (
    <select className="pat-input" value={value} onChange={(e) => onChange(e.target.value as Zone)} {...rest}>
      {value === UNCLASSIFIED && <option value={UNCLASSIFIED} disabled>{UNCLASSIFIED}</option>}
      {EDITABLE_ZONES.map((z) => (
        <option key={z} value={z}>{z}</option>
      ))}
    </select>
  );
}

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

  const unresolved = advanced ? rows.some((r) => r.zone === UNCLASSIFIED) : single === UNCLASSIFIED;

  const save = () => {
    if (!advanced) {
      onSave(ticker, [{ zone: single, weight: 1 }]);
    } else if (rows.length === 0) {
      // All rows removed: the user means "unclassified", not "no change".
      onSave(ticker, [{ zone: UNCLASSIFIED, weight: 1 }]);
    } else {
      const total = rows.reduce((s, r) => s + r.weight, 0) || 1;
      onSave(ticker, rows.map((r) => ({ zone: r.zone, weight: r.weight / total })));
    }
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Zones"
      description={ticker}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={() => { onReset(ticker); onClose(); }}>Réinitialiser</Button>
          <Button variant="primary" onClick={save} disabled={unresolved}>Enregistrer</Button>
        </div>
      }
    >
      <div className="pat-form">
        {!advanced ? (
          <label className="pat-field">
            <span>Zone</span>
            <ZoneSelect value={single} onChange={setSingle} />
          </label>
        ) : (
          <div className="geo-editor-rows">
            {rows.map((r, i) => (
              <div key={i} className="geo-editor-row">
                <ZoneSelect
                  aria-label={`Zone ${i + 1}`}
                  value={r.zone}
                  onChange={(zone) => setRows(rows.map((x, j) => (j === i ? { ...x, zone } : x)))}
                />
                <input
                  className="pat-input geo-editor-pct"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  aria-label={`Part ${i + 1} en %`}
                  value={Math.round(r.weight * 100)}
                  onChange={(e) =>
                    setRows(rows.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) / 100 } : x)))
                  }
                />
                <span className="geo-editor-unit">%</span>
                <IconButton icon="minus" variant="ghost" label="Retirer" onClick={() => setRows(rows.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Button variant="secondary" icon="plus" block onClick={() => setRows([...rows, { zone: "Europe", weight: 0 }])}>
              Ajouter une zone
            </Button>
          </div>
        )}

        <Button variant="ghost" onClick={toggleAdvanced}>
          {advanced ? "Revenir à une seule zone" : "Répartir sur plusieurs zones"}
        </Button>
      </div>
    </Sheet>
  );
}
