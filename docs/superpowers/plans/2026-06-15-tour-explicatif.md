# Tour explicatif (onboarding lot A) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a replayable, UI-anchored explanatory tour (7 steps) that auto-starts once after the first-run wizard, explaining Scrat's distinctive concepts while pointing at the real elements.

**Architecture:** Zero-dependency, home-made tour engine. A `TourProvider` (mirrors `PrivacyContext`) holds `{active, index}` and exposes `start/next/prev/close`. A `useEffect` reacts to the current step: it navigates (react-router), waits for `[data-tour="<anchor>"]` to mount (MutationObserver + ~800 ms timeout), applies a `.tour-ring` class + `scrollIntoView`, and **gracefully skips** a step whose anchor never appears. A fixed bottom `TourPanel` (format "C") carries the text + navigation. Per-profile flag `scrat-tour-done.<profil>` gates the one-time auto-start; the "Revoir le tour" button in Réglages restarts it unconditionally.

**Tech Stack:** React 19, react-router-dom 7, TypeScript, Vitest + @testing-library/react (no `user-event` → use `fireEvent`). Spec: `docs/superpowers/specs/2026-06-15-tour-explicatif-design.md`.

**Conventions:**
- Run all tests: `npm test` (= `vitest run`). Run one file: `npx vitest run <path>`.
- Tests live in `__tests__/` next to the unit. Mock modules with `vi.mock`. Wrap router-dependent renders in `<MemoryRouter>`.
- Commit after each task. End commit messages with the `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>` trailer.
- Branch: `feature/tour-explicatif` (already checked out; spec committed there as `1eb7025`).

---

## File Structure

**Create:**
- `src/components/tour/tour-steps.ts` — `TourStep` type + `TOUR_STEPS` (the 7 steps). Single source of truth for the parcours.
- `src/components/tour/TourProvider.tsx` — context, state machine, and the navigate→anchor→ring→skip effect.
- `src/components/tour/TourPanel.tsx` + `TourPanel.css` — the fixed bottom panel (format C) + the `.tour-ring` style.
- `src/components/tour/__tests__/tour-steps.test.ts`
- `src/components/tour/__tests__/TourProvider.test.tsx`
- `src/components/tour/__tests__/TourPanel.test.tsx`
- `src/components/__tests__/OnboardingGate.tour.test.tsx` — separate file (mocks `OnboardingWizard`) so the existing `OnboardingGate.test.tsx` stays untouched.
- `src/pages/__tests__/SettingsPage.test.tsx`

**Modify:**
- `src/utils/onboarding.ts` — add `tourKey` / `isTourDone` / `markTourDone`.
- `src/utils/__tests__/onboarding.test.ts` — add tour-flag tests.
- `src/App.tsx` — wrap `<TourProvider>` around the routed content; mount `<TourPanel/>`.
- `src/components/OnboardingGate.tsx` — start the tour on wizard `onDone` when the tour flag is absent.
- `src/pages/SettingsPage.tsx` — "Revoir le tour" button (`data-tour="settings-replay"`).
- Anchors (one attribute each): `src/components/Hero.tsx`, `src/components/Sidebar.tsx`, `src/components/PrivacyToggle.tsx`, `src/pages/ComptesDetailPage.tsx` (×2), `src/components/UltimateTargetCard.tsx` (×2).

---

## Task 1: Tour flag helpers

Mirror the existing `onboardingKey`/`isOnboardingDone`/`markOnboardingDone` trio for the tour's per-profile flag.

**Files:**
- Modify: `src/utils/onboarding.ts`
- Test: `src/utils/__tests__/onboarding.test.ts`

- [ ] **Step 1: Write the failing test** — append to `src/utils/__tests__/onboarding.test.ts`

```ts
// add tourKey, isTourDone, markTourDone to the existing import from "../onboarding"
import { onboardingKey, tourKey, isTourDone, markTourDone } from "../onboarding";

describe("tour flag", () => {
  beforeEach(() => localStorage.clear());

  it("tourKey is namespaced per profile", () => {
    expect(tourKey("regis")).toBe("scrat-tour-done.regis");
  });

  it("isTourDone is false until markTourDone sets it", () => {
    expect(isTourDone("regis")).toBe(false);
    markTourDone("regis");
    expect(isTourDone("regis")).toBe(true);
  });

  it("the tour flag is independent from the onboarding flag", () => {
    markTourDone("regis");
    expect(localStorage.getItem(onboardingKey("regis"))).toBeNull();
  });
});
```

