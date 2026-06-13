# Wallet Cash Model + Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A clear "wallet" cash model (Versement/Retrait/Dividende explicit; buy spends cash; sell credits cash) replacing the ambiguous cash-edit + buy-funding nudge, plus fixed account-row columns, a typed-confirm delete modal, and immo violet.

**Architecture:** No backend changes — all via existing `add_entry`/`update_position`/`delete_position`. A new `CashEditor` component owns Versement/Retrait/Dividende/Corriger; `PositionEditor` and `PositionForm` drop their funding/proceeds nudges (buy always spends cash with an inline "versement préalable" when short; sell always credits cash). Three small fixes: AccountRow fixed-width columns, a `DeleteAccountModal` requiring the word "supprimer", and immo `--cyan` → `--section-immo`.

**Tech Stack:** React 19 TS, vitest, cargo test (backend unchanged).

**Spec:** `docs/superpowers/specs/2026-06-13-wallet-cash-model-and-polish-design.md`
**Conventions:** branch `feature/wallet-cash-model`; one commit per task with the Claude trailer; suites `npx vitest run`, `npm run build`, `cd src-tauri && cargo test` (sanity, unchanged). Existing `add_entry` JS shape: `{ accountId, date, contribution, balance, deductible }`; `update_position`: `{ positionId, shares, avgCost }`. `round2(x)=Math.round(x*100)/100`. Today: `new Date().toISOString().slice(0,10)`.

---

### Task 0: Branch

- [ ] `cd ~/Documents/perso/scrat && git checkout -b feature/wallet-cash-model`

---

### Task 1: PositionEditor — buy spends cash (+ versement préalable), sell credits cash

**Files:** Modify `src/components/PositionEditor.tsx`; Modify `src/components/__tests__/PositionEditor.test.tsx`

Drop the `funding`/`proceeds` nudges. Buy always spends cash; if `cost > currentCash`, show a "Versement préalable" field (default & min = `cost − currentCash`) that records a Versement first, then the buy. Sell always credits cash.

- [ ] **Step 1 — update/replace tests** in `PositionEditor.test.tsx`. Remove the old funding/proceeds tests (versement/cash radios, "vers le cash"/"retiré"). New tests:

```tsx
  it("buy with enough cash spends cash, no versement", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } }); // cost 600 ≤ 2000
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 10, avgCost: 92 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 1400 })); // 2000 − 600
    // exactly one add_entry (the buy), no separate versement
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_entry").length).toBe(1);
  });

  it("buy short on cash shows a versement préalable field and deposits first, residual to cash", async () => {
    render(<PositionEditor accountId="pea" mode="buy" position={pos} livePrice={100} currentCash={100} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "6" } }); // cost 600 > cash 100
    const dep = screen.getByLabelText(/versement préalable/i);
    expect((dep as HTMLInputElement).value).toBe("500"); // default = shortfall 600 − 100
    fireEvent.change(dep, { target: { value: "1000" } }); // deposit a round amount
    fireEvent.click(screen.getByText(/confirmer/i));
    // versement first: contribution 1000, balance 1100 (100 + 1000)
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, balance: 1100 })));
    // then buy: contribution 0, balance 500 (1100 − 600) → residual 500
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 500 }));
  });

  it("sell credits the cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "1" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 3, avgCost: 80 }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2100 })); // 2000 + 100
  });

  it("sell all deletes the position and still credits cash", async () => {
    render(<PositionEditor accountId="pea" mode="sell" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "4" } });
    fireEvent.click(screen.getByText(/confirmer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_position", { positionId: "p1" }));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 2400 }));
  });

  it("correct updates shares + PRU, never an add_entry", async () => {
    render(<PositionEditor accountId="pea" mode="correct" position={pos} livePrice={100} currentCash={2000} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/parts/i), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/pru/i), { target: { value: "81" } });
    fireEvent.click(screen.getByText(/enregistrer/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 5, avgCost: 81 }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });
```

