import { useState } from "react";
import type { Zone, ZoneWeight } from "../utils/tickerGeo";
import { ZONE_ORDER } from "../utils/tickerGeo";
import { fmtPct } from "../utils/format";
import { Button, IconButton, Sheet } from "./ui";

interface Props {
  ticker: string;
  current: ZoneWeight[];
  onSave: (ticker: string, weights: ZoneWeight[]) => void;
  onReset: (ticker: string) => void;
  onClose: () => void;
  /** Le titre a ses propres zones : « Réinitialiser » revient à la table par défaut. */
  canReset?: boolean;
}

const UNCLASSIFIED: Zone = "Non classé";
const EDITABLE_ZONES = ZONE_ORDER.filter((z) => z !== UNCLASSIFIED);

/** A split row: `raw` is what the user typed (null: untouched, the stored
 *  weight shows rounded). An emptied field stays empty while typing. */
interface Row {
  zone: Zone;
  weight: number;
  raw: string | null;
}

const rowOf = (z: ZoneWeight): Row => ({ zone: z.zone, weight: z.weight, raw: null });
const shown = (r: Row) => r.raw ?? String(Math.round(r.weight * 100));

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

/**
 * Zones of a ticker: one zone, or a split whose total reads live and must be
 * 100 % to save (60 % + 60 % used to become 50/50 silently). The foot is
 * « Annuler | Enregistrer » like every sheet; « Réinitialiser » lives in the body.
 */
export function GeoZoneEditor({ ticker, current, onSave, onReset, onClose, canReset = true }: Props) {
  const [advanced, setAdvanced] = useState(current.length > 1);
  const [single, setSingle] = useState<Zone>(current[0]?.zone ?? "Europe");
  const [rows, setRows] = useState<Row[]>(current.length > 1 ? current.map(rowOf) : [{ zone: single, weight: 1, raw: null }]);

  // Keep the two editing modes in sync so a round-trip never silently drops edits.
  const toggleAdvanced = () => {
    if (advanced) {
      setSingle(rows[0]?.zone ?? single);
    } else {
      setRows([{ zone: single, weight: 1, raw: null }]);
    }
    setAdvanced((a) => !a);
  };

  const unresolved = advanced ? rows.some((r) => r.zone === UNCLASSIFIED) : single === UNCLASSIFIED;
  const sum = rows.reduce((s, r) => s + r.weight, 0);
  // Stored thirds (0.333…) add up to 100 %: compare at a tenth of a percent.
  const totalPct = Math.round(sum * 1000) / 10;
  const off = advanced && rows.length > 0 && totalPct !== 100;

  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = () => {
    if (!advanced) {
      onSave(ticker, [{ zone: single, weight: 1 }]);
    } else if (rows.length === 0) {
      // All rows removed: the user means "unclassified", not "no change".
      onSave(ticker, [{ zone: UNCLASSIFIED, weight: 1 }]);
    } else {
      // A zone at 0 % is no zone; the rest already makes 100 %.
      onSave(ticker, rows.filter((r) => r.weight > 0).map((r) => ({ zone: r.zone, weight: r.weight / sum })));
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
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" onClick={save} disabled={unresolved || off}>Enregistrer</Button>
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
                <ZoneSelect aria-label={`Zone ${i + 1}`} value={r.zone} onChange={(zone) => setRow(i, { zone })} />
                <input
                  className="pat-input geo-editor-pct"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  aria-label={`Part ${i + 1} en %`}
                  value={shown(r)}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const n = Number(raw);
                    setRow(i, { raw, weight: raw.trim() === "" || !Number.isFinite(n) ? 0 : n / 100 });
                  }}
                />
                <span className="geo-editor-unit">%</span>
                <IconButton icon="minus" variant="ghost" label="Retirer" onClick={() => setRows(rows.filter((_, j) => j !== i))} />
              </div>
            ))}
            {rows.length > 0 && (
              <div className="geo-editor-row geo-editor-total">
                <span>Total</span>
                <span className="num geo-editor-total-value" data-testid="geo-total" data-off={off || undefined}>
                  {fmtPct(totalPct, { decimals: Number.isInteger(totalPct) ? 0 : 1 })}
                </span>
              </div>
            )}
            <Button variant="secondary" icon="plus" block onClick={() => setRows([...rows, { zone: "Europe", weight: 0, raw: null }])}>
              Ajouter une zone
            </Button>
          </div>
        )}

        <div className="geo-editor-actions">
          <Button variant="ghost" onClick={toggleAdvanced}>
            {advanced ? "Revenir à une seule zone" : "Répartir sur plusieurs zones"}
          </Button>
          {canReset && (
            <Button variant="ghost" icon="refresh" onClick={() => { onReset(ticker); onClose(); }}>
              Réinitialiser
            </Button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
