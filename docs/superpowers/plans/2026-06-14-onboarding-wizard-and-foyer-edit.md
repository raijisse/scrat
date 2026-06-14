# Onboarding Wizard + Foyer Edit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a first-run setup wizard (welcome → accounts → optional foyer → optional long-term objective) that fires only for untouched-demo profiles, and restore the ability to create/edit the foyer fiscal from PER account pages (currently editable nowhere).

**Architecture:** A full-screen `OnboardingWizard` overlay mounts in `AppOverlays`, gated by a derived `showOnboarding` (untouched-demo heuristic + per-profile localStorage flag). It composes the lot-B+ account components (with a no-navigate `AccountForm` variant) + `HouseholdModal` + a small objective form. Separately, `set_household`/`delete_household` get web routes and `FoyerPanel` gains an edit affordance on PER detail pages (single shared `households.json` → edits propagate everywhere).

**Tech Stack:** Tauri 2 (Rust) backend, React 19 + TypeScript, vitest + cargo test.

---

## File structure

- `src-tauri/src/web_server.rs` (modify) — `POST /api/household`, `DELETE /api/household/{id}` (households are global — no profile in path).
- `src/web-api.ts` (modify) — `setHousehold`, `deleteHousehold`.
- `src/main.tsx` (modify) — dispatch cases.
- `src/components/AccountForm.tsx` (modify) — optional `onCreated?` prop (no-navigate variant).
- `src/components/FoyerPanel.tsx` (modify) — optional `onEdit?` prop → ✎ button.
- `src/pages/ComptesDetailPage.tsx` (modify) — foyer create/edit affordance on PER accounts (HouseholdModal).
- `src/utils/onboarding.ts` (create) — `isUntouchedDemo`, per-profile done-flag helpers.
- `src/components/OnboardingWizard.tsx` + `.css` (create) — the overlay + 4-step state machine.
- `src/components/OnboardingGate.tsx` (create) — gates the wizard on detection.
- `src/App.tsx` (modify) — mount `<OnboardingGate />` in the provider tree.

---

## Task 1: Web routes for `set_household` / `delete_household`

**Files:** Modify `src-tauri/src/web_server.rs`, `src/web-api.ts`, `src/main.tsx`.

The Tauri commands already exist (`src-tauri/src/commands/tax.rs`): `set_household(_state, household: Household)` (invoke shape `{ household }`) and `delete_household(_state, household_id: String)`. Both ignore profile (households are global in `households.json`). `get_households` already ships via `/api/all`. No Rust test needed here (the commands + `validate_household` are already tested); the web layer is exercised by the TS tests in later tasks.

- [ ] **Step 1: Add the web handlers + routes** — in `src-tauri/src/web_server.rs`:

