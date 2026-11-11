import { useState, useRef, useEffect } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import type { Account, Portfolio, Position, SearchResult } from "../types";
import { lastCash } from "../utils/cash";
import { useMoney } from "../utils/money";
import { todayLocalIso } from "../utils/dates";
import { fmtNumber } from "../utils/format";
import "./PositionForm.css";

interface Props {
  accounts: Account[];
  portfolios: Record<string, Portfolio>;
  onPositionAdded: () => void;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function PositionForm({ accounts, portfolios, onPositionAdded }: Props) {
  const { entries, accounts: allAccounts = [], currency } = useAppData();
  const money = useMoney();
  const [mode, setMode] = useState<"add" | "delete">("add");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [ticker, setTicker] = useState("");
  const [label, setLabel] = useState("");
  const [shares, setShares] = useState("");
  const [avgCost, setAvgCost] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selectedQuoteType, setSelectedQuoteType] = useState<string | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [step, setStep] = useState<"form" | "funding">("form");
  const [deposit, setDeposit] = useState("");        // "versement préalable" (when cash is short)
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
    setSelectedQuoteType(r.quote_type);
  };

  // Wallet model: adding a new position is a buy that spends cash.
  const cost = round2(parseFloat(shares) * parseFloat(avgCost));
  const currentCash = lastCash(accountId, entries, allAccounts);
  const shortfall = Math.max(0, round2(cost - currentCash));
  const needsDeposit = shortfall > 0;
  // Default the deposit field to the shortfall the first time it's needed.
  const depositValue = deposit === "" && needsDeposit ? String(shortfall) : deposit;
  const depositNum = parseFloat(depositValue);
  const depositInvalid = needsDeposit && (!Number.isFinite(depositNum) || depositNum < shortfall);

  const resetForm = () => {
    setQuery("");
    setTicker("");
    setLabel("");
    setShares("");
    setAvgCost("");
    setDeposit("");
    setStep("form");
    setSelectedQuoteType(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticker || !shares || !avgCost) return;
    setStep("funding");
  };

  const confirmAdd = async () => {
    if (confirming || depositInvalid) return;
    setConfirming(true);
    try {
      let pos: Position;
      try {
        pos = await invoke<Position>("add_position", {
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

      if (selectedQuoteType === "CRYPTOCURRENCY") {
        // Best-effort: auto-classify the new position (and the account, if
        // still unclassified) as crypto. Never fail the add flow for this.
        try {
          await invoke("set_position_asset_class", { positionId: pos.id, assetClass: "crypto" });
          const acct = accounts.find((a) => a.id === accountId);
          // Only auto-flag the ACCOUNT as crypto when it's a generic "Other"
          // account with no override yet — a PEA/CTO/PER keeps its own type
          // even when a crypto position is added to it.
          if (acct?.envelope_type === "other" && !acct.asset_class) {
            await invoke("set_account_asset_class", { accountId, assetClass: "crypto" });
          }
        } catch (err) {
          console.warn("Auto-classification crypto échouée:", err);
        }
      }

      const today = todayLocalIso();
      try {
        let cash = currentCash;
        if (needsDeposit) {
          const dep = depositNum; // ≥ shortfall (validated)
          cash = round2(cash + dep);
          // Versement préalable (counts as versé)
          await invoke("add_entry", { accountId, date: today, contribution: dep, balance: cash, deductible: false });
        }
        // Buy spends cash
        await invoke("add_entry", { accountId, date: today, contribution: 0, balance: round2(cash - cost), deductible: false });
      } catch {
        setError("Position créée, mais l'écriture de financement a échoué — saisis le versement manuellement.");
        onPositionAdded();
        resetForm();
        return;
      }

      resetForm();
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
            {shares} parts de {ticker} (~{money(cost, currency)}) — achat depuis le cash.
          </p>
          {needsDeposit && (
            <div className="pf-funding-amount">
              <label className="form-label" htmlFor="pf-deposit">Versement préalable</label>
              <input
                id="pf-deposit"
                className="form-input"
                type="number"
                step="any"
                aria-label="Versement préalable"
                value={depositValue}
                onChange={(e) => setDeposit(e.target.value)}
              />
              <p className="pf-funding-warning">
                Cash insuffisant ({money(currentCash, currency)}). Dépose au moins {money(shortfall, currency)} ; le surplus reste en cash.
              </p>
            </div>
          )}
          <div className="pf-funding-actions">
            <button type="button" className="form-submit" onClick={confirmAdd} disabled={confirming || depositInvalid}>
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
                  {pos.ticker} — {pos.label} ({fmtNumber(pos.shares, { maxDecimals: 6 })} parts)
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
