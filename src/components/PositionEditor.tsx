import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Position } from "../types";
import "./PositionEditor.css";

type Mode = "buy" | "sell" | "correct";
type BuyFunding = "versement" | "cash" | "rien";
type SellProceeds = "cash" | "retire";

interface Props {
  accountId: string;
  mode: Mode;
  position?: Position;      // undefined → buy a new position (ticker field shown)
  livePrice?: number | null;
  currentCash: number;
  onDone: () => void;       // caller reloads
  onClose: () => void;
}

export function PositionEditor({ accountId, mode, position, livePrice, currentCash, onDone, onClose }: Props) {
  const [shares, setShares] = useState(mode === "correct" ? String(position?.shares ?? "") : "");
  const [pru, setPru] = useState(mode === "correct" ? String(position?.avg_cost ?? "") : "");
  const [price, setPrice] = useState(livePrice != null ? String(livePrice) : "");
  const [funding, setFunding] = useState<BuyFunding>("versement");
  const [proceeds, setProceeds] = useState<SellProceeds>("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = parseFloat(shares);
  const p = parseFloat(price);
  const amount = Number.isFinite(n) && Number.isFinite(p) ? n * p : NaN;
  const today = new Date().toISOString().slice(0, 10);

  const sharesInvalid = !Number.isFinite(n) || n <= 0;
  const priceInvalid = mode !== "correct" && (!Number.isFinite(p) || p <= 0);
  const pruInvalid = mode === "correct" && (!Number.isFinite(parseFloat(pru)) || parseFloat(pru) < 0);
  const invalid = busy || sharesInvalid || priceInvalid || pruInvalid;

  const run = async () => {
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "correct") {
        await invoke("update_position", { positionId: position!.id, shares: n, avgCost: parseFloat(pru) });
        onDone();
        onClose();
        return;
      }
      if (mode === "buy") {
        if (position) {
          const newShares = position.shares + n;
          const newPru = (position.shares * position.avg_cost + n * p) / newShares;
          await invoke("update_position", { positionId: position.id, shares: newShares, avgCost: round2(newPru) });
        } else {
          // buy-new handled by the ComptesDetailPage variant (ticker provided via a wrapper);
          // this component requires a position for buy. New-position add stays in the page.
          throw new Error("buy requires a position");
        }
        if (funding === "versement") {
          await invoke("add_entry", { accountId, date: today, contribution: amount, balance: currentCash, deductible: false });
        } else if (funding === "cash") {
          await invoke("add_entry", { accountId, date: today, contribution: 0, balance: currentCash - amount, deductible: false });
        }
        onDone();
        onClose();
        return;
      }
      // sell
      const remaining = position!.shares - n;
      if (remaining <= 0) {
        await invoke("delete_position", { positionId: position!.id });
      } else {
        await invoke("update_position", { positionId: position!.id, shares: remaining, avgCost: position!.avg_cost });
      }
      if (proceeds === "cash") {
        await invoke("add_entry", { accountId, date: today, contribution: 0, balance: currentCash + amount, deductible: false });
      }
      onDone();
      onClose();
    } catch {
      setError("L'opération a échoué.");
      setBusy(false);
    }
  };

  return (
    <div className="position-editor" role="dialog">
      {mode !== "correct" && (
        <div className="pe-row">
          <label className="form-field"><span className="form-label">Parts</span>
            <input className="form-input" type="number" step="any" aria-label="Parts" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
          <label className="form-field"><span className="form-label">Cours</span>
            <input className="form-input" type="number" step="any" aria-label="Cours" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        </div>
      )}
      {mode !== "correct" && Number.isFinite(amount) && (
        <p className="pe-amount">{mode === "buy" ? "Coût" : "Produit"} : {amount.toFixed(2)} €</p>
      )}

      {mode === "buy" && (
        <div className="pe-funding">
          <label><input type="radio" name="pe-fund" checked={funding === "versement"} onChange={() => setFunding("versement")} aria-label="Nouveau versement" /> Nouveau versement</label>
          <label><input type="radio" name="pe-fund" checked={funding === "cash"} onChange={() => setFunding("cash")} aria-label="Cash du compte" /> Cash du compte (−{Number.isFinite(amount) ? amount.toFixed(0) : "0"} €)</label>
          <label><input type="radio" name="pe-fund" checked={funding === "rien"} onChange={() => setFunding("rien")} aria-label="Dividendes / rien" /> Dividendes / rien</label>
        </div>
      )}
      {mode === "sell" && (
        <div className="pe-funding">
          <label><input type="radio" name="pe-proc" checked={proceeds === "cash"} onChange={() => setProceeds("cash")} aria-label="Vers le cash" /> Vers le cash (+{Number.isFinite(amount) ? amount.toFixed(0) : "0"} €)</label>
          <label><input type="radio" name="pe-proc" checked={proceeds === "retire"} onChange={() => setProceeds("retire")} aria-label="Retiré du compte" /> Retiré du compte</label>
        </div>
      )}

      {mode === "correct" && (
        <div className="pe-row">
          <label className="form-field"><span className="form-label">Parts</span>
            <input className="form-input" type="number" step="any" aria-label="Parts" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
          <label className="form-field"><span className="form-label">PRU</span>
            <input className="form-input" type="number" step="any" aria-label="PRU" value={pru} onChange={(e) => setPru(e.target.value)} /></label>
        </div>
      )}

      {error && <p className="pe-error">{error}</p>}
      <div className="pe-actions">
        <button type="button" className="form-submit" onClick={run} disabled={invalid}>{mode === "correct" ? "ENREGISTRER" : "CONFIRMER"}</button>
        <button type="button" className="form-cancel" onClick={onClose}>Annuler</button>
      </div>
    </div>
  );
}

function round2(x: number): number { return Math.round(x * 100) / 100; }
