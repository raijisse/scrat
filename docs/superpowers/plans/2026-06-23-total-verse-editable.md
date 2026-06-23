# Champ « Total versé » éditable — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permettre de saisir/éditer le **total versé** (versements cumulés = `total_deposits`) d'un compte d'investissement depuis l'app, pour corriger le « versé / gain / perf » des comptes ouverts avec une valeur incluant des gains pré-suivi (ex. PER : valeur 3750 dont 3405 de versements).

**Contexte / faille corrigée :** Le « versé » affiché = `account.total_deposits ?? (initial_balance + versements)` (`src/utils/accountRows.ts:39`) et le plafond d'enveloppe lit aussi `total_deposits` (`envelopes.rs`). Or `add_entry` n'incrémente `total_deposits` **que s'il est déjà `Some`**, et **aucun écran ne permet de l'initialiser** → versé faux et non corrigible. On ajoute un champ optionnel dans les formulaires de création + édition de compte qui écrit `total_deposits`.

**Architecture :** thread d'un `Option<f64>` / `number | null` à travers : `storage` → commande Tauri (desktop) **et** payload+handler HTTP (web/iOS) → `web-api` → `web-invoke` → `AccountForm` (création) + `AccountEditModal` (édition). `Account.total_deposits` existe déjà (Rust `Option<f64>`, TS `total_deposits?: number`). Tauri convertit `totalDeposits` (JS) → `total_deposits` (Rust) ; un arg optionnel absent = `None`.

**Tech :** Rust/Axum (`cargo test --lib`), React+TS (`npx vitest run`, `npm run build`, `npx tsc --noEmit`). Champ montré pour les **comptes d'investissement** seulement (les livrets suivent leur solde).

---

## File Structure
- Modify `src-tauri/src/storage.rs` — `add_account` + `update_account` acceptent `total_deposits: Option<f64>`.
- Modify `src-tauri/src/commands/accounts.rs` — commandes `add_account`/`update_account` threadent le param.
- Modify `src-tauri/src/web_server.rs` — `AddAccountPayload`/`UpdateAccountPayload` + handlers `post_account`/`put_account`.
- Modify `src/web-api.ts` — `addAccount`/`updateAccount` envoient `total_deposits`.
- Modify `src/web-invoke.ts` — cases `add_account`/`update_account` passent `totalDeposits`.
- Modify `src/components/AccountForm.tsx` — champ « Total versé » (investissement) à la création.
- Modify `src/components/AccountEditModal.tsx` — champ « Total versé » pré-rempli à l'édition.

---

## Task 1 : backend Rust — threader `total_deposits`

**Files:** Modify `src-tauri/src/storage.rs`, `src-tauri/src/commands/accounts.rs`, `src-tauri/src/web_server.rs` ; Test : module `#[cfg(test)]` de `storage.rs`.

- [ ] **Step 1 : Test rouge** (dans `#[cfg(test)] mod tests` de `storage.rs`, à côté des tests d'accounts ; utilise le harnais data-dir existant — réutiliser le pattern d'un test storage voisin, ex. `with_temp_data_dir`/`set_temp_data_dir`)

```rust
#[test]
fn add_and_update_account_persist_total_deposits() {
    let (_dir, _guard) = set_temp_data_dir("acct-total-deposits");
    let a = add_account("regis", "PER".into(), EnvelopeType::Per, 3750.0, 6000.0, None, Some(3405.0)).unwrap();
    assert_eq!(a.total_deposits, Some(3405.0));

    update_account("regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, Some(3905.0)).unwrap();
    let data = load_data("regis").unwrap();
    let got = data.accounts.iter().find(|x| x.id == a.id).unwrap();
    assert_eq!(got.total_deposits, Some(3905.0));

    // None efface (retour au calcul auto)
    update_account("regis", &a.id, "PER".into(), EnvelopeType::Per, None, 3750.0, None).unwrap();
    let data = load_data("regis").unwrap();
    assert_eq!(data.accounts.iter().find(|x| x.id == a.id).unwrap().total_deposits, None);
}
```
> Adapter `set_temp_data_dir`/`with_temp_data_dir` au helper réellement utilisé par les autres tests storage du fichier (lire un test voisin pour le nom exact).

- [ ] **Step 2 : Lancer → échec** : `cd src-tauri && cargo test --lib storage::tests::add_and_update_account_persist_total_deposits` → FAIL (les fns ne prennent pas encore le param).

- [ ] **Step 3a : `storage.rs add_account`** — ajouter le param `total_deposits: Option<f64>` (après `opening_date`) et remplacer `total_deposits: None,` par `total_deposits,` dans la construction de `Account`.

- [ ] **Step 3b : `storage.rs update_account`** — ajouter le param `total_deposits: Option<f64>` (après `initial_balance`) et ajouter dans le bloc `if let Some(account) = ...` : `account.total_deposits = total_deposits;` (avant `account.modified_at = Utc::now();`).

