# Settings Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `/settings` page (Apparence / Confidentialité / Régional) that lets the user change theme, font, UI scale, privacy and currency; restructure the sidebar (logo-only brand, theme + privacy toggles moved to the top with the search loupe far right, new ⚙ Réglages tab, slimmed footer).

**Architecture:** Appearance prefs (theme, font, UI scale) are per-device → `localStorage`, applied to the DOM at boot (same pattern as `utils/theme.ts`). Theme gets a tiny external store (`useTheme`) so the header toggle and the Settings switch stay in sync. Currency stays backend per-profile via the existing `set_currency` command. No backend changes.

**Tech Stack:** React 19 + TypeScript, Vite, vitest + @testing-library/react. Fonts via Google Fonts `@import`. UI scale via CSS `zoom` on `#root`.

---

## File structure

- `src/utils/appearance.ts` (new) — font + UI-scale storage/apply helpers (mirror `theme.ts`).
- `src/utils/theme.ts` (modify) — add a `useTheme` external store so two controls stay in sync.
- `src/components/ThemeToggle.tsx` (modify) — use `useTheme`, icon-only (☀/☾) for the compact header slot.
- `src/components/ThemeSwitch.tsx` (new) + `.css` — the classic sun/moon switch for the Settings page.
- `src/pages/SettingsPage.tsx` (new) + `.css` — the 3 rubrique cards.
- `src/components/Sidebar.tsx` (modify) + `.css` — brand logo-only, toggles up (loupe far right), ⚙ nav item, slim footer.
- `src/styles.css` (modify) — `@import` the 4 extra fonts.
- `src/App.tsx` (modify) — apply font + scale at boot; add `/settings` route.

---

## Task 1: `utils/appearance.ts` — font + UI-scale helpers

**Files:**
- Create: `src/utils/appearance.ts`
- Test: `src/utils/__tests__/appearance.test.ts`

- [ ] **Step 1: Write the failing test** — `src/utils/__tests__/appearance.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import {
  getStoredFont, setStoredFont, applyFont, FONT_KEY, FONT_STACKS, type Font,
  getStoredScale, setStoredScale, applyScale, SCALE_KEY, SCALE_VALUES, type UiScale,
} from "../appearance";

describe("font preference", () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("style"); });

  it("defaults to space-grotesk when nothing stored or value unknown", () => {
    expect(getStoredFont()).toBe<Font>("space-grotesk");
    localStorage.setItem(FONT_KEY, "comic-sans");
    expect(getStoredFont()).toBe<Font>("space-grotesk");
  });

  it("round-trips a stored font", () => {
    setStoredFont("inter");
    expect(getStoredFont()).toBe<Font>("inter");
  });

  it("applyFont sets --font-family inline on <html>", () => {
    applyFont("manrope");
    expect(document.documentElement.style.getPropertyValue("--font-family")).toBe(FONT_STACKS["manrope"]);
  });
});

describe("ui scale preference", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';
  });

  it("defaults to normal when nothing stored or value unknown", () => {
    expect(getStoredScale()).toBe<UiScale>("normal");
    localStorage.setItem(SCALE_KEY, "huge");
    expect(getStoredScale()).toBe<UiScale>("normal");
  });

  it("round-trips a stored scale", () => {
    setStoredScale("grand");
    expect(getStoredScale()).toBe<UiScale>("grand");
  });

  it("applyScale sets zoom on #root", () => {
    applyScale("compact");
    const root = document.getElementById("root")!;
    expect(root.style.getPropertyValue("zoom")).toBe(String(SCALE_VALUES["compact"]));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/utils/__tests__/appearance.test.ts`
Expected: FAIL — cannot resolve `../appearance`.

- [ ] **Step 3: Implement** — `src/utils/appearance.ts`:

