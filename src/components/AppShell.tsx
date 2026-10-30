import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { SearchPalette } from "./SearchPalette";
import { RouteTransition } from "./RouteTransition";
import { useAppData } from "../AppDataContext";
import { computeSectionTotals } from "../utils/sectionTotals";
import { buildCrumbs } from "../utils/crumbs";
import { useReviewReminder } from "../utils/reviewReminder";
import { OfflineBanner } from "./OfflineBanner";
import { CumulBanner } from "./CumulBanner";
import "./AppShell.css";
import { Icon } from "./icons/Icon";

const isTouchDevice = typeof window !== "undefined"
  && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

export function AppShell() {
  const { profiles, currentProfile, switchProfile, addProfile, accounts, loading, reload,
          projection, snapshots, netWorth, currency, cumulProfiles, toggleProfileInCumul } = useAppData();
  // Même calcul que le dashboard (utils/sectionTotals), jamais un second calcul
  // local : deux calculs du même chiffre finissent par diverger en silence.
  const sectionTotals = computeSectionTotals(accounts, projection?.per_account ?? [], snapshots, netWorth);
  // Le fil d'ariane est construit ici : seul AppShell connaît les comptes, et la
  // Topbar reste ainsi présentable sans contexte de données.
  const { pathname } = useLocation();
  const crumbs = buildCrumbs(pathname, accounts);
  useReviewReminder();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  // ⌘K / Ctrl+K ouvre/ferme la palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        const el = e.target as HTMLElement | null;
        const inField = el != null
          && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
        // On ignore ⌘K dans un champ de saisie, sauf celui de la palette elle-même.
        if (inField && !el.classList.contains("palette-input")) return;
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const closeSearch = useCallback(() => setSearchOpen(false), []);

  const touchStartY = useRef(0);
  const isPulling = useRef(false);
  const contentRef = useRef<HTMLElement>(null);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    if (el && el.scrollTop <= 0) {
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
      await reload();
      setRefreshing(false);
    }
    setPullDistance(0);
  }, [pullDistance, reload]);

  return (
    <div className="appshell">
      {/* Poignée de déplacement de la fenêtre macOS (barre de titre Overlay).
          La bande du haut n'est que du padding (Topbar masquée sur desktop) :
          sans cet élément, la fenêtre est indéplaçable. Affichée uniquement
          sous .tauri (cf. AppShell.css) — inerte sur le web.
          Le handler MANUEL startDragging est LE mécanisme qui fonctionne :
          le script injecté par l'attribut data-tauri-drag-region ne se
          déclenche pas dans ce setup (vérifié par instrumentation 2026-07-07 ;
          l'attribut est conservé à toutes fins utiles). La permission
          core:window:allow-start-dragging (capabilities/default.json) reste
          requise pour cet invoke. */}
      <div
        className="appshell-dragstrip"
        data-tauri-drag-region
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          import("@tauri-apps/api/window")
            .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
            .catch(() => {}); // hors Tauri (web) : import/invoke échouent, la bande est de toute façon display:none
        }}
      />
      <div
        className={`appshell-backdrop${sidebarOpen ? " appshell-backdrop-visible" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />
      <div className={`appshell-sidebar-wrap${sidebarOpen ? " sidebar-open" : ""}`}>
        <Sidebar
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          onAddProfile={(name) => addProfile(name)}
          cumulProfiles={cumulProfiles}
          onToggleCumul={toggleProfileInCumul}
          accountsCount={accounts.length}
          onRefresh={() => reload()}
          loading={loading}
          totals={sectionTotals}
          currency={currency}
        />
      </div>
      <div className="appshell-main">
        <Topbar
          crumbs={crumbs}
          onBurgerClick={() => setSidebarOpen(true)}
          loading={loading}
          sidebarOpen={sidebarOpen}
          onRefresh={() => reload()}
          onSearchClick={() => setSearchOpen(true)}
        />
        {pullDistance > 0 && (
          <div className="pull-indicator" style={{ height: pullDistance }}>
            <span
              className={`pull-icon ${refreshing ? "pull-spinning" : ""}`}
              style={{
                transform: refreshing ? undefined : `rotate(${Math.min(pullDistance / 50, 1) * 180}deg)`,
              }}
            >
              <Icon name="refresh" />
            </span>
          </div>
        )}
        <main
          className="appshell-content"
          ref={contentRef}
          onTouchStart={isTouchDevice ? onTouchStart : undefined}
          onTouchMove={isTouchDevice ? onTouchMove : undefined}
          onTouchEnd={isTouchDevice ? onTouchEnd : undefined}
        >
          <OfflineBanner />
          <CumulBanner />
          <RouteTransition>
            <Outlet />
          </RouteTransition>
        </main>
      </div>
      <SearchPalette open={searchOpen} onClose={closeSearch} />
    </div>
  );
}