- [ ] **Step 3c : `commands/accounts.rs`** — `add_account` : ajouter le param `total_deposits: Option<f64>` et le passer à `storage::add_account(..., date, total_deposits)`. `update_account` : ajouter `total_deposits: Option<f64>` et le passer à `storage::update_account(..., initial_balance, total_deposits)`.

- [ ] **Step 3d : `web_server.rs` payloads** — dans `AddAccountPayload` et `UpdateAccountPayload`, ajouter le champ (rétro-compat des clients qui ne l'envoient pas) :
```rust
    #[serde(default)]
    total_deposits: Option<f64>,
```
puis dans `post_account` passer `payload.total_deposits` en dernier arg de `storage::add_account(...)`, et dans `put_account` passer `payload.total_deposits` en dernier arg de `storage::update_account(...)`.

- [ ] **Step 4 : Vert + non-régression** : `cargo test --lib storage::tests::add_and_update_account_persist_total_deposits` → PASS. Puis `cargo build` → OK et `cargo test --lib` → tout vert (les appelants existants de `add_account`/`update_account` dans les tests doivent être mis à jour avec un dernier arg `None` — les corriger si le build casse).

- [ ] **Step 5 : Commit**
```bash
cd /Users/regisrauzy/Documents/perso/scrat
git add src-tauri/src/storage.rs src-tauri/src/commands/accounts.rs src-tauri/src/web_server.rs
git commit -m "feat(accounts): backend — total_deposits éditable (add/update account)"
```

---

## Task 2 : plomberie front — `web-api` + `web-invoke`

**Files:** Modify `src/web-api.ts`, `src/web-invoke.ts` ; Test `src/__tests__/web-invoke.test.ts` (étendre).

- [ ] **Step 1 : Test rouge** — ajouter dans `src/__tests__/web-invoke.test.ts` :
```ts
  it("route add_account/update_account avec totalDeposits", async () => {
    const api = fakeApi();
    api.addAccount = vi.fn().mockResolvedValue({ id: "a1" });
    api.updateAccount = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api);
    await invoke("add_account", { label: "PER", envelopeType: "per", initialBalance: 0, target: 0, totalDeposits: 3405 });
    expect(api.addAccount).toHaveBeenCalledWith("regis", "PER", "per", 0, 0, null, 3405);
    await invoke("update_account", { accountId: "a1", label: "PER", envelopeType: "per", initialBalance: 3750, totalDeposits: 3905 });
    expect(api.updateAccount).toHaveBeenCalledWith("regis", "a1", "PER", "per", null, 3750, 3905);
  });
```
> `fakeApi()` existe déjà dans ce fichier ; on lui greffe `addAccount`/`updateAccount`.

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/__tests__/web-invoke.test.ts` → FAIL (totalDeposits pas transmis).

- [ ] **Step 3a : `web-api.ts addAccount`** — ajouter le param `totalDeposits: number | null` (dernier) et l'ajouter au body : `total_deposits: totalDeposits`.
- [ ] **Step 3b : `web-api.ts updateAccount`** — ajouter le param `totalDeposits: number | null` (dernier) et l'ajouter au body JSON : `total_deposits: totalDeposits`.
- [ ] **Step 3c : `web-invoke.ts`** — case `add_account` : `return api.addAccount(_currentProfile, args!.label, args!.envelopeType, args!.initialBalance, args!.target, args!.openingDate ?? null, args!.totalDeposits ?? null);`
  case `update_account` : `return api.updateAccount(_currentProfile, args!.accountId, args!.label, args!.envelopeType, args!.openingDate ?? null, args!.initialBalance, args!.totalDeposits ?? null);`

- [ ] **Step 4 : Vert** : `npx vitest run src/__tests__/web-invoke.test.ts` → PASS. `npx tsc --noEmit` → clean. `npm test` → vert.

- [ ] **Step 5 : Commit**
```bash
git add src/web-api.ts src/web-invoke.ts src/__tests__/web-invoke.test.ts
git commit -m "feat(accounts): plomberie front — passer totalDeposits (web-api + web-invoke)"
```

---

## Task 3 : `AccountForm` — champ « Total versé » à la création

**Files:** Modify `src/components/AccountForm.tsx` ; Test `src/components/__tests__/AccountForm.totalDeposits.test.tsx` (créer).

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/AccountForm.totalDeposits.test.tsx` :
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const invoke = vi.fn().mockResolvedValue({ id: "a1" });
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => ({ reload: vi.fn() }) }));

import { AccountForm } from "../AccountForm";

beforeEach(() => invoke.mockClear());