(If `describe`/`it`/`expect`/`beforeEach` are not auto-global in this file, import them from `vitest` as the existing tests do.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/utils/__tests__/onboarding.test.ts`
Expected: FAIL — `tourKey is not exported` / `is not a function`.

- [ ] **Step 3: Implement** — append to `src/utils/onboarding.ts`

```ts
export function tourKey(profile: string): string {
  return `scrat-tour-done.${profile}`;
}
export function isTourDone(profile: string): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(tourKey(profile)) === "true";
}
export function markTourDone(profile: string): void {
  localStorage.setItem(tourKey(profile), "true");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/utils/__tests__/onboarding.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/onboarding.ts src/utils/__tests__/onboarding.test.ts
git commit -m "feat(tour): per-profile scrat-tour-done flag helpers

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Tour steps config

The declarative source of truth for the parcours. Pure data — easy to reorder/trim later.

**Files:**
- Create: `src/components/tour/tour-steps.ts`
- Test: `src/components/tour/__tests__/tour-steps.test.ts`

- [ ] **Step 1: Write the failing test** — `src/components/tour/__tests__/tour-steps.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { TOUR_STEPS } from "../tour-steps";

describe("TOUR_STEPS", () => {
  it("has 7 steps with unique keys and unique anchors", () => {
    expect(TOUR_STEPS).toHaveLength(7);
    expect(new Set(TOUR_STEPS.map((s) => s.key)).size).toBe(7);
    expect(new Set(TOUR_STEPS.map((s) => s.anchor)).size).toBe(7);
  });

  it("every step has a non-empty title and body", () => {
    for (const s of TOUR_STEPS) {
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.body.trim().length).toBeGreaterThan(0);
    }
  });

  it("the foyer step targets the seeded PER detail route", () => {
    const foyer = TOUR_STEPS.find((s) => s.anchor === "foyer-per");
    expect(foyer?.route).toBe("/comptes/per");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/tour/__tests__/tour-steps.test.ts`
Expected: FAIL — cannot find module `../tour-steps`.

- [ ] **Step 3: Implement** — `src/components/tour/tour-steps.ts`

```ts
export interface TourStep {
  /** Stable identifier for the step. */
  key: string;
  /** Route to navigate to before showing the step. "" = stay on the current route. */
  route: string;
  /** Value of the `data-tour` attribute on the target element. */
  anchor: string;
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  { key: "perf",     route: "/",            anchor: "dashboard-perf",  title: "Ta vue d'ensemble",       body: "Ton patrimoine total, ce que tu as épargné cette année et la perf depuis janvier." },
  { key: "nav",      route: "/",            anchor: "nav-sections",    title: "Rangé par enveloppe",     body: "Tes comptes sont groupés par type : Investissements, Livrets, Immobilier." },
  { key: "add",      route: "/comptes/per", anchor: "add-entry",       title: "Alimenter le suivi",      body: "Ajoute une opération sur un compte — c'est ce qui nourrit la perf." },
  { key: "foyer",    route: "/comptes/per", anchor: "foyer-per",       title: "Ton foyer fiscal compte", body: "Sur un PER, ton foyer (parts, TMI) détermine l'économie d'impôt de tes versements." },
  { key: "objectif", route: "/objectifs",   anchor: "objectif-lt",     title: "Le cap qui motive",       body: "Ta cible long terme : ce qui donne du sens au suivi au quotidien." },
  { key: "privacy",  route: "",             anchor: "privacy-toggle",  title: "Masquer les montants",    body: "L'œil masque tous les montants — pour montrer Scrat sans dévoiler tes chiffres." },
  { key: "settings", route: "/settings",    anchor: "settings-replay", title: "Et après ?",              body: "Devise, thème… et tu peux relancer ce tour ici quand tu veux." },
];
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/tour/__tests__/tour-steps.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/tour/tour-steps.ts src/components/tour/__tests__/tour-steps.test.ts
git commit -m "feat(tour): declarative TOUR_STEPS config (7 steps)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: TourProvider (engine + state machine)

The core. Context with a no-op default (so `useTour()` works for components rendered outside the provider in isolated tests, exactly like `PrivacyContext`). State machine + the navigate→anchor→ring→skip effect + Escape-to-close.

**Files:**
- Create: `src/components/tour/TourProvider.tsx`
- Test: `src/components/tour/__tests__/TourProvider.test.tsx`

- [ ] **Step 1: Write the failing test** — `src/components/tour/__tests__/TourProvider.test.tsx`

```tsx
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider, useTour } from "../TourProvider";

