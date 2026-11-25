import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isBackSwipe } from "../mobile/gestures";

/** Lancée depuis l'écran d'accueil (PWA, ou app iOS) : pas de barre Safari,
 *  donc ni « tirer pour rafraîchir » ni retour par glissé natifs. */
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (window.matchMedia?.("(display-mode: standalone)").matches ?? false);
}

const PULL_MAX = 80;
const PULL_TRIGGER = 50;

/**
 * Tirer pour rafraîchir et glissé-retour depuis le bord gauche, maison et
 * SEULEMENT en mode standalone (spec §5) : dans Safari, le navigateur fait
 * déjà les deux et les doubler ferait recharger deux fois. Écoute la fenêtre :
 * c'est le document qui défile.
 */
export function useStandaloneGestures(enabled: boolean, onRefresh: () => Promise<unknown>): { pull: number; refreshing: boolean } {
  const navigate = useNavigate();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled || !isStandalone()) return;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let pulling = false;
    let distance = 0;
    const onStart = (e: TouchEvent) => {
      startX = lastX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      pulling = window.scrollY <= 0;
      distance = 0;
    };
    const onMove = (e: TouchEvent) => {
      lastX = e.touches[0].clientX;
      if (!pulling) return;
      const dy = e.touches[0].clientY - startY;
      const dx = lastX - startX;
      distance = Math.abs(dx) > Math.abs(dy) || dy <= 0 ? 0 : Math.min(dy * 0.4, PULL_MAX);
      setPull(distance);
    };
    const onEnd = async () => {
      if (isBackSwipe(startX, lastX - startX)) {
        pulling = false;
        setPull(0);
        // Comme Retour : une feuille ouverte, une étape du point a son entrée
        // d'historique (historyLayers), elle se ferme avant que la page change.
        navigate(-1);
        return;
      }
      if (!pulling) return;
      pulling = false;
      if (distance > PULL_TRIGGER) {
        setRefreshing(true);
        setPull(40);
        await onRefresh();
        setRefreshing(false);
      }
      setPull(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, [enabled, navigate, onRefresh]);

  return { pull, refreshing };
}
