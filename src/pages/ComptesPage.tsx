import { useEffect, useRef } from "react";
import { TotalCard } from "../components/TotalCard";
import { MonthlyChart } from "../components/MonthlyChart";
import { MetricToggle, useMetricMode } from "../components/MetricToggle";
import { AccountRowGroup } from "../components/AccountRowGroup";
import { useAppData } from "../AppDataContext";
import { themeColor } from "../utils";
import { buildAccountRows, groupRowsByCategory } from "../utils/accountRows";
import "./ComptesPage.css";

export function ComptesPage() {
  const {
    accounts, projection, snapshots, portfolios, portfolioSnapshots,
    allPositions, entries, currency,
    currentProfile, profiles, lastChangedAccountId, clearLastChanged,
  } = useAppData();

  const rowRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    if (!lastChangedAccountId) return;
    const el = rowRefs.current[lastChangedAccountId];
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const account = accounts.find((a) => a.id === lastChangedAccountId);
      if (account) {
        el.style.setProperty("--highlight-color", themeColor(account.color));
      }
      el.classList.remove("card-highlight");
      void el.getBoundingClientRect();
      el.classList.add("card-highlight");
    });
    const t = setTimeout(() => clearLastChanged(), 1100);
    return () => clearTimeout(t);
  }, [lastChangedAccountId, clearLastChanged, accounts]);

  const [metric, setMetric] = useMetricMode();

  const perAccount = projection?.per_account ?? [];
  const ownerName = profiles.find((p) => p.id === currentProfile)?.name ?? "";
  const rows = buildAccountRows(accounts, perAccount, snapshots, ownerName);
  const groups = groupRowsByCategory(rows);

  return (
    <div className="comptes-page">
      {projection && (
        <TotalCard
          projection={projection}
          snapshots={snapshots}
          currency={currency}
          accounts={accounts}
          portfolioSnapshots={portfolioSnapshots}
          livePortfolioValues={Object.fromEntries(
            Object.entries(portfolios).map(([id, p]) => [id, p.total_value])
          )}
          positions={allPositions}
        />
      )}

      {/* ── Account groups ── */}
      <section className="comptes-groups-section">
        <div className="comptes-groups-header">
          <MetricToggle mode={metric} onChange={setMetric} />
        </div>
        {groups.map((g) => (
          <AccountRowGroup
            key={g.key}
            label={g.label}
            rows={g.rows}
            currency={currency}
            mode={metric}
            rowRef={(id, el) => { rowRefs.current[id] = el; }}
          />
        ))}
      </section>

      <header className="section-divider">
        <span>Évolution mensuelle</span>
      </header>
      <div className="comptes-chart-wrap">
        <MonthlyChart
          accounts={accounts}
          snapshots={snapshots}
          entries={entries}
          totalTarget={projection?.total_target ?? 0}
          currency={currency}
          portfolios={portfolios}
          portfolioSnapshots={portfolioSnapshots}
        />
      </div>
    </div>
  );
}
