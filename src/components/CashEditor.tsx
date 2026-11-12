import { useState } from "react";
import type { Op } from "../types";
import { useMoney } from "../utils/money";
import { todayLocalIso } from "../utils/dates";
import { applyOps, cashOp, operationError, reinvestOp } from "../utils/operations";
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

export function CashEditor({ accountId, currentCash, currency = "EUR", positions, isPer = false, isInterest = false, initialCorrectBalance, onDone }: Props) {
  const money = useMoney();
  const [action, setAction] = useState<Action>(null);
  const [amount, setAmount] = useState("");
  const [divMode, setDivMode] = useState<DivMode>("cash");
  const [posId, setPosId] = useState(positions[0]?.id ?? "");
  const [deductible, setDeductible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = () => todayLocalIso();
  const x = parseFloat(amount);
  const amountInvalid = !Number.isFinite(x) || x <= 0;
  const reset = () => { setAction(null); setAmount(""); setDivMode("cash"); setDeductible(true); };

  /** Le geste en une opération ; le serveur calcule le solde. */
  function build(): Op | null {
    const base = { accountId, date: today(), amount: x };
    if (action === "versement") return cashOp("versement", { ...base, deductible: isPer && deductible });
    if (action === "retrait") return cashOp("retrait", base);
    if (action === "corriger") return cashOp("correction", base);
    if (action === "dividende" && (isInterest || divMode === "cash")) return cashOp(isInterest ? "interets" : "dividende", base);
    const pos = positions.find((p) => p.id === posId);
    return pos ? reinvestOp({ ...base, positionId: pos.id, price: pos.currentPrice ?? pos.avgCost }) : null;
  }

  const run = async () => {
    const op = build();
    if (busy || amountInvalid || !op) return;
    setBusy(true);
    setError(null);
    try {
      await applyOps([op], { expectedCash: currentCash });
      onDone();
      reset();
    } catch (e) {
      setError(operationError(e));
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
          {error && <p className="cash-editor-error" role="alert">{error}</p>}
          <div className="cash-editor-buttons">
            <button className="form-submit" onClick={run} disabled={busy || amountInvalid}>OK</button>
            <button className="form-cancel" onClick={reset}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  );
}