describe("AccountForm — Total versé (investissement)", () => {
  it("envoie totalDeposits à add_account", async () => {
    render(<MemoryRouter><AccountForm section="investissements" onClose={vi.fn()} onCreated={vi.fn()} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(/Libellé/i), { target: { value: "PER" } });
    fireEvent.change(screen.getByLabelText(/Total versé/i), { target: { value: "3405" } });
    fireEvent.click(screen.getByRole("button", { name: /créer/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("add_account", expect.objectContaining({ totalDeposits: 3405 })));
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/__tests__/AccountForm.totalDeposits.test.tsx` → FAIL.

- [ ] **Step 3 : Éditer `src/components/AccountForm.tsx`** :
  - ajouter l'état : `const [totalDeposits, setTotalDeposits] = useState("");`
  - dans le bloc investissement (NON livret), après le champ « Objectif », ajouter (visible si `!isLivret`) :
```tsx
            {!isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-total-deposits">Total versé (optionnel)</label>
                <input id="account-total-deposits" className="form-input" type="number" step="any"
                  placeholder="Versements cumulés, hors gains"
                  value={totalDeposits} onChange={(e) => setTotalDeposits(e.target.value)} />
              </div>
            )}
```
  - dans `submit`, ajouter à l'objet `invoke("add_account", {...})` : `totalDeposits: totalDeposits.trim() ? parseFloat(totalDeposits) : null,`
  - dans le reset (branche `onCreated`), ajouter `setTotalDeposits("");`

- [ ] **Step 4 : Vert** : `npx vitest run src/components/__tests__/AccountForm.totalDeposits.test.tsx` → PASS. `npx tsc --noEmit` clean. `npm test` vert.

- [ ] **Step 5 : Commit**
```bash
git add src/components/AccountForm.tsx src/components/__tests__/AccountForm.totalDeposits.test.tsx
git commit -m "feat(accounts): champ Total versé à la création (investissement)"
```

---

## Task 4 : `AccountEditModal` — champ « Total versé » à l'édition

**Files:** Modify `src/components/AccountEditModal.tsx` ; Test `src/components/__tests__/AccountEditModal.totalDeposits.test.tsx` (créer).

- [ ] **Step 1 : Test rouge** — créer `src/components/__tests__/AccountEditModal.totalDeposits.test.tsx` :
```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account } from "../../types";

const invoke = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AccountEditModal } from "../AccountEditModal";

const per = { id: "per", label: "PER", envelope_type: "per", initial_balance: 3750, target: 6000, color: "#fff", target_history: {}, total_deposits: 3905 } as unknown as Account;

beforeEach(() => invoke.mockClear());

describe("AccountEditModal — Total versé", () => {
  it("pré-remplit et renvoie totalDeposits", async () => {
    render(<AccountEditModal account={per} onClose={vi.fn()} onSaved={vi.fn()} />);
    const field = screen.getByLabelText(/Total versé/i) as HTMLInputElement;
    expect(field.value).toBe("3905");
    fireEvent.change(field, { target: { value: "3405" } });
    fireEvent.click(screen.getByRole("button", { name: /enregistrer/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("update_account", expect.objectContaining({ totalDeposits: 3405 })));
  });
});
```

- [ ] **Step 2 : Lancer → échec** : `npx vitest run src/components/__tests__/AccountEditModal.totalDeposits.test.tsx` → FAIL.

- [ ] **Step 3 : Éditer `src/components/AccountEditModal.tsx`** :
  - ajouter l'état : `const [totalDeposits, setTotalDeposits] = useState(account.total_deposits != null ? String(account.total_deposits) : "");`
  - le compte est investissement quand `!isLivret`. Après le champ « Date d'ouverture » (ou le bloc livret), ajouter (visible si `!isLivret`) :
```tsx
            {!isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="edit-account-total-deposits">Total versé (optionnel)</label>
                <input id="edit-account-total-deposits" className="form-input" type="number" step="any"
                  placeholder="Versements cumulés, hors gains"
                  value={totalDeposits} onChange={(e) => setTotalDeposits(e.target.value)} />
              </div>
            )}
```
  - dans `submit`, ajouter à l'objet `invoke("update_account", {...})` : `totalDeposits: totalDeposits.trim() ? parseFloat(totalDeposits) : null,`

- [ ] **Step 4 : Vert** : `npx vitest run src/components/__tests__/AccountEditModal.totalDeposits.test.tsx` → PASS. `npx tsc --noEmit` clean. `npm test` vert. `npm run build` OK.

- [ ] **Step 5 : Commit**
```bash
git add src/components/AccountEditModal.tsx src/components/__tests__/AccountEditModal.totalDeposits.test.tsx
git commit -m "feat(accounts): champ Total versé à l'édition (pré-rempli)"
```

---

## Vérification finale
- [ ] `cd src-tauri && cargo test --lib` vert + `cargo build` OK.
- [ ] `npm test` vert, `npx tsc --noEmit` clean, `npm run build` OK.
- [ ] Relecture : `total_deposits` threadé desktop (commande) ET web/iOS (payload HTTP) ; champ visible pour investissements (création + édition) ; édition pré-remplie ; vide → `null` (retour au calcul auto).
- [ ] Smoke : éditer le PER → « Total versé » montre 3905 (posé en data) → modifiable. Le « versé / gain / perf » du PER devient correct sans script.
