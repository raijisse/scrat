import { useState, useRef, useEffect } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import type { Account, Portfolio, SearchResult } from "../types";
import "./PositionForm.css";

interface Props {
  accounts: Account[];
  portfolios: Record<string, Portfolio>;
  onPositionAdded: () => void;
}

type Funding = "versement" | "cash" | "rien";

export function PositionForm({ accounts, portfolios, onPositionAdded }: Props) {
  const { entries } = useAppData();
  const [mode, setMode] = useState<"add" | "delete">("add");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [ticker, setTicker] = useState("");
  const [label, setLabel] = useState("");
  const [shares, setShares] = useState("");
  const [avgCost, setAvgCost] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [step, setStep] = useState<"form" | "funding">("form");
  const [funding, setFunding] = useState<Funding>("versement");
  const [fundingAmount, setFundingAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Collect all positions from all portfolios
  const allPositions = Object.values(portfolios).flatMap(
    (p) => p.lines.map((l) => l.position)
  );

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowResults(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const handleSearch = (value: string) => {
    setQuery(value);
    setTicker("");
    setLabel("");
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.length < 2) {
      setResults([]);
      setShowResults(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      const res = await invoke<SearchResult[]>("search_ticker", { query: value });
      setResults(res);
      setShowResults(res.length > 0);
    }, 300);
  };

  const selectResult = (r: SearchResult) => {
    setTicker(r.symbol);
    setLabel(r.name);
    setQuery(`${r.symbol} — ${r.name}`);
    setShowResults(false);
  };

  const lastCash = (acctId: string): number => {
    const accountEntries = entries
      .filter((e) => e.account_id === acctId)
      // Same-date entries keep backend insertion order (stable sort) — acceptable: entries carry no intra-day timestamp.
      .sort((a, b) => a.date.localeCompare(b.date));
    if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
    return accounts.find((a) => a.id === acctId)?.initial_balance ?? 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticker || !shares || !avgCost) return;
    const cost = parseFloat(shares) * parseFloat(avgCost);
    setFundingAmount(cost.toFixed(2));
    setStep("funding");
  };

  const confirmAdd = async () => {
    if (confirming) return;
    setConfirming(true);
    try {
      try {
        await invoke("add_position", {
          accountId,
          ticker,
          label,
          shares: parseFloat(shares),
          avgCost: parseFloat(avgCost),
        });
      } catch {
        setError("Erreur lors de l'ajout de la position.");
        return;
      }

      const parsedAmount = parseFloat(fundingAmount);
      const today = new Date().toISOString().slice(0, 10);
      try {
        if (funding === "versement" && parsedAmount > 0) {
          await invoke("add_entry", {
            accountId,
            date: today,
            contribution: parsedAmount,
            balance: lastCash(accountId),
            deductible: false,
          });
        } else if (funding === "cash" && parsedAmount > 0) {
          await invoke("add_entry", {
            accountId,
            date: today,
            contribution: 0,
            balance: lastCash(accountId) - parsedAmount,
            deductible: false,
          });
        }
      } catch {
        setError("Position créée, mais l'écriture de financement a échoué — saisis le versement manuellement.");
        onPositionAdded();
        setQuery("");
        setTicker("");
        setLabel("");
        setShares("");
        setAvgCost("");
        setFundingAmount("");
        setStep("form");
        setFunding("versement");
        return;
      }

      setQuery("");
      setTicker("");
      setLabel("");
      setShares("");
      setAvgCost("");
      setFundingAmount("");
      setStep("form");
      setFunding("versement");
      setError(null);
      onPositionAdded();
    } finally {
      setConfirming(false);
    }
  };

  const [deletePositionId, setDeletePositionId] = useState(allPositions[0]?.id ?? "");

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletePositionId) return;
    setDeleting(true);
    try {
      await invoke("delete_position", { positionId: deletePositionId });
      onPositionAdded();
    } catch (err) {
      console.error("Failed to delete position:", err);
    } finally {
      setDeleting(false);
    }
  };

  const parsedAmount = parseFloat(fundingAmount);
  const amountInvalid = funding !== "rien" && (!Number.isFinite(parsedAmount) || parsedAmount <= 0);

  return (
    <div className="position-form">
      <div className="pf-mode-toggle">
        <button
          className={`pf-toggle ${mode === "add" ? "pf-toggle-active" : ""}`}
          onClick={() => setMode("add")}
        >
          Ajouter
        </button>
        {allPositions.length > 0 && (
          <button
            className={`pf-toggle ${mode === "delete" ? "pf-toggle-active" : ""}`}
            onClick={() => setMode("delete")}
          >
            Supprimer
          </button>
        )}
      </div>

      {error && <p className="pf-funding-error">{error}</p>}

      {mode === "add" && step === "funding" ? (
        <div className="pf-funding">
          <p className="pf-funding-title">
            {shares} parts de {ticker} (~{fundingAmount} €). Financé comment ?
          </p>
          <label className="pf-funding-option">
            <input
              type="radio"
              name="funding"
              checked={funding === "versement"}
              onChange={() => setFunding("versement")}
            />
            Nouveau versement — crée le versement automatiquement
          </label>
          <label className="pf-funding-option">
            <input
              type="radio"
              name="funding"
              checked={funding === "cash"}
              onChange={() => setFunding("cash")}
            />
            Cash déjà sur le compte — ajuste le solde (−{fundingAmount} €)
          </label>
          <label className="pf-funding-option">
            <input
              type="radio"
              name="funding"
              checked={funding === "rien"}
              onChange={() => setFunding("rien")}
            />
            Dividendes réinvestis / rien à faire
          </label>
          <div className="pf-funding-amount">
            <label className="form-label">Montant</label>
            <input
              className="form-input"
              type="number"
              step="any"
              value={fundingAmount}
              onChange={(e) => setFundingAmount(e.target.value)}
              disabled={funding === "rien"}
            />
            {funding === "cash" && Number.isFinite(parsedAmount) && parsedAmount > lastCash(accountId) && (
              <p className="pf-funding-warning">Attention : le solde du compte deviendrait négatif.</p>
            )}
          </div>
          <div className="pf-funding-actions">
            <button type="button" className="form-submit" onClick={confirmAdd} disabled={confirming || amountInvalid}>
              CONFIRMER
            </button>
            <button type="button" className="form-cancel" onClick={() => setStep("form")}>
              Retour
            </button>
          </div>
        </div>
      ) : mode === "add" ? (
        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <label className="form-label">Compte</label>
            <select className="form-input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </select>
          </div>

          <div className="form-field" ref={wrapperRef}>
            <label className="form-label">Ticker</label>
            <input
              className="form-input"
              type="text"
              placeholder="Rechercher (nom, ISIN, ticker...)"
              value={query}
              onChange={(e) => handleSearch(e.target.value)}
              onFocus={() => results.length > 0 && setShowResults(true)}
              required
            />
            {showResults && (
              <div className="ticker-results">
                {results.map((r) => (
                  <button
                    key={r.symbol}
                    type="button"
                    className="ticker-result"
                    onClick={() => selectResult(r)}
                  >
                    <span className="ticker-symbol">{r.symbol}</span>
                    <span className="ticker-name">{r.name}</span>
                    <span className="ticker-exchange">{r.exchange}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="form-row">
            <div className="form-field">
              <label className="form-label">Parts</label>
              <input
                className="form-input"
                type="number"
                step="any"
                placeholder="12.5"
                value={shares}
                onChange={(e) => setShares(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label className="form-label">PRU</label>
              <input
                className="form-input"
                type="number"
                step="any"
                placeholder="450.00"
                value={avgCost}
                onChange={(e) => setAvgCost(e.target.value)}
                required
              />
            </div>
          </div>

          <button type="submit" className="form-submit" disabled={!ticker}>
            AJOUTER
          </button>
        </form>
      ) : (
        <form onSubmit={handleDelete}>
          <div className="form-field">
            <label className="form-label">Ligne à supprimer</label>
            <select
              className="form-input"
              value={deletePositionId}
              onChange={(e) => setDeletePositionId(e.target.value)}
            >
              {allPositions.map((pos) => (
                <option key={pos.id} value={pos.id}>
                  {pos.ticker} — {pos.label} ({pos.shares} parts)
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="form-submit form-submit-danger" disabled={deleting || !deletePositionId}>
            {deleting ? "..." : "SUPPRIMER"}
          </button>
        </form>
      )}
    </div>
  );
}
