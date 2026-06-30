# Rituel de saisie mensuelle — « Faire le point » — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner un rappel honnête quand la donnée date, et une vue « Faire le point » où l'utilisateur met à jour uniquement les comptes qu'il choisit, en réutilisant les éditeurs existants.

**Architecture:** 100 % front. Une fonction pure `computeReviewState` (récence par compte + récence globale) alimente (1) un nudge global sur le Dashboard et (2) une vue `/point` qui ouvre, pour le compte choisi, `CashEditor` inline (comptes sans positions) ou un lien vers le détail (comptes à positions). Aucune commande backend nouvelle : on réutilise `add_entry` / `update_position` via les éditeurs.

**Tech Stack:** React 19 + TypeScript, react-router-dom v7, Vitest + @testing-library/react (jsdom). Spec : `docs/superpowers/specs/2026-06-30-rituel-saisie-mensuelle-design.md`.

## Global Constraints

- **Front-only.** Aucune modification Rust / `src-tauri`. Réutilisation de `add_entry` et `update_position` via les éditeurs existants.
- **Profil actif uniquement** (pas d'agrégation multi-profil).
- **Aucun mot « en retard »** dans l'UI : on affiche une récence neutre (« dernière MAJ il y a X ») ; le seul jugement est le nudge **global**.
- `REVIEW_THRESHOLD_DAYS = 30` (constante, non configurable dans ce slice).
- Les **comptes à positions live** ne mettent jamais de pression (étiquette « auto »), et sont rangés après les comptes manuels.
- Les fonctions de calcul sont **pures** et reçoivent `now: Date` en paramètre (jamais de `Date.now()` interne) — testabilité.
- Tout montant affiché passe par `useMoney()` (respect du mode privacy).
- Les actions d'écriture respectent `useReadOnly()` (désactivées en lecture seule / offline).
- Idiome de test du repo : `vi.mock("../../invoke-adapter", …)`, `render`/`fireEvent`/`waitFor`, `getByRole`/`getByText`/`getByLabelText`.
- Lancer les tests : `npm test` (vitest run). Un seul fichier : `npx vitest run <path>`.

---

## File Structure

- **Create** `src/utils/accountRecency.ts` — fonction pure `computeReviewState` + helpers `daysSinceDate`, `formatAgo`, constante `REVIEW_THRESHOLD_DAYS`. Une seule responsabilité : la récence.
- **Create** `src/__tests__/accountRecency.test.ts` — tests unitaires de la fonction pure (à côté des autres tests utilitaires comme `buildAccountRows.test.ts`).
- **Modify** `src/components/CashEditor.tsx` — ajoute la prop optionnelle `initialCorrectBalance?: number` (pré-remplit le champ « Nouveau solde » en mode Corriger).
- **Modify** `src/components/__tests__/CashEditor.test.tsx` — 2 tests (pré-rempli / régression vide).
- **Create** `src/components/MonthlyReviewNudge.tsx` + `src/components/MonthlyReviewNudge.css` — bannière Dashboard + helpers snooze.
- **Create** `src/components/__tests__/MonthlyReviewNudge.test.tsx`.
- **Modify** `src/pages/DashboardPage.tsx` — monte `<MonthlyReviewNudge />` en tête.
- **Modify** `src/pages/__tests__/DashboardPage.test.tsx` — mocke le nudge à `null` (découplage).
- **Create** `src/pages/FaireLePointPage.tsx` + `src/pages/FaireLePointPage.css` — la vue `/point`.
- **Create** `src/pages/__tests__/FaireLePointPage.test.tsx`.
- **Modify** `src/App.tsx` — route `/point`.
- **Modify** `src/components/Sidebar.tsx` — entrée de nav desktop vers `/point`.

> **Note plateforme :** sur mobile (iOS), l'accès à `/point` passe par le nudge du Dashboard (pas d'entrée ajoutée dans `MobileTabBar`, dont l'espace est limité). C'est un choix assumé de ce slice ; une entrée mobile dédiée pourra venir plus tard.

---

### Task 1: `computeReviewState` — récence pure + helpers

**Files:**
- Create: `src/utils/accountRecency.ts`
- Test: `src/__tests__/accountRecency.test.ts`

**Interfaces:**
- Consumes: `Account`, `Entry` from `src/types.ts`.
- Produces:
  - `REVIEW_THRESHOLD_DAYS: number` (= 30)
  - `daysSinceDate(dateStr: string, now: Date): number`
  - `formatAgo(days: number): string` (suppose `days >= 1` ; les cas 0/null sont gérés par l'appelant)
  - `interface AccountRecency { accountId: string; lastEntryDate: string | null; daysSince: number | null; hasLivePositions: boolean }`
  - `interface ReviewState { perAccount: AccountRecency[]; lastReviewDaysSince: number | null; staleForNudge: boolean }`
  - `computeReviewState(accounts: Account[], entries: Entry[], positions: { account_id: string }[], now: Date): ReviewState`

- [ ] **Step 1: Write the failing test**

Create `src/__tests__/accountRecency.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  computeReviewState,
  daysSinceDate,
  formatAgo,
  REVIEW_THRESHOLD_DAYS,
} from "../utils/accountRecency";
import type { Account, Entry } from "../types";

const NOW = new Date(2026, 5, 30); // 30 juin 2026 (mois 0-indexé : 5 = juin)

function acc(id: string): Account {
  return {
    id, label: id, initial_balance: 0, target: 0, color: "#000",
    target_history: {}, envelope_type: "livret_a",
  };
}
function entry(account_id: string, date: string): Entry {
  return { id: `${account_id}-${date}`, account_id, date, contribution: 0, balance: 0 };
}

describe("daysSinceDate", () => {
  it("counts whole days from an ISO date to now", () => {
    expect(daysSinceDate("2026-06-20", NOW)).toBe(10);
    expect(daysSinceDate("2026-06-30", NOW)).toBe(0);
  });
});

describe("formatAgo", () => {
  it("formats days, weeks, months", () => {
    expect(formatAgo(3)).toBe("3 jours");
    expect(formatAgo(1)).toBe("1 jour");
    expect(formatAgo(14)).toBe("2 semaines");
    expect(formatAgo(35)).toBe("1 mois");
  });
});

describe("computeReviewState", () => {
  it("orders manual accounts oldest-first (never-saved first), live grouped after", () => {
    const accounts = [acc("livretA"), acc("pel"), acc("pea"), acc("neuf")];
    const entries = [
      entry("livretA", "2026-06-20"), // 10 j
      entry("pel", "2026-03-01"),     // ~121 j
      entry("pea", "2026-06-25"),     // 5 j, mais à positions → groupé après
    ];
    const positions = [{ account_id: "pea" }];
    const { perAccount } = computeReviewState(accounts, entries, positions, NOW);
    expect(perAccount.map((r) => r.accountId)).toEqual(["neuf", "pel", "livretA", "pea"]);
    expect(perAccount.find((r) => r.accountId === "neuf")!.daysSince).toBeNull();
    expect(perAccount.find((r) => r.accountId === "pea")!.hasLivePositions).toBe(true);
  });

  it("lastReviewDaysSince is the min across all accounts; not stale under threshold", () => {
    const accounts = [acc("a"), acc("b")];
    const entries = [entry("a", "2026-06-25"), entry("b", "2026-03-01")];
    const state = computeReviewState(accounts, entries, [], NOW);
    expect(state.lastReviewDaysSince).toBe(5);
    expect(state.staleForNudge).toBe(false);
  });

  it("flags staleForNudge when the most recent entry is older than the threshold", () => {
    const accounts = [acc("a")];
    const entries = [entry("a", "2026-04-01")]; // ~90 j > 30
    const state = computeReviewState(accounts, entries, [], NOW);
    expect(state.lastReviewDaysSince).toBeGreaterThanOrEqual(REVIEW_THRESHOLD_DAYS);
    expect(state.staleForNudge).toBe(true);
  });

  it("returns null lastReview and not stale when there are no entries", () => {
    const state = computeReviewState([acc("a")], [], [], NOW);
    expect(state.lastReviewDaysSince).toBeNull();
    expect(state.staleForNudge).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/accountRecency.test.ts`
Expected: FAIL — `Failed to resolve import "../utils/accountRecency"`.

- [ ] **Step 3: Write the implementation**

Create `src/utils/accountRecency.ts`:

```ts
import type { Account, Entry } from "../types";

export const REVIEW_THRESHOLD_DAYS = 30;

export interface AccountRecency {
  accountId: string;
  /** YYYY-MM-DD de la dernière Entry, null si aucune. */
  lastEntryDate: string | null;
  /** Jours écoulés depuis `lastEntryDate` vs `now`, null si aucune entry. */
  daysSince: number | null;
  /** true si au moins une position est rattachée (valeur live). */
  hasLivePositions: boolean;
}

export interface ReviewState {
  /** Comptes MANUELS d'abord (le plus ancien d'abord, jamais-saisi en tête),
   *  puis comptes à positions live (rangés après, ordre alphabétique). */
  perAccount: AccountRecency[];
  /** min(daysSince) sur tous les comptes = entry la plus récente, null si aucune. */
  lastReviewDaysSince: number | null;
  staleForNudge: boolean;
}

/** Jours pleins entre une date ISO (YYYY-MM-DD) et `now`, en heure locale. */
export function daysSinceDate(dateStr: string, now: Date): number {
  const then = new Date(`${dateStr}T00:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.floor((today.getTime() - then.getTime()) / 86_400_000));
}