```ts
export type Font = "space-grotesk" | "inter" | "manrope" | "dm-sans" | "ibm-plex-sans";
export type UiScale = "compact" | "normal" | "grand";

export const FONT_KEY = "scrat-font";
export const SCALE_KEY = "scrat-ui-scale";

export const FONT_STACKS: Record<Font, string> = {
  "space-grotesk": "'Space Grotesk', sans-serif",
  inter: "'Inter', sans-serif",
  manrope: "'Manrope', sans-serif",
  "dm-sans": "'DM Sans', sans-serif",
  "ibm-plex-sans": "'IBM Plex Sans', sans-serif",
};

export const FONT_LABELS: Record<Font, string> = {
  "space-grotesk": "Space Grotesk",
  inter: "Inter",
  manrope: "Manrope",
  "dm-sans": "DM Sans",
  "ibm-plex-sans": "IBM Plex Sans",
};

export const SCALE_VALUES: Record<UiScale, number> = { compact: 0.92, normal: 1, grand: 1.1 };
export const SCALE_LABELS: Record<UiScale, string> = { compact: "Compact", normal: "Normal", grand: "Grand" };

const FONTS = Object.keys(FONT_STACKS) as Font[];
const SCALES = Object.keys(SCALE_VALUES) as UiScale[];

export function getStoredFont(): Font {
  if (typeof localStorage === "undefined") return "space-grotesk";
  const raw = localStorage.getItem(FONT_KEY);
  return FONTS.includes(raw as Font) ? (raw as Font) : "space-grotesk";
}
export function setStoredFont(font: Font): void {
  localStorage.setItem(FONT_KEY, font);
}
export function applyFont(font: Font): void {
  document.documentElement.style.setProperty("--font-family", FONT_STACKS[font]);
}

export function getStoredScale(): UiScale {
  if (typeof localStorage === "undefined") return "normal";
  const raw = localStorage.getItem(SCALE_KEY);
  return SCALES.includes(raw as UiScale) ? (raw as UiScale) : "normal";
}
export function setStoredScale(scale: UiScale): void {
  localStorage.setItem(SCALE_KEY, scale);
}
export function applyScale(scale: UiScale): void {
  const root = document.getElementById("root");
  if (root) root.style.setProperty("zoom", String(SCALE_VALUES[scale]));
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/utils/__tests__/appearance.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/appearance.ts src/utils/__tests__/appearance.test.ts
git commit -m "feat: appearance prefs helpers (font + ui scale, localStorage)"
```

---

## Task 2: Load the 4 extra fonts in `styles.css`

**Files:**
- Modify: `src/styles.css:1` (the existing `@import`)

- [ ] **Step 1: Implement** — replace the existing first line of `src/styles.css`:

Existing:
```css
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap');
```
Replace with (one combined import — `@import` must stay at the very top of the file):
```css
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Inter:wght@400;500;600;700&family=Manrope:wght@400;500;600;700&family=DM+Sans:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');
```

- [ ] **Step 2: Verify the build still compiles**

Run: `npm run build`
Expected: clean build, no errors.

- [ ] **Step 3: Commit**

```bash
git add src/styles.css
git commit -m "feat: load Inter/Manrope/DM Sans/IBM Plex Sans for the font picker"
```

---

## Task 3: Theme external store (`useTheme`) + refactor `ThemeToggle`

**Why:** the header toggle and the Settings switch must reflect the same theme. A tiny external store backed by `localStorage` keeps both in sync without a provider.

**Files:**
- Modify: `src/utils/theme.ts` (append the store + hook)
- Modify: `src/components/ThemeToggle.tsx` (use `useTheme`, icon-only)
- Test: `src/utils/__tests__/theme.test.ts` (append store tests)

- [ ] **Step 1: Write the failing tests** — append to `src/utils/__tests__/theme.test.ts`:

```ts
import { setTheme, getTheme } from "../theme";

describe("theme store", () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-theme"); });

  it("setTheme persists, applies data-theme, and getTheme reflects it", () => {
    setTheme("geek");
    expect(getTheme()).toBe("geek");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    setTheme("halo");
    expect(getTheme()).toBe("halo");
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });
});
```
(`STORAGE_KEY` is already imported at the top of this test file.)

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/utils/__tests__/theme.test.ts`
Expected: FAIL — `setTheme`/`getTheme` are not exported.

- [ ] **Step 3: Implement** — append to `src/utils/theme.ts` (keep everything already there):

```ts
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

/** Current theme (reads localStorage; stable primitive so useSyncExternalStore is happy). */
export function getTheme(): Theme {
  return getStoredTheme();
}

export function setTheme(next: Theme): void {
  setStoredTheme(next);
  applyTheme(next);
  listeners.forEach((l) => l());
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Shared theme state — every consumer re-renders when the theme changes anywhere. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  return [theme, setTheme];
}
```

- [ ] **Step 4: Refactor `ThemeToggle`** — replace the whole body of `src/components/ThemeToggle.tsx`:

```tsx
import { useTheme, getStoredTheme, type Theme } from "../utils/theme";
import "./ThemeToggle.css";