Add a payload struct near the other payloads:
```rust
#[derive(Deserialize)]
struct SetHouseholdPayload {
    household: storage::Household,
}
```
Add handlers near the other `post_*` handlers:
```rust
async fn post_household(
    Json(payload): Json<SetHouseholdPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    crate::commands::tax::validate_household(&payload.household).map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let mut hh = storage::load_households().map_err(storage_err)?;
    if let Some(existing) = hh.households.iter_mut().find(|h| h.id == payload.household.id) {
        *existing = payload.household;
    } else {
        hh.households.push(payload.household);
    }
    storage::save_households(&hh).map_err(storage_err)?;
    Ok(Json(true))
}

async fn delete_household_handler(
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let mut hh = storage::load_households().map_err(storage_err)?;
    hh.households.retain(|h| h.id != id);
    storage::save_households(&hh).map_err(storage_err)?;
    Ok(Json(true))
}
```
Register the routes (households are global — no `{profile}` segment):
```rust
        .route("/api/household", post(post_household))
        .route("/api/household/{id}", axum::routing::delete(delete_household_handler))
```
(Verify `storage::Household`, `storage::load_households`, `storage::save_households`, and `crate::commands::tax::validate_household` are accessible — `validate_household` is `pub` in tax.rs. If `Household` isn't re-exported from `storage`, import it from wherever the other handlers get their types and adjust the payload type accordingly.)

- [ ] **Step 2: Verify the backend compiles**

Run: `cd src-tauri && cargo test`
Expected: all green (no behavior change to existing tests).

- [ ] **Step 3: Add the web-api fns** — in `src/web-api.ts` (ensure `Household` is imported from `./types`):
```ts
export function setHousehold(household: Household): Promise<boolean> {
  return postJson(`/api/household`, { household });
}

export function deleteHousehold(householdId: string): Promise<boolean> {
  return fetch(`${API}/api/household/${householdId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}
```

- [ ] **Step 4: Add the dispatch cases** — in `src/main.tsx`, near the other cases:
```ts
        case "set_household":
          return api.setHousehold(args!.household);
        case "delete_household":
          return api.deleteHousehold(args!.householdId);
```

- [ ] **Step 5: Verify + commit**

Run: `npm run build` (clean) ; `cd src-tauri && cargo test` (green).
```bash
git add src-tauri/src/web_server.rs src/web-api.ts src/main.tsx
git commit -m "feat: web routes for set_household/delete_household (foyer parity)"
```

---

## Task 2: `AccountForm` no-navigate variant (`onCreated?`)

**Files:** Modify `src/components/AccountForm.tsx`, `src/components/__tests__/AccountForm.test.tsx`.

- [ ] **Step 1: Add the failing test** — append inside the `describe("AccountForm", …)` block in `src/components/__tests__/AccountForm.test.tsx`:
```tsx
  it("when onCreated is provided, calls it and does NOT navigate (stays put)", async () => {
    const onCreated = vi.fn();
    render(<AccountForm section="livrets" onClose={vi.fn()} onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon Livret" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "new-id" })));
    expect(navigate).not.toHaveBeenCalled();
    // form reset so the user can add another
    expect((screen.getByLabelText("Libellé") as HTMLInputElement).value).toBe("");
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/AccountForm.test.tsx`
Expected: FAIL — `onCreated` not a prop / navigate still called.

- [ ] **Step 3: Implement** — in `src/components/AccountForm.tsx`:

Add `onCreated?` to the Props interface:
```tsx
interface Props {
  section: "investissements" | "livrets";
  onClose: () => void;
  onCreated?: (account: Account) => void;
}
```
Destructure it: `export function AccountForm({ section, onClose, onCreated }: Props) {`.
In `submit`, after `const created = await invoke<Account>("add_account", {…})` and `await reload()`, branch:
```tsx
      await reload();
      if (onCreated) {
        onCreated(created);
        // reset so the user can add another without leaving the wizard
        setLabel(""); setBalance(""); setTarget(""); setOpeningDate("");
        setBusy(false);
        return;
      }
      onClose();
      navigate(`/comptes/${created.id}`);
```

- [ ] **Step 4: Run the test**

Run: `npx vitest run src/components/__tests__/AccountForm.test.tsx`
Expected: PASS (all, incl. the existing navigate-on-default test).

- [ ] **Step 5: Commit**

```bash
git add src/components/AccountForm.tsx src/components/__tests__/AccountForm.test.tsx
git commit -m "feat: AccountForm onCreated variant (no navigation, for the wizard)"
```

---

## Task 3: Foyer create/edit on PER account pages

**Files:** Modify `src/components/FoyerPanel.tsx`, `src/pages/ComptesDetailPage.tsx`, `src/pages/__tests__/ComptesDetailPage.test.tsx`.

- [ ] **Step 1: Add the failing tests** — append inside the `describe("ComptesDetailPage", …)` block in `src/pages/__tests__/ComptesDetailPage.test.tsx`:
```tsx
  it("shows an Éditer le foyer affordance on a PER account that has a household", () => {
    // baseAppData must include a PER account "per" + a household whose declarant is currentProfile.
    renderAt("per");
    expect(screen.getByRole("button", { name: /Éditer le foyer/i })).toBeInTheDocument();
  });

  it("shows a Configurer mon foyer button on a PER account with no household", () => {
    mockAppData = { ...baseAppData, households: [] } as unknown as typeof baseAppData;
    renderAt("per");
    expect(screen.getByRole("button", { name: /Configurer mon foyer/i })).toBeInTheDocument();
  });
```
(READ the test file first. Ensure `baseAppData.accounts` has a `per` account `{ id: "per", label: "PER", initial_balance: 0, target: 6000, color: "#fff", target_history: {}, category: "retirement", envelope_type: "per" }` + a `projection.per_account` entry for it, and `baseAppData.households` has `[{ id: "h1", label: "Mon foyer", parts: 2, declarants: [{ profile_id: "regis", taxable_income: 40000 }] }]` with `currentProfile: "regis"`, plus a `taxSavings` entry `{ household_id: "h1", total_deductible: 0, total_saving: 0, per_declarant: [], marginal_rate: 0, complete: true }` so `FoyerPanel` renders. Adapt to the real fixture.)

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx`
Expected: FAIL — no foyer edit/configure buttons.

- [ ] **Step 3: Add `onEdit?` to `FoyerPanel`** — in `src/components/FoyerPanel.tsx`:

Add to Props: `onEdit?: () => void;` and destructure it. In BOTH the `!saving.complete` branch and the main `return`, add an edit button in the header. For the incomplete branch, change it to:
```tsx
  if (!saving.complete) {
    return (
      <section className="foyer-panel foyer-incomplete">
        <header className="foyer-head">
          <span className="foyer-title">{household.label} — économie d'impôt</span>
          {onEdit && <button className="edit-btn" aria-label="Éditer le foyer" onClick={onEdit}>✎</button>}
        </header>
        <p className="foyer-hint">À compléter : renseigne le revenu et les parts du foyer.</p>
      </section>
    );
  }
```
In the main `return`'s `<header className="foyer-head">`, after the couple toggle, add:
```tsx
        {onEdit && <button className="edit-btn" aria-label="Éditer le foyer" onClick={onEdit}>✎</button>}
```

- [ ] **Step 4: Wire the affordance in `ComptesDetailPage.tsx`**:

Add the import + state:
```tsx
import { HouseholdModal } from "../components/HouseholdModal";
```
```tsx
  const [foyerEditing, setFoyerEditing] = useState(false);
```
Replace the existing foyer block (`{account.envelope_type === "per" && perHousehold && perSaving && (…)}`) with a block that always offers an affordance on PER accounts:
```tsx
      {account.envelope_type === "per" && (
        <div className="compte-detail-foyer">
          {perHousehold && perSaving ? (
            <FoyerPanel
              household={perHousehold}
              saving={perSaving}
              ceiling={ceilingStatus.find((c) => c.household_id === perHousehold.id)}
              profiles={profiles}
              currency={currency}
              onEdit={() => setFoyerEditing(true)}
            />
          ) : (
            <button className="section-page-add" onClick={() => setFoyerEditing(true)}>+ Configurer mon foyer fiscal</button>
          )}
        </div>
      )}

      {foyerEditing && (
        <HouseholdModal
          profiles={profiles}
          household={perHousehold ?? null}
          onClose={() => setFoyerEditing(false)}
          onSaved={() => { setFoyerEditing(false); reload(); }}
        />
      )}
```
(`section-page.css` is already imported on this page from lot B+ Task 6 — verify; if not, add `import "./section-page.css";`.)

- [ ] **Step 5: Run the tests + full suite**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx` (pass) ; `npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 6: Commit**

```bash
git add src/components/FoyerPanel.tsx src/pages/ComptesDetailPage.tsx src/pages/__tests__/ComptesDetailPage.test.tsx
git commit -m "feat: create/edit foyer fiscal from PER account pages (HouseholdModal)"
```

---

## Task 4: Onboarding detection (`utils/onboarding.ts`)

**Files:** Create `src/utils/onboarding.ts`, `src/utils/__tests__/onboarding.test.ts`.

- [ ] **Step 1: Write the failing test** — `src/utils/__tests__/onboarding.test.ts`:
```ts
import { describe, it, expect, beforeEach } from "vitest";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, onboardingKey } from "../onboarding";
import type { Account } from "../../types";

const demo = (id: string): Account => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account);
const SEEDED = ["livret-a", "per", "pee", "pea"].map(demo);

describe("isUntouchedDemo", () => {
  it("true for the 4 seeded accounts with no entries/positions/objective", () => {
    expect(isUntouchedDemo(SEEDED, [], [], null)).toBe(true);
  });
  it("false once there is an entry", () => {
    expect(isUntouchedDemo(SEEDED, [{ id: "e" } as never], [], null)).toBe(false);
  });
  it("false once there is a position", () => {
    expect(isUntouchedDemo(SEEDED, [], [{ id: "p" } as never], null)).toBe(false);
  });
  it("false once an objective is set", () => {
    expect(isUntouchedDemo(SEEDED, [], [], { amount: 100, target_date: null })).toBe(false);
  });
  it("false when accounts differ from the seeded set", () => {
    expect(isUntouchedDemo([demo("livret-a"), demo("custom")], [], [], null)).toBe(false);
    expect(isUntouchedDemo([demo("livret-a")], [], [], null)).toBe(false);
  });
});

describe("onboarding done flag", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips per profile", () => {
    expect(isOnboardingDone("regis")).toBe(false);
    markOnboardingDone("regis");
    expect(isOnboardingDone("regis")).toBe(true);
    expect(isOnboardingDone("eva")).toBe(false);
    expect(onboardingKey("regis")).toBe("scrat-onboarding-done.regis");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/utils/__tests__/onboarding.test.ts`
Expected: FAIL — cannot resolve `../onboarding`.

- [ ] **Step 3: Implement** — `src/utils/onboarding.ts`:
```ts
import type { Account, Entry, Position, UltimateTarget } from "../types";

// The 4 demo accounts seeded by the backend default_data().
const SEEDED_IDS = ["livret-a", "per", "pee", "pea"];

/** True when this profile's data is the untouched seeded demo (per-profile signals
 *  only — households live in a global file, so they are deliberately not checked). */
export function isUntouchedDemo(
  accounts: Account[],
  entries: Entry[],
  allPositions: Position[],
  ultimateTarget: UltimateTarget | null,
): boolean {
  return ultimateTarget == null
    && entries.length === 0
    && allPositions.length === 0
    && accounts.length === SEEDED_IDS.length
    && accounts.every((a) => SEEDED_IDS.includes(a.id));
}

export function onboardingKey(profile: string): string {
  return `scrat-onboarding-done.${profile}`;
}
export function isOnboardingDone(profile: string): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(onboardingKey(profile)) === "true";
}
export function markOnboardingDone(profile: string): void {
  localStorage.setItem(onboardingKey(profile), "true");
}
```
(Confirm `Entry`, `Position`, `UltimateTarget` are exported from `src/types.ts` — they are, used across the app.)

- [ ] **Step 4: Run the test**

Run: `npx vitest run src/utils/__tests__/onboarding.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/onboarding.ts src/utils/__tests__/onboarding.test.ts
git commit -m "feat: onboarding detection (untouched-demo heuristic + per-profile flag)"
```

---

## Task 5: `OnboardingWizard` component

**Files:** Create `src/components/OnboardingWizard.tsx`, `src/components/OnboardingWizard.css`, `src/components/__tests__/OnboardingWizard.test.tsx`.

- [ ] **Step 1: Write the failing test** — `src/components/__tests__/OnboardingWizard.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const demoAccounts: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: id === "pea" ? "pea" : "livret_a" } as unknown as Account),
);
let appData = { accounts: demoAccounts, profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload };
vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));

import { OnboardingWizard } from "../OnboardingWizard";

function renderWizard(onDone = vi.fn()) {
  return render(<MemoryRouter><OnboardingWizard onDone={onDone} /></MemoryRouter>);
}

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); });

describe("OnboardingWizard", () => {
  it("starts on the welcome step and advances to accounts", () => {
    renderWizard();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText(/Comment démarrer/i)).toBeInTheDocument();
  });

  it("'Repartir de zéro' deletes the 4 demo accounts", async () => {
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Repartir de zéro/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "pea" }));
    expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "livret-a" });
    expect(invokeMock.mock.calls.filter((c) => c[0] === "delete_account")).toHaveLength(4);
  });

  it("skipping through foyer and objective calls onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Partir des exemples/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));      // accounts → foyer
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // foyer → objective
    fireEvent.click(screen.getByRole("button", { name: /Passer|Terminer/i })); // objective → done
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("setting an objective invokes set_ultimate_target then onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Partir des exemples/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // skip foyer
    fireEvent.change(screen.getByLabelText(/Montant/i), { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_ultimate_target", expect.objectContaining({ amount: 500000 })));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/OnboardingWizard.test.tsx`
Expected: FAIL — cannot resolve `../OnboardingWizard`.

- [ ] **Step 3: Implement** — `src/components/OnboardingWizard.tsx`:
```tsx
import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import type { Account } from "../types";
import { AccountForm } from "./AccountForm";
import { AccountEditModal } from "./AccountEditModal";
import { DeleteAccountModal } from "./DeleteAccountModal";
import { HouseholdModal } from "./HouseholdModal";
import "./OnboardingWizard.css";

type Step = "welcome" | "accounts" | "foyer" | "objective";

interface Props {
  onDone: () => void;
}

export function OnboardingWizard({ onDone }: Props) {
  const { accounts, profiles, reload } = useAppData();
  const [step, setStep] = useState<Step>("welcome");
  const [mode, setMode] = useState<null | "fresh" | "examples">(null);
  const [addingSection, setAddingSection] = useState<null | "investissements" | "livrets">(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [foyerOpen, setFoyerOpen] = useState(false);
  const [objAmount, setObjAmount] = useState("");
  const [objDate, setObjDate] = useState("");
  const [busy, setBusy] = useState(false);

  const clearDemo = async () => {
    setBusy(true);
    try {
      for (const a of accounts) await invoke("delete_account", { accountId: a.id });
      await reload();
      setMode("fresh");
    } finally {
      setBusy(false);
    }
  };

  const finishObjective = async () => {
    const amount = parseFloat(objAmount);
    if (Number.isFinite(amount) && amount > 0) {
      await invoke("set_ultimate_target", { amount, targetDate: objDate || null });
      await reload();
    }
    onDone();
  };

  return (
    <>
      <div className="onboarding-overlay">
        <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Mise en place">
          {step === "welcome" && (
            <div className="onboarding-step">
              <h1 className="onboarding-title">Bienvenue dans Scrat</h1>
              <p className="onboarding-lead">
                Scrat suit la <b>performance</b> de ton épargne et la <b>progression vers tes objectifs</b> —
                de quoi rester motivé. Configurons tes comptes en deux minutes.
              </p>
              <div className="onboarding-actions">
                <button className="onboarding-primary" onClick={() => setStep("accounts")}>C'est parti</button>
              </div>
            </div>
          )}

          {step === "accounts" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Tes comptes</h2>
              {mode === null ? (
                <>
                  <p className="onboarding-lead">Les comptes affichés sont des exemples. Comment veux-tu démarrer ?</p>
                  <div className="onboarding-actions">
                    <button className="onboarding-primary" disabled={busy} onClick={clearDemo}>Repartir de zéro</button>
                    <button className="onboarding-secondary" onClick={() => setMode("examples")}>Partir des exemples et adapter</button>
                  </div>
                </>
              ) : (
                <>
                  <ul className="onboarding-account-list">
                    {accounts.map((a) => (
                      <li key={a.id} className="onboarding-account-row">
                        <span>{a.label}</span>
                        <span className="onboarding-account-actions">
                          <button className="edit-btn" aria-label={`Éditer ${a.label}`} onClick={() => setEditing(a)}>✎</button>
                          <button className="edit-btn" aria-label={`Supprimer ${a.label}`} onClick={() => setDeleting(a)}>✕</button>
                        </span>
                      </li>
                    ))}
                    {accounts.length === 0 && <li className="onboarding-empty">Aucun compte — ajoute les tiens.</li>}
                  </ul>
                  <div className="onboarding-add-row">
                    <button className="onboarding-secondary" onClick={() => setAddingSection("investissements")}>+ Compte d'investissement</button>
                    <button className="onboarding-secondary" onClick={() => setAddingSection("livrets")}>+ Livret</button>
                  </div>
                  <div className="onboarding-actions">
                    <button className="onboarding-primary" onClick={() => setStep("foyer")}>Continuer</button>
                  </div>
                </>
              )}
            </div>
          )}

          {step === "foyer" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Foyer fiscal</h2>
              <p className="onboarding-lead">Optionnel — pour estimer l'économie d'impôt de tes versements PER.</p>
              <div className="onboarding-actions">
                <button className="onboarding-secondary" onClick={() => setFoyerOpen(true)}>Configurer mon foyer</button>
                <button className="onboarding-primary" onClick={() => setStep("objective")}>Passer</button>
              </div>
            </div>
          )}

          {step === "objective" && (
            <div className="onboarding-step">
              <h2 className="onboarding-step-title">Objectif long terme</h2>
              <p className="onboarding-lead">Optionnel — un cap qui motive (ex. ton patrimoine cible).</p>
              <label className="onboarding-field">
                <span>Montant</span>
                <input className="form-input" type="number" step="any" value={objAmount} onChange={(e) => setObjAmount(e.target.value)} />
              </label>
              <label className="onboarding-field">
                <span>Date cible (optionnel)</span>
                <input className="form-input" type="date" value={objDate} onChange={(e) => setObjDate(e.target.value)} />
              </label>
              <div className="onboarding-actions">
                <button className="onboarding-secondary" onClick={onDone}>Passer</button>
                <button className="onboarding-primary" onClick={finishObjective}>Terminer</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {addingSection && (
        <AccountForm
          section={addingSection}
          onClose={() => setAddingSection(null)}
          onCreated={() => reload()}
        />
      )}
      {editing && (
        <AccountEditModal account={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      {deleting && (
        <DeleteAccountModal
          accountLabel={deleting.label}
          onClose={() => setDeleting(null)}
          onConfirm={async () => { await invoke("delete_account", { accountId: deleting.id }); setDeleting(null); reload(); }}
        />
      )}
      {foyerOpen && (
        <HouseholdModal profiles={profiles} household={null} onClose={() => setFoyerOpen(false)} onSaved={() => { setFoyerOpen(false); reload(); }} />
      )}
    </>
  );
}
```
(Keep the import set minimal — only what's used. Verify with `npm run build` that there are no unused-import/var errors.)

- [ ] **Step 4: Implement CSS** — `src/components/OnboardingWizard.css`:
```css
.onboarding-overlay {
  position: fixed;
  inset: 0;
  z-index: 150;
  background: var(--bg-primary, #0a0a14);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow-y: auto;
}
.onboarding-card {
  width: 100%;
  max-width: 460px;
  background: var(--bg-card, var(--bg-soft));
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 28px;
  box-shadow: var(--shadow-card-hover, 0 20px 60px rgba(0,0,0,0.4));
}
.onboarding-title { font-size: 22px; margin: 0 0 12px; }
.onboarding-step-title { font-size: 16px; margin: 0 0 8px; }
.onboarding-lead { color: var(--text-secondary); font-size: 14px; line-height: 1.5; margin: 0 0 20px; }
.onboarding-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px; flex-wrap: wrap; }
.onboarding-primary {
  background: var(--violet); color: var(--violet-on); border: none;
  font-family: var(--font-family); font-size: 13px; font-weight: 600;
  padding: 9px 18px; border-radius: 8px; cursor: pointer; transition: background 0.15s;
}
.onboarding-primary:hover { background: var(--violet-deep); }
.onboarding-primary:disabled { opacity: 0.5; cursor: not-allowed; }
.onboarding-secondary {
  background: transparent; color: var(--text-secondary);
  border: 1px solid var(--border); font-family: var(--font-family);
  font-size: 13px; padding: 9px 16px; border-radius: 8px; cursor: pointer; transition: all 0.15s;
}
.onboarding-secondary:hover { color: var(--violet); border-color: var(--violet); }
.onboarding-account-list { list-style: none; margin: 0 0 12px; padding: 0; }
.onboarding-account-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
.onboarding-account-actions { display: inline-flex; gap: 4px; }
.onboarding-empty { color: var(--text-secondary); font-size: 13px; padding: 8px 0; }
.onboarding-add-row { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.onboarding-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; margin-bottom: 12px; color: var(--text-secondary); }
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run src/components/__tests__/OnboardingWizard.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/components/OnboardingWizard.tsx src/components/OnboardingWizard.css src/components/__tests__/OnboardingWizard.test.tsx
git commit -m "feat: OnboardingWizard (welcome → comptes → foyer → objectif)"
```

---

## Task 6: `OnboardingGate` + mount in App (gated by detection)

**Files:** Create `src/components/OnboardingGate.tsx`, `src/components/__tests__/OnboardingGate.test.tsx`; Modify `src/App.tsx`.

A small gate component (its own file, so the test doesn't import the whole `App` module graph) decides whether to render the wizard.

- [ ] **Step 1: Write the failing test** — `src/components/__tests__/OnboardingGate.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const reload = vi.fn();
const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
let data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));

import { OnboardingGate } from "../OnboardingGate";

beforeEach(() => { localStorage.clear(); });

describe("OnboardingGate", () => {
  it("renders the wizard for an untouched-demo profile without the done flag", () => {
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.getByText(/Bienvenue dans Scrat/i)).toBeInTheDocument();
  });
  it("does not render the wizard once the done flag is set", () => {
    localStorage.setItem("scrat-onboarding-done.regis", "true");
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });
  it("does not render the wizard when data is not untouched-demo", () => {
    data = { ...data, ultimateTarget: { amount: 100, target_date: null } } as typeof data;
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    data = { ...data, ultimateTarget: null } as typeof data; // restore
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/OnboardingGate.test.tsx`
Expected: FAIL — cannot resolve `../OnboardingGate`.

- [ ] **Step 3: Implement** — `src/components/OnboardingGate.tsx`:
```tsx
import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone } from "../utils/onboarding";

/** Renders the first-run wizard only for an untouched-demo profile that hasn't
 *  completed/skipped onboarding. Returns null otherwise. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  if (isOnboardingDone(currentProfile)) return null;
  if (!isUntouchedDemo(accounts, entries, allPositions, ultimateTarget)) return null;
  return <OnboardingWizard onDone={() => { markOnboardingDone(currentProfile); reload(); }} />;
}
```
(Confirm `AppDataContext` exposes `entries` and `allPositions` — both are in the context value, e.g. `ComptesDetailPage` reads `entries`, `DashboardPage` reads `allPositions`.)

- [ ] **Step 4: Mount in `App.tsx`** — add the import:
```tsx
import { OnboardingGate } from "./components/OnboardingGate";
```
Mount it inside the provider tree, right after `<AppOverlays />`:
```tsx
            <AppOverlays />
            <OnboardingGate />
            <AppShellRoutes />
```

- [ ] **Step 5: Run the test + full suite**

Run: `npx vitest run src/components/__tests__/OnboardingGate.test.tsx` (pass) ; `npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 6: Commit**

```bash
git add src/components/OnboardingGate.tsx src/components/__tests__/OnboardingGate.test.tsx src/App.tsx
git commit -m "feat: OnboardingGate — mount the wizard gated by untouched-demo + per-profile flag"
```

---

## Task 7: Verify + merge

- [ ] **Step 1: Full verification**

Run: `cd src-tauri && cargo test` (green) ; `cd .. && npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 2: Final integration review** — focus: the wizard fires ONLY for untouched-demo + no per-profile flag (Régis never sees it); the 4 steps work (welcome → comptes zéro/exemples → foyer optional opens HouseholdModal → objectif optional → done sets flag + reload); AccountForm `onCreated` keeps the user in the wizard (no navigation); foyer create/edit affordance on PER accounts opens HouseholdModal and propagates (single global households.json); `set_household`/`delete_household` web routes; no dangling/dead code.

- [ ] **Step 3: Merge to local main**

```bash
git checkout main
git merge --no-ff feature/onboarding-wizard -m "Merge onboarding wizard (first-run) + foyer edit on PER accounts (lot C)"
git branch -d feature/onboarding-wizard
```

---

## Self-review notes

- **Spec coverage:** Volet 1 détection → Task 4 (+ gate in Task 6). Volet 2 étapes wizard → Task 5 (+ AccountForm onCreated in Task 2). Volet 3 foyer parité web + édition PER → Tasks 1 (routes) + 3 (FoyerPanel onEdit + ComptesDetailPage). Volet 4 AccountForm onCreated → Task 2. Mounting → Task 6.
- **Detection refinement vs spec:** the spec listed "aucun foyer" in the untouched-demo heuristic, but households live in a GLOBAL `households.json` (not per-profile) → checking it would false-negative a 2nd profile. Dropped from the heuristic (per-profile signals only: 4 seeded accounts + 0 entries + 0 positions + no objective). Documented in `onboarding.ts`.
- **Households are global** → web routes are `/api/household` (no `{profile}`). Confirmed `set_household` ignores `_state`.
- **Type consistency:** `isUntouchedDemo(accounts, entries, allPositions, ultimateTarget)` defined in Task 4, called identically in Task 6's gate. `OnboardingWizard` props `{ onDone }` (Task 5) used by the gate (Task 6). `AccountForm` `onCreated?` (Task 2) used by the wizard (Task 5). `FoyerPanel` `onEdit?` (Task 3) used by ComptesDetailPage (Task 3). `HouseholdModal` props `{ profiles, household, onClose, onSaved }` reused verbatim (wizard + detail page).
- **Edge:** `set_currency` no-op-on-web is NOT touched (out of scope, noted in spec). The wizard never sets currency.
- **z-index:** wizard overlay 150 < modal-backdrop 200 → HouseholdModal/AccountForm/etc. render above the wizard.
