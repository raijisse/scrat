# Account Management + Contextual Adds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users create and edit accounts (create contextual on /investissements & /livrets, edit via a unified modal on the detail page), relocate the "add entry" and "add property" actions to their pages, and retire the global "Ajouter" modal.

**Architecture:** Two new backend commands `add_account`/`update_account` mirror the existing `delete_account` full-stack pattern (storage → Tauri command → lib registration → web route/payload/handler → web-api fn → main.tsx dispatch). Creation is adaptive: investment accounts capture no amount (value/versé emerge from the wallet flows), livrets capture a current balance. Editing is a unified "Éditer le compte" modal. The global Add modal's tabs become contextual page actions, then the modal + sidebar button are removed.

**Tech Stack:** Tauri 2 (Rust) backend, React 19 + TypeScript frontend, vitest + cargo test.

---

## File structure

- `src-tauri/src/storage.rs` (modify) — add `add_account`, `update_account`.
- `src-tauri/src/commands/accounts.rs` (modify) — add the two Tauri commands.
- `src-tauri/src/lib.rs` (modify) — register them in `invoke_handler`.
- `src-tauri/src/web_server.rs` (modify) — payloads + handlers + routes.
- `src-tauri/tests/account_management.rs` (create) — Rust integration tests.
- `src/web-api.ts` (modify) — `addAccount`, `updateAccount`.
- `src/main.tsx` (modify) — dispatch cases.
- `src/components/AccountForm.tsx` + `.css` (create) — create-account modal.
- `src/components/AccountEditModal.tsx` (create) — edit-account modal.
- `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx` (modify) — "+ Nouveau compte".
- `src/pages/ComptesDetailPage.tsx` (modify) — edit modal + "+ Opération".
- `src/pages/ImmobilierPage.tsx` (modify) — "+ Ajouter un bien".
- `src/App.tsx`, `src/components/AppShell.tsx`, `src/components/Sidebar.tsx` (modify) — retire global Add.
- `src/components/TabbedForm.tsx` (delete).

---

## Task 1: Backend `add_account` (full stack)

**Files:** Modify `src-tauri/src/storage.rs`, `src-tauri/src/commands/accounts.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/web_server.rs`, `src/web-api.ts`, `src/main.tsx`; Create `src-tauri/tests/account_management.rs`.

- [ ] **Step 1: Write the failing Rust test** — create `src-tauri/tests/account_management.rs`:

```rust
mod common;

use scrat_lib::storage::{self, EnvelopeType};

#[test]
fn add_account_creates_with_uuid_and_defaults() {
    let (_tmp, _guard) = common::set_temp_data_dir("add-acct");
    let profile = "test";
    let acc = storage::add_account(profile, "Mon PEA".into(), EnvelopeType::Pea, 0.0, 23000.0, None).unwrap();
    assert!(!acc.id.is_empty());
    assert_eq!(acc.label, "Mon PEA");
    assert_eq!(acc.envelope_type, EnvelopeType::Pea);
    assert_eq!(acc.initial_balance, 0.0);
    assert_eq!(acc.target, 23000.0);
    assert!(!acc.needs_typing);
    assert!(acc.total_deposits.is_none());
    let after = storage::load_data(profile).unwrap();
    assert!(after.accounts.iter().any(|a| a.id == acc.id && a.label == "Mon PEA"));
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --test account_management`
Expected: FAIL — `storage::add_account` does not exist.

- [ ] **Step 3: Implement the storage fn** — in `src-tauri/src/storage.rs`, add after the `delete_account` fn:

```rust
#[allow(clippy::too_many_arguments)]
pub fn add_account(
    profile: &str,
    label: String,
    envelope_type: EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<NaiveDate>,
) -> Result<Account, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    // color is display-inert post-palette-refactor; default to the section hue.
    let color = if envelope_type.is_investment() { "#b388ff" } else { "#7c6fd8" };
    let account = Account {
        id: Uuid::new_v4().to_string(),
        label,
        initial_balance,
        target,
        color: color.to_string(),
        target_history: HashMap::new(),
        total_deposits: None,
        envelope_type,
        opening_date,
        needs_typing: false,
        legacy_category: None,
    };
    data.accounts.push(account.clone());
    save_data(profile, &data)?;
    Ok(account)
}
```

(`Uuid`, `HashMap`, `NaiveDate`, `Account`, `EnvelopeType` are already imported/in scope in storage.rs — verify; if `HashMap` is not imported, add `use std::collections::HashMap;` — it is already used by the struct.)

- [ ] **Step 4: Run the Rust test to verify it passes**

Run: `cd src-tauri && cargo test --test account_management`
Expected: PASS.

- [ ] **Step 5: Add the Tauri command** — in `src-tauri/src/commands/accounts.rs`, add after `delete_account`:

```rust
#[tauri::command]
pub fn add_account(
    state: State<'_, AppState>,
    label: String,
    envelope_type: EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<String>,
) -> Result<Account, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse::<NaiveDate>().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::add_account(&profile, label, envelope_type, initial_balance, target, date).map_err(se)
}
```