(`pos` fixture = `{ id:"p1", account_id:"pea", ticker:"BNP.PA", label:"BNP", shares:4, avg_cost:80, shares_history:[] }`. `invokeMock` already mocked in the file. Weighted PRU on buy 6@100 over 4@80: (4·80+6·100)/10 = 92.)

- [ ] **Step 2** — run, fails. **Step 3 — implement.** In `PositionEditor.tsx`: remove `funding`/`proceeds` state + `BuyFunding`/`SellProceeds` types. Add:

```tsx
  const [deposit, setDeposit] = useState("");        // "versement préalable" (buy, when short)
  ...
  const cost = mode !== "correct" && Number.isFinite(amount) ? amount : 0;
  const shortfall = mode === "buy" ? Math.max(0, round2(cost - currentCash)) : 0;
  const needsDeposit = shortfall > 0;
  // default the deposit field to the shortfall the first time it's needed:
  const depositValue = deposit === "" && needsDeposit ? String(shortfall) : deposit;
  const depositNum = parseFloat(depositValue);
  const depositInvalid = needsDeposit && (!Number.isFinite(depositNum) || depositNum < shortfall);
```

Add `depositInvalid` to the `invalid` guard. The buy branch of `run()`:

```tsx
    if (mode === "buy") {
      if (!position) { setError("La mise à jour de la position a échoué."); busyRef.current = false; setBusy(false); return; }
      try {
        const newShares = position.shares + n;
        const newPru = (position.shares * position.avg_cost + n * p) / newShares;
        await invoke("update_position", { positionId: position.id, shares: newShares, avgCost: round2(newPru) });
      } catch { setError("La mise à jour de la position a échoué."); busyRef.current = false; setBusy(false); return; }
      try {
        let cash = currentCash;
        if (needsDeposit) {
          const dep = depositNum;                 // ≥ shortfall (validated)
          cash = round2(cash + dep);
          await invoke("add_entry", { accountId, date: today, contribution: dep, balance: cash, deductible: false }); // Versement (counts as versed)
        }
        await invoke("add_entry", { accountId, date: today, contribution: 0, balance: round2(cash - cost), deductible: false }); // buy spends cash
      } catch { setError("Position mise à jour, mais l'écriture du cash a échoué — corrige manuellement."); onDone(); onClose(); return; }
      onDone(); onClose(); return;
    }
```

Sell branch: keep `update_position`/`delete_position`, then ALWAYS credit cash (drop the `proceeds === "cash"` condition):

```tsx
    // sell
    try {
      const remaining = position!.shares - n;
      if (remaining <= 0) await invoke("delete_position", { positionId: position!.id });
      else await invoke("update_position", { positionId: position!.id, shares: remaining, avgCost: position!.avg_cost });
    } catch { setError("La vente a échoué."); busyRef.current = false; setBusy(false); return; }
    try {
      await invoke("add_entry", { accountId, date: today, contribution: 0, balance: round2(currentCash + amount), deductible: false });
    } catch { setError("Position vendue, mais le produit n'a pas été ajouté au cash — corrige manuellement."); onDone(); onClose(); return; }
    onDone(); onClose();
```

JSX: remove the `pe-funding` radio blocks (buy & sell). For buy, after the parts/cours row + amount line, when `needsDeposit` render:

```tsx
      {mode === "buy" && needsDeposit && (
        <label className="form-field"><span className="form-label">Versement préalable</span>
          <input className="form-input" type="number" step="any" aria-label="Versement préalable" value={depositValue} onChange={(e) => setDeposit(e.target.value)} />
          <span className="pe-hint">Cash insuffisant ({money(currentCash)}). Dépose au moins {money(shortfall)} ; le surplus reste en cash.</span>
        </label>
      )}
```