// All 7 anchors present → steps don't auto-skip. Steps 1 & 2 share "/" anchors here.
const ANCHORS = ["dashboard-perf", "nav-sections", "add-entry", "foyer-per", "objectif-lt", "privacy-toggle", "settings-replay"];
function AllAnchors() {
  return <>{ANCHORS.map((a) => <div key={a} data-tour={a} data-testid={`anchor-${a}`} />)}</>;
}
function Harness() {
  const t = useTour();
  return (
    <div>
      <span data-testid="state">{t.active ? `active:${t.index}` : "inactive"}</span>
      <button onClick={() => t.start("regis")}>start</button>
      <button onClick={() => t.next()}>next</button>
      <button onClick={() => t.prev()}>prev</button>
      <button onClick={() => t.close()}>close</button>
    </div>
  );
}
const renderTour = (extra?: React.ReactNode) =>
  render(<MemoryRouter><TourProvider><AllAnchors />{extra}<Harness /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("TourProvider", () => {
  it("starts inactive, then start() activates at index 0", () => {
    renderTour();
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
  });

  it("next() advances, prev() goes back, bounded at 0", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:1");
    fireEvent.click(screen.getByText("prev"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
    fireEvent.click(screen.getByText("prev"));
    expect(screen.getByTestId("state")).toHaveTextContent("active:0");
  });

  it("next() on the last step closes the tour and sets the per-profile flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByText("next")); // 0→6 (last)
    expect(screen.getByTestId("state")).toHaveTextContent("active:6");
    fireEvent.click(screen.getByText("next")); // past last → close
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });

  it("close() deactivates and sets the flag", () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("close"));
    expect(screen.getByTestId("state")).toHaveTextContent("inactive");
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });

  it("rings the current step's anchor and moves the ring on next()", async () => {
    renderTour();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(screen.getByTestId("anchor-dashboard-perf")).toHaveClass("tour-ring"));
    fireEvent.click(screen.getByText("next"));
    await waitFor(() => expect(screen.getByTestId("anchor-nav-sections")).toHaveClass("tour-ring"));
    expect(screen.getByTestId("anchor-dashboard-perf")).not.toHaveClass("tour-ring");
  });

  it("skips a step whose anchor never mounts", () => {
    vi.useFakeTimers();
    // Only the step-0 anchor exists; step 1's anchor is absent → should auto-skip to step 2.
    render(<MemoryRouter><TourProvider><div data-tour="dashboard-perf" /><Harness /></TourProvider></MemoryRouter>);
    fireEvent.click(screen.getByText("start"));        // index 0 (anchor present)
    act(() => { fireEvent.click(screen.getByText("next")); }); // index 1 (anchor absent)
    expect(screen.getByTestId("state")).toHaveTextContent("active:1");
    act(() => { vi.advanceTimersByTime(900); });        // timeout fires → graceful skip
    expect(screen.getByTestId("state")).toHaveTextContent("active:2");
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/tour/__tests__/TourProvider.test.tsx`
Expected: FAIL — cannot find module `../TourProvider`.

- [ ] **Step 3: Implement** — `src/components/tour/TourProvider.tsx`

```tsx
import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { markTourDone } from "../../utils/onboarding";
import { TOUR_STEPS } from "./tour-steps";

const RING_CLASS = "tour-ring";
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
  const profileRef = useRef<string>("");

  const close = useCallback(() => {
    setActive(false);
    clearRing();
    if (profileRef.current) markTourDone(profileRef.current);
  }, []);

  const start = useCallback((profile: string) => {
    profileRef.current = profile;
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
    const find = () => document.querySelector(`[data-tour="${step.anchor}"]`);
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/tour/__tests__/TourProvider.test.tsx`
Expected: PASS (6 tests). If the fake-timers skip test is flaky in your environment, keep the assertion but wrap each interaction in `act(...)` as shown — do not delete the test.

- [ ] **Step 5: Commit**

```bash
git add src/components/tour/TourProvider.tsx src/components/tour/__tests__/TourProvider.test.tsx
git commit -m "feat(tour): TourProvider engine — state machine + anchor ring + graceful skip

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: TourPanel (format C UI) + ring CSS

The fixed bottom panel: step counter, title, one-line body, and Passer / Précédent / Suivant·Terminer. Plus the `.tour-ring` style. Uses Scrat's existing `--violet` accent token.

**Files:**
- Create: `src/components/tour/TourPanel.tsx`, `src/components/tour/TourPanel.css`
- Test: `src/components/tour/__tests__/TourPanel.test.tsx`

- [ ] **Step 1: Write the failing test** — `src/components/tour/__tests__/TourPanel.test.tsx`

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider, useTour } from "../TourProvider";
import { TourPanel } from "../TourPanel";

const ANCHORS = ["dashboard-perf", "nav-sections", "add-entry", "foyer-per", "objectif-lt", "privacy-toggle", "settings-replay"];
function Anchors() { return <>{ANCHORS.map((a) => <div key={a} data-tour={a} />)}</>; }
function Starter() {
  const t = useTour();
  return <button onClick={() => t.start("regis")}>start</button>;
}
const renderPanel = () =>
  render(<MemoryRouter><TourProvider><Anchors /><Starter /><TourPanel /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("TourPanel", () => {
  it("renders nothing while the tour is inactive", () => {
    renderPanel();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the first step (title, 1/7, no Précédent)", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();
    expect(screen.getByText("1 / 7")).toBeInTheDocument();
    expect(screen.queryByText("Précédent")).toBeNull();
    expect(screen.getByText("Suivant")).toBeInTheDocument();
  });

  it("Suivant advances and reveals Précédent", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("Suivant"));
    expect(screen.getByText("Rangé par enveloppe")).toBeInTheDocument();
    expect(screen.getByText("Précédent")).toBeInTheDocument();
  });

  it("shows Terminer on the last step and closes on click", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByText("Suivant"));
    expect(screen.getByText("Terminer")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Terminer"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Passer closes the tour and sets the flag", () => {
    renderPanel();
    fireEvent.click(screen.getByText("start"));
    fireEvent.click(screen.getByText("Passer"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("scrat-tour-done.regis")).toBe("true");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/tour/__tests__/TourPanel.test.tsx`
Expected: FAIL — cannot find module `../TourPanel`.

- [ ] **Step 3a: Implement** — `src/components/tour/TourPanel.tsx`

```tsx
import { useTour } from "./TourProvider";
import { TOUR_STEPS } from "./tour-steps";
import "./TourPanel.css";

export function TourPanel() {
  const { active, index, next, prev, close } = useTour();
  if (!active) return null;
  const step = TOUR_STEPS[index];
  if (!step) return null;
  const isFirst = index === 0;
  const isLast = index === TOUR_STEPS.length - 1;

  return (
    <div className="tour-panel" role="dialog" aria-live="polite" aria-label="Visite guidée de Scrat">
      <div className="tour-panel-step">{index + 1} / {TOUR_STEPS.length}</div>
      <h3 className="tour-panel-title">{step.title}</h3>
      <p className="tour-panel-text">{step.body}</p>
      <div className="tour-panel-actions">
        <button type="button" className="tour-btn tour-btn-ghost" onClick={close}>Passer</button>
        <div className="tour-panel-nav">
          {!isFirst && <button type="button" className="tour-btn" onClick={prev}>Précédent</button>}
          <button type="button" className="tour-btn tour-btn-primary" onClick={next}>
            {isLast ? "Terminer" : "Suivant"}
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3b: Implement** — `src/components/tour/TourPanel.css`

```css
.tour-panel {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  width: min(520px, calc(100vw - 32px));
  z-index: 150; /* under modals (~200), above page content */
  background: var(--surface, #1b2130);
  color: var(--text, #f4f6fb);
  border: 1px solid var(--border, rgba(255, 255, 255, 0.10));
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
}
.tour-panel-step { font-size: 12px; opacity: 0.6; margin-bottom: 4px; }
.tour-panel-title { margin: 0 0 4px; font-size: 16px; }
.tour-panel-text { margin: 0; font-size: 14px; line-height: 1.4; opacity: 0.9; }
.tour-panel-actions { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; gap: 12px; }
.tour-panel-nav { display: flex; gap: 8px; }
.tour-btn {
  border: 1px solid var(--border, rgba(255, 255, 255, 0.18));
  background: transparent; color: inherit;
  border-radius: 8px; padding: 7px 14px; font-size: 13px; cursor: pointer;
}
.tour-btn:hover { opacity: 1; }
.tour-btn-ghost { opacity: 0.7; }
.tour-btn-primary {
  background: var(--violet, #8b5cf6);
  border-color: var(--violet, #8b5cf6);
  color: #fff; font-weight: 600;
}

/* Ring applied by the engine to the current step's target element. */
.tour-ring {
  box-shadow: 0 0 0 2px var(--violet, #8b5cf6), 0 0 0 7px rgba(139, 92, 246, 0.25) !important;
  border-radius: 12px;
  transition: box-shadow 0.2s ease;
  scroll-margin: 80px;
}
```

> Note: `--violet` is the accent used elsewhere (`section-page.css`, the sidebar mark). If the repo exposes a more specific token name for surface/border, prefer it; the fallbacks keep the panel usable regardless.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/tour/__tests__/TourPanel.test.tsx`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/components/tour/TourPanel.tsx src/components/tour/TourPanel.css src/components/tour/__tests__/TourPanel.test.tsx
git commit -m "feat(tour): TourPanel (format C bottom panel) + .tour-ring style

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Place the `data-tour` anchors

Add one attribute per target. Mechanical, but exact. Then a cheap guard test on the two trivially-renderable anchors.

**Files (modify):**
- `src/components/Hero.tsx`
- `src/components/Sidebar.tsx`
- `src/components/PrivacyToggle.tsx`
- `src/pages/ComptesDetailPage.tsx`
- `src/components/UltimateTargetCard.tsx`
- Test: `src/components/tour/__tests__/anchors.test.tsx`

- [ ] **Step 1: Write the failing test** — `src/components/tour/__tests__/anchors.test.tsx`

```tsx
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Hero } from "../../Hero";
import { PrivacyToggle } from "../../PrivacyToggle";

describe("data-tour anchors (cheap targets)", () => {
  it("Hero exposes data-tour=dashboard-perf", () => {
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="10 %" />,
    );
    expect(container.querySelector('[data-tour="dashboard-perf"]')).not.toBeNull();
  });

  it("PrivacyToggle exposes data-tour=privacy-toggle", () => {
    const { container } = render(<MemoryRouter><PrivacyToggle /></MemoryRouter>);
    expect(container.querySelector('[data-tour="privacy-toggle"]')).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/tour/__tests__/anchors.test.tsx`
Expected: FAIL — `querySelector(...)` returns null (attributes not added yet).

- [ ] **Step 3a: `Hero.tsx`** — add the attribute to the primary block (line ~43)

```tsx
        <div className="hero-block hero-primary" data-tour="dashboard-perf">
```

- [ ] **Step 3b: `Sidebar.tsx`** — add the attribute to the nav (line ~62)

```tsx
      <nav className="sidebar-nav" data-tour="nav-sections">
```

- [ ] **Step 3c: `PrivacyToggle.tsx`** — add the attribute to the button (line ~7)

```tsx
    <button
      type="button"
      className="privacy-toggle"
      data-tour="privacy-toggle"
      onClick={toggle}
```

- [ ] **Step 3d: `ComptesDetailPage.tsx`** — two anchors

The foyer block (line ~201):
```tsx
        <div className="compte-detail-foyer" data-tour="foyer-per">
```
The "+ Opération" button (line ~390):
```tsx
            <button className="section-page-add" data-tour="add-entry" onClick={() => setAddingEntry(true)}>+ Opération</button>
```

- [ ] **Step 3e: `UltimateTargetCard.tsx`** — add to BOTH return roots (the card renders an empty form OR a filled view; the anchor must exist in either)

Empty state (line ~39):
```tsx
      <div className="ultimate-target-empty" data-tour="objectif-lt">
```
Filled state (line ~95):
```tsx
      <div className="ultimate-target-content" data-tour="objectif-lt">
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/tour/__tests__/anchors.test.tsx`
Expected: PASS (2 tests).
Then run the full suite to confirm no regression from the JSX edits: `npm test` → all green.

> The `foyer-per`, `add-entry`, and `objectif-lt` anchors live on heavy, context-dependent pages; they are verified visually in Task 7 rather than via brittle full-page render tests.

- [ ] **Step 5: Commit**

```bash
git add src/components/Hero.tsx src/components/Sidebar.tsx src/components/PrivacyToggle.tsx src/pages/ComptesDetailPage.tsx src/components/UltimateTargetCard.tsx src/components/tour/__tests__/anchors.test.tsx
git commit -m "feat(tour): place data-tour anchors on the 7 target elements

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Wire it up (App + OnboardingGate + Settings)

Mount the provider/panel, auto-start after the wizard, and add the replay button.

**Files (modify):**
- `src/App.tsx`
- `src/components/OnboardingGate.tsx`
- `src/pages/SettingsPage.tsx`
- Tests: `src/components/__tests__/OnboardingGate.tour.test.tsx` (new), `src/pages/__tests__/SettingsPage.test.tsx` (new)

- [ ] **Step 1: Write the failing tests**

`src/components/__tests__/OnboardingGate.tour.test.tsx` — mocks `OnboardingWizard` so we can fire `onDone` directly:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";
import { TourProvider } from "../tour/TourProvider";
import { TourPanel } from "../tour/TourPanel";

const reload = vi.fn();
const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
const data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
// Replace the real wizard with a stub that just exposes its onDone.
vi.mock("../OnboardingWizard", () => ({
  OnboardingWizard: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>finish-wizard</button>,
}));

import { OnboardingGate } from "../OnboardingGate";

const renderGate = () =>
  render(<MemoryRouter><TourProvider><OnboardingGate /><TourPanel /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("OnboardingGate → tour hand-off", () => {
  it("starts the tour when the wizard finishes and the tour flag is absent", () => {
    renderGate();
    fireEvent.click(screen.getByText("finish-wizard"));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument(); // tour panel, step 1
  });

  it("does NOT start the tour if it was already seen", () => {
    localStorage.setItem("scrat-tour-done.regis", "true");
    renderGate();
    fireEvent.click(screen.getByText("finish-wizard"));
    expect(screen.queryByText("Ta vue d'ensemble")).toBeNull();
  });
});
```

`src/pages/__tests__/SettingsPage.test.tsx` — the replay button starts the tour:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider } from "../../components/tour/TourProvider";
import { TourPanel } from "../../components/tour/TourPanel";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ currency: "EUR", reload: vi.fn(), currentProfile: "regis" }),
}));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => localStorage.clear());

describe("SettingsPage — Revoir le tour", () => {
  it("renders a replay button that starts the tour", () => {
    render(<MemoryRouter><TourProvider><SettingsPage /><TourPanel /></TourProvider></MemoryRouter>);
    const btn = screen.getByText("Revoir le tour");
    expect(btn).toHaveAttribute("data-tour", "settings-replay");
    fireEvent.click(btn);
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/components/__tests__/OnboardingGate.tour.test.tsx src/pages/__tests__/SettingsPage.test.tsx`
Expected: FAIL — `useTour` not wired in OnboardingGate / no "Revoir le tour" button.

- [ ] **Step 3a: `src/components/OnboardingGate.tsx`** — full new content

```tsx
import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, isTourDone } from "../utils/onboarding";
import { useTour } from "./tour/TourProvider";

/** Renders the first-run wizard only for an untouched-demo profile that hasn't
 *  completed/skipped onboarding. On wizard close, hands off to the explanatory
 *  tour (once per profile). Returns null otherwise. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  const tour = useTour();
  if (isOnboardingDone(currentProfile)) return null;
  if (!isUntouchedDemo(accounts, entries, allPositions, ultimateTarget)) return null;
  return (
    <OnboardingWizard
      onDone={() => {
        markOnboardingDone(currentProfile);
        reload();
        if (!isTourDone(currentProfile)) tour.start(currentProfile);
      }}
    />
  );
}
```

- [ ] **Step 3b: `src/pages/SettingsPage.tsx`** — add `currentProfile` + `useTour`, and an "Aide" card

Update the imports and the top of the component:
```tsx
import { useTour } from "../components/tour/TourProvider";
// ...
export function SettingsPage() {
  const { currency, reload, currentProfile } = useAppData();
  const { hidden, toggle } = usePrivacy();
  const tour = useTour();
```
Add this section just before the closing `</div>` of `.settings-page` (after the "Régional" section):
```tsx
      <section className="settings-card">
        <h2 className="settings-section-title">Aide</h2>
        <div className="settings-row">
          <span className="settings-label">Visite guidée</span>
          <button
            type="button"
            className="settings-seg"
            data-tour="settings-replay"
            onClick={() => tour.start(currentProfile)}
          >
            Revoir le tour
          </button>
        </div>
      </section>
```

- [ ] **Step 3c: `src/App.tsx`** — wrap the routed content in `<TourProvider>` and mount `<TourPanel/>`

Add imports:
```tsx
import { TourProvider } from "./components/tour/TourProvider";
import { TourPanel } from "./components/tour/TourPanel";
```
Replace the inner block inside `<PerfUnitProvider>`:
```tsx
          <PerfUnitProvider>
            <CoinCelebration trigger={coinTrigger} />
            {milestoneMsg && (
              <MilestoneToast message={milestoneMsg} onDone={() => setMilestoneMsg(null)} />
            )}
            <AppOverlays />
            <TourProvider>
              <OnboardingGate />
              <AppShellRoutes />
              <TourPanel />
            </TourProvider>
          </PerfUnitProvider>
```
(`TourProvider` sits inside `<BrowserRouter>` so `useNavigate` works, and inside `<AppDataProvider>` so `OnboardingGate`/`SettingsPage` can read the profile.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/components/__tests__/OnboardingGate.tour.test.tsx src/pages/__tests__/SettingsPage.test.tsx`
Expected: PASS.
Then the existing gate test must still pass (untouched): `npx vitest run src/components/__tests__/OnboardingGate.test.tsx` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/App.tsx src/components/OnboardingGate.tsx src/pages/SettingsPage.tsx src/components/__tests__/OnboardingGate.tour.test.tsx src/pages/__tests__/SettingsPage.test.tsx
git commit -m "feat(tour): wire provider/panel, auto-start after wizard, Réglages replay

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Full verification + manual QA

- [ ] **Step 1: Type-check + full test suite + build**

Run: `npm test`
Expected: all suites PASS (including the existing ones).

Run: `npm run build`
Expected: `tsc` clean (no type errors), `vite build` succeeds.

- [ ] **Step 2: Manual QA (the app)**

Run: `npm run tauri dev` (or `npm run dev` for the web build).

Reset to first-run to see the auto hand-off (in DevTools console):
```js
localStorage.removeItem("scrat-onboarding-done.regis");
localStorage.removeItem("scrat-tour-done.regis");
location.reload();
```
Verify, in order:
1. Wizard appears → complete or skip it → the **tour panel** appears bottom-center with step **1/7** ("Ta vue d'ensemble") and the `.hero-primary` block gets the violet ring.
2. **Suivant** → step 2 rings the sidebar nav; **Précédent** appears.
3. Step 3 → navigates to `/comptes/per`, rings **"+ Opération"**.
4. Step 4 → same page, rings the **foyer** block (★).
5. Step 5 → `/objectifs`, rings the objectif card.
6. Step 6 → rings the **privacy** eye (no navigation).
7. Step 7 → `/settings`, rings **"Revoir le tour"**; **Terminer** closes the panel + ring.
8. Reload → tour does **not** re-appear (flag set). Click **Réglages → Revoir le tour** → tour restarts at step 1.
9. **Échap** mid-tour closes it. On a profile with no PER (delete it / "repartir de zéro"), steps 3 & 4 **auto-skip** without freezing.
10. Resize to mobile width → panel is full-width-with-margin at the bottom and readable.

Fix any issue found, re-run `npm test`, and amend/extend the relevant task's commit.

- [ ] **Step 3: Finish the branch**

Use the `superpowers:finishing-a-development-branch` skill to decide merge/PR. Do not push or merge without the user's go-ahead (Scrat rule: never push directly to `main`; PR + review).

---

## Self-Review (done while writing this plan)

- **Spec coverage:** moteur (Task 3), format C panel + ring (Task 4), 7 steps config (Task 2), per-profile flag (Task 1), auto-start after wizard + replay (Task 6), anchors incl. the two-root objectif card and the shared `/comptes/per` steps (Task 5), graceful skip (Task 3 + QA step 9), mobile (Task 4 CSS + QA step 10), tests incl. an anchor guard (Task 5). All spec sections map to a task.
- **No placeholders:** every code/test step has complete content; commands have expected output.
- **Type consistency:** `start(profile: string)`, `next`/`prev`/`close` signatures match between `TourProvider`, `TourPanel`, `OnboardingGate`, `SettingsPage`, and all tests. `TourStep` fields (`key/route/anchor/title/body`) are used identically everywhere. Flag key `scrat-tour-done.<profil>` is consistent across helper, engine, and tests.
- **Known sensitivity:** the graceful-skip test (Task 3) uses fake timers + `act`; if flaky in CI, keep the assertion and adjust the `act` wrapping rather than deleting it.
