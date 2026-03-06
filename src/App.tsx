import { useEffect, useState, useRef, useCallback } from "react";
import { invoke } from "./invoke-adapter";
import type { Account, Entry, Projection, MonthlySnapshot, Property, NetWorth, Profile, UltimateTarget, DashboardData, Portfolio, Position } from "./types";
import { AccountCard } from "./components/AccountCard";
import { TotalCard } from "./components/TotalCard";
import { MonthlyChart } from "./components/MonthlyChart";
import { PropertyCard } from "./components/PropertyCard";
import { NetWorthCard } from "./components/NetWorthCard";
import { TabbedForm } from "./components/TabbedForm";
import { formatCurrency, themeColor } from "./utils";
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
  const [positions, setPositions] = useState<Position[]>([]);
  const [portfolios, setPortfolios] = useState<Record<string, Portfolio>>({});
  const [currency, setCurrency] = useState<string>("EUR");
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const clearMilestone = useCallback(() => setMilestoneMsg(null), []);
  const [coinTrigger, setCoinTrigger] = useState(0);
  const celebrate = useCallback(() => setCoinTrigger((n) => n + 1), []);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollableRef = useRef<HTMLDivElement>(null);
  const [formOpen, setFormOpen] = useState(!isTouchDevice);
  const [showNewYear, setShowNewYear] = useState(false);

  const loadData = useCallback(async () => {
    const data = await invoke<DashboardData>("get_all_data");
    setAccounts(data.accounts);
    setEntries(data.entries);
    setProjection(data.projection);
    setSnapshots(data.snapshots);
    setProperties(data.properties);
    setNetWorth(data.net_worth);
    setUltimateTarget(data.ultimate_target);
    setPositions(data.positions ?? []);
    setCurrency(data.currency);
    // Detect if yearly targets need updating
    const prevYear = new Date().getFullYear() - 1;
    const needsUpdate = data.accounts.length > 0
      && !data.accounts[0].target_history?.[prevYear];
    setShowNewYear(needsUpdate);
    return { accounts: data.accounts, projection: data.projection, positions: data.positions ?? [] };
  }, []);

  const fetchPortfolios = useCallback(async (positionList: Position[]) => {
    const accountIds = [...new Set(positionList.map(p => p.account_id))];
    const results: Record<string, Portfolio> = {};
    for (const id of accountIds) {
      try {
        const portfolio = await invoke<Portfolio>("get_portfolio", { accountId: id });
        results[id] = portfolio;
      } catch (e) {
        console.warn("Failed to fetch portfolio for", id, e);
      }
    }
    setPortfolios(results);
  }, []);

  const switchProfile = useCallback(async (profileId: string) => {
    await invoke("set_current_profile", { profileId });
    setCurrentProfile(profileId);
    await loadData();
  }, [loadData]);

  const handleDataChanged = useCallback(async (accountId?: string) => {
    const { accounts: freshAccounts, projection: freshProj, positions: freshPositions } = await loadData();
    if (freshPositions.length > 0) fetchPortfolios(freshPositions);
    if (accountId) {
      // Milestone detection
      const THRESHOLDS = [100, 75, 50, 25];
      const acctProj = freshProj.per_account.find((p) => p.account_id === accountId);
      if (acctProj) {
        const newPct = (acctProj.current_balance / acctProj.target) * 100;
        const key = `ascent-milestone-${accountId}`;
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

  // Fetch portfolios on load and poll every 60s
  useEffect(() => {
    if (positions.length === 0) {
      setPortfolios({});
      return;
    }
    fetchPortfolios(positions);
    const interval = setInterval(() => fetchPortfolios(positions), 60000);
    return () => clearInterval(interval);
  }, [positions, fetchPortfolios]);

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

  // Augmented total: projection total + portfolio market values
  const portfolioTotalValue = Object.values(portfolios).reduce((sum, p) => sum + p.total_value, 0);
  const augmentedTotalCurrent = (projection?.total_current ?? 0) + portfolioTotalValue;

  return (
    <div className="app">
      <CoinCelebration trigger={coinTrigger} />
      {milestoneMsg && (
        <MilestoneToast message={milestoneMsg} onDone={clearMilestone} />
      )}
      {pullDistance > 0 && (
        <div className="pull-indicator" style={{ height: pullDistance }}>
          {refreshing ? "↻" : pullDistance > 50 ? "↓ Relacher" : "↓ Tirer"}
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
            <span className="app-title">ASCENT</span>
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
          <span className="app-subtitle">
            {projection
              ? `${formatCurrency(augmentedTotalCurrent, currency)} / ${formatCurrency(projection.total_target, currency)}`
              : "Loading..."}
          </span>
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
                <TotalCard projection={projection} snapshots={snapshots} currency={currency} portfolioTotalValue={portfolioTotalValue} />
              ) : (
                <span className="text-secondary">Loading...</span>
              )}
            </div>
          </section>

          <section className="card" style={{ borderColor: "var(--violet)" }}>
            <div className="card-header" style={{ color: "var(--violet)" }}>OBJECTIF LONG TERME</div>
            <div className="card-body">
              <UltimateTargetCard
                ultimateTarget={ultimateTarget}
                netWorth={netWorth}
                snapshots={snapshots}
                onTargetSet={loadData}
                currency={currency}
                portfolioTotalValue={portfolioTotalValue}
              />
            </div>
          </section>

          <section className="card chart-card">
            <div className="card-header">ÉVOLUTION MENSUELLE</div>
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

          <section className="card">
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

              <section className="card total-card" style={{ borderColor: "var(--border-highlight)" }}>
                <div className="card-header">NET WORTH</div>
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