/** Durée humaine pour days >= 1 (les cas 0/null sont gérés par l'appelant). */
export function formatAgo(days: number): string {
  if (days < 7) return `${days} jour${days > 1 ? "s" : ""}`;
  if (days < 31) {
    const w = Math.round(days / 7);
    return `${w} semaine${w > 1 ? "s" : ""}`;
  }
  const m = Math.round(days / 30);
  return `${m} mois`;
}

export function computeReviewState(
  accounts: Account[],
  entries: Entry[],
  positions: { account_id: string }[],
  now: Date,
): ReviewState {
  const recencies: AccountRecency[] = accounts.map((a) => {
    const dates = entries.filter((e) => e.account_id === a.id).map((e) => e.date).sort();
    const lastEntryDate = dates.length ? dates[dates.length - 1] : null;
    return {
      accountId: a.id,
      lastEntryDate,
      daysSince: lastEntryDate ? daysSinceDate(lastEntryDate, now) : null,
      hasLivePositions: positions.some((p) => p.account_id === a.id),
    };
  });

  const rank = (d: number | null) => (d === null ? Infinity : d);
  const manual = recencies
    .filter((r) => !r.hasLivePositions)
    .sort((a, b) => rank(b.daysSince) - rank(a.daysSince)); // plus ancien (et null) d'abord
  const live = recencies
    .filter((r) => r.hasLivePositions)
    .sort((a, b) => a.accountId.localeCompare(b.accountId));

  const allDays = recencies.map((r) => r.daysSince).filter((d): d is number => d !== null);
  const lastReviewDaysSince = allDays.length ? Math.min(...allDays) : null;

  return {
    perAccount: [...manual, ...live],
    lastReviewDaysSince,
    staleForNudge: lastReviewDaysSince !== null && lastReviewDaysSince >= REVIEW_THRESHOLD_DAYS,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/__tests__/accountRecency.test.ts`
Expected: PASS (4 describe blocks, all green).

- [ ] **Step 5: Commit**

```bash
git add src/utils/accountRecency.ts src/__tests__/accountRecency.test.ts
git commit -m "feat(saisie): computeReviewState — récence par compte + nudge global

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: `CashEditor` — pré-remplissage du « Nouveau solde »

**Files:**
- Modify: `src/components/CashEditor.tsx`
- Test: `src/components/__tests__/CashEditor.test.tsx`

**Interfaces:**
- Produces: `CashEditor` accepte désormais `initialCorrectBalance?: number`. Quand fournie, cliquer « ⋯ Corriger » pré-remplit le champ (aria-label « Montant ») avec cette valeur. Absente → comportement inchangé (champ vide).

- [ ] **Step 1: Write the failing tests**

Append to `src/components/__tests__/CashEditor.test.tsx` (à l'intérieur du `describe("CashEditor", …)`):

```ts
  it("prefills the Corriger field with initialCorrectBalance", () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} initialCorrectBalance={9200} onDone={vi.fn()} />);
    fireEvent.click(screen.getByText(/Corriger/i));
    expect((screen.getByLabelText(/montant/i) as HTMLInputElement).value).toBe("9200");
  });

  it("leaves the Corriger field empty without initialCorrectBalance (regression)", () => {
    render(<CashEditor accountId="la" currentCash={9200} positions={[]} onDone={vi.fn()} />);
    fireEvent.click(screen.getByText(/Corriger/i));
    expect((screen.getByLabelText(/montant/i) as HTMLInputElement).value).toBe("");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/components/__tests__/CashEditor.test.tsx`
Expected: FAIL — the prefill test sees `value === ""` (prop pas encore gérée).

- [ ] **Step 3: Implement the prop**

In `src/components/CashEditor.tsx`:

(a) Add the prop to the `Props` interface (after `isPer?: boolean;`):

```tsx
  /** PER accounts: a versement can be income-tax deductible. */
  isPer?: boolean;
  /** Pré-remplit le champ « Nouveau solde » du mode Corriger (report du dernier solde). */
  initialCorrectBalance?: number;
  onDone: () => void;
```

(b) Destructure it in the component signature:

```tsx
export function CashEditor({ accountId, currentCash, currency = "EUR", positions, isPer = false, initialCorrectBalance, onDone }: Props) {
```

(c) Pre-fill on entering Corriger — replace the Corriger button:

```tsx
        <button className="cash-editor-correct" onClick={() => { setAction("corriger"); if (initialCorrectBalance != null) setAmount(String(initialCorrectBalance)); }}>⋯ Corriger</button>
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/components/__tests__/CashEditor.test.tsx`
Expected: PASS — all existing tests + the 2 new ones green.

- [ ] **Step 5: Commit**

```bash
git add src/components/CashEditor.tsx src/components/__tests__/CashEditor.test.tsx
git commit -m "feat(saisie): CashEditor pré-remplit le solde en mode Corriger

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: `MonthlyReviewNudge` — bannière Dashboard

**Files:**
- Create: `src/components/MonthlyReviewNudge.tsx`
- Create: `src/components/MonthlyReviewNudge.css`
- Test: `src/components/__tests__/MonthlyReviewNudge.test.tsx`
- Modify: `src/pages/DashboardPage.tsx` (monte le nudge)
- Modify: `src/pages/__tests__/DashboardPage.test.tsx` (mocke le nudge → null)

**Interfaces:**
- Consumes: `computeReviewState`, `formatAgo` (Task 1) ; `useAppData()` (champs `accounts`, `entries`, `allPositions`) ; `useReadOnly()` from `src/utils/offline` ; `useNavigate` from react-router-dom.
- Produces: `MonthlyReviewNudge` (composant sans prop, lit le contexte) ; `isReviewSnoozed(now: Date): boolean` ; `snoozeReview(now: Date): void`.

- [ ] **Step 1: Write the failing test**

Create `src/components/__tests__/MonthlyReviewNudge.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MonthlyReviewNudge } from "../MonthlyReviewNudge";

const navigateMock = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));

