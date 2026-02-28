import { useState } from "react";
import type { Account, Property } from "../types";
import { EntryForm } from "./EntryForm";
import { PropertyForm } from "./PropertyForm";
import "./TabbedForm.css";

interface Props {
  accounts: Account[];
  properties: Property[];
  onDataChanged: (accountId?: string) => void;
}

export function TabbedForm({ accounts, properties, onDataChanged }: Props) {
  const [tab, setTab] = useState<"savings" | "property">("savings");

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
          className={`tab ${tab === "property" ? "tab-active" : ""}`}
          onClick={() => setTab("property")}
        >
          Immobilier
        </button>
      </div>
      <div className="tab-content">
        {tab === "savings" ? (
          <EntryForm accounts={accounts} onEntryAdded={onDataChanged} />
        ) : (
          <PropertyForm properties={properties} onUpdated={onDataChanged} />
        )}
      </div>
    </div>
  );
}