// Icon-only in the compact sidebar header slot; the labelled control lives in Settings.
const ICONS: Record<Theme, string> = {
  halo: "☀",
  geek: "☾",
};

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const toggle = () => setTheme(theme === "halo" ? "geek" : "halo");

  return (
    <button
      className="theme-toggle"
      onClick={toggle}
      aria-label={`Thème : ${theme}. Cliquer pour basculer.`}
      title={`Thème actuel : ${theme}. Clique pour basculer.`}
    >
      {ICONS[theme]}
    </button>
  );
}

// Backward-compat export used by App.tsx during boot
export { getStoredTheme };
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/__tests__/theme.test.ts`
Expected: PASS (existing + new store test).

- [ ] **Step 6: Commit**

```bash
git add src/utils/theme.ts src/components/ThemeToggle.tsx src/utils/__tests__/theme.test.ts
git commit -m "feat: shared useTheme store; ThemeToggle becomes icon-only + synced"
```

---

## Task 4: `ThemeSwitch` — classic sun/moon switch for Settings

**Files:**
- Create: `src/components/ThemeSwitch.tsx`, `src/components/ThemeSwitch.css`
- Test: `src/components/__tests__/ThemeSwitch.test.tsx`

- [ ] **Step 1: Write the failing test** — `src/components/__tests__/ThemeSwitch.test.tsx`:

```tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeSwitch } from "../ThemeSwitch";

