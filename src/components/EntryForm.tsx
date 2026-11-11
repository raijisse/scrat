import { useState, useEffect } from "react";
import { invoke } from "../invoke-adapter";
import type { Account } from "../types";
import { useReadOnly } from "../utils/offline";
import { todayLocalIso } from "../utils/dates";
import "./EntryForm.css";

interface Props {
  accounts: Account[];
  onEntryAdded: (accountId: string) => void;
}

export function EntryForm({ accounts, onEntryAdded }: Props) {
  const today = todayLocalIso();
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");

  useEffect(() => {
    if (accounts.length > 0 && !accountId) {
      setAccountId(accounts[0].id);
    }
  }, [accounts]);
  const [contribution, setContribution] = useState("");
  const [balance, setBalance] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deductible, setDeductible] = useState(true);

  const selectedAccount = accounts.find((a) => a.id === accountId);
  const isPer = selectedAccount?.envelope_type === "per";
  const readOnly = useReadOnly();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !balance) return;

    setSubmitting(true);
    try {
      await invoke("add_entry", {
        accountId,
        date,
        contribution: parseFloat(contribution) || 0,
        balance: parseFloat(balance),
        deductible: isPer ? deductible : false,
      });
      setContribution("");
      setBalance("");
      onEntryAdded(accountId);
    } catch (err) {
      console.error("Failed to add entry:", err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="entry-form" onSubmit={handleSubmit}>
      <div className="form-row">
        <label className="form-field">
          <span className="form-label">&gt; Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="form-input"
          />
        </label>

        <label className="form-field">
          <span className="form-label">Support</span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="form-input"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>

        <label className="form-field">
          <span className="form-label">Versement</span>
          <input
            type="number"
            step="0.01"
            placeholder="0"
            value={contribution}
            onChange={(e) => setContribution(e.target.value)}
            className="form-input"
          />
        </label>

        <label className="form-field">
          <span className="form-label">Solde</span>
          <input
            type="number"
            step="0.01"
            placeholder="Solde total"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="form-input"
            required
          />
        </label>

        {isPer && (
          <label className="entry-form-deductible">
            <input
              type="checkbox"
              checked={deductible}
              onChange={(e) => setDeductible(e.target.checked)}
            />
            Versement déductible
          </label>
        )}

        <button type="submit" className="form-submit" disabled={submitting || readOnly}>
          {submitting ? "..." : "ENREGISTRER"}
        </button>
      </div>
    </form>
  );
}
