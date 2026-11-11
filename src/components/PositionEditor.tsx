import { useState, useRef } from "react";
import { invoke } from "../invoke-adapter";
import type { AssetClass, Position } from "../types";
import { CLASS_LABELS } from "../utils";
import { useMoney } from "../utils/money";
import { todayLocalIso } from "../utils/dates";
import { fmtNumber } from "../utils/format";
import "./PositionEditor.css";

type Mode = "buy" | "sell" | "correct";

interface Props {
  accountId: string;
  mode: Mode;
  position?: Position;      // undefined → buy a new position (ticker field shown)
  livePrice?: number | null;
  currentCash: number;
  currency?: string;
  onDone: () => void;       // caller reloads
  onClose: () => void;
}

export function PositionEditor({ accountId, mode, position, livePrice, currentCash, currency = "EUR", onDone, onClose }: Props) {
  const money = useMoney();
  const [shares, setShares] = useState(mode === "correct" ? String(position?.shares ?? "") : "");
  const [pru, setPru] = useState(mode === "correct" ? String(position?.avg_cost ?? "") : "");
  const [price, setPrice] = useState(livePrice != null ? String(livePrice) : "");
  const [deposit, setDeposit] = useState("");        // "versement préalable" (buy, when short)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assetClass, setAssetClass] = useState<AssetClass | "">(position?.asset_class ?? "");
  const busyRef = useRef(false);

  const n = parseFloat(shares);
  const p = parseFloat(price);
  const amount = Number.isFinite(n) && Number.isFinite(p) ? n * p : NaN;

  const cost = mode !== "correct" && Number.isFinite(amount) ? amount : 0;
  const shortfall = mode === "buy" ? Math.max(0, round2(cost - currentCash)) : 0;
  const needsDeposit = shortfall > 0;
  // default the deposit field to the shortfall the first time it's needed:
  const depositValue = deposit === "" && needsDeposit ? String(shortfall) : deposit;
  const depositNum = parseFloat(depositValue);
  const depositInvalid = needsDeposit && (!Number.isFinite(depositNum) || depositNum < shortfall);

  const sharesInvalid = !Number.isFinite(n) || n <= 0;
  const priceInvalid = mode !== "correct" && (!Number.isFinite(p) || p <= 0);
  const pruInvalid = mode === "correct" && (!Number.isFinite(parseFloat(pru)) || parseFloat(pru) < 0);
  const oversell = mode === "sell" && position != null && Number.isFinite(n) && n > position.shares;
  const invalid = busy || sharesInvalid || priceInvalid || pruInvalid || oversell || depositInvalid;

  const run = async () => {
    if (invalid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);

    const today = todayLocalIso();

    if (mode === "correct") {
      try {
        await invoke("update_position", { positionId: position!.id, shares: n, avgCost: parseFloat(pru) });
        if ((position!.asset_class ?? "") !== assetClass) {
          await invoke("set_position_asset_class", { positionId: position!.id, assetClass: assetClass || null });
        }
      } catch {
        setError("La mise à jour de la position a échoué.");
        busyRef.current = false;
        setBusy(false);
        return;
      }
      onDone();
      onClose();
      return;
    }

    if (mode === "buy") {
      if (!position) { setError("La mise à jour de la position a échoué."); busyRef.current = false; setBusy(false); return; }
      try {
        const newShares = position.shares + n;
        const newPru = (position.shares * position.avg_cost + n * p) / newShares;
        await invoke("update_position", { positionId: position.id, shares: newShares, avgCost: round2(newPru) });
      } catch { setError("La mise à jour de la position a échoué."); busyRef.current = false; setBusy(false); return; }
      try {
        let cash = currentCash;
        if (needsDeposit) {
          const dep = depositNum;                 // ≥ shortfall (validated)
          cash = round2(cash + dep);
          await invoke("add_entry", { accountId, date: today, contribution: dep, balance: cash, deductible: false }); // Versement (counts as versed)
        }
        await invoke("add_entry", { accountId, date: today, contribution: 0, balance: round2(cash - cost), deductible: false }); // buy spends cash
      } catch { setError("Position mise à jour, mais l'écriture du cash a échoué — corrige manuellement."); onDone(); onClose(); return; }
      onDone(); onClose(); return;
    }

    // sell
    try {
      const remaining = position!.shares - n;
      if (remaining <= 0) await invoke("delete_position", { positionId: position!.id });
      else await invoke("update_position", { positionId: position!.id, shares: remaining, avgCost: position!.avg_cost });
    } catch { setError("La vente a échoué."); busyRef.current = false; setBusy(false); return; }
    try {
      await invoke("add_entry", { accountId, date: today, contribution: 0, balance: round2(currentCash + amount), deductible: false });
    } catch { setError("Position vendue, mais le produit n'a pas été ajouté au cash — corrige manuellement."); onDone(); onClose(); return; }
    onDone(); onClose();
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
        <p className="pe-amount">{mode === "buy" ? "Coût" : "Produit"} : {money(amount, currency)}</p>
      )}

      {mode === "buy" && needsDeposit && (
        <label className="form-field"><span className="form-label">Versement préalable</span>
          <input className="form-input" type="number" step="any" aria-label="Versement préalable" value={depositValue} onChange={(e) => setDeposit(e.target.value)} />
          <span className="pe-hint">Cash insuffisant ({money(currentCash, currency)}). Dépose au moins {money(shortfall, currency)} ; le surplus reste en cash.</span>
        </label>
      )}

      {mode === "correct" && (
        <div className="pe-row">
          <label className="form-field"><span className="form-label">Parts</span>
            <input className="form-input" type="number" step="any" aria-label="Parts" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
          <label className="form-field"><span className="form-label">PRU</span>
            <input className="form-input" type="number" step="any" aria-label="PRU" value={pru} onChange={(e) => setPru(e.target.value)} /></label>
        </div>
      )}
      {mode === "correct" && (
        <label className="form-field"><span className="form-label">Classe d'actif</span>
          <select className="form-input" aria-label="Classe d'actif" value={assetClass}
            onChange={(e) => setAssetClass(e.target.value as AssetClass | "")}>
            <option value="">Automatique (Actions)</option>
            {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
              <option key={c} value={c}>{CLASS_LABELS[c]}</option>
            ))}
          </select></label>
      )}

      {oversell && <p className="pe-error">Tu ne détiens que {fmtNumber(position!.shares, { maxDecimals: 6 })} parts.</p>}
      {error && <p className="pe-error">{error}</p>}
      <div className="pe-actions">
        <button type="button" className="form-submit" onClick={run} disabled={invalid}>{mode === "correct" ? "ENREGISTRER" : "CONFIRMER"}</button>
        <button type="button" className="form-cancel" onClick={onClose}>Annuler</button>
      </div>
    </div>
  );
}

function round2(x: number): number { return Math.round(x * 100) / 100; }
