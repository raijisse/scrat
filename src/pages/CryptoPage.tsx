import { useState } from "react";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { AccountForm } from "../components/AccountForm";
import { useAppData } from "../AppDataContext";
import { sidebarSection } from "../utils";
import { aggregateRows, buildAccountRows, groupRowsByCategory } from "../utils/accountRows";
import { useReadOnly } from "../utils/offline";
import "./CryptoPage.css";
import "./section-page.css";

export function CryptoPage() {
  const { accounts, projection, snapshots, currency, profiles, currentProfile, reload, accountHistory, isCumul } = useAppData();
  const [adding, setAdding] = useState(false);
  const readOnly = useReadOnly();

  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";

  const sectionAccounts = accounts.filter(
    (a) => sidebarSection(a) === "crypto",
  );

  const built = buildAccountRows(sectionAccounts, projection?.per_account ?? [], snapshots, ownerName);
  // Cumul : une ligne par type d'enveloppe, sans lien (ids fusionnés ≠ comptes réels).
  const { rows, histories } = isCumul ? aggregateRows(built, accountHistory) : { rows: built, histories: accountHistory };
  const groups = groupRowsByCategory(rows);
  // Total de la SECTION : le poids d'une ligne répond à « qu'est-ce qui pèse
  // ici », pas « quelle part de tout le patrimoine ».
  const sectionTotal = rows.reduce((sum, r) => sum + r.currentBalance, 0);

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
            histories={histories}
            sectionTotal={sectionTotal}
            linkless={isCumul}
          />
        ))
      )}

      <button className="section-page-add" disabled={readOnly} onClick={() => setAdding(true)}>+ Nouveau compte</button>
      {/* Lecture seule (cumul / offline) : un formulaire déjà ouvert ne reste pas soumettable. */}
      {adding && !readOnly && <AccountForm section="crypto" onClose={() => { setAdding(false); reload(); }} />}
    </div>
  );
}
