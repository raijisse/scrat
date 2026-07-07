import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { SearchPalette } from "./SearchPalette";
import { useAppData } from "../AppDataContext";
import { useReviewReminder } from "../utils/reviewReminder";
import { OfflineBanner } from "./OfflineBanner";
import "./AppShell.css";

const isTouchDevice = typeof window !== "undefined"
  && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

export function AppShell() {
  const { profiles, currentProfile, switchProfile, accounts, loading, reload } = useAppData();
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
          Handler MANUEL startDragging : n'a pas besoin du script injecté de
          l'attribut, + instrumentation visuelle temporaire (diagnostic) :
          orange = mousedown reçu, rouge = startDragging refusé (err en title),
          aucune couleur = l'événement n'atteint jamais la bande. */}
      <div
        className="appshell-dragstrip"
        data-tauri-drag-region
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const el = e.currentTarget;
          el.style.background = "rgba(255, 165, 0, 0.35)"; // orange : handler atteint
          import("@tauri-apps/api/window")
            .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
            .then(() => { el.style.background = "transparent"; })
            .catch((err) => {
              el.style.background = "rgba(255, 0, 0, 0.45)"; // rouge : IPC refusé
              el.title = String(err);
            });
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
          accountsCount={accounts.length}
          onRefresh={() => reload()}
          loading={loading}
          onSearchClick={() => { setSearchOpen(true); setSidebarOpen(false); }}
        />
      </div>
      <div className="appshell-main">
        <Topbar
          onBurgerClick={() => setSidebarOpen(true)}
          loading={loading}
          sidebarOpen={sidebarOpen}
          onRefresh={() => reload()}
        />
        {pullDistance > 0 && (
          <div className="pull-indicator" style={{ height: pullDistance }}>
            <span
              className={`pull-icon ${refreshing ? "pull-spinning" : ""}`}
              style={{
                transform: refreshing ? undefined : `rotate(${Math.min(pullDistance / 50, 1) * 180}deg)`,
              }}
            >
              ↻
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
          <Outlet />
        </main>
      </div>
      <SearchPalette open={searchOpen} onClose={closeSearch} />
    </div>
  );
}