describe("ThemeSwitch", () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-theme"); });

  it("renders a switch reflecting the current theme (halo = off)", () => {
    render(<ThemeSwitch />);
    const sw = screen.getByRole("switch");
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("toggles theme to geek on click and applies data-theme", () => {
    render(<ThemeSwitch />);
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/ThemeSwitch.test.tsx`
Expected: FAIL — cannot resolve `../ThemeSwitch`.

- [ ] **Step 3: Implement** — `src/components/ThemeSwitch.tsx`:

```tsx
import { useTheme } from "../utils/theme";
import "./ThemeSwitch.css";

export function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  const dark = theme === "geek";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Thème sombre"
      className={`theme-switch${dark ? " theme-switch-on" : ""}`}
      onClick={() => setTheme(dark ? "halo" : "geek")}
    >
      <span className="theme-switch-icon theme-switch-sun" aria-hidden>☀</span>
      <span className="theme-switch-icon theme-switch-moon" aria-hidden>☾</span>
      <span className="theme-switch-knob" />
    </button>
  );
}
```

- [ ] **Step 4: Implement CSS** — `src/components/ThemeSwitch.css`:

```css
.theme-switch {
  position: relative;
  width: 52px;
  height: 28px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-soft);
  cursor: pointer;
  padding: 0;
  transition: background 0.2s, border-color 0.2s;
  flex-shrink: 0;
}
.theme-switch-on { background: var(--violet-soft-bg); border-color: var(--violet-soft-border); }
.theme-switch-icon {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 12px;
  line-height: 1;
  pointer-events: none;
}
.theme-switch-sun { left: 7px; color: var(--gold, #d4a843); }
.theme-switch-moon { right: 7px; color: var(--violet); }
.theme-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--text-primary);
  transition: transform 0.2s;
}
.theme-switch-on .theme-switch-knob { transform: translateX(24px); }
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run src/components/__tests__/ThemeSwitch.test.tsx`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add src/components/ThemeSwitch.tsx src/components/ThemeSwitch.css src/components/__tests__/ThemeSwitch.test.tsx
git commit -m "feat: ThemeSwitch (classic sun/moon toggle) for Settings"
```

---

## Task 5: `SettingsPage` — the 3 rubrique cards

**Files:**
- Create: `src/pages/SettingsPage.tsx`, `src/pages/SettingsPage.css`
- Test: `src/pages/__tests__/SettingsPage.test.tsx`

- [ ] **Step 1: Write the failing test** — `src/pages/__tests__/SettingsPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FONT_KEY } from "../../utils/appearance";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const reload = vi.fn();
let hidden = false;
const toggle = vi.fn(() => { hidden = !hidden; });
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ currency: "EUR", reload }) }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden, toggle }) }));

import { SettingsPage } from "../SettingsPage";

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); localStorage.clear(); hidden = false; toggle.mockClear(); });

describe("SettingsPage", () => {
  it("renders the three rubriques", () => {
    render(<SettingsPage />);
    expect(screen.getByText("Apparence")).toBeInTheDocument();
    expect(screen.getByText("Confidentialité")).toBeInTheDocument();
    expect(screen.getByText("Régional")).toBeInTheDocument();
  });

  it("changing the font persists it and applies --font-family", () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByLabelText("Police"), { target: { value: "inter" } });
    expect(localStorage.getItem(FONT_KEY)).toBe("inter");
    expect(document.documentElement.style.getPropertyValue("--font-family")).toContain("Inter");
  });

  it("changing the currency invokes set_currency then reloads", async () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByLabelText("Devise"), { target: { value: "USD" } });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_currency", { currency: "USD" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("the privacy switch reflects and toggles the context", () => {
    render(<SettingsPage />);
    const sw = screen.getByRole("switch", { name: /masquer les montants/i });
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    expect(toggle).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/SettingsPage.test.tsx`
Expected: FAIL — cannot resolve `../SettingsPage`.

- [ ] **Step 3: Implement** — `src/pages/SettingsPage.tsx`:

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { usePrivacy } from "../PrivacyContext";
import { ThemeSwitch } from "../components/ThemeSwitch";
import {
  getStoredFont, setStoredFont, applyFont, FONT_LABELS, type Font,
  getStoredScale, setStoredScale, applyScale, SCALE_LABELS, type UiScale,
} from "../utils/appearance";
import "./SettingsPage.css";

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD", "JPY"];
const FONT_ORDER: Font[] = ["space-grotesk", "inter", "manrope", "dm-sans", "ibm-plex-sans"];
const SCALE_ORDER: UiScale[] = ["compact", "normal", "grand"];

export function SettingsPage() {
  const { currency, reload } = useAppData();
  const { hidden, toggle } = usePrivacy();
  const [font, setFont] = useState<Font>(() => getStoredFont());
  const [scale, setScale] = useState<UiScale>(() => getStoredScale());

  const onFont = (f: Font) => { setFont(f); setStoredFont(f); applyFont(f); };
  const onScale = (s: UiScale) => { setScale(s); setStoredScale(s); applyScale(s); };
  const onCurrency = async (c: string) => { await invoke("set_currency", { currency: c }); await reload(); };

  return (
    <div className="settings-page">
      <h1 className="settings-title">Réglages</h1>

      <section className="settings-card">
        <h2 className="settings-section-title">Apparence</h2>
        <div className="settings-row">
          <span className="settings-label">Thème</span>
          <ThemeSwitch />
        </div>
        <div className="settings-row">
          <label className="settings-label" htmlFor="settings-font">Police</label>
          <select id="settings-font" className="form-input" value={font} onChange={(e) => onFont(e.target.value as Font)}>
            {FONT_ORDER.map((f) => <option key={f} value={f}>{FONT_LABELS[f]}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <span className="settings-label">Taille de l'interface</span>
          <div className="settings-segmented" role="group" aria-label="Taille de l'interface">
            {SCALE_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                className={`settings-seg${scale === s ? " settings-seg-on" : ""}`}
                aria-pressed={scale === s}
                onClick={() => onScale(s)}
              >
                {SCALE_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-section-title">Confidentialité</h2>
        <div className="settings-row">
          <span className="settings-label">Masquer les montants</span>
          <button
            type="button"
            role="switch"
            aria-checked={hidden}
            aria-label="Masquer les montants"
            className={`settings-toggle${hidden ? " settings-toggle-on" : ""}`}
            onClick={toggle}
          >
            <span className="settings-toggle-knob" />
          </button>
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-section-title">Régional</h2>
        <div className="settings-row">
          <label className="settings-label" htmlFor="settings-currency">Devise</label>
          <select id="settings-currency" className="form-input" value={currency} onChange={(e) => onCurrency(e.target.value)}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <p className="settings-hint">Affichage seul — les montants ne sont pas convertis.</p>
      </section>
    </div>
  );
}
```

- [ ] **Step 4: Implement CSS** — `src/pages/SettingsPage.css`:

```css
.settings-page { padding: 16px; max-width: 640px; margin: 0 auto; }
.settings-title { font-size: 20px; margin: 0 0 16px; }
.settings-card {
  background: var(--bg-card, var(--bg-soft));
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.settings-section-title {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 1px;
  color: var(--text-secondary);
  margin: 0 0 10px;
}
.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}
.settings-row:last-of-type { border-bottom: none; }
.settings-label { font-size: 13px; color: var(--text-primary); }
.settings-page .form-input { width: 180px; }
.settings-hint { font-size: 11px; color: var(--text-secondary); margin: 6px 0 0; }

.settings-segmented { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.settings-seg {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-family: var(--font-family);
  font-size: 12px;
  padding: 5px 12px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.settings-seg + .settings-seg { border-left: 1px solid var(--border); }
.settings-seg-on { background: var(--violet-soft-bg); color: var(--violet); font-weight: 600; }

.settings-toggle {
  position: relative;
  width: 44px;
  height: 24px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-soft);
  cursor: pointer;
  padding: 0;
  transition: background 0.2s, border-color 0.2s;
  flex-shrink: 0;
}
.settings-toggle-on { background: var(--violet-soft-bg); border-color: var(--violet-soft-border); }
.settings-toggle-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--text-primary);
  transition: transform 0.2s;
}
.settings-toggle-on .settings-toggle-knob { transform: translateX(20px); }
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run src/pages/__tests__/SettingsPage.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/pages/SettingsPage.tsx src/pages/SettingsPage.css src/pages/__tests__/SettingsPage.test.tsx
git commit -m "feat: SettingsPage (apparence / confidentialité / régional)"
```

---

## Task 6: Sidebar restructure (brand, toggles up, ⚙ nav, slim footer)

**Files:**
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/Sidebar.css`
- Test: `src/components/__tests__/Sidebar.test.tsx` (extend)

- [ ] **Step 1: Write the failing tests** — append inside the existing `describe("Sidebar", …)` block in `src/components/__tests__/Sidebar.test.tsx`:

```tsx
  it("shows the Réglages nav item", () => {
    renderAt("/");
    expect(screen.getByText("Réglages")).toBeInTheDocument();
  });

  it("no longer renders the SCRAT brandname text", () => {
    renderAt("/");
    expect(screen.queryByText("SCRAT")).not.toBeInTheDocument();
  });

  it("renders the theme and privacy toggles in the header", () => {
    renderAt("/", { onSearchClick: () => {} });
    // theme toggle (aria-label starts with "Thème") + privacy toggle
    expect(screen.getByRole("button", { name: /Thème/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /masquer les montants|afficher les montants/i })).toBeInTheDocument();
  });
```

Note: `ThemeToggle`/`PrivacyToggle` read from `useTheme`/`PrivacyContext`; both have safe defaults outside a provider (theme reads localStorage; PrivacyContext default `{hidden:false, toggle:()=>{}}`), so they render fine in the Sidebar test without extra wrappers.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/Sidebar.test.tsx`
Expected: FAIL — "Réglages" not found, "SCRAT" still present.

- [ ] **Step 3: Implement** — edit `src/components/Sidebar.tsx`:

Add `Réglages` to `NAV_ITEMS` (after Objectifs):
```tsx
const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: "◆", end: true },
  { to: "/investissements", label: "Actions & Fonds", icon: "≡" },
  { to: "/livrets", label: "Livrets", icon: "▣" },
  { to: "/immobilier", label: "Immobilier", icon: "⌂" },
  { to: "/objectifs", label: "Objectifs", icon: "◎" },
  { to: "/settings", label: "Réglages", icon: "⚙" },
];
```

Replace the `sidebar-brand` block (logo-only + toggles + loupe far right):
```tsx
      <div className="sidebar-brand">
        <div className="sidebar-mark">▲</div>
        <ThemeToggle />
        <PrivacyToggle />
        {onSearchClick && (
          <button
            type="button"
            className="sidebar-loupe"
            onClick={onSearchClick}
            aria-label="Rechercher"
            title="Aller à… (⌘K)"
          >
            ⌕
          </button>
        )}
      </div>
```

Replace the `sidebar-foot` block (drop the theme + privacy toggles, keep Add + Refresh):
```tsx
      <div className="sidebar-foot">
        <button className="sidebar-add" onClick={onAddClick}>
          <span className="sidebar-icon">+</span>
          <span>Ajouter</span>
        </button>
        {onRefresh && (
          <button
            type="button"
            className={`sidebar-refresh${loading ? " sidebar-refresh-spinning" : ""}`}
            onClick={onRefresh}
            disabled={loading}
            aria-label="Rafraîchir les données"
            title="Rafraîchir les données"
          >
            ↻
          </button>
        )}
      </div>
```

The `ThemeToggle` and `PrivacyToggle` imports already exist at the top of the file — keep them.

- [ ] **Step 4: Implement CSS** — edit `src/components/Sidebar.css`:

Bump sidebar width for breathing room, delete the now-unused `.sidebar-brandname` rule, and push the loupe to the far right. Change `.sidebar { width: 168px; }` to:
```css
.sidebar {
  width: 184px;
```
Delete the entire `.sidebar-brandname { … }` rule. Add (after the `.sidebar-loupe:focus-visible` rule):
```css
/* Brand row: logo left, theme + privacy toggles, loupe pushed to the far right. */
.sidebar-brand .sidebar-loupe { margin-left: auto; }
.sidebar-brand .theme-toggle { padding: 4px 8px; font-size: 13px; }
```
Also slim the footer row that lost its toggles — replace the `.sidebar-foot-row { … }` rule (if present) usage is gone; leave `.sidebar-foot` as-is. If `.sidebar-foot-row` exists and is now unused, leave it (harmless) — the markup no longer emits it.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/components/__tests__/Sidebar.test.tsx`
Expected: PASS (existing + 3 new).

- [ ] **Step 6: Commit**

```bash
git add src/components/Sidebar.tsx src/components/Sidebar.css src/components/__tests__/Sidebar.test.tsx
git commit -m "feat: sidebar — logo-only brand, theme+privacy toggles up top (loupe right), Réglages tab, slim footer"
```

---

## Task 7: App boot (apply font + scale) + `/settings` route

**Files:**
- Modify: `src/App.tsx`

- [ ] **Step 1: Implement boot application** — in `src/App.tsx`, near the existing boot line `applyTheme(getStoredTheme());` (around line 22), add the appearance import and apply font + scale before first paint:

Add to imports (next to the theme import at line 16):
```tsx
import { applyFont, getStoredFont, applyScale, getStoredScale } from "./utils/appearance";
```
Change the boot block:
```tsx
// Apply theme + appearance before first paint
applyTheme(getStoredTheme());
applyFont(getStoredFont());
applyScale(getStoredScale());
```

- [ ] **Step 2: Add the route + import** — in `src/App.tsx`:

Add the import near the other page imports (top of file):
```tsx
import { SettingsPage } from "./pages/SettingsPage";
```
Add the route inside the nested `<Route element={<AppShell …/>}>` group (after the `/objectifs` route, near line 53):
```tsx
          <Route path="/settings" element={<SettingsPage />} />
```

- [ ] **Step 3: Verify the build + full test suite**

Run: `npm run build`
Expected: clean build.
Run: `npx vitest run`
Expected: all green.

- [ ] **Step 4: Commit**

```bash
git add src/App.tsx
git commit -m "feat: apply font + ui scale at boot; add /settings route"
```

---

## Task 8: Verify + merge

- [ ] **Step 1: Full verification**

Run: `npx vitest run` → all green.
Run: `npm run build` → clean.
(No backend change — `cargo test` not required, but `cd src-tauri && cargo test` should still pass untouched.)

- [ ] **Step 2: Final integration review**

Focus: appearance persists + applies at boot (font `--font-family` inline on `<html>`, scale `zoom` on `#root`); theme stays in sync between the header `ThemeToggle` and the Settings `ThemeSwitch` (shared `useTheme`); currency change invokes `set_currency` + reload; sidebar shows logo-only brand + theme/privacy toggles + loupe far right + ⚙ Réglages + slim footer; the 3 rubriques render; no orphaned `.sidebar-brandname` references.

- [ ] **Step 3: Merge to local main**

```bash
git checkout main
git merge --no-ff feature/settings-page -m "Merge Settings page (apparence/confidentialité/régional) + sidebar restructure"
git branch -d feature/settings-page
```

---

## Self-review notes

- **Spec coverage:** Volet A sidebar → Task 6 (+ ⚙ route in Task 7). Volet B Apparence (thème/police/taille) → Tasks 3+4 (theme), 1+2 (font), 1 (scale), assembled in Task 5; Confidentialité → Task 5 (PrivacyContext); Régional devise → Task 5. Boot application → Task 7. Tests in every task.
- **Sync:** theme has two controls (header + settings) → shared `useTheme` store (Task 3). Privacy already shares `PrivacyContext`. Font/scale have a single control (Settings) → local `useState` + persist/apply, no store needed.
- **No backend change:** `set_currency` already exists in Tauri + web dispatch. Currency = display only (no FX), labelled in the UI.
- **Type consistency:** `Font`/`UiScale` types + `FONT_STACKS`/`FONT_LABELS`/`SCALE_VALUES`/`SCALE_LABELS` defined in Task 1, reused verbatim in Task 5. `useTheme`/`getTheme`/`setTheme` defined in Task 3, used in Tasks 3 (ThemeToggle) and 4 (ThemeSwitch).
- **Edge cases:** unknown stored font/scale → default (Task 1 tests). `applyScale` no-ops if `#root` missing. `zoom` supported by WKWebView + modern browsers.
