# Position Editing + Detail/Immo Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inline Buy/Sell/Correct editing of positions + cash on the account detail page (Wealthfolio-style, no ledger), plus 6 detail/immo polish fixes.

**Architecture:** A new `PositionEditor` component drives all three gestures using only existing Tauri commands (`add_position`/`update_position`/`delete_position` + `add_entry`). It mounts inline on `ComptesDetailPage`. The portfolio tab is removed from the global modal. The 6 fixes are targeted TS/CSS edits on the detail page, FoyerPanel, PropertyCard and ImmobilierPage.

**Tech Stack:** React 19 TS, vitest + testing-library, recharts; backend untouched.

**Spec:** `docs/superpowers/specs/2026-06-13-position-editing-and-detail-polish-design.md`
**Conventions:** branch `feature/position-editing`; one commit per task ending with the Claude trailer; suites `npx vitest run` + `npm run build` (no Rust changes). The detail page test file already mocks `../../platform` as `{ isTauri: true }` and `../../AppDataContext`.

---

### Task 0: Branch

- [ ] `cd ~/Documents/perso/scrat && git checkout -b feature/position-editing`

---

### Task 1: Detail page polish (dynamic reste à faire, bar below chart, maturity beside title, line gain colors)

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx`, `src/pages/ComptesDetailPage.css`
- Test: `src/pages/__tests__/ComptesDetailPage.test.tsx`

**Step 1 — failing tests** (add to the detail test file; fixtures use `per_account` current_balance 1500 / target 2000 for "pea"):

```tsx
  it("computes reste à faire from the current balance, not start-of-year", () => {
    // current 1500, target 1000 → objectif atteint (dynamic)
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea", label: "PEA", initial_balance: 800, target: 1000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
    };
    const { container } = renderAt("pea");
    expect(container.querySelector(".cd-done")).toBeTruthy();
  });

  it("renders the progress bar OUTSIDE the hero (below the chart)", () => {
    const { container } = renderAt("pea");
    const hero = container.querySelector(".compte-detail-hero");
    // progress must NOT be a descendant of the hero overlay anymore
    expect(hero?.querySelector(".compte-detail-progress")).toBeNull();
    expect(container.querySelector(".compte-detail-progress")).toBeTruthy();
  });

  it("renders the maturity comment inside the title header (beside the title)", () => {
    mockAppData = {
      ...baseAppData,
      accounts: [
        { id: "pea1", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market", envelope_type: "pea" },
      ],
      projection: { total_current: 0, total_target: 0, per_account: [{ account_id: "pea1", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }], estimated_target_date: null },
      maturities: [{ account_id: "pea1", envelope_type: "pea" as const, maturity_years: 5, matured: true, maturity_date: "2023-03-01", months_remaining: null, opening_year: 2018, needs_opening_date: false }],
    };
    const { container } = renderAt("pea1");
    expect(container.querySelector(".compte-detail-head .compte-detail-maturity")).toBeTruthy();
  });
```

**Step 2** — `npx vitest run ComptesDetailPage` → fails.

**Step 3 — implement** in `ComptesDetailPage.tsx`:

(a) Dynamic reste à faire — replace line ~104:
```tsx
  const aFaire = Math.max(account.target - current, 0);
```
(remove the now-unused `soy`/`startOfYearBalance` ONLY if nothing else in the file uses them — grep first; `startOfYearBalance` import stays if still used elsewhere).

(b) Move maturity into the header and progress out of the hero. The header + maturity become:
```tsx
        <header className="compte-detail-head">
          <span className="account-dot" style={{ background: sidebarSection(account.envelope_type) === "investissements" ? "var(--section-invest)" : "var(--section-livrets)" }} aria-hidden />
          <h1>{account.label}</h1>
          {maturity && (
            <div className="compte-detail-maturity">
              {maturity.needs_opening_date && isTauri ? (
                <button className="edit-btn" onClick={() => setEnvelopeEditing(true)}>{maturityLine(maturity)}</button>
              ) : (
                <span>{maturityLine(maturity)}</span>
              )}
            </div>
          )}
          {isTauri && (
            <button className="edit-btn compte-detail-envelope-btn" title="Modifier l'enveloppe fiscale" aria-label="Modifier l'enveloppe fiscale" onClick={() => setEnvelopeEditing(true)}>✎</button>
          )}
        </header>
```
Delete the standalone `{maturity && (<div className="compte-detail-maturity">…</div>)}` block that was between header and summary. Then move the `{account.target > 0 && (<div className="compte-detail-progress">…</div>)}` block to AFTER the closing `</div>` of `.compte-detail-hero` (so it renders below the hero, full width).

**Step 4 — CSS** (`ComptesDetailPage.css`):
```css
/* maturity beside the title, smaller font preserved */
.compte-detail-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.compte-detail-head .compte-detail-maturity { font-size: 12px; color: var(--text-secondary); margin: 0; }
.compte-detail-envelope-btn { margin-left: auto; }
/* progress full width below the hero */
.compte-detail-progress { margin: 12px 0 16px; }
/* per-line gain/day colors (only the total was colored before) */
.portfolio-gain.positive, .portfolio-day.positive { color: var(--green); }
.portfolio-gain.negative, .portfolio-day.negative { color: var(--red); }
```
(Adapt if `.compte-detail-head` already has flex rules — merge, don't duplicate. Keep `<h1>` font as-is.)

**Step 5** — `npx vitest run` + `npm run build` green. **Step 6** — commit `feat: dynamic reste à faire, progress below chart, maturity beside title, colored line gains`.

---

### Task 2: FoyerPanel compact

**Files:** `src/components/FoyerPanel.css` (+ light `FoyerPanel.tsx` only if needed), test optional.

**Step 1 — implement.** Reduce density without changing content/behavior. Read the current values first, then tighten roughly one notch:
```css
.foyer-panel { padding: 12px 14px; gap: 8px; }
.foyer-saving { font-size: 20px; }            /* was larger */
.foyer-sub, .foyer-breakdown, .foyer-ceiling { font-size: 12px; }
.foyer-sim { padding-top: 10px; margin-top: 10px; gap: 8px; }
.foyer-sim label { font-size: 13px; }
.foyer-sim input[type="range"] { height: 4px; }   /* slimmer slider */
.foyer-sim-result { font-size: 12px; }
```
(Use the real selectors/values present in the file; the goal is "un cran plus compact". Keep the violet accents from the previous round.)

**Step 2** — `npx vitest run` (existing FoyerPanel tests stay green) + `npm run build`. **Step 3** — commit `style: more compact PER fiscal panel and slider`.

---

### Task 3: Immobilier colors

**Files:** `src/components/PropertyCard.tsx`, `src/components/PropertyCard.css`, `src/pages/ImmobilierPage.css`, test optional.

**Step 1 — implement:**
- `PropertyCard.tsx`: `const PROPERTY_COLOR = "var(--section-immo)";` (was `var(--cyan)`).
- `PropertyCard.css`: `.property-negative { color: var(--red); }` (was `var(--orange)`) and `.property-equity { color: var(--section-immo); }` (was `var(--cyan)`).
- Grep `--cyan` in immo context (`ImmobilierPage.css`, PropertyCard) and replace any section-color usage with `var(--section-immo)`; leave unrelated `--cyan` usages elsewhere alone.

**Step 2** — `npx vitest run` + `npm run build` green. **Step 3** — commit `feat: homogenize immobilier colors (red CRD, violet equity)`.

---

### Task 4: `PositionEditor` component (Buy / Sell / Correct)

**Files:**
- Create: `src/components/PositionEditor.tsx`, `src/components/PositionEditor.css`
- Create: `src/utils/cash.ts` (extract `lastCash`)
- Test: `src/components/__tests__/PositionEditor.test.tsx`
- Modify: `src/components/PositionForm.tsx` (use the shared `lastCash`)

**Step 1 — extract `lastCash`** into `src/utils/cash.ts`:
```ts
import type { Account, Entry } from "../types";

/** Cash balance of an account = its latest entry balance, else initial_balance.
 *  Same-date entries keep backend insertion order (stable sort). */
export function lastCash(accountId: string, entries: Entry[], accounts: Account[]): number {
  const accountEntries = entries
    .filter((e) => e.account_id === accountId)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (accountEntries.length > 0) return accountEntries[accountEntries.length - 1].balance;
  return accounts.find((a) => a.id === accountId)?.initial_balance ?? 0;
}
```
Update `PositionForm.tsx` to import and use it (delete its inline `lastCash`, call `lastCash(accountId, entries, accounts)`). Run `npx vitest run PositionForm` → still green.

**Step 2 — failing tests** (`PositionEditor.test.tsx`):
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PositionEditor } from "../PositionEditor";
import type { Position } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const pos: Position = { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] };

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); });

describe("PositionEditor", () => {
  it("buy: weighted-average PRU + cash funding lowers the balance", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    // cours pre-filled to 100 (livePrice); cost = 600
    fireEvent.click(screen.getByLabelText(/cash du compte/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    // new shares = 10; new PRU = (4*80 + 6*100)/10 = 92
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 10, avgCost: 92 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ accountId: "pea", contribution: 0, balance: 1400 }));
  });

  it("buy: versement funding creates a contribution entry at unchanged cash", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } });
    fireEvent.click(screen.getByLabelText(/versement/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 600, balance: 2000 })));
  });

  it("sell: reduces shares, keeps PRU, proceeds to cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText(/vers le cash/i));
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 3, avgCost: 80 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2100 })); // 2000 + 1*100
  });

  it("sell all: deletes the position", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "4" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_position", { positionId: "p1" }));
  });

  it("correct: updates shares + PRU, never touches cash", async () => {
    render(<PositionEditor accountId="pea" mode="correct" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/pru/i), { target: { value: "81" } });
    fireEvent.click(screen.getByText(/enregistrer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 5, avgCost: 81 }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });
});
```

**Step 3** — `npx vitest run PositionEditor` → fails (module missing).

**Step 4 — implement** `src/components/PositionEditor.tsx`:
```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Position } from "../types";
import "./PositionEditor.css";

type Mode = "buy" | "sell" | "correct";
type BuyFunding = "versement" | "cash" | "rien";
type SellProceeds = "cash" | "retire";

interface Props {
  accountId: string;
  mode: Mode;
  position?: Position;      // undefined → buy a new position (ticker field shown)
  livePrice?: number | null;
  currentCash: number;
  onDone: () => void;       // caller reloads
  onClose: () => void;
}

export function PositionEditor({ accountId, mode, position, livePrice, currentCash, onDone, onClose }: Props) {
  const [shares, setShares] = useState(mode === "correct" ? String(position?.shares ?? "") : "");
  const [pru, setPru] = useState(mode === "correct" ? String(position?.avg_cost ?? "") : "");
  const [price, setPrice] = useState(livePrice != null ? String(livePrice) : "");
  const [funding, setFunding] = useState<BuyFunding>("versement");
  const [proceeds, setProceeds] = useState<SellProceeds>("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = parseFloat(shares);
  const p = parseFloat(price);
  const amount = Number.isFinite(n) && Number.isFinite(p) ? n * p : NaN;
  const today = new Date().toISOString().slice(0, 10);

  const sharesInvalid = !Number.isFinite(n) || n <= 0;
  const priceInvalid = mode !== "correct" && (!Number.isFinite(p) || p <= 0);
  const pruInvalid = mode === "correct" && (!Number.isFinite(parseFloat(pru)) || parseFloat(pru) < 0);
  const invalid = busy || sharesInvalid || priceInvalid || pruInvalid;

  const run = async () => {
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "correct") {
        await invoke("update_position", { positionId: position!.id, shares: n, avgCost: parseFloat(pru) });
        onDone();
        onClose();
        return;
      }
      if (mode === "buy") {
        if (position) {
          const newShares = position.shares + n;
          const newPru = (position.shares * position.avg_cost + n * p) / newShares;
          await invoke("update_position", { positionId: position.id, shares: newShares, avgCost: round2(newPru) });
        } else {
          // buy-new handled by the ComptesDetailPage variant (ticker provided via a wrapper);
          // this component requires a position for buy. New-position add stays in the page.
          throw new Error("buy requires a position");
        }
        if (funding === "versement") {
          await invoke("add_entry", { accountId, date: today, contribution: amount, balance: currentCash, deductible: false });
        } else if (funding === "cash") {
          await invoke("add_entry", { accountId, date: today, contribution: 0, balance: currentCash - amount, deductible: false });
        }
        onDone();
        onClose();
        return;
      }
      // sell
      const remaining = position!.shares - n;
      if (remaining <= 0) {
        await invoke("delete_position", { positionId: position!.id });
      } else {
        await invoke("update_position", { positionId: position!.id, shares: remaining, avgCost: position!.avg_cost });
      }
      if (proceeds === "cash") {
        await invoke("add_entry", { accountId, date: today, contribution: 0, balance: currentCash + amount, deductible: false });
      }
      onDone();
      onClose();
    } catch {
      setError("L'opération a échoué.");
      setBusy(false);
    }
  };

  return (
    <div className="position-editor" role="dialog">
      {mode !== "correct" && (
        <div className="pe-row">
          <label className="form-field"><span className="form-label">Parts</span>
            <input className="form-input" type="number" step="any" aria-label="Parts" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
          <label className="form-field"><span className="form-label">Cours</span>
            <input className="form-input" type="number" step="any" aria-label="Cours" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        </div>
      )}
      {mode !== "correct" && Number.isFinite(amount) && (
        <p className="pe-amount">{mode === "buy" ? "Coût" : "Produit"} : {amount.toFixed(2)} €</p>
      )}

      {mode === "buy" && (
        <div className="pe-funding">
          <label><input type="radio" name="pe-fund" checked={funding === "versement"} onChange={() => setFunding("versement")} aria-label="Nouveau versement" /> Nouveau versement</label>
          <label><input type="radio" name="pe-fund" checked={funding === "cash"} onChange={() => setFunding("cash")} aria-label="Cash du compte" /> Cash du compte (−{Number.isFinite(amount) ? amount.toFixed(0) : "0"} €)</label>
          <label><input type="radio" name="pe-fund" checked={funding === "rien"} onChange={() => setFunding("rien")} aria-label="Dividendes / rien" /> Dividendes / rien</label>
        </div>
      )}
      {mode === "sell" && (
        <div className="pe-funding">
          <label><input type="radio" name="pe-proc" checked={proceeds === "cash"} onChange={() => setProceeds("cash")} aria-label="Vers le cash" /> Vers le cash (+{Number.isFinite(amount) ? amount.toFixed(0) : "0"} €)</label>
          <label><input type="radio" name="pe-proc" checked={proceeds === "retire"} onChange={() => setProceeds("retire")} aria-label="Retiré du compte" /> Retiré du compte</label>
        </div>
      )}

      {mode === "correct" && (
        <div className="pe-row">
          <label className="form-field"><span className="form-label">Parts</span>
            <input className="form-input" type="number" step="any" aria-label="Parts" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
          <label className="form-field"><span className="form-label">PRU</span>
            <input className="form-input" type="number" step="any" aria-label="PRU" value={pru} onChange={(e) => setPru(e.target.value)} /></label>
        </div>
      )}

      {error && <p className="pe-error">{error}</p>}
      <div className="pe-actions">
        <button type="button" className="form-submit" onClick={run} disabled={invalid}>{mode === "correct" ? "ENREGISTRER" : "CONFIRMER"}</button>
        <button type="button" className="form-cancel" onClick={onClose}>Annuler</button>
      </div>
    </div>
  );
}

function round2(x: number): number { return Math.round(x * 100) / 100; }
```

CSS `PositionEditor.css` (compact popover, match existing form styles):
```css
.position-editor { display: flex; flex-direction: column; gap: 10px; padding: 12px; background: var(--bg-elevated); border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow-card-hover); }
.pe-row { display: flex; gap: 10px; }
.pe-amount { font-size: 12px; color: var(--text-secondary); margin: 0; }
.pe-funding { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.pe-funding label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.pe-funding input[type="radio"] { accent-color: var(--violet); }
.pe-error { color: var(--red); font-size: 12px; margin: 0; }
.pe-actions { display: flex; gap: 8px; }
```

NOTE: the test expects `update_position` `avgCost: 92` — `(4*80+6*100)/10 = 92` exactly, `round2(92)=92`. Verify the weighted-average expectations in tests are exact (use round2). If a test value isn't exact under round2, fix the test's expectation to the rounded value, not the formula.

**Step 5** — `npx vitest run` → all green; `npm run build` clean. **Step 6** — commit `feat: PositionEditor — buy/sell/correct gestures (no ledger)`.

---

### Task 5: Wire editing into ComptesDetailPage + remove portfolio tab

**Files:**
- Modify: `src/pages/ComptesDetailPage.tsx` (+CSS), `src/components/TabbedForm.tsx`
- Test: `src/pages/__tests__/ComptesDetailPage.test.tsx`, `src/components/__tests__/TabbedForm.test.tsx` (create if absent)

**Step 1 — failing tests:**
```tsx
// ComptesDetailPage.test.tsx — needs a portfolio fixture with one priced line
  it("opens the PositionEditor in buy mode from a position line", () => {
    mockAppData = { ...baseAppData, portfolios: { pea: { lines: [{ position: { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] }, current_price: 100, change_pct: 1, market_value: 400, unrealized_gain: 80, unrealized_gain_pct: 25 }], total_cost: 320, total_value: 400, total_gain: 80, total_gain_pct: 25 } } };
    const { container } = renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: /acheter BNP\.PA/i }));
    expect(container.querySelector(".position-editor")).toBeTruthy();
  });

  it("shows an editable cash line for accounts with positions", () => {
    mockAppData = { ...baseAppData, portfolios: { pea: { lines: [{ position: { id: "p1", account_id: "pea", ticker: "BNP.PA", label: "BNP", shares: 4, avg_cost: 80, shares_history: [] }, current_price: 100, change_pct: 1, market_value: 400, unrealized_gain: 80, unrealized_gain_pct: 25 }], total_cost: 320, total_value: 400, total_gain: 80, total_gain_pct: 25 } } };
    expect(screen.queryByText(/Cash disponible/i)).toBeNull(); // pre-render guard
    renderAt("pea");
    expect(screen.getByText(/Cash disponible/i)).toBeTruthy();
  });
```
```tsx
// TabbedForm.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TabbedForm } from "../TabbedForm";
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn() }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ entries: [] }) }));
it("no longer shows a Portefeuille tab", () => {
  render(<TabbedForm accounts={[]} properties={[]} portfolios={{}} currency="EUR" onDataChanged={vi.fn()} />);
  expect(screen.queryByText("Portefeuille")).toBeNull();
  expect(screen.getByText("Épargne")).toBeTruthy();
});
```

**Step 2** — fails.

**Step 3 — implement.**

(a) `TabbedForm.tsx`: remove the `"portfolio"` tab button and its `{tab === "portfolio" && …}` block, drop the `PositionForm` import, and narrow the `tab` union to `"savings" | "property" | "settings"`. `portfolios` prop becomes unused — remove it from `Props` and the call site in `App.tsx` (grep `<TabbedForm`).

(b) `ComptesDetailPage.tsx`: import `PositionEditor` and `lastCash`. Add state:
```tsx
  const [editor, setEditor] = useState<{ mode: "buy" | "sell" | "correct"; positionId: string } | null>(null);
  const [addingPosition, setAddingPosition] = useState(false);
  const [cashEditing, setCashEditing] = useState(false);
  const [cashDraft, setCashDraft] = useState("");
  const currentCash = lastCash(account.id, entries, accounts);
```
Add `entries`, `accounts` to the `useAppData()` destructuring if not present. Above the positions `<details>`, render the cash line when `hasPositions`:
```tsx
        <div className="compte-detail-cash">
          <span className="cd-label">Cash disponible</span>
          {cashEditing ? (
            <span className="compte-detail-cash-edit">
              <input className="form-input" type="number" step="any" aria-label="Cash disponible" value={cashDraft} onChange={(e) => setCashDraft(e.target.value)} />
              <button className="form-submit" onClick={async () => {
                const v = parseFloat(cashDraft);
                if (Number.isFinite(v)) {
                  await invoke("add_entry", { accountId: account.id, date: new Date().toISOString().slice(0, 10), contribution: 0, balance: v, deductible: false });
                  await reload();
                }
                setCashEditing(false);
              }}>OK</button>
            </span>
          ) : (
            <>
              <b>{money(currentCash, currency)}</b>
              {isTauri && <button className="edit-btn" aria-label="Modifier le cash" onClick={() => { setCashDraft(String(currentCash)); setCashEditing(true); }}>✎</button>}
            </>
          )}
        </div>
```
(import `invoke` from `../invoke-adapter` if not already.) On each position line, add gesture buttons (desktop-only) and the inline editor:
```tsx
              {isTauri && (
                <span className="portfolio-actions">
                  <button aria-label={`Acheter ${line.position.ticker}`} onClick={() => setEditor({ mode: "buy", positionId: line.position.id })}>Acheter</button>
                  <button aria-label={`Vendre ${line.position.ticker}`} onClick={() => setEditor({ mode: "sell", positionId: line.position.id })}>Vendre</button>
                  <button aria-label={`Corriger ${line.position.ticker}`} onClick={() => setEditor({ mode: "correct", positionId: line.position.id })}>⋯</button>
                </span>
              )}
              {editor?.positionId === line.position.id && (
                <PositionEditor
                  accountId={account.id}
                  mode={editor.mode}
                  position={line.position}
                  livePrice={line.current_price}
                  currentCash={currentCash}
                  onDone={() => reload()}
                  onClose={() => setEditor(null)}
                />
              )}
```
After the positions list, the "buy a new position" affordance reuses the existing `PositionForm` (add+nudge+ticker search) gated to this account — simplest reuse: render `PositionForm` in a small disclosure when `addingPosition`, passing only this account:
```tsx
        {isTauri && (
          addingPosition ? (
            <div className="compte-detail-add-position">
              <PositionForm accounts={[account]} portfolios={portfolios} onPositionAdded={() => { setAddingPosition(false); reload(); }} />
            </div>
          ) : (
            <button className="compte-detail-add-btn" onClick={() => setAddingPosition(true)}>+ Acheter une position</button>
          )
        )}
```
(`PositionForm` keeps working as the new-position path with ticker search + nudge; passing `accounts={[account]}` pins the account. Keep `PositionForm` exported and importable even though it's no longer in TabbedForm.)

**Step 4 — CSS** (`ComptesDetailPage.css`):
```css
.compte-detail-cash { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
.compte-detail-cash b { margin-left: auto; }
.compte-detail-cash-edit { display: flex; gap: 6px; margin-left: auto; }
.portfolio-actions { display: flex; gap: 6px; }
.portfolio-actions button { font-size: 11px; padding: 2px 8px; border: 1px solid var(--border); border-radius: 6px; background: transparent; color: var(--text-secondary); cursor: pointer; }
.portfolio-actions button:hover { color: var(--violet); border-color: var(--violet); }
.compte-detail-add-btn { margin-top: 8px; font-size: 13px; color: var(--violet); background: transparent; border: 1px dashed var(--border); border-radius: 8px; padding: 8px 12px; cursor: pointer; width: 100%; }
```
The position-line grid gains an actions cell — extend `grid-template-columns` to include it, or render `.portfolio-actions` + the editor as a full-row element below the line (simplest: wrap each line+actions+editor in a container so the editor appears under its line). Pick the layout that keeps the header/line grid aligned; if adding a column, update the header row too.

**Step 5** — `npx vitest run` + `npm run build` green; fix any test broken by removing the `portfolios` prop from TabbedForm. **Step 6** — commit `feat: inline buy/sell/correct + editable cash on detail page, remove portfolio tab`.

---

### Task 6: Verify + merge

- [ ] `npx vitest run` + `npm run build` green; `cd src-tauri && cargo test` (unchanged, sanity).
- [ ] Final integration review (focus: PositionEditor invoke orchestration matches backend command signatures `update_position{positionId,shares,avgCost}` / `add_entry{accountId,date,contribution,balance,deductible}` / `delete_position{positionId}` / `add_position`; no orphaned `PositionForm`/portfolio references; cash line only for position accounts).
- [ ] Merge into main, check the log for all task commits, delete branch.

## Self-review notes
- Spec Part A → Tasks 4-5; Part B fixes 1-4 → Task 1, fix 5 → Task 2, fix 6 → Task 3.
- Backend untouched: all gestures use existing commands. Verify arg names against `src-tauri/src/commands/portfolio.rs` + `accounts.rs` during Task 4 (the plan uses `positionId`/`avgCost`/`accountId` camelCase as Tauri expects from the existing `add_position`/`add_entry` calls).
- New-position add deliberately reuses `PositionForm` rather than extending PositionEditor with ticker search (DRY: the search+nudge already works); PositionEditor handles the existing-position gestures.
- `lastCash` extracted once into `utils/cash.ts`, used by both PositionForm and ComptesDetailPage.
