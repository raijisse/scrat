import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { SearchPalette } from "../SearchPalette";
import { OfflineBanner } from "../OfflineBanner";
import { CumulBanner } from "../CumulBanner";
import { OfflineNoData } from "../OfflineNoData";
import { MobileTopBar } from "./MobileTopBar";
import { MobileTabBar } from "./MobileTabBar";
import { PageTransition } from "./PageTransition";
import { isBackSwipe } from "./gestures";
import "./MobileShell.css";
import "./mobile-modals.css";
import { Icon } from "../icons/Icon";

const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

/** Châssis mobile-native (iOS) : top bar + contenu défilant (pull-to-refresh)
 *  + barre d'onglets. Remplace l'AppShell desktop quand isIOS (cf. App.tsx). */
export function MobileShell() {
  const { reload, offlineNoData } = useAppData();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);

  // Pull-to-refresh — répliqué de l'AppShell pour ne pas toucher au desktop.
  const contentRef = useRef<HTMLElement>(null);
  const startX = useRef(0);
  const lastX = useRef(0);
  const startY = useRef(0);
  const pulling = useRef(false);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onStart = useCallback((e: React.TouchEvent) => {
    const el = contentRef.current;
    startX.current = e.touches[0].clientX;
    lastX.current = e.touches[0].clientX;
    if (el && el.scrollTop <= 0) { startY.current = e.touches[0].clientY; pulling.current = true; }
  }, []);
  const onMove = useCallback((e: React.TouchEvent) => {
    lastX.current = e.touches[0].clientX;
    if (!pulling.current) return;
    const dy = e.touches[0].clientY - startY.current;
    const dx = e.touches[0].clientX - startX.current;
    if (Math.abs(dx) > Math.abs(dy)) { setPull(0); return; }
    if (dy > 0) setPull(Math.min(dy * 0.4, 80));
  }, []);
  const onEnd = useCallback(async () => {
    if (isBackSwipe(startX.current, lastX.current - startX.current)) {
      pulling.current = false; setPull(0);
      navigate(-1);
      return;
    }
    if (!pulling.current) return;
    pulling.current = false;
    if (pull > 50) { setRefreshing(true); setPull(40); await reload(); setRefreshing(false); }
    setPull(0);
  }, [pull, reload, navigate]);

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
            <span className={`mobile-pull-icon${refreshing ? " mobile-pull-spin" : ""}`}><Icon name="refresh" /></span>
          </div>
        )}
        {offlineNoData ? (
          <OfflineNoData onRetry={() => reload()} />
        ) : (
          <>
            <OfflineBanner />
            <CumulBanner />
            <PageTransition />
          </>
        )}
      </main>
      <MobileTabBar />
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
