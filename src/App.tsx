import { useEffect, useState, useRef, useCallback } from "react";
import { invoke } from "./invoke-adapter";
import type { Account, Entry, Projection, MonthlySnapshot, Property, PropertyUpdate, NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position } from "./types";
import { AccountCard } from "./components/AccountCard";
import { TotalCard } from "./components/TotalCard";
import { MonthlyChart } from "./components/MonthlyChart";
import { PropertyCard } from "./components/PropertyCard";
import { NetWorthCard } from "./components/NetWorthCard";
import { TabbedForm } from "./components/TabbedForm";
import { themeColor } from "./utils";
import { ThemeToggle } from "./components/ThemeToggle";
import { MilestoneToast } from "./components/MilestoneToast";
import { BadgesSection } from "./components/BadgesSection";
import { UltimateTargetCard } from "./components/UltimateTargetCard";
import { CoinCelebration } from "./components/CoinCelebration";
import { NewYearBanner } from "./components/NewYearBanner";
import { getStoredTheme } from "./components/ThemeToggle";
import "./App.css";

const theme = getStoredTheme();
document.documentElement.setAttribute("data-theme", theme);

const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;

function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [currentProfile, setCurrentProfile] = useState<string>("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [netWorth, setNetWorth] = useState<NetWorth | null>(null);
  const [ultimateTarget, setUltimateTarget] = useState<UltimateTarget | null>(null);
  const [portfolios, setPortfolios] = useState<Record<string, Portfolio>>({});
  const [portfolioSnapshots, setPortfolioSnapshots] = useState<Record<string, number>>({});
  const [allPositions, setAllPositions] = useState<Position[]>([]);
  const [propertyUpdates, setPropertyUpdates] = useState<PropertyUpdate[]>([]);
  const [currency, setCurrency] = useState<string>("EUR");
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const clearMilestone = useCallback(() => setMilestoneMsg(null), []);
  const [coinTrigger, setCoinTrigger] = useState(0);
  const celebrate = useCallback(() => setCoinTrigger((n) => n + 1), []);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollableRef = useRef<HTMLDivElement>(null);
  const [formOpen, setFormOpen] = useState(!isTouchDevice);
  const [showNewYear, setShowNewYear] = useState(false);
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    const data = await invoke<DashboardData>("get_all_data");
    setAccounts(data.accounts);
    setEntries(data.entries);
    setProjection(data.projection);
    setSnapshots(data.snapshots);
    setProperties(data.properties);
    setNetWorth(data.net_worth);
    setUltimateTarget(data.ultimate_target);
    setPortfolios(data.portfolios ?? {});
    setPortfolioSnapshots(data.portfolio_snapshots ?? {});
    setAllPositions(data.positions ?? []);
    setPropertyUpdates(data.property_updates ?? []);
    setCurrency(data.currency);
    // Detect if yearly targets need updating
    const prevYear = new Date().getFullYear() - 1;
    const needsUpdate = data.accounts.length > 0
      && !data.accounts[0].target_history?.[prevYear];
    setShowNewYear(needsUpdate);
    setLoading(false);
    return { accounts: data.accounts, projection: data.projection };
  }, []);

  const switchProfile = useCallback(async (profileId: string) => {
    await invoke("set_current_profile", { profileId });
    setCurrentProfile(profileId);
    await loadData();
  }, [loadData]);

  const handleDataChanged = useCallback(async (accountId?: string) => {
    const { accounts: freshAccounts, projection: freshProj } = await loadData();
    if (accountId) {
      // Milestone detection
      const THRESHOLDS = [100, 75, 50, 25];
      const acctProj = freshProj.per_account.find((p) => p.account_id === accountId);
      if (acctProj) {
        const newPct = (acctProj.current_balance / acctProj.target) * 100;
        const key = `scrat-milestone-${accountId}`;
        const lastPct = parseFloat(localStorage.getItem(key) || "0");
        for (const threshold of THRESHOLDS) {
          if (lastPct < threshold && newPct >= threshold) {
            const label = freshAccounts.find((a) => a.id === accountId)?.label ?? accountId;
            setMilestoneMsg(`${label} — ${threshold}% atteint !`);
            celebrate();
            break;
          }
        }
        localStorage.setItem(key, String(newPct));
      }

      // Smart scroll + highlight
      requestAnimationFrame(() => {
        const card = cardRefs.current[accountId];
        const container = scrollableRef.current;
        if (!card || !container) return;

        const cardRect = card.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const isVisible =
          cardRect.top >= containerRect.top &&
          cardRect.bottom <= containerRect.bottom;

        if (!isVisible) {
          card.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        card.style.setProperty("--highlight-color", card.style.borderColor);
        card.classList.remove("card-highlight");
        card.getBoundingClientRect();
        card.classList.add("card-highlight");
      });
    }
  }, [loadData, celebrate]);

  // Init: load profiles, set current, load data
  useEffect(() => {
    (async () => {
      const [profs, current] = await Promise.all([
        invoke<Profile[]>("get_profiles"),
        invoke<string>("get_current_profile"),
      ]);
      setProfiles(profs);
      setCurrentProfile(current);
      await loadData();
    })();
  }, [loadData]);

  // Refresh data every 60s (picks up updated quote cache)
  useEffect(() => {
    if (Object.keys(portfolios).length === 0) return;
    const interval = setInterval(() => loadData(), 60000);
    return () => clearInterval(interval);
  }, [portfolios, loadData]);

  // Pull-to-refresh (touch devices only)
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const isPulling = useRef(false);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const container = scrollableRef.current;
    if (container && container.scrollTop <= 0) {
      touchStartY.current = e.touches[0].clientY;
      isPulling.current = true;
    }
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isPulling.current) return;
    const delta = e.touches[0].clientY - touchStartY.current;
    if (delta > 0) {
      setPullDistance(Math.min(delta * 0.4, 80));
    }
  }, []);

  const onTouchEnd = useCallback(async () => {
    if (!isPulling.current) return;
    isPulling.current = false;
    if (pullDistance > 50) {
      setRefreshing(true);
      setPullDistance(40);
      await loadData();
      setRefreshing(false);
    }
    setPullDistance(0);
  }, [pullDistance, loadData]);

  const hasProperties = netWorth !== null && netWorth.properties.length > 0;

  // projection.total_current already includes portfolio values from backend

  return (
    <div className="app">
      <CoinCelebration trigger={coinTrigger} />
      {milestoneMsg && (
        <MilestoneToast message={milestoneMsg} onDone={clearMilestone} />
      )}
      {pullDistance > 0 && (
        <div className="pull-indicator" style={{ height: pullDistance }}>
          <span className={`pull-icon ${refreshing ? "pull-spinning" : ""}`} style={{ transform: refreshing ? undefined : `rotate(${Math.min(pullDistance / 50, 1) * 180}deg)` }}>
            ↻
          </span>
        </div>
      )}
      <div
        ref={scrollableRef}
        className="app-scrollable"
        onTouchStart={isTouchDevice ? onTouchStart : undefined}
        onTouchMove={isTouchDevice ? onTouchMove : undefined}
        onTouchEnd={isTouchDevice ? onTouchEnd : undefined}
      >
        <header className="app-header">
          <div className="app-header-top">
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <img src="/scrat.png" alt="Scrat" className="app-logo" />
              <span className="app-title">SCRAT{loading && <span className="loading-dot" />}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              {profiles.length > 1 && (
                <div className="profile-selector">
                  {profiles.map((p) => (
                    <button
                      key={p.id}
                      className={`profile-btn ${p.id === currentProfile ? "profile-btn-active" : ""}`}
                      style={{
                        borderColor: p.id === currentProfile ? p.color : "transparent",
                        color: p.id === currentProfile ? p.color : undefined,
                      }}
                      onClick={() => switchProfile(p.id)}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              <ThemeToggle />
            </div>
          </div>
        </header>

        <main className="app-main">
          {showNewYear && (
            <NewYearBanner
              accounts={accounts}
              previousYear={new Date().getFullYear() - 1}
              currency={currency}
              onComplete={() => { setShowNewYear(false); loadData(); }}
            />
          )}

          <section className="card" style={{ borderColor: "var(--gold)" }}>
            <div className="card-header" style={{ color: "var(--gold)" }}>OBJECTIF LONG TERME</div>
            <div className="card-body">
              <UltimateTargetCard
                ultimateTarget={ultimateTarget}
                netWorth={netWorth}
                projection={projection}
                properties={properties}
                propertyUpdates={propertyUpdates}
                onTargetSet={loadData}
                currency={currency}
              />
            </div>
          </section>

          <section className="card total-card" style={{ borderColor: "var(--green)" }}>
            <div className="card-header" style={{ color: "var(--green)" }}>TOTAL ÉPARGNE</div>
            <div className="card-body">
              {projection ? (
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
              ) : (
                <span className="text-secondary">Loading...</span>
              )}
            </div>
          </section>

          <section className="cards-grid">
            {accounts.map((account) => {
              const acctProjection = projection?.per_account.find(
                (p) => p.account_id === account.id
              );
              const acctSnapshots = snapshots.filter(
                (s) => s.account_id === account.id
              );
              return (
                <div
                  key={account.id}
                  ref={(el) => { cardRefs.current[account.id] = el; }}
                  className="card"
                  style={{ borderColor: themeColor(account.color) }}
                >
                  <div className="card-header" style={{ color: themeColor(account.color) }}>
                    {account.label}
                  </div>
                  <div className="card-body">
                    <AccountCard
                      account={account}
                      projection={acctProjection}
                      snapshots={acctSnapshots}
                      portfolio={portfolios[account.id] ?? null}
                      currency={currency}
                      onTargetChanged={loadData}
                      portfolioSnapshots={portfolioSnapshots}
                      positions={allPositions}
                    />
                  </div>
                </div>
              );
            })}
          </section>

          <section className="card chart-card" style={{ borderColor: "var(--border-highlight)" }}>
            <div className="card-header">ÉVOLUTION MENSUELLE <span className="chart-hint">tap pour details</span></div>
            <div className="card-body">
              <MonthlyChart
                accounts={accounts}
                snapshots={snapshots}
                entries={entries}
                totalTarget={projection?.total_target ?? 55000}
                currency={currency}
                portfolios={portfolios}
              />
            </div>
          </section>

          <section className="card" style={{ borderColor: "var(--border-highlight)" }}>
            <BadgesSection
              snapshots={snapshots}
              perAccount={projection?.per_account ?? []}
              totalCurrent={projection?.total_current ?? 0}
              hasUltimateTarget={ultimateTarget !== null}
              entryCount={snapshots.length > 0 ? 1 : 0}
              onBadgeUnlocked={celebrate}
            />
          </section>

          {hasProperties && (
            <>
              <section className={netWorth.properties.length === 1 ? "cards-grid-single" : "cards-grid"}>
                {netWorth.properties.map((prop) => (
                  <div key={prop.property_id} className="card" style={{ borderColor: "var(--cyan)" }}>
                    <div className="card-header" style={{ color: "var(--cyan)" }}>
                      {prop.label}
                    </div>
                    <div className="card-body">
                      <PropertyCard property={prop} currency={currency} />
                    </div>
                  </div>
                ))}
              </section>

              <section className="card total-card" style={{ borderColor: "var(--cyan)" }}>
                <div className="card-header" style={{ color: "var(--cyan)" }}>NET WORTH</div>
                <div className="card-body">
                  <NetWorthCard netWorth={netWorth} currency={currency} />
                </div>
              </section>
            </>
          )}
        </main>
      </div>

      <section className="card form-card">
        <div className="card-header form-toggle" onClick={() => setFormOpen(!formOpen)}>
          SAISIE {formOpen ? "\u25BE" : "\u25B8"}
        </div>
        {formOpen && (
          <div className="card-body">
            <TabbedForm
              accounts={accounts}
              properties={properties}
              portfolios={portfolios}
              currency={currency}
              onDataChanged={handleDataChanged}
            />
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