let mockData: { accounts: unknown[]; entries: unknown[]; allPositions: unknown[] };
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

let readOnly = false;
vi.mock("../../utils/offline", () => ({ useReadOnly: () => readOnly }));

function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

beforeEach(() => {
  navigateMock.mockReset();
  localStorage.clear();
  readOnly = false;
  // par défaut : une entry très ancienne → stale
  mockData = { accounts: [{ id: "la" }], entries: [{ account_id: "la", date: "2000-01-01" }], allPositions: [] };
});

describe("MonthlyReviewNudge", () => {
  it("renders when stale and navigates to /point on CTA", () => {
    render(<MonthlyReviewNudge />);
    expect(screen.getByText(/pas fait le point/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /faire le point/i }));
    expect(navigateMock).toHaveBeenCalledWith("/point");
  });

  it("renders nothing when the latest entry is recent", () => {
    mockData = { accounts: [{ id: "la" }], entries: [{ account_id: "la", date: isoToday() }], allPositions: [] };
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing in read-only mode", () => {
    readOnly = true;
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when snoozed today", () => {
    localStorage.setItem("scrat-review-snooze", isoToday());
    const { container } = render(<MonthlyReviewNudge />);
    expect(container.firstChild).toBeNull();
  });

  it("snoozes on 'Plus tard'", () => {
    render(<MonthlyReviewNudge />);
    fireEvent.click(screen.getByRole("button", { name: /plus tard/i }));
    expect(localStorage.getItem("scrat-review-snooze")).toBe(isoToday());
    expect(screen.queryByText(/pas fait le point/i)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/__tests__/MonthlyReviewNudge.test.tsx`
Expected: FAIL — `Failed to resolve import "../MonthlyReviewNudge"`.

- [ ] **Step 3: Write the component**

Create `src/components/MonthlyReviewNudge.tsx`:

```tsx
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useReadOnly } from "../utils/offline";
import { computeReviewState, formatAgo } from "../utils/accountRecency";
import "./MonthlyReviewNudge.css";

const SNOOZE_KEY = "scrat-review-snooze";

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Snoozé si « Plus tard » a été cliqué aujourd'hui (réapparaît le lendemain). */
export function isReviewSnoozed(now: Date): boolean {
  return localStorage.getItem(SNOOZE_KEY) === isoDate(now);
}

export function snoozeReview(now: Date): void {
  localStorage.setItem(SNOOZE_KEY, isoDate(now));
}

export function MonthlyReviewNudge() {
  const { accounts, entries, allPositions } = useAppData();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const now = new Date();
  const { staleForNudge, lastReviewDaysSince } = computeReviewState(accounts, entries, allPositions, now);
  const [snoozed, setSnoozed] = useState(() => isReviewSnoozed(now));

  if (readOnly || snoozed || !staleForNudge || lastReviewDaysSince == null) return null;

  return (
    <div className="review-nudge" role="status">
      <span className="review-nudge-text">
        Tu n'as pas fait le point depuis {formatAgo(lastReviewDaysSince)}.
      </span>
      <div className="review-nudge-actions">
        <button type="button" className="review-nudge-cta" onClick={() => navigate("/point")}>
          Faire le point
        </button>
        <button type="button" className="review-nudge-snooze" onClick={() => { snoozeReview(now); setSnoozed(true); }}>
          Plus tard
        </button>
      </div>
    </div>
  );
}
```

Create `src/components/MonthlyReviewNudge.css`:

```css
.review-nudge {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  background: var(--bg-elevated, var(--bg-card));
  border: 1px solid var(--violet);
  border-radius: 12px;
  padding: 12px 16px;
  margin-bottom: 16px;
}
.review-nudge-text { color: var(--text-primary); font-size: 0.95rem; }
.review-nudge-actions { display: flex; gap: 8px; }
.review-nudge-cta {
  background: var(--violet);
  color: #fff;
  border: none;
  border-radius: 8px;
  padding: 7px 14px;
  font-size: 0.9rem;
  cursor: pointer;
}
.review-nudge-snooze {
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid var(--bg-soft, transparent);
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 0.9rem;
  cursor: pointer;
}
.review-nudge-cta:focus-visible,
.review-nudge-snooze:focus-visible { outline: 2px solid var(--violet); outline-offset: 2px; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/__tests__/MonthlyReviewNudge.test.tsx`
Expected: PASS (5 tests green).

- [ ] **Step 5: Mount the nudge on the Dashboard**

In `src/pages/DashboardPage.tsx`:

(a) Add the import after the other component imports (e.g. after the `PeriodTabs` import):

```tsx
import { MonthlyReviewNudge } from "../components/MonthlyReviewNudge";
```

(b) Render it as the first child of the page container — change the opening of the returned JSX:

```tsx
  return (
    <div className="dashboard-page">
      <MonthlyReviewNudge />
      {/* ── Hero (chart as background layer, one period selector) ── */}
      <Hero
```

- [ ] **Step 6: Decouple the existing Dashboard test**

In `src/pages/__tests__/DashboardPage.test.tsx`, add this mock near the top with the other `vi.mock(...)` calls (the nudge reads context/router this test doesn't fully provide):

```tsx
vi.mock("../../components/MonthlyReviewNudge", () => ({ MonthlyReviewNudge: () => null }));
```

- [ ] **Step 7: Run the relevant tests to verify nothing regressed**

Run: `npx vitest run src/components/__tests__/MonthlyReviewNudge.test.tsx src/pages/__tests__/DashboardPage.test.tsx`
Expected: PASS for both files.

- [ ] **Step 8: Commit**

```bash
git add src/components/MonthlyReviewNudge.tsx src/components/MonthlyReviewNudge.css src/components/__tests__/MonthlyReviewNudge.test.tsx src/pages/DashboardPage.tsx src/pages/__tests__/DashboardPage.test.tsx
git commit -m "feat(saisie): nudge global « faire le point » sur le Dashboard

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: `FaireLePointPage` — la vue `/point`

**Files:**
- Create: `src/pages/FaireLePointPage.tsx`
- Create: `src/pages/FaireLePointPage.css`
- Test: `src/pages/__tests__/FaireLePointPage.test.tsx`
- Modify: `src/App.tsx` (route `/point`)
- Modify: `src/components/Sidebar.tsx` (entrée de nav)

**Interfaces:**
- Consumes: `computeReviewState`, `formatAgo` (Task 1) ; `lastCash` from `src/utils/cash` ; `CashEditor` (Task 2, avec `initialCorrectBalance`) ; `useAppData`, `useReadOnly`, `useMoney`, `useNavigate`.
- Produces: composant `FaireLePointPage` monté sur la route `/point`.

- [ ] **Step 1: Write the failing test**

Create `src/pages/__tests__/FaireLePointPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FaireLePointPage } from "../FaireLePointPage";

const navigateMock = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));

let readOnly = false;
vi.mock("../../utils/offline", () => ({ useReadOnly: () => readOnly }));
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${n} €` }));

// Stub CashEditor : on teste l'orchestration de la page, pas l'éditeur (couvert en Task 2).
vi.mock("../../components/CashEditor", () => ({
  CashEditor: (props: { initialCorrectBalance?: number }) => (
    <div data-testid="cash-editor" data-prefill={String(props.initialCorrectBalance)} />
  ),
}));

let mockData: {
  accounts: { id: string; label: string; envelope_type: string; initial_balance: number }[];
  entries: { account_id: string; date: string; balance: number }[];
  allPositions: { account_id: string }[];
  currency: string;
  reload: () => void;
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));

beforeEach(() => {
  navigateMock.mockReset();
  readOnly = false;
  mockData = {
    accounts: [
      { id: "livretA", label: "Livret A", envelope_type: "livret_a", initial_balance: 0 },
      { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0 },
    ],
    entries: [
      { account_id: "livretA", date: "2026-01-01", balance: 9200 },
      { account_id: "pea", date: "2026-06-01", balance: 300 },
    ],
    allPositions: [{ account_id: "pea" }],
    currency: "EUR",
    reload: vi.fn(),
  };
});

describe("FaireLePointPage", () => {
  it("lists manual accounts first, then live accounts", () => {
    render(<FaireLePointPage />);
    const labels = screen.getAllByText(/Livret A|PEA/).map((n) => n.textContent);
    expect(labels).toEqual(["Livret A", "PEA"]);
  });

  it("tags a live-positions account and links to its detail", () => {
    render(<FaireLePointPage />);
    expect(screen.getByText(/auto/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /ouvrir le détail/i }));
    expect(navigateMock).toHaveBeenCalledWith("/comptes/pea");
  });

  it("opens a prefilled CashEditor for a manual account", () => {
    render(<FaireLePointPage />);
    fireEvent.click(screen.getByRole("button", { name: /mettre à jour/i }));
    const editor = screen.getByTestId("cash-editor");
    expect(editor.getAttribute("data-prefill")).toBe("9200");
  });

  it("disables the update action in read-only mode", () => {
    readOnly = true;
    render(<FaireLePointPage />);
    expect((screen.getByRole("button", { name: /mettre à jour/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/pages/__tests__/FaireLePointPage.test.tsx`
Expected: FAIL — `Failed to resolve import "../FaireLePointPage"`.

- [ ] **Step 3: Write the page**

Create `src/pages/FaireLePointPage.tsx`:

```tsx
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useReadOnly } from "../utils/offline";
import { useMoney } from "../utils/money";
import { lastCash } from "../utils/cash";
import { computeReviewState, formatAgo } from "../utils/accountRecency";
import { CashEditor } from "../components/CashEditor";
import "./FaireLePointPage.css";
import "./section-page.css";

function recencyTint(days: number | null): "fresh" | "warm" | "faded" {
  if (days == null) return "faded";
  if (days < 30) return "fresh";
  if (days < 90) return "warm";
  return "faded";
}

function recencyLabel(daysSince: number | null, hasLivePositions: boolean): string {
  if (hasLivePositions) return "auto — valeur en temps réel";
  if (daysSince == null) return "jamais saisi";
  if (daysSince === 0) return "à jour aujourd'hui";
  return `dernière MAJ il y a ${formatAgo(daysSince)}`;
}

export function FaireLePointPage() {
  const { accounts, entries, allPositions, currency, reload } = useAppData();
  const money = useMoney();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const [openId, setOpenId] = useState<string | null>(null);

  const { perAccount } = computeReviewState(accounts, entries, allPositions, new Date());

  return (
    <div className="point-page">
      <div className="section-page-header">
        <h1>Faire le point</h1>
      </div>

      {perAccount.length === 0 ? (
        <p className="section-page-empty">Aucun compte</p>
      ) : (
        <ul className="point-list">
          {perAccount.map((r) => {
            const account = accounts.find((a) => a.id === r.accountId);
            if (!account) return null;
            const value = lastCash(account.id, entries, accounts);
            const open = openId === account.id;
            return (
              <li key={r.accountId} className="point-row">
                <div className="point-row-head">
                  <div className="point-row-info">
                    <span className="point-row-label">{account.label}</span>
                    <span className={`point-row-recency point-recency-${recencyTint(r.daysSince)}`}>
                      {recencyLabel(r.daysSince, r.hasLivePositions)}
                    </span>
                  </div>
                  <span className="point-row-value">{money(value, currency)}</span>
                  {r.hasLivePositions ? (
                    <button
                      type="button"
                      className="point-row-action"
                      onClick={() => navigate(`/comptes/${account.id}`)}
                    >
                      Ouvrir le détail →
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="point-row-action"
                      disabled={readOnly}
                      onClick={() => setOpenId(open ? null : account.id)}
                    >
                      {open ? "Fermer" : "Mettre à jour"}
                    </button>
                  )}
                </div>
                {open && !r.hasLivePositions && (
                  <CashEditor
                    accountId={account.id}
                    currentCash={value}
                    currency={currency}
                    positions={[]}
                    isPer={account.envelope_type === "per"}
                    initialCorrectBalance={value}
                    onDone={() => { setOpenId(null); reload(); }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
```

Create `src/pages/FaireLePointPage.css`:

```css
.point-page { padding-bottom: 32px; }
.point-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.point-row { background: var(--bg-card); border: 1px solid var(--bg-soft, transparent); border-radius: 12px; padding: 14px 16px; }
.point-row-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.point-row-info { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
.point-row-label { font-weight: 600; color: var(--text-primary); }
.point-row-recency { font-size: 0.8rem; }
.point-recency-fresh { color: var(--text-secondary); }
.point-recency-warm { color: var(--amber, var(--text-secondary)); }
.point-recency-faded { color: var(--text-tertiary); }
.point-row-value { font-variant-numeric: tabular-nums; color: var(--text-primary); }
.point-row-action {
  background: transparent;
  color: var(--violet);
  border: 1px solid var(--violet);
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 0.88rem;
  cursor: pointer;
}
.point-row-action:disabled { opacity: 0.45; cursor: not-allowed; }
.point-row-action:focus-visible { outline: 2px solid var(--violet); outline-offset: 2px; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/pages/__tests__/FaireLePointPage.test.tsx`
Expected: PASS (4 tests green).

- [ ] **Step 5: Register the route**

In `src/App.tsx`:

(a) Add the import after the other page imports:

```tsx
import { FaireLePointPage } from "./pages/FaireLePointPage";
```

(b) Add the route inside `<Routes>` (after the `/objectifs` route, before the redirects):

```tsx
        <Route path="/objectifs" element={<ObjectifsPage />} />
        <Route path="/point" element={<FaireLePointPage />} />
        <Route path="/settings" element={<SettingsPage />} />
```

- [ ] **Step 6: Add the desktop nav entry**

In `src/components/Sidebar.tsx`, add an item to `NAV_ITEMS` (before Réglages):

```tsx
  { to: "/objectifs", label: "Objectifs", icon: "◎" },
  { to: "/point", label: "Faire le point", icon: "◷" },
  { to: "/settings", label: "Réglages", icon: "⚙︎" }, // U+FE0E forces monochrome (text) presentation, matching the other glyphs
```

- [ ] **Step 7: Run the full test suite + typecheck**

Run: `npm test`
Expected: all suites PASS.

Run: `npx tsc --noEmit`
Expected: no type errors.

- [ ] **Step 8: Commit**

```bash
git add src/pages/FaireLePointPage.tsx src/pages/FaireLePointPage.css src/pages/__tests__/FaireLePointPage.test.tsx src/App.tsx src/components/Sidebar.tsx
git commit -m "feat(saisie): vue « Faire le point » (/point) + entrée de nav

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (rempli après rédaction)

**1. Spec coverage :**
- Récence par compte sans jugement → Task 1 (`computeReviewState`, `formatAgo`) + Task 4 (affichage, `recencyLabel`/`recencyTint`). ✓
- Comptes live « auto », rangés après, sans pression → Task 1 (tri) + Task 4 (label « auto », pas de pâlissement). ✓
- Nudge global honnête (seuil 30 j, auto-reset, snooze) → Task 1 (`staleForNudge`) + Task 3 (`MonthlyReviewNudge`, snooze). ✓
- Vue `/point` : tri, CashEditor inline pré-rempli (sans positions), lien détail (avec positions) → Task 4. ✓
- Report du dernier solde → Task 2 (`initialCorrectBalance`) consommé par Task 4. ✓
- Read-only respecté → Task 3 (nudge masqué) + Task 4 (action désactivée). ✓
- Montants via `useMoney` → Task 4. ✓
- 0 backend → aucune tâche ne touche `src-tauri`. ✓
- Point d'entrée nav desktop → Task 4 (Sidebar) ; mobile via nudge (noté dans File Structure). ✓

**2. Placeholder scan :** aucun TBD/TODO ; chaque step de code montre le code complet. ✓

**3. Type consistency :** `computeReviewState`/`AccountRecency`/`ReviewState`/`formatAgo`/`REVIEW_THRESHOLD_DAYS` définis en Task 1 et consommés à l'identique en Tasks 3-4 ; `initialCorrectBalance?: number` défini en Task 2 et passé en Task 4. ✓
