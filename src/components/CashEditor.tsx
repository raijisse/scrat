import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { useMoney } from "../utils/money";
import { todayLocalIso } from "../utils/dates";
import "./CashEditor.css";

export interface CashPosition { id: string; ticker: string; label: string; shares: number; avgCost: number; currentPrice: number | null; }

interface Props {
  accountId: string;
  currentCash: number;
  currency?: string;
  positions: CashPosition[];
  /** PER accounts: a versement can be income-tax deductible. */
  isPer?: boolean;
  /** Livret accounts earn interest, not dividends → relabel the action "Intérêts"
   *  and skip the cash/réinvesti choice (interest is always credited to the balance). */
  isInterest?: boolean;
  /** Pré-remplit le champ « Nouveau solde » du mode Corriger (report du dernier solde). */
  initialCorrectBalance?: number;
  onDone: () => void;
}

type Action = null | "versement" | "retrait" | "dividende" | "corriger";
type DivMode = "cash" | "reinvest";
const round2 = (x: number) => Math.round(x * 100) / 100;

export function CashEditor({ accountId, currentCash, currency = "EUR", positions, isPer = false, isInterest = false, initialCorrectBalance, onDone }: Props) {
  const money = useMoney();
  const [action, setAction] = useState<Action>(null);
  const [amount, setAmount] = useState("");
  const [divMode, setDivMode] = useState<DivMode>("cash");
  const [posId, setPosId] = useState(positions[0]?.id ?? "");
  const [deductible, setDeductible] = useState(true);
  const [busy, setBusy] = useState(false);

  const today = () => todayLocalIso();
  const x = parseFloat(amount);
  const amountInvalid = !Number.isFinite(x) || x <= 0;
  const reset = () => { setAction(null); setAmount(""); setDivMode("cash"); setDeductible(true); };

  const run = async () => {
    if (busy || amountInvalid) return;
    setBusy(true);
    try {
      if (action === "versement")
        await invoke("add_entry", { accountId, date: today(), contribution: x, balance: round2(currentCash + x), deductible: isPer && deductible });
      else if (action === "retrait")
        await invoke("add_entry", { accountId, date: today(), contribution: -x, balance: round2(currentCash - x), deductible: false });
      else if (action === "corriger")
        await invoke("add_entry", { accountId, date: today(), contribution: 0, balance: round2(x), deductible: false });
      else if (action === "dividende" && divMode === "cash")
        await invoke("add_entry", { accountId, date: today(), contribution: 0, balance: round2(currentCash + x), deductible: false });
      else if (action === "dividende" && divMode === "reinvest") {
        const pos = positions.find((p) => p.id === posId);
        if (pos) {
          const price = pos.currentPrice ?? pos.avgCost;
          const newShares = pos.shares + x / price;
          const newPru = round2((pos.shares * pos.avgCost + x) / newShares);
          await invoke("update_position", { positionId: pos.id, shares: round2(newShares), avgCost: newPru });
        }
      }
      onDone();
      reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cash-editor">
      <div className="cash-editor-head">
        <span className="cd-label">Cash</span>
        <b className="cash-editor-value">{money(currentCash, currency)}</b>
      </div>
      <div className="cash-editor-actions">
        <button onClick={() => setAction("versement")}>Versement</button>
        <button onClick={() => setAction("retrait")}>Retrait</button>
        <button onClick={() => setAction("dividende")}>{isInterest ? "Intérêts" : "Dividende"}</button>
        <button className="cash-editor-correct" onClick={() => { setAction("corriger"); if (initialCorrectBalance != null) setAmount(String(initialCorrectBalance)); }}>⋯ Corriger</button>
      </div>
      {action && (
        <div className="cash-editor-form">
          {action === "dividende" && !isInterest && (
            <div className="cash-editor-divmode">
              <label><input type="radio" name="divmode" checked={divMode === "cash"} onChange={() => setDivMode("cash")} aria-label="Reçu en cash" /> Reçu en cash</label>
              <label><input type="radio" name="divmode" checked={divMode === "reinvest"} onChange={() => setDivMode("reinvest")} aria-label="Réinvesti" /> Réinvesti</label>
              {divMode === "reinvest" && positions.length > 0 && (
                <select className="form-input" aria-label="Position" value={posId} onChange={(e) => setPosId(e.target.value)}>
                  {positions.map((p) => <option key={p.id} value={p.id}>{p.ticker} — {p.label}</option>)}
                </select>
              )}
            </div>
          )}
          <label className="form-field"><span className="form-label">{action === "corriger" ? "Nouveau solde" : "Montant"}</span>
            <input className="form-input" type="number" step="any" aria-label="Montant" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          {action === "versement" && isPer && (
            <label className="cash-editor-deductible">
              <input type="checkbox" checked={deductible} onChange={(e) => setDeductible(e.target.checked)} aria-label="Versement déductible" /> Versement déductible
            </label>
          )}
          <div className="cash-editor-buttons">
            <button className="form-submit" onClick={run} disabled={busy || amountInvalid}>OK</button>
            <button className="form-cancel" onClick={reset}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  );
}
