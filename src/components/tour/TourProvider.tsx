import {
  createContext, useCallback, useContext, useEffect, useState, type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { markTourDone } from "../../utils/onboarding";
import { TOUR_STEPS, type TourStep } from "./tour-steps";

const RING_CLASS = "tour-ring";

/** Affiché ? (checkVisibility n'existe pas dans jsdom : on suppose visible.) */
function isShown(el: Element): boolean {
  const check = (el as Element & { checkVisibility?: () => boolean }).checkVisibility;
  return typeof check === "function" ? check.call(el) : true;
}

/** La cible d'une étape : le premier sélecteur qui trouve un élément visible.
 *  Une ancre masquée (tiroir fermé, sidebar absente au téléphone) ne compte pas. */
export function findAnchor(step: Pick<TourStep, "anchors">, root: ParentNode = document): Element | null {
  for (const sel of step.anchors) {
    for (const el of root.querySelectorAll(sel)) if (isShown(el)) return el;
  }
  return null;
}
/** How long to wait for a step's anchor to mount before skipping the step. */
const ANCHOR_TIMEOUT_MS = 800;

interface TourState {
  active: boolean;
  index: number;
  start: (profile: string) => void;
  next: () => void;
  prev: () => void;
  close: () => void;
}

// No-op default so useTour() works for components rendered outside the provider
// (isolated unit tests of anchored components / the Settings button).
const TourCtx = createContext<TourState>({
  active: false, index: 0,
  start: () => {}, next: () => {}, prev: () => {}, close: () => {},
});

function clearRing() {
  document.querySelectorAll(`.${RING_CLASS}`).forEach((el) => el.classList.remove(RING_CLASS));
}

export function TourProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);

  const close = useCallback(() => {
    setActive(false);
    clearRing();
    markTourDone();
  }, []);

  // `profile` param kept for call-site compatibility (some callers still pass
  // the current profile) but unused now that the done-flag is global.
  const start = useCallback((_profile: string) => {
    setIndex(0);
    setActive(true);
  }, []);

  const next = useCallback(() => {
    setIndex((i) => {
      if (i >= TOUR_STEPS.length - 1) { close(); return i; }
      return i + 1;
    });
  }, [close]);

  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // Current-step side effects: navigate, find the anchor, ring + scroll, or skip.
  useEffect(() => {
    if (!active) return;
    const step = TOUR_STEPS[index];
    if (!step) return;
    if (step.route) navigate(step.route);

    let cancelled = false;
    let observer: MutationObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const find = () => findAnchor(step);
    const apply = (el: Element) => {
      if (cancelled) return;
      clearRing();
      el.classList.add(RING_CLASS);
      (el as HTMLElement).scrollIntoView?.({ block: "center", behavior: "smooth" });
    };

    const immediate = find();
    if (immediate) {
      apply(immediate);
    } else {
      observer = new MutationObserver(() => {
        const el = find();
        if (el) { observer?.disconnect(); if (timer) clearTimeout(timer); apply(el); }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timer = setTimeout(() => {
        observer?.disconnect();
        if (!cancelled && !find()) next(); // graceful skip
      }, ANCHOR_TIMEOUT_MS);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [active, index, navigate, next]);

  // Escape closes the tour (same as "Passer").
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, close]);

  return (
    <TourCtx.Provider value={{ active, index, start, next, prev, close }}>
      {children}
    </TourCtx.Provider>
  );
}

export function useTour(): TourState {
  return useContext(TourCtx);
}
