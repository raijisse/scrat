import { useState } from "react";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { AccountForm } from "../components/AccountForm";
import { useAppData } from "../AppDataContext";
import { sidebarSection } from "../utils";
import { buildAccountRows, groupRowsByCategory } from "../utils/accountRows";
import { useMoney } from "../utils/money";
import { useReadOnly } from "../utils/offline";
import "./InvestissementsPage.css";
import "./section-page.css";

export function InvestissementsPage() {
  const { accounts, projection, snapshots, currency, profiles, currentProfile, dividendsReceived, reload } = useAppData();
  const money = useMoney();
  const [adding, setAdding] = useState(false);
  const readOnly = useReadOnly();

  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";

  // Estimated dividends over the trailing 12 months — informational only,
  // never part of valuation or perf (spec §Décisions 7).
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 1);
  const iso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;
  const divs12m = dividendsReceived.filter((dv) => dv.date >= iso).reduce((s, dv) => s + dv.amount, 0);

  const sectionAccounts = accounts.filter(
    (a) => sidebarSection(a.envelope_type) === "investissements",
  );

  const rows = buildAccountRows(sectionAccounts, projection?.per_account ?? [], snapshots, ownerName);
  const groups = groupRowsByCategory(rows);

  return (
    <div className="investissements-page">
      <div className="section-page-header">
        <h1>Actions & Fonds</h1>
      </div>

      {divs12m > 0 && (
        <p className="section-page-dividends">
          Dividendes reçus (est., 12 mois) : <b>{money(divs12m, currency)}</b>
        </p>
      )}

      {sectionAccounts.length === 0 ? (
        <p className="section-page-empty">Aucun compte dans Actions & Fonds</p>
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
      {adding && <AccountForm section="investissements" onClose={() => { setAdding(false); reload(); }} />}
    </div>
  );
}
