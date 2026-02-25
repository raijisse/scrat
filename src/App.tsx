import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Account, Projection, MonthlySnapshot } from "./types";
import { AccountCard } from "./components/AccountCard";
import { TotalCard } from "./components/TotalCard";
import { MonthlyChart } from "./components/MonthlyChart";
import { EntryForm } from "./components/EntryForm";
import { formatEuro } from "./utils";
import "./App.css";

function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);

  const loadData = async () => {
    const accs = await invoke<Account[]>("get_accounts");
    const proj = await invoke<Projection>("get_projection");
    const snaps = await invoke<MonthlySnapshot[]>("get_monthly_snapshots");
    setAccounts(accs);
    setProjection(proj);
    setSnapshots(snaps);
  };

  useEffect(() => {
    loadData();
  }, []);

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
          <div className="card-header">TOTAL</div>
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

        <section className="card form-card">
          <div className="card-header">SAISIE</div>
          <div className="card-body">
            <EntryForm accounts={accounts} onEntryAdded={loadData} />
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