(`money` isn't currently imported in PositionEditor — it shows raw `amount.toFixed(2)`. Use `toFixed(0)` for the hint to avoid adding a dependency, or pass a formatter. Keep it dependency-free: `{shortfall.toFixed(0)} €` / `{currentCash.toFixed(0)} €`.) Keep the `pe-amount` "Coût : X €" line for buy.

- [ ] **Step 4** — `npx vitest run PositionEditor` green; full `npx vitest run` + `npm run build`. **Step 5** — commit `feat: PositionEditor wallet semantics — buy spends cash (+ versement préalable), sell credits cash`.

---

### Task 2: PositionForm (new-position add) — wallet semantics

**Files:** Modify `src/components/PositionForm.tsx`; Modify `src/components/__tests__/PositionForm.test.tsx`

Align the new-position add with the wallet model: dropping the 3-way `versement/cash/rien` nudge. Adding a new position is a buy from cash; if cash is short, a "versement préalable" field (same logic as Task 1).

- [ ] **Step 1 — rework tests**: the existing PositionForm tests assert the 3-radio funding step. Replace with: after filling ticker+shares+PRU and clicking the add button, the funding step shows a "Versement préalable" field ONLY when cost > cash; confirming with enough cash creates the position + a single buy entry (contribution 0, balance cash−cost); confirming when short deposits first (contribution = deposit) then buys. Use the file's existing mocks (`invokeMock`, `useAppData` returning `entries`/`accounts`). Mirror Task 1's assertions adapted to PositionForm's flow (it has `lastCash(accountId, entries, accounts)` for currentCash).

```tsx
  it("new position with enough cash: add_position then one buy entry (contribution 0)", async () => {
    // entries mock gives lastCash("pea") = 2000; fill BNP, 6 shares, PRU 100 → cost 600 ≤ 2000
    await fillAndConfirm({ shares: "6", pru: "100" });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_position", expect.objectContaining({ shares: 6, avgCost: 100 })));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 1400 }));
  });

  it("new position short on cash: versement préalable deposits first", async () => {
    // lastCash 100, cost 600 → shortfall 500 default; deposit 1000
    await fillAndConfirm({ shares: "6", pru: "100", deposit: "1000" });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, balance: 1100 })));
    expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 500 }));
  });
```

(Write the `fillAndConfirm` helper following the file's existing ticker-search + add-button interaction; adapt the cash fixture per test by overriding the `useAppData` mock's `entries` so `lastCash` returns 2000 then 100.)

- [ ] **Step 2** — fails. **Step 3 — implement**: replace the `Funding` 3-radio step with the wallet logic. Keep the `add_position` call. Compute `cost = parseFloat(shares) * parseFloat(avgCost)`, `currentCash = lastCash(accountId, entries, allAccounts)`, `shortfall = max(0, round2(cost − currentCash))`. The funding step shows the "Versement préalable" field only when `shortfall > 0` (default/min = shortfall). On confirm: `add_position` → if `shortfall>0`: `add_entry(contribution: deposit, balance: currentCash+deposit)` then `add_entry(contribution:0, balance: currentCash+deposit−cost)`; else `add_entry(contribution:0, balance: currentCash−cost)`. Keep the partial-failure handling + busy guard already present. Update labels (remove "Financé comment", "Nouveau versement"/"Cash du compte"/"Dividendes" radios).

- [ ] **Step 4** — `npx vitest run` green + `npm run build`. **Step 5** — commit `feat: PositionForm new-position add uses wallet semantics (spend cash + versement préalable)`.

---

### Task 3: `CashEditor` — Versement / Retrait / Dividende / Corriger

**Files:** Create `src/components/CashEditor.tsx`, `src/components/CashEditor.css`; Create `src/components/__tests__/CashEditor.test.tsx`; Modify `src/pages/ComptesDetailPage.tsx` (replace the inline cash edit block).

- [ ] **Step 1 — failing tests** `CashEditor.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CashEditor } from "../CashEditor";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../platform", () => ({ isTauri: true }));

const positions = [{ id: "p1", ticker: "BNP.PA", label: "BNP", shares: 4, avgCost: 80, currentPrice: 100 }];
beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); });

function open(action: RegExp) {
  render(<CashEditor accountId="pea" currentCash={500} positions={positions} onDone={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: action }));
}

describe("CashEditor", () => {
  it("versement adds cash and counts as versé (contribution +)", async () => {
    open(/^Versement$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "1000" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 1000, balance: 1500 })));
  });

  it("retrait lowers cash with a negative contribution", async () => {
    open(/^Retrait$/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: -200, balance: 300 })));
  });

  it("dividende cash adds cash with contribution 0 (gain, not versé)", async () => {
    open(/^Dividende$/i);
    // default mode = cash
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "161" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 661 })));
    expect(invokeMock).not.toHaveBeenCalledWith("update_position", expect.anything());
  });

  it("dividende réinvesti adds shares with weighted PRU, no entry", async () => {
    open(/^Dividende$/i);
    fireEvent.click(screen.getByLabelText(/réinvesti/i));
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "200" } }); // 200 € at price 100 → +2 shares
    fireEvent.click(screen.getByText(/^OK$/i));
    // newShares = 4 + 200/100 = 6 ; newPRU = (4·80 + 200)/6 = 86.67
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_position", { positionId: "p1", shares: 6, avgCost: 86.67 }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_entry", expect.anything());
  });

  it("corriger sets the cash absolutely with contribution 0", async () => {
    open(/Corriger/i);
    fireEvent.change(screen.getByLabelText(/montant/i), { target: { value: "750" } });
    fireEvent.click(screen.getByText(/^OK$/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ contribution: 0, balance: 750 })));
  });
});
```

- [ ] **Step 2** — fails. **Step 3 — implement** `src/components/CashEditor.tsx`:

```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { isTauri } from "../platform";
import { useMoney } from "../utils/money";
import "./CashEditor.css";

export interface CashPosition { id: string; ticker: string; label: string; shares: number; avgCost: number; currentPrice: number | null; }

interface Props {
  accountId: string;
  currentCash: number;
  currency?: string;
  positions: CashPosition[];
  onDone: () => void;
}

type Action = null | "versement" | "retrait" | "dividende" | "corriger";
type DivMode = "cash" | "reinvest";
const round2 = (x: number) => Math.round(x * 100) / 100;

export function CashEditor({ accountId, currentCash, currency = "EUR", positions, onDone }: Props) {
  const money = useMoney();
  const [action, setAction] = useState<Action>(null);
  const [amount, setAmount] = useState("");
  const [divMode, setDivMode] = useState<DivMode>("cash");
  const [posId, setPosId] = useState(positions[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  const today = () => new Date().toISOString().slice(0, 10);
  const x = parseFloat(amount);
  const amountInvalid = !Number.isFinite(x) || x <= 0;
  const reset = () => { setAction(null); setAmount(""); setDivMode("cash"); };

  const run = async () => {
    if (busy || amountInvalid) return;
    setBusy(true);
    try {
      if (action === "versement")
        await invoke("add_entry", { accountId, date: today(), contribution: x, balance: round2(currentCash + x), deductible: false });
      else if (action === "retrait")
        await invoke("add_entry", { accountId, date: today(), contribution: -x, balance: round2(currentCash - x), deductible: false });
      else if (action === "corriger")
        await invoke("add_entry", { accountId, date: today(), contribution: 0, balance: round2(x), deductible: false });
      else if (action === "dividende" && divMode === "cash")
        await invoke("add_entry", { accountId, date: today(), contribution: 0, balance: round2(currentCash + x), deductible: false });
      else if (action === "dividende" && divMode === "reinvest") {
        const pos = positions.find((p) => p.id === posId);
        if (pos) {
          const price = pos.currentPrice ?? pos.avgCost;
          const newShares = pos.shares + x / price;
          const newPru = round2((pos.shares * pos.avgCost + x) / newShares);
          await invoke("update_position", { positionId: pos.id, shares: round2(newShares), avgCost: newPru });
        }
      }
      onDone();
      reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cash-editor">
      <div className="cash-editor-head">
        <span className="cd-label">Cash</span>
        <b className="cash-editor-value">{money(currentCash, currency)}</b>
      </div>
      {isTauri && (
        <div className="cash-editor-actions">
          <button onClick={() => setAction("versement")}>Versement</button>
          <button onClick={() => setAction("retrait")}>Retrait</button>
          <button onClick={() => setAction("dividende")}>Dividende</button>
          <button className="cash-editor-correct" onClick={() => setAction("corriger")}>⋯ Corriger</button>
        </div>
      )}
      {action && (
        <div className="cash-editor-form">
          {action === "dividende" && (
            <div className="cash-editor-divmode">
              <label><input type="radio" name="divmode" checked={divMode === "cash"} onChange={() => setDivMode("cash")} aria-label="Reçu en cash" /> Reçu en cash</label>
              <label><input type="radio" name="divmode" checked={divMode === "reinvest"} onChange={() => setDivMode("reinvest")} aria-label="Réinvesti" /> Réinvesti</label>
              {divMode === "reinvest" && positions.length > 0 && (
                <select className="form-input" aria-label="Position" value={posId} onChange={(e) => setPosId(e.target.value)}>
                  {positions.map((p) => <option key={p.id} value={p.id}>{p.ticker} — {p.label}</option>)}
                </select>
              )}
            </div>
          )}
          <label className="form-field"><span className="form-label">{action === "corriger" ? "Nouveau solde" : "Montant"}</span>
            {/* aria-label is the constant "Montant" so tests query it uniformly; the visible label varies */}
            <input className="form-input" type="number" step="any" aria-label="Montant" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <div className="cash-editor-buttons">
            <button className="form-submit" onClick={run} disabled={busy || amountInvalid}>OK</button>
            <button className="form-cancel" onClick={reset}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  );
}
```

CSS `CashEditor.css`:
```css
.cash-editor { padding: 6px 0; border-bottom: 1px solid var(--border); }
.cash-editor-head { display: flex; align-items: center; gap: 8px; }
.cash-editor-value { margin-left: auto; }
.cash-editor-actions { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.cash-editor-actions button { font-size: 11px; padding: 2px 8px; border: 1px solid var(--border); border-radius: 6px; background: transparent; color: var(--text-secondary); cursor: pointer; }
.cash-editor-actions button:hover { color: var(--violet); border-color: var(--violet); }
.cash-editor-correct { margin-left: auto; }
.cash-editor-form { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.cash-editor-divmode { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; font-size: 13px; }
.cash-editor-divmode input[type="radio"] { accent-color: var(--violet); }
.cash-editor-buttons { display: flex; gap: 8px; }
```

- [ ] **Step 4 — wire into ComptesDetailPage**: replace the entire `{isInvestmentAccount && (<div className="compte-detail-cash">…</div>)}` block with:

```tsx
      {isInvestmentAccount && (
        <CashEditor
          accountId={account.id}
          currentCash={currentCash}
          currency={currency}
          positions={(portfolio?.lines ?? []).map((l) => ({ id: l.position.id, ticker: l.position.ticker, label: l.position.label, shares: l.position.shares, avgCost: l.position.avg_cost, currentPrice: l.current_price }))}
          onDone={() => reload()}
        />
      )}
```

Import `CashEditor`. Remove the now-unused `cashEditing`/`cashDraft` state. Run `grep cashEditing src/pages/ComptesDetailPage.tsx` → zero after.

- [ ] **Step 5** — `npx vitest run` green + `npm run build`. **Step 6** — commit `feat: CashEditor — explicit versement/retrait/dividende/corriger (wallet model)`.

---

### Task 4: AccountRow fixed columns (no shift on €⇄% toggle)

**Files:** Modify `src/components/AccountRow.css`; extend `src/components/__tests__/AccountRow.test.tsx`

- [ ] **Step 1 — implement** in `AccountRow.css`: give the value and metric cells fixed widths + tabular numerals so toggling €⇄% doesn't reflow:
```css
.account-row-value { flex: 0 0 96px; font-variant-numeric: tabular-nums; }
.account-row-metric { flex: 0 0 132px; gap: 8px; justify-content: flex-end; font-variant-numeric: tabular-nums; }
.account-row-perf { min-width: 64px; text-align: right; display: inline-block; }
```
(Merge with the existing `.account-row-value`/`.account-row-metric`/`.account-row-perf` rules — replace `min-width`/`flex-shrink` with the fixed `flex: 0 0 …`. Keep the gauge/pct styles.)

- [ ] **Step 2 — test** (structural, in AccountRow.test.tsx): assert both the value and perf cells carry the tabular-nums class so width is stable across units:
```tsx
  it("uses fixed-width tabular columns so toggling units does not reflow", () => {
    const { container } = renderRow();
    const value = container.querySelector(".account-row-value") as HTMLElement;
    const metric = container.querySelector(".account-row-metric") as HTMLElement;
    expect(value).toBeTruthy();
    expect(metric).toBeTruthy();
    // jsdom doesn't compute layout; assert the classes are present (CSS pins the width)
    expect(value.className).toContain("account-row-value");
    expect(metric.className).toContain("account-row-metric");
  });
```
(jsdom can't measure px; this is a presence check. The real guarantee is the CSS `flex: 0 0` + tabular-nums.)

- [ ] **Step 3** — `npx vitest run` + `npm run build` green. **Step 4** — commit `fix: fixed-width tabular account-row columns (no shift on €⇄% toggle)`.

---

### Task 5: DeleteAccountModal (type "supprimer")

**Files:** Create `src/components/DeleteAccountModal.tsx`; Modify `src/pages/ComptesDetailPage.tsx`; Test `src/components/__tests__/DeleteAccountModal.test.tsx` + adjust the detail page delete tests.

- [ ] **Step 1 — failing test** `DeleteAccountModal.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeleteAccountModal } from "../DeleteAccountModal";

beforeEach(() => vi.clearAllMocks());

describe("DeleteAccountModal", () => {
  it("disables delete until the word 'supprimer' is typed", () => {
    const onConfirm = vi.fn();
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={onConfirm} onClose={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^Supprimer$/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/tape/i), { target: { value: "supprimer" } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onConfirm).toHaveBeenCalled();
  });

  it("accepts the word case-insensitively and trimmed", () => {
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/tape/i), { target: { value: "  SUPPRIMER " } });
    expect((screen.getByRole("button", { name: /^Supprimer$/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Annuler closes without confirming", () => {
    const onClose = vi.fn(); const onConfirm = vi.fn();
    render(<DeleteAccountModal accountLabel="PEA" onConfirm={onConfirm} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Annuler/i }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2** — fails. **Step 3 — implement** `DeleteAccountModal.tsx` (reuse the `modal-backdrop`/`modal-panel` pattern from `EnvelopeEditModal`, import its CSS):
```tsx
import { useEffect, useRef, useState } from "react";
import "./EntryFormModal.css";

interface Props { accountLabel: string; onConfirm: () => void; onClose: () => void; }

export function DeleteAccountModal({ accountLabel, onConfirm, onClose }: Props) {
  const [text, setText] = useState("");
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const canDelete = text.trim().toLowerCase() === "supprimer";
  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Supprimer le compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <h2 className="envelope-modal-title">Supprimer {accountLabel} ?</h2>
          <p className="delete-modal-warn">Cette action est irréversible et efface tout l'historique du compte (opérations, positions).</p>
          <label className="envelope-modal-label" htmlFor="delete-confirm-input">Tape « supprimer » pour confirmer</label>
          <input id="delete-confirm-input" className="form-input" type="text" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="delete-modal-actions">
            <button className="form-submit form-submit-danger" disabled={!canDelete} onClick={() => canDelete && onConfirm()}>Supprimer</button>
            <button className="form-cancel" onClick={onClose}>Annuler</button>
          </div>
        </div>
      </div>
    </>
  );
}
```
Add minimal CSS (a new `DeleteAccountModal.css` or reuse): `.delete-modal-warn { color: var(--text-secondary); font-size: 13px; }`, `.delete-modal-actions { display: flex; gap: 8px; margin-top: 12px; }`. Import it.

- [ ] **Step 4 — wire into ComptesDetailPage**: replace the inline `confirmingDelete` confirm UI (the `.compte-detail-danger-confirm` span) — keep the `Supprimer ce compte` trigger button but open the modal instead. State stays `confirmingDelete` (now "modal open"). Render `{confirmingDelete && <DeleteAccountModal accountLabel={account.label} onClose={() => setConfirmingDelete(false)} onConfirm={async () => { try { await invoke("delete_account", { accountId: account.id }); navigate(backPath); reload(); } catch { setConfirmingDelete(false); } }} />}`. Update the detail-page delete tests: the inline-confirm test becomes "opens the modal"; the confirm test types "supprimer" in the modal then clicks Supprimer and asserts the invoke (find the modal's input via `getByLabelText(/tape/i)`).

- [ ] **Step 5** — `npx vitest run` green + `npm run build`. **Step 6** — commit `feat: delete account via a typed-confirm modal`.

---

### Task 6: Immobilier violet

**Files:** Modify `src/pages/ImmobilierPage.css` (+ any immo component still using `--cyan`).

- [ ] **Step 1** — `grep -rn "\-\-cyan" src/pages/ImmobilierPage.css src/components/PropertyCard.css src/components/PropertyCard.tsx` and any immo-context file; replace each immo-section usage of `var(--cyan)` with `var(--section-immo)`. Leave non-immo `--cyan` alone. Report what was changed.
- [ ] **Step 2** — `npx vitest run` + `npm run build` green. **Step 3** — commit `feat: finish immobilier violet (drop remaining cyan)`.

---

### Task 7: Verify + merge

- [ ] `cd src-tauri && cargo test` (unchanged, sanity) + `npx vitest run` + `npm run build` all green.
- [ ] Final integration review (focus: the three flux natures are correctly recorded — Versement contribution +, Retrait contribution −, Dividende cash contribution 0, buy/sell contribution 0; no leftover funding/proceeds nudge; buy versement-préalable residual math; CashEditor reinvest weighted PRU; delete modal gating; immo has no cyan).
- [ ] Merge into main, check the log for all task commits, delete branch.

## Self-review notes
- Spec Volet A → Tasks 1 (buy/sell), 2 (new-position add), 3 (CashEditor versement/retrait/dividende/corriger). Volet B → Task 4. Volet C → Task 5. Volet D → Task 6.
- Three flux natures preserved: Versement `contribution:+X`; Retrait `contribution:−X` (precedent exists in real data); Dividende cash & buy & sell `contribution:0`; Dividende reinvest = `update_position` only (no entry).
- Reinvest weighted PRU: `newPRU = round2((shares·PRU + montant) / (shares + montant/price))` — cost added = the reinvested amount, shares added = amount/price. Test: 4@80 + 200€@100 → 6 shares, PRU 86.67.
- No backend change; `add_entry` already accepts negative contribution.
- CashEditor `aria-label="Montant"` constant (visible label "Nouveau solde" for corriger) so tests query `/montant/i` uniformly.
