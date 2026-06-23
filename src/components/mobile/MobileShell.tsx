import { useCallback, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { SearchPalette } from "../SearchPalette";
import { OfflineBanner } from "../OfflineBanner";
import { MobileTopBar } from "./MobileTopBar";
import { MobileTabBar } from "./MobileTabBar";
import "./MobileShell.css";

const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

/** Châssis mobile-native (iOS) : top bar + contenu défilant (pull-to-refresh)
 *  + barre d'onglets. Remplace l'AppShell desktop quand isIOS (cf. App.tsx). */
export function MobileShell() {
  const { reload } = useAppData();
  const [searchOpen, setSearchOpen] = useState(false);

  // Pull-to-refresh — répliqué de l'AppShell pour ne pas toucher au desktop.
  const contentRef = useRef<HTMLElement>(null);
  const startY = useRef(0);
  const pulling = useRef(false);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    if (el && el.scrollTop <= 0) { startY.current = e.touches[0].clientY; pulling.current = true; }
  }, []);
  const onMove = useCallback((e: React.TouchEvent) => {
    if (!pulling.current) return;
    const d = e.touches[0].clientY - startY.current;
    if (d > 0) setPull(Math.min(d * 0.4, 80));
  }, []);
  const onEnd = useCallback(async () => {
    if (!pulling.current) return;
    pulling.current = false;
    if (pull > 50) { setRefreshing(true); setPull(40); await reload(); setRefreshing(false); }
    setPull(0);
  }, [pull, reload]);

  return (
    <div className="mobile-shell">
      <MobileTopBar onSearch={() => setSearchOpen(true)} />
      <main
        className="mobile-content"
        ref={contentRef}
        onTouchStart={isTouch ? onStart : undefined}
        onTouchMove={isTouch ? onMove : undefined}
        onTouchEnd={isTouch ? onEnd : undefined}
      >
        {pull > 0 && (
          <div className="mobile-pull" style={{ height: pull }}>
            <span className={`mobile-pull-icon${refreshing ? " mobile-pull-spin" : ""}`}>↻</span>
          </div>
        )}
        <OfflineBanner />
        <Outlet />
      </main>
      <MobileTabBar />
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
