import { MetricToggle, useMetricMode } from "../components/MetricToggle";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { useAppData } from "../AppDataContext";
import { sidebarSection } from "../utils";
import { buildAccountRows, groupRowsByCategory } from "../utils/accountRows";
import "./LivretsPage.css";
import "./section-page.css";

export function LivretsPage() {
  const { accounts, projection, snapshots, currency, profiles, currentProfile } = useAppData();
  const [metric, setMetric] = useMetricMode();

  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";

  const sectionAccounts = accounts.filter(
    (a) => sidebarSection(a.envelope_type) === "livrets",
  );

  const rows = buildAccountRows(sectionAccounts, projection?.per_account ?? [], snapshots, ownerName);
  const groups = groupRowsByCategory(rows);

  return (
    <div className="livrets-page">
      <div className="section-page-header">
        <h1>Livrets</h1>
        <MetricToggle mode={metric} onChange={setMetric} />
      </div>

      {sectionAccounts.length === 0 ? (
        <p className="section-page-empty">Aucun livret</p>
      ) : (
        groups.map((g) => (
          <AccountRowGroup
            key={g.key}
            label={g.label}
            rows={g.rows}
            currency={currency}
            mode={metric}
          />
        ))
      )}
    </div>
  );
}
