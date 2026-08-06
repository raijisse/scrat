import { useState } from "react";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { AccountForm } from "../components/AccountForm";
import { useAppData } from "../AppDataContext";
import { sidebarSection } from "../utils";
import { buildAccountRows, groupRowsByCategory } from "../utils/accountRows";
import { useReadOnly } from "../utils/offline";
import "./CryptoPage.css";
import "./section-page.css";

export function CryptoPage() {
  const { accounts, projection, snapshots, currency, profiles, currentProfile, reload } = useAppData();
  const [adding, setAdding] = useState(false);
  const readOnly = useReadOnly();

  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";

  const sectionAccounts = accounts.filter(
    (a) => sidebarSection(a) === "crypto",
  );

  const rows = buildAccountRows(sectionAccounts, projection?.per_account ?? [], snapshots, ownerName);
  const groups = groupRowsByCategory(rows);

  return (
    <div className="crypto-page">
      <div className="section-page-header">
        <h1>Crypto</h1>
      </div>

      {sectionAccounts.length === 0 ? (
        <p className="section-page-empty">Aucun compte crypto</p>
      ) : (
        groups.map((g) => (
          <AccountRowGroup
            key={g.key}
            label={g.label}
            rows={g.rows}
            currency={currency}
          />
        ))
      )}

      <button className="section-page-add" disabled={readOnly} onClick={() => setAdding(true)}>+ Nouveau compte</button>
      {adding && <AccountForm section="crypto" onClose={() => { setAdding(false); reload(); }} />}
    </div>
  );
}
