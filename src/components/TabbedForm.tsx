import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, Portfolio, Property } from "../types";
import { EntryForm } from "./EntryForm";
import { PropertyForm } from "./PropertyForm";
import { PositionForm } from "./PositionForm";
import "./TabbedForm.css";

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "JPY"];

interface Props {
  accounts: Account[];
  properties: Property[];
  portfolios: Record<string, Portfolio>;
  currency: string;
  onDataChanged: (accountId?: string) => void;
}

export function TabbedForm({ accounts, properties, portfolios, currency, onDataChanged }: Props) {
  const [tab, setTab] = useState<"savings" | "portfolio" | "property" | "settings">("savings");

  const handleCurrencyChange = async (newCurrency: string) => {
    await invoke("set_currency", { currency: newCurrency });
    onDataChanged();
  };

  return (
    <div className="tabbed-form">
      <div className="tab-bar">
        <button
          className={`tab ${tab === "savings" ? "tab-active" : ""}`}
          onClick={() => setTab("savings")}
        >
          Épargne
        </button>
        <button
          className={`tab ${tab === "portfolio" ? "tab-active" : ""}`}
          onClick={() => setTab("portfolio")}
        >
          Portefeuille
        </button>
        <button
          className={`tab ${tab === "property" ? "tab-active" : ""}`}
          onClick={() => setTab("property")}
        >
          Immobilier
        </button>
        <button
          className={`tab ${tab === "settings" ? "tab-active" : ""}`}
          onClick={() => setTab("settings")}
        >
          Paramètres
        </button>
      </div>
      <div className="tab-content">
        {tab === "savings" && (
          <EntryForm accounts={accounts} onEntryAdded={onDataChanged} />
        )}
        {tab === "portfolio" && (
          <PositionForm accounts={accounts} portfolios={portfolios} onPositionAdded={onDataChanged} />
        )}
        {tab === "property" && (
          <PropertyForm properties={properties} onUpdated={onDataChanged} />
        )}
        {tab === "settings" && (
          <div className="settings-form">
            <div className="form-field">
              <label className="form-label">Devise</label>
              <div className="currency-selector">
                {CURRENCIES.map((cur) => (
                  <button
                    key={cur}
                    className={`currency-btn ${cur === currency ? "currency-btn-active" : ""}`}
                    onClick={() => handleCurrencyChange(cur)}
                  >
                    {cur}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
