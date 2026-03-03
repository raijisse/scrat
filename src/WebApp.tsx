import { useEffect, useState, useRef, useCallback } from "react";
import * as api from "./web-api";
import { setWebProfile } from "./web-main";
import type { Account, Projection, MonthlySnapshot, Property, NetWorth, Profile, UltimateTarget } from "./types";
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
import "./App.css";

const stored = localStorage.getItem("ascent-theme");
if (stored === "midnight" || stored === "charcoal" || stored === "ink") {
  document.documentElement.setAttribute("data-theme", stored);
}

export function WebApp() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [currentProfile, setCurrentProfile] = useState<string>("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [netWorth, setNetWorth] = useState<NetWorth | null>(null);
  const [ultimateTarget, setUltimateTarget] = useState<UltimateTarget | null>(null);
  const [currency, setCurrency] = useState<string>("EUR");
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const clearMilestone = useCallback(() => setMilestoneMsg(null), []);
  const [coinTrigger, setCoinTrigger] = useState(0);
  const celebrate = useCallback(() => setCoinTrigger((n) => n + 1), []);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollableRef = useRef<HTMLDivElement>(null);
  const [formOpen, setFormOpen] = useState(false);

  const loadData = useCallback(async (profile: string) => {
    const [accs, proj, snaps, props, nw, ut, cur] = await Promise.all([
      api.getAccounts(profile),
      api.getProjection(profile),
      api.getSnapshots(profile),
      api.getProperties(profile),
      api.getNetWorth(profile),
      api.getUltimateTarget(profile),
      api.getCurrency(profile),
    ]);
    setAccounts(accs);
    setProjection(proj);
    setSnapshots(snaps);
    setProperties(props);
    setNetWorth(nw);
    setUltimateTarget(ut);
    setCurrency(cur);
    return { accounts: accs, projection: proj };
  }, []);

  const switchProfile = useCallback(async (profileId: string) => {
    setCurrentProfile(profileId);
    setWebProfile(profileId);
    await loadData(profileId);
  }, [loadData]);

  const handleDataChanged = useCallback(async (accountId?: string) => {
    const { accounts: freshAccounts, projection: freshProj } = await loadData(currentProfile);
    if (accountId) {
      // Milestone detection
      const THRESHOLDS = [25, 50, 75, 100];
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
  }, [loadData, currentProfile, celebrate]);

  useEffect(() => {
    (async () => {
      const profs = await api.getProfiles();
      setProfiles(profs);
      if (profs.length > 0) {
        const first = profs[0].id;
        setCurrentProfile(first);
        setWebProfile(first);
        await loadData(first);
      }
    })();
  }, [loadData]);

  // Pull-to-refresh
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
      await loadData(currentProfile);
      setRefreshing(false);
    }
    setPullDistance(0);
  }, [pullDistance, loadData, currentProfile]);

  const hasProperties = netWorth !== null && netWorth.properties.length > 0;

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
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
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
              ? `${formatCurrency(projection.total_current, currency)} / ${formatCurrency(projection.total_target, currency)}`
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
                      currency={currency}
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
                <TotalCard projection={projection} snapshots={snapshots} currency={currency} />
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
                onTargetSet={() => loadData(currentProfile)}
                currency={currency}
              />
            </div>
          </section>

          <section className="card chart-card">
            <div className="card-header">ÉVOLUTION MENSUELLE</div>
            <div className="card-body">
              <MonthlyChart
                accounts={accounts}
                snapshots={snapshots}
                totalTarget={projection?.total_target ?? 55000}
                currency={currency}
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