- [ ] **Step 6: Register the command** — in `src-tauri/src/lib.rs`, add to the `invoke_handler` list (next to `commands::accounts::delete_account`):

```rust
            commands::accounts::add_account,
```

- [ ] **Step 7: Add the web route** — in `src-tauri/src/web_server.rs`:

Add the payload struct (next to `SetAccountEnvelopePayload`):
```rust
#[derive(Deserialize)]
struct AddAccountPayload {
    label: String,
    envelope_type: storage::EnvelopeType,
    initial_balance: f64,
    target: f64,
    opening_date: Option<NaiveDate>,
}
```
Add the handler (next to `post_account_envelope`):
```rust
async fn post_account(
    Path(profile): Path<String>,
    Json(payload): Json<AddAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let account = storage::add_account(
        &profile, payload.label, payload.envelope_type,
        payload.initial_balance, payload.target, payload.opening_date,
    ).map_err(storage_err)?;
    Ok(Json(account))
}
```
Register the route (next to the other `/api/account…` routes; note this POST path has no `{id}`, distinct from the DELETE `/api/account/{profile}/{id}`):
```rust
        .route("/api/account/{profile}", post(post_account))
```

- [ ] **Step 8: Add the web-api fn** — in `src/web-api.ts`, add (ensure `Account` is imported from `./types` at the top; add it to the existing type import if missing):

```ts
export function addAccount(
  profile: string,
  label: string,
  envelopeType: string,
  initialBalance: number,
  target: number,
  openingDate: string | null,
): Promise<Account> {
  return postJson(`/api/account/${profile}`, {
    label,
    envelope_type: envelopeType,
    initial_balance: initialBalance,
    target,
    opening_date: openingDate,
  });
}
```

- [ ] **Step 9: Add the dispatch case** — in `src/main.tsx`, add next to `case "delete_account"`:

```ts
        case "add_account":
          return api.addAccount(_currentProfile, args!.label, args!.envelopeType, args!.initialBalance, args!.target, args!.openingDate ?? null);
```

- [ ] **Step 10: Verify build + tests**

Run: `cd src-tauri && cargo test` (all green) ; `cd .. && npm run build` (clean).

- [ ] **Step 11: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/commands/accounts.rs src-tauri/src/lib.rs src-tauri/src/web_server.rs src-tauri/tests/account_management.rs src/web-api.ts src/main.tsx
git commit -m "feat: add_account backend (create accounts, full stack)"
```

---

## Task 2: Backend `update_account` (full stack)

**Files:** Modify `src-tauri/src/storage.rs`, `src-tauri/src/commands/accounts.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/web_server.rs`, `src/web-api.ts`, `src/main.tsx`, `src-tauri/tests/account_management.rs`.

- [ ] **Step 1: Append the failing Rust test** to `src-tauri/tests/account_management.rs`:

```rust
#[test]
fn update_account_changes_fields_and_clears_needs_typing() {
    let (_tmp, _guard) = common::set_temp_data_dir("upd-acct");
    let profile = "test";
    let acc = storage::add_account(profile, "Old".into(), EnvelopeType::LivretA, 100.0, 0.0, None).unwrap();
    let ok = storage::update_account(profile, &acc.id, "New".into(), EnvelopeType::Lep, None, 250.0).unwrap();
    assert!(ok);
    let after = storage::load_data(profile).unwrap();
    let a = after.accounts.iter().find(|a| a.id == acc.id).unwrap();
    assert_eq!(a.label, "New");
    assert_eq!(a.envelope_type, EnvelopeType::Lep);
    assert_eq!(a.initial_balance, 250.0);
    assert!(!a.needs_typing);
    assert!(!storage::update_account(profile, "nope", "X".into(), EnvelopeType::Other, None, 0.0).unwrap());
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --test account_management`
Expected: FAIL — `storage::update_account` does not exist.

- [ ] **Step 3: Implement the storage fn** — in `src-tauri/src/storage.rs`, add after `add_account`:

```rust
#[allow(clippy::too_many_arguments)]
pub fn update_account(
    profile: &str,
    account_id: &str,
    label: String,
    envelope_type: EnvelopeType,
    opening_date: Option<NaiveDate>,
    initial_balance: f64,
) -> Result<bool, StorageError> {
    let _guard = write_lock();
    let mut data = load_data(profile)?;
    if let Some(account) = data.accounts.iter_mut().find(|a| a.id == account_id) {
        account.label = label;
        account.envelope_type = envelope_type;
        account.opening_date = opening_date;
        account.initial_balance = initial_balance;
        account.needs_typing = false;
        save_data(profile, &data)?;
        Ok(true)
    } else {
        Ok(false)
    }
}
```

- [ ] **Step 4: Run the Rust test to verify it passes**

Run: `cd src-tauri && cargo test --test account_management`
Expected: PASS (both tests).

- [ ] **Step 5: Add the Tauri command** — in `src-tauri/src/commands/accounts.rs`, after `add_account`:

```rust
#[tauri::command]
pub fn update_account(
    state: State<'_, AppState>,
    account_id: String,
    label: String,
    envelope_type: EnvelopeType,
    opening_date: Option<String>,
    initial_balance: f64,
) -> Result<bool, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    let date = match opening_date {
        Some(s) => Some(s.parse::<NaiveDate>().map_err(|e| format!("invalid date: {e}"))?),
        None => None,
    };
    storage::update_account(&profile, &account_id, label, envelope_type, date, initial_balance).map_err(se)
}
```

- [ ] **Step 6: Register the command** — in `src-tauri/src/lib.rs`, add:

```rust
            commands::accounts::update_account,
