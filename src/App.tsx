import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Account, Projection, MonthlySnapshot, Property, NetWorth } from "./types";
import { AccountCard } from "./components/AccountCard";
import { TotalCard } from "./components/TotalCard";
import { MonthlyChart } from "./components/MonthlyChart";
import { PropertyCard } from "./components/PropertyCard";
import { NetWorthCard } from "./components/NetWorthCard";
import { TabbedForm } from "./components/TabbedForm";
import { formatEuro } from "./utils";
import "./App.css";

function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [netWorth, setNetWorth] = useState<NetWorth | null>(null);

  const loadData = async () => {
    const accs = await invoke<Account[]>("get_accounts");
    const proj = await invoke<Projection>("get_projection");
    const snaps = await invoke<MonthlySnapshot[]>("get_monthly_snapshots");
    const props = await invoke<Property[]>("get_properties");
    const nw = await invoke<NetWorth>("get_net_worth");
    setAccounts(accs);
    setProjection(proj);
    setSnapshots(snaps);
    setProperties(props);
    setNetWorth(nw);
  };

  useEffect(() => {
    loadData();
  }, []);

  const hasProperties = netWorth !== null && netWorth.properties.length > 0;

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">FINANCIAL PLANNER</span>
        <span className="app-subtitle">
          {projection
            ? `${formatEuro(projection.total_current)} / ${formatEuro(projection.total_target)}`
            : "Loading..."}
        </span>
      </header>

      <main className="app-main">
        <section className="cards-grid">
          {accounts.map((account) => {
            const acctProjection = projection?.per_account.find(
              (p) => p.account_id === account.id
            );
            const acctSnapshots = snapshots.filter(
              (s) => s.account_id === account.id
            );
            return (
              <div key={account.id} className="card" style={{ borderColor: account.color }}>
                <div className="card-header" style={{ color: account.color }}>
                  {account.label}
                </div>
                <div className="card-body">
                  <AccountCard
                    account={account}
                    projection={acctProjection}
                    snapshots={acctSnapshots}
                  />
                </div>
              </div>
            );
          })}
        </section>

        <section className="card total-card">
          <div className="card-header">TOTAL ÉPARGNE</div>
          <div className="card-body">
            {projection ? (
              <TotalCard projection={projection} />
            ) : (
              <span className="text-secondary">Loading...</span>
            )}
          </div>
        </section>

        <section className="card chart-card">
          <div className="card-header">ÉVOLUTION MENSUELLE</div>
          <div className="card-body">
            <MonthlyChart
              accounts={accounts}
              snapshots={snapshots}
              totalTarget={projection?.total_target ?? 55000}
            />
          </div>
        </section>

        {hasProperties && (
          <>
            <section className={netWorth.properties.length === 1 ? "cards-grid-single" : "cards-grid"}>
              {netWorth.properties.map((prop) => (
                <div key={prop.property_id} className="card" style={{ borderColor: "#4a9eff" }}>
                  <div className="card-header" style={{ color: "#4a9eff" }}>
                    {prop.label}
                  </div>
                  <div className="card-body">
                    <PropertyCard property={prop} />
                  </div>
                </div>
              ))}
            </section>

            <section className="card total-card" style={{ borderColor: "#2a2a4e" }}>
              <div className="card-header">NET WORTH</div>
              <div className="card-body">
                <NetWorthCard netWorth={netWorth} />
              </div>
            </section>
          </>
        )}

        <section className="card form-card">
          <div className="card-header">SAISIE</div>
          <div className="card-body">
            <TabbedForm
              accounts={accounts}
              properties={properties}
              onDataChanged={loadData}
            />
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