```

- [ ] **Step 7: Add the web route** — in `src-tauri/src/web_server.rs`:

Payload (next to `AddAccountPayload`):
```rust
#[derive(Deserialize)]
struct UpdateAccountPayload {
    label: String,
    envelope_type: storage::EnvelopeType,
    opening_date: Option<NaiveDate>,
    initial_balance: f64,
}
```
Handler (PUT, account id in path — mirrors `update_position`):
```rust
async fn put_account(
    Path((profile, id)): Path<(String, String)>,
    Json(payload): Json<UpdateAccountPayload>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    let updated = storage::update_account(
        &profile, &id, payload.label, payload.envelope_type,
        payload.opening_date, payload.initial_balance,
    ).map_err(storage_err)?;
    Ok(Json(updated))
}
```
Route (next to the DELETE `/api/account/{profile}/{id}`):
```rust
        .route("/api/account/{profile}/{id}", axum::routing::put(put_account))
```

- [ ] **Step 8: Add the web-api fn** — in `src/web-api.ts`:

```ts
export function updateAccount(
  profile: string,
  accountId: string,
  label: string,
  envelopeType: string,
  openingDate: string | null,
  initialBalance: number,
): Promise<boolean> {
  return fetch(`${API}/api/account/${profile}/${accountId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({
      label,
      envelope_type: envelopeType,
      opening_date: openingDate,
      initial_balance: initialBalance,
    }),
  }).then(r => handleResponse(r));
}
```

- [ ] **Step 9: Add the dispatch case** — in `src/main.tsx`, after `case "add_account"`:

```ts
        case "update_account":
          return api.updateAccount(_currentProfile, args!.accountId, args!.label, args!.envelopeType, args!.openingDate ?? null, args!.initialBalance);
```

- [ ] **Step 10: Verify + commit**

Run: `cd src-tauri && cargo test` (green) ; `cd .. && npm run build` (clean).
```bash
git add src-tauri/src/storage.rs src-tauri/src/commands/accounts.rs src-tauri/src/lib.rs src-tauri/src/web_server.rs src-tauri/tests/account_management.rs src/web-api.ts src/main.tsx
git commit -m "feat: update_account backend (edit accounts, full stack)"
```

---

## Task 3: `AccountForm` — create-account modal (adaptive)

**Files:** Create `src/components/AccountForm.tsx`, `src/components/AccountForm.css`, `src/components/__tests__/AccountForm.test.tsx`.

- [ ] **Step 1: Write the failing test** — `src/components/__tests__/AccountForm.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountForm } from "../AccountForm";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ reload }) }));
const navigate = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigate }));

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue({ id: "new-id" }); reload.mockReset(); navigate.mockReset(); });

describe("AccountForm", () => {
  it("investment: no balance field, creates with initialBalance 0 then navigates", async () => {
    render(<AccountForm section="investissements" onClose={vi.fn()} />);
    expect(screen.queryByLabelText("Solde actuel")).toBeNull();
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon PEA" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Mon PEA", initialBalance: 0 })));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/comptes/new-id"));
  });

  it("livret: shows a Solde actuel field and sends it", async () => {
    render(<AccountForm section="livrets" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Mon Livret" } });
    fireEvent.change(screen.getByLabelText("Solde actuel"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /^Créer$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Mon Livret", initialBalance: 5000 })));
  });

  it("livret type list excludes PEA; investment type list includes PEA", () => {
    const { unmount } = render(<AccountForm section="livrets" onClose={vi.fn()} />);
    expect(screen.queryByRole("option", { name: "PEA" })).toBeNull();
    expect(screen.getByRole("option", { name: "Livret A" })).toBeInTheDocument();
    unmount();
    render(<AccountForm section="investissements" onClose={vi.fn()} />);
    expect(screen.getByRole("option", { name: "PEA" })).toBeInTheDocument();
  });

  it("Créer is disabled until a label is entered", () => {
    render(<AccountForm section="livrets" onClose={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^Créer$/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "X" } });
    expect(btn.disabled).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/AccountForm.test.tsx`
Expected: FAIL — cannot resolve `../AccountForm`.

- [ ] **Step 3: Implement** — `src/components/AccountForm.tsx`:

```tsx
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import "./EntryFormModal.css";
import "./EnvelopeEditModal.css";
import "./AccountForm.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
const INVEST_TYPES: EnvelopeType[] = ["pea", "pea_pme", "cto", "per", "pee", "assurance_vie"];
const LIVRET_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "other"];

interface Props {
  section: "investissements" | "livrets";
  onClose: () => void;
}

export function AccountForm({ section, onClose }: Props) {
  const navigate = useNavigate();
  const { reload } = useAppData();
  const isLivret = section === "livrets";
  const types = isLivret ? LIVRET_TYPES : INVEST_TYPES;

  const [label, setLabel] = useState("");
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(types[0]);
  const [target, setTarget] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [balance, setBalance] = useState("");
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid) return;
    setBusy(true);
    try {
      const created = await invoke<Account>("add_account", {
        label: label.trim(),
        envelopeType,
        initialBalance: isLivret ? (parseFloat(balance) || 0) : 0,
        target: parseFloat(target) || 0,
        openingDate: dated && openingDate ? openingDate : null,
      });
      await reload();
      onClose();
      navigate(`/comptes/${created.id}`);
    } catch (err) {
      console.error("[scrat] add_account failed", err);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Nouveau compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <form onSubmit={submit}>
            <h2 className="envelope-modal-title">Nouveau compte</h2>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-label">Libellé</label>
              <input id="account-label" className="form-input" type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-type">Type</label>
              <select id="account-type" className="form-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
                {types.map((t) => <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>)}
              </select>
            </div>
            {isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-balance">Solde actuel</label>
                <input id="account-balance" className="form-input" type="number" step="any" value={balance} onChange={(e) => setBalance(e.target.value)} />
              </div>
            )}
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-target">Objectif (optionnel)</label>
              <input id="account-target" className="form-input" type="number" step="any" value={target} onChange={(e) => setTarget(e.target.value)} />
            </div>
            {dated && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-opening">Date d'ouverture</label>
                <input id="account-opening" className="form-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
            )}
            <div className="envelope-modal-actions">
              <button type="button" className="envelope-modal-cancel" onClick={onClose}>Annuler</button>
              <button type="submit" className="envelope-modal-submit" disabled={busy || labelInvalid}>{busy ? "..." : "Créer"}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
```

- [ ] **Step 4: Implement CSS** — `src/components/AccountForm.css` (the modal reuses EnvelopeEditModal styles; only a tiny tweak):

```css
.modal-panel form .envelope-modal-field + .envelope-modal-field { margin-top: 0; }
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run src/components/__tests__/AccountForm.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/components/AccountForm.tsx src/components/AccountForm.css src/components/__tests__/AccountForm.test.tsx
git commit -m "feat: AccountForm — adaptive create-account modal"
```

---

## Task 4: "+ Nouveau compte" on the section pages

**Files:** Modify `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/section-page.css`; extend their tests (create if absent).

- [ ] **Step 1: Write the failing test** — `src/pages/__tests__/InvestissementsPage.test.tsx` (create):

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [], projection: { per_account: [] }, snapshots: [], currency: "EUR",
    profiles: [], currentProfile: "regis", dividendsReceived: [], reload: vi.fn(),
  }),
}));

import { InvestissementsPage } from "../InvestissementsPage";

describe("InvestissementsPage", () => {
  it("shows a '+ Nouveau compte' button that opens the account form", () => {
    render(<MemoryRouter><InvestissementsPage /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /Nouveau compte/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/InvestissementsPage.test.tsx`
Expected: FAIL — no "Nouveau compte" button.

- [ ] **Step 3: Implement in `InvestissementsPage.tsx`** — add imports, `reload` + state, button, and the form. Replace the file's component body to:

Add at top of imports:
```tsx
import { useState } from "react";
import { AccountForm } from "../components/AccountForm";
```
Add `reload` to the destructure:
```tsx
  const { accounts, projection, snapshots, currency, profiles, currentProfile, dividendsReceived, reload } = useAppData();
```
Add state after `money`:
```tsx
  const [adding, setAdding] = useState(false);
```
Just before the closing `</div>` of `.investissements-page`, add:
```tsx
      <button className="section-page-add" onClick={() => setAdding(true)}>+ Nouveau compte</button>
      {adding && <AccountForm section="investissements" onClose={() => { setAdding(false); reload(); }} />}
```
(`reload` is already imported via useAppData; `useState` import added above.)

- [ ] **Step 4: Implement in `LivretsPage.tsx`** — mirror it:

Add to imports:
```tsx
import { useState } from "react";
import { AccountForm } from "../components/AccountForm";
```
Add `reload` to the destructure:
```tsx
  const { accounts, projection, snapshots, currency, profiles, currentProfile, reload } = useAppData();
```
Add state:
```tsx
  const [adding, setAdding] = useState(false);
```
Before the closing `</div>` of `.livrets-page`:
```tsx
      <button className="section-page-add" onClick={() => setAdding(true)}>+ Nouveau compte</button>
      {adding && <AccountForm section="livrets" onClose={() => { setAdding(false); reload(); }} />}
```

- [ ] **Step 5: Style the button** — append to `src/pages/section-page.css`:

```css
.section-page-add {
  margin-top: 16px;
  background: transparent;
  border: 1px dashed var(--border-highlight, var(--border));
  color: var(--text-secondary);
  font-family: var(--font-family);
  font-size: 12px;
  padding: 8px 14px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s;
}
.section-page-add:hover { color: var(--violet); border-color: var(--violet); }
```

- [ ] **Step 6: Add the LivretsPage test** — `src/pages/__tests__/LivretsPage.test.tsx` (create), same shape as InvestissementsPage's but for `LivretsPage` (mock `useAppData` without `dividendsReceived`):

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [], projection: { per_account: [] }, snapshots: [], currency: "EUR",
    profiles: [], currentProfile: "regis", reload: vi.fn(),
  }),
}));

import { LivretsPage } from "../LivretsPage";

describe("LivretsPage", () => {
  it("shows a '+ Nouveau compte' button that opens the account form", () => {
    render(<MemoryRouter><LivretsPage /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /Nouveau compte/i });
    fireEvent.click(btn);
    expect(screen.getByRole("dialog", { name: /Nouveau compte/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 7: Run tests + build**

Run: `npx vitest run src/pages/__tests__/InvestissementsPage.test.tsx src/pages/__tests__/LivretsPage.test.tsx` (pass) ; `npm run build` (clean).

- [ ] **Step 8: Commit**

```bash
git add src/pages/InvestissementsPage.tsx src/pages/LivretsPage.tsx src/pages/section-page.css src/pages/__tests__/InvestissementsPage.test.tsx src/pages/__tests__/LivretsPage.test.tsx
git commit -m "feat: + Nouveau compte on /investissements and /livrets"
```

---

## Task 5: `AccountEditModal` + wire into the detail page

**Files:** Create `src/components/AccountEditModal.tsx`, `src/components/__tests__/AccountEditModal.test.tsx`; Modify `src/pages/ComptesDetailPage.tsx`.

- [ ] **Step 1: Write the failing test** — `src/components/__tests__/AccountEditModal.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AccountEditModal } from "../AccountEditModal";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const livret = { id: "l1", label: "Livret A", initial_balance: 5000, target: 10000, color: "#fff", target_history: {}, envelope_type: "livret_a" } as unknown as Account;
const pea = { id: "p1", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea", opening_date: "2021-03-01" } as unknown as Account;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

describe("AccountEditModal", () => {
  it("prefills and updates a livret (label + balance) via update_account", async () => {
    const onSaved = vi.fn();
    render(<AccountEditModal account={livret} onClose={vi.fn()} onSaved={onSaved} />);
    const labelInput = screen.getByLabelText("Libellé") as HTMLInputElement;
    expect(labelInput.value).toBe("Livret A");
    expect((screen.getByLabelText("Solde actuel") as HTMLInputElement).value).toBe("5000");
    fireEvent.change(labelInput, { target: { value: "Livret A — Eva" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.objectContaining({ accountId: "l1", label: "Livret A — Eva", initialBalance: 5000 })));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("hides the balance field for an investment account and keeps its initial_balance unchanged", async () => {
    render(<AccountEditModal account={pea} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByLabelText("Solde actuel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("update_account", expect.objectContaining({ accountId: "p1", initialBalance: 0 })));
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/AccountEditModal.test.tsx`
Expected: FAIL — cannot resolve `../AccountEditModal`.

- [ ] **Step 3: Implement** — `src/components/AccountEditModal.tsx`:

```tsx
import { useEffect, useRef, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS, sidebarSection } from "../utils";
import "./EntryFormModal.css";
import "./EnvelopeEditModal.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
}

export function AccountEditModal({ account, onClose, onSaved }: Props) {
  const [label, setLabel] = useState(account.label);
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");
  const [balance, setBalance] = useState(String(account.initial_balance));
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const isLivret = sidebarSection(envelopeType) === "livrets";
  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid) return;
    setBusy(true);
    try {
      await invoke("update_account", {
        accountId: account.id,
        label: label.trim(),
        envelopeType,
        openingDate: dated && openingDate ? openingDate : null,
        // Livrets edit their balance; investments keep theirs (cash via CashEditor).
        initialBalance: isLivret ? (parseFloat(balance) || 0) : account.initial_balance,
      });
      onSaved();
      onClose();
    } catch (err) {
      console.error("[scrat] update_account failed", err);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Éditer le compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <form onSubmit={submit}>
            <h2 className="envelope-modal-title">Éditer le compte</h2>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-label">Libellé</label>
              <input id="edit-account-label" className="form-input" type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-type">Type d'enveloppe</label>
              <select id="edit-account-type" className="form-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
                {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((t) => <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>)}
              </select>
            </div>
            {dated && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="edit-account-opening">Date d'ouverture</label>
                <input id="edit-account-opening" className="form-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
            )}
            {isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="edit-account-balance">Solde actuel</label>
                <input id="edit-account-balance" className="form-input" type="number" step="any" value={balance} onChange={(e) => setBalance(e.target.value)} />
              </div>
            )}
            <div className="envelope-modal-actions">
              <button type="button" className="envelope-modal-cancel" onClick={onClose}>Annuler</button>
              <button type="submit" className="envelope-modal-submit" disabled={busy || labelInvalid}>{busy ? "..." : "Enregistrer"}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
```

- [ ] **Step 4: Run the test**

Run: `npx vitest run src/components/__tests__/AccountEditModal.test.tsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Wire into `ComptesDetailPage.tsx`** — replace the `EnvelopeEditModal` usage on the detail page with `AccountEditModal`:

Change the import:
```tsx
import { AccountEditModal } from "../components/AccountEditModal";
```
(remove the `EnvelopeEditModal` import from this file — it is no longer used here; it stays imported in `EnvelopeTypingBanner`.)

The envelope ✎ button (title/aria "Modifier l'enveloppe fiscale") → relabel to "Éditer le compte":
```tsx
          <button className="edit-btn compte-detail-envelope-btn" title="Éditer le compte" aria-label="Éditer le compte" onClick={() => setEnvelopeEditing(true)}>✎</button>
```
Replace the modal render block:
```tsx
      {envelopeEditing && (
        <AccountEditModal
          account={account}
          onClose={() => setEnvelopeEditing(false)}
          onSaved={() => reload()}
        />
      )}
```
(The maturity "renseigner la date" button already calls `setEnvelopeEditing(true)` — it now opens `AccountEditModal`, which is correct.)

- [ ] **Step 6: Run full suite + build**

Run: `npx vitest run` (green — the ComptesDetailPage tests still pass; the detail page still shows a ✎ that opens a dialog) ; `npm run build` (clean).

- [ ] **Step 7: Commit**

```bash
git add src/components/AccountEditModal.tsx src/components/__tests__/AccountEditModal.test.tsx src/pages/ComptesDetailPage.tsx
git commit -m "feat: AccountEditModal — unified 'Éditer le compte' on the detail page"
```

---

## Task 6: Contextual "+ Opération" on the detail page (non-investment accounts)

**Files:** Modify `src/pages/ComptesDetailPage.tsx`, `src/pages/__tests__/ComptesDetailPage.test.tsx`.

- [ ] **Step 1: Write the failing test** — append to `src/pages/__tests__/ComptesDetailPage.test.tsx` inside the describe block:

```tsx
  it("shows '+ Opération' on a livret and not on an investment account", () => {
    renderAt("livret-a");
    expect(screen.getByRole("button", { name: /Opération/i })).toBeInTheDocument();
  });

  it("does not show '+ Opération' on an investment account (cash/positions cover it)", () => {
    renderAt("pea");
    expect(screen.queryByRole("button", { name: /\+ Opération/i })).toBeNull();
  });
```

(The fixture has `pea` = investment and an entry for `livret-a`; if `livret-a` is not in `baseAppData.accounts`, add a livret account to the fixture's `accounts` array: `{ id: "livret-a", label: "Livret A", initial_balance: 500, target: 1000, color: "#fff", target_history: {}, category: "savings", envelope_type: "livret_a" }`, and a matching `per_account` entry. Read the test file first and adapt.)

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx`
Expected: FAIL — no "+ Opération" button.

- [ ] **Step 3: Implement in `ComptesDetailPage.tsx`** — import EntryForm + state, render the affordance for non-investment accounts.

Add import:
```tsx
import { EntryForm } from "../components/EntryForm";
```
Add state (next to the other `useState`s):
```tsx
  const [addingEntry, setAddingEntry] = useState(false);
```
Render block — place it after the operations list (`.compte-detail-ops`), only for non-investment accounts:
```tsx
      {!isInvestmentAccount && (
        <div className="compte-detail-add-entry">
          {addingEntry ? (
            <EntryForm accounts={[account]} onEntryAdded={() => { setAddingEntry(false); reload(); }} />
          ) : (
            <button className="section-page-add" onClick={() => setAddingEntry(true)}>+ Opération</button>
          )}
        </div>
      )}
```
(`isInvestmentAccount` is already derived in the file. `EntryForm` with a single account auto-selects it. `.section-page-add` style is shared from section-page.css — if ComptesDetailPage.css doesn't already import it, add `import "./section-page.css";` at the top of the page, or reuse an existing button class. Verify which CSS the page loads; if unsure, add the import.)

- [ ] **Step 4: Run the test + full suite**

Run: `npx vitest run src/pages/__tests__/ComptesDetailPage.test.tsx` (pass) ; `npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 5: Commit**

```bash
git add src/pages/ComptesDetailPage.tsx src/pages/__tests__/ComptesDetailPage.test.tsx
git commit -m "feat: contextual '+ Opération' on livret/other detail pages"
```

---

## Task 7: "+ Ajouter un bien" on the Immobilier page

**Files:** Modify `src/pages/ImmobilierPage.tsx`; Create `src/pages/__tests__/ImmobilierPage.test.tsx`.

- [ ] **Step 1: Write the failing test** — `src/pages/__tests__/ImmobilierPage.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const reload = vi.fn();
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    netWorth: { total: 0, total_savings: 0, total_equity: 0, properties: [] },
    currency: "EUR", properties: [], reload,
  }),
}));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import { ImmobilierPage } from "../ImmobilierPage";

describe("ImmobilierPage", () => {
  it("shows a '+ Ajouter un bien' button that reveals the property form", () => {
    render(<ImmobilierPage />);
    const btn = screen.getByRole("button", { name: /Ajouter un bien/i });
    fireEvent.click(btn);
    // PropertyForm renders a labelled field; assert the form appeared
    expect(screen.getByText(/Ajouter un bien/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/pages/__tests__/ImmobilierPage.test.tsx`
Expected: FAIL — no "Ajouter un bien" button.

- [ ] **Step 3: Implement in `ImmobilierPage.tsx`** — add `properties` + `reload`, a button, and the inline `PropertyForm`:

```tsx
import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { PropertyCard } from "../components/PropertyCard";
import { PropertyForm } from "../components/PropertyForm";
import { NetWorthCard } from "../components/NetWorthCard";
import "./ImmobilierPage.css";

export function ImmobilierPage() {
  const { netWorth, currency, properties, reload } = useAppData();
  const [adding, setAdding] = useState(false);

  return (
    <div className="patrimoine-page">
      {netWorth && netWorth.properties.length > 0 && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider"><span>Immobilier</span></header>
          <div className="patrimoine-properties-grid">
            {netWorth.properties.map((prop) => (
              <div key={prop.property_id} className="patrimoine-property-wrap">
                <div className="patrimoine-property-label">{prop.label}</div>
                <PropertyCard property={prop} currency={currency} />
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="patrimoine-section">
        {adding ? (
          <PropertyForm properties={properties} onUpdated={() => { setAdding(false); reload(); }} />
        ) : (
          <button className="section-page-add" onClick={() => setAdding(true)}>+ Ajouter un bien</button>
        )}
      </section>

      {netWorth && (
        <section className="patrimoine-section">
          <header className="patrimoine-divider"><span>Patrimoine net</span></header>
          <NetWorthCard netWorth={netWorth} currency={currency} />
        </section>
      )}
    </div>
  );
}
```
Add `import "../pages/section-page.css";` is not needed — instead add the button style import: add `import "./section-page.css";` at the top of ImmobilierPage (the `.section-page-add` class lives there). If a `patrimoine`-scoped style is preferred, the class is still fine.

- [ ] **Step 4: Run the test + build**

Run: `npx vitest run src/pages/__tests__/ImmobilierPage.test.tsx` (pass) ; `npm run build` (clean).

- [ ] **Step 5: Commit**

```bash
git add src/pages/ImmobilierPage.tsx src/pages/__tests__/ImmobilierPage.test.tsx
git commit -m "feat: + Ajouter un bien on the Immobilier page"
```

---

## Task 8: Retire the global "Ajouter" modal

**Files:** Modify `src/App.tsx`, `src/components/AppShell.tsx`, `src/components/Sidebar.tsx`, `src/components/__tests__/Sidebar.test.tsx`; Delete `src/components/TabbedForm.tsx`.

- [ ] **Step 1: Update the Sidebar test** — in `src/components/__tests__/Sidebar.test.tsx`: remove the `onAddClick` prop from the `renderAt` helper's `<Sidebar …>` call, delete the `"exposes an Add button"` test, and add:

```tsx
  it("no longer renders an Ajouter button", () => {
    renderAt("/");
    expect(screen.queryByRole("button", { name: /^Ajouter$/i })).toBeNull();
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/components/__tests__/Sidebar.test.tsx`
Expected: FAIL — the Add button still renders; and `onAddClick` removed from the call will surface once Sidebar's prop is removed.

- [ ] **Step 3: Edit `Sidebar.tsx`** — remove the Add button and the `onAddClick` prop.

In the `Props` interface, delete `onAddClick: () => void;`.
Remove `onAddClick` from the destructured params.
In `.sidebar-foot`, delete the `<button className="sidebar-add" …>…</button>` block (keep the refresh button). Result:
```tsx
      <div className="sidebar-foot">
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

- [ ] **Step 4: Edit `AppShell.tsx`** — remove the `onAddClick` prop.

Delete `interface Props { onAddClick: () => void; }` → the component takes no props:
```tsx
export function AppShell() {
```
Remove `onAddClick` from the `<Sidebar … />` props (delete the `onAddClick={() => { onAddClick(); setSidebarOpen(false); }}` line).

- [ ] **Step 5: Edit `App.tsx`** — remove the global modal.

Delete the imports `EntryFormModal` and `TabbedForm`.
Delete `const [modalOpen, setModalOpen] = useState(false);` and the now-unused destructured `properties`, `currency` if they were only used by the modal — keep `accounts`, `reload` if still used (check: after removing the modal, `AppShellRoutes` may no longer use `accounts`/`properties`/`currency`/`reload`; remove the whole `useAppData()` line if nothing remains used). Replace the `<Route element={<AppShell onAddClick={() => setModalOpen(true)} />}>` with `<Route element={<AppShell />}>`. Delete the entire `<EntryFormModal open={modalOpen} …>…</EntryFormModal>` block. The function becomes:
```tsx
function AppShellRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="/investissements" element={<InvestissementsPage />} />
        <Route path="/livrets" element={<LivretsPage />} />
        <Route path="/immobilier" element={<ImmobilierPage />} />
        <Route path="/comptes/:accountId" element={<ComptesDetailPage />} />
        <Route path="/objectifs" element={<ObjectifsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/badges" element={<Navigate to="/objectifs" replace />} />
        <Route path="/patrimoine" element={<Navigate to="/immobilier" replace />} />
        <Route path="/comptes" element={<Navigate to="/investissements" replace />} />
        <Route path="/portfolio" element={<Navigate to="/investissements" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
```
Remove the now-unused `useState` import if it's no longer used elsewhere in App.tsx (App() still uses useState for milestone/coin — keep it).

- [ ] **Step 6: Delete `TabbedForm.tsx`**

```bash
git rm src/components/TabbedForm.tsx
```
(If a `TabbedForm.css` exists and is only imported by TabbedForm, `git rm` it too. `EntryFormModal.tsx` becomes unused but its CSS is shared by other modals — leave `EntryFormModal.tsx`/`.css` in place; note it as orphaned, do not chase.)

- [ ] **Step 7: Run full suite + build**

Run: `npx vitest run` (green) ; `npm run build` (clean — fix any unused-import TS errors surfaced by the removals).

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "refactor: retire the global Ajouter modal (adds are now contextual)"
```

---

## Task 9: Verify + merge

- [ ] **Step 1: Full verification**

Run: `cd src-tauri && cargo test` (green) ; `cd .. && npx vitest run` (green) ; `npm run build` (clean).

- [ ] **Step 2: Final integration review** — focus: `add_account`/`update_account` full stack (Tauri + web parity); adaptive create (invest no balance + navigate to new detail, livret with balance); edit modal replaces the envelope modal on the detail page (and the maturity button opens it) while `EnvelopeEditModal` still serves the typing banner; "+ Opération" only on non-investment detail pages; "+ Ajouter un bien" on Immobilier; the global Ajouter modal + sidebar button are gone and no dangling `onAddClick`/`TabbedForm` references remain.

- [ ] **Step 3: Merge to local main**

```bash
git checkout main
git merge --no-ff feature/account-management -m "Merge account management (create/edit) + contextual adds + retire global Ajouter"
git branch -d feature/account-management
```

---

## Self-review notes

- **Spec coverage:** Volet 1 backend → Tasks 1–2. Volet 2 création contextuelle → Tasks 3–4. Volet 3 édition unifiée → Task 5. Volet 4 relocalisations + retrait Ajouter → Tasks 6 (opération), 7 (bien), 8 (Paramètres tab + global modal removed by deleting TabbedForm). Tests in every task.
- **Adaptive create:** invest sends `initialBalance: 0`, livret sends the entered balance — matches spec. Create navigates to `/comptes/<created.id>`.
- **Edit:** investment accounts pass their existing `initial_balance` unchanged (no balance field); livrets edit it. `update_account` clears `needs_typing`.
- **Type consistency:** `add_account(label, envelope_type, initial_balance, target, opening_date)` and `update_account(account_id, label, envelope_type, opening_date, initial_balance)` are used identically in storage, command, web payload, web-api, dispatch, and the TS forms (camelCase `envelopeType`/`initialBalance`/`openingDate` → snake_case via Tauri / explicit in web payload). `DATED_TYPES`/`INVEST_TYPES`/`LIVRET_TYPES` are defined in both AccountForm and AccountEditModal (AccountEditModal shows all types via ENVELOPE_LABELS, derives livret-ness via `sidebarSection`).
- **No backend regression:** `set_account_envelope`/`set_account_target` kept; `EnvelopeEditModal` kept for the typing banner.
- **Paramètres tab:** removed implicitly by deleting `TabbedForm` (currency lives in Settings).
- **Edge:** new invest account = value 0 + versé 0 → perf 0 % (no −100 % transient). `EntryForm` with one account auto-selects it.
