# Crypto — section dédiée & pricing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Suivre de la crypto dans Scrat : recherche débloquée, position normale (BTC-EUR), auto-classée `Crypto`, dans un compte `Other` qui devient une **section dédiée** (nav + page `/crypto` + total Dashboard) — en plus de sa tranche dans le donut de répartition.

**Architecture :** Aucune nouvelle enveloppe. Le marqueur de « compte crypto » = `Account.asset_class == Crypto` (mécanisme d'override déjà existant). `AssetClass::Crypto` et la répartition existent déjà. Le pricing passe par le pipeline de cotation existant (BTC-EUR = ticker EUR direct).

**Tech Stack :** Rust (Axum/Tauri), React/TS, vitest, cargo.

## Global Constraints
- **Pas de nouveau `EnvelopeType`.** Crypto = compte `EnvelopeType::Other` marqué `asset_class = Crypto`.
- **Marqueur de section = `account.asset_class === "crypto"`** (jamais l'`envelope_type`).
- **Pricing inchangé** : tickers `…-EUR` en direct ; aucun nouveau code de cotation.
- Toute commande invoquée par le front doit être câblée sur les 4 couches (web-invoke + web-api + web_server + iOS WRITES si mutation) — cf. `mobile-route-wiring`.
- Tests : Rust `cargo test --lib -- --test-threads=1` ; front `npx vitest run` + `npx tsc --noEmit`. **Une tâche qui touche un fichier partagé fait tourner la SUITE ENTIÈRE avant commit** (leçon lisibilité v2).

---

### Task C1: Débloquer la crypto dans `search_ticker` (Rust)

**Files:** Modify `src-tauri/src/quotes.rs` (fn `search_ticker`, filtre ~l.191) + son test.

- [ ] **Step 1: Test** — étendre le test de `search_ticker` (ou en ajouter un) avec une réponse Yahoo contenant un item `quote_type: "CRYPTOCURRENCY"` (ex. `BTC-EUR`) et asserter qu'il est **présent** dans le résultat (aujourd'hui il est filtré).
- [ ] **Step 2: RED** — `cd src-tauri && cargo test --lib quotes::` → échec (crypto absente).
- [ ] **Step 3: Implémenter** — dans le `.filter(...)` (~l.191) ajouter `|| q.quote_type == "CRYPTOCURRENCY"`. (Vérifier qu'aucune autre étape n'exclut la crypto en aval.)
- [ ] **Step 4: GREEN** — `cargo test --lib quotes:: -- --test-threads=1` + `cargo build`.
- [ ] **Step 5: Commit** — `git add src-tauri/src/quotes.rs && git commit -m "feat(quotes): search_ticker inclut les crypto (CRYPTOCURRENCY)"`

---

### Task C2: `sidebarSection` ternaire + appelants (Front, fondation)

**Files:** Modify `src/utils.ts` (+ test `src/__tests__/ia-helpers.test.ts`) ; `src/components/AccountRow.tsx`, `src/components/AnnualObjectives.tsx`, `src/components/AccountEditModal.tsx`, `src/pages/FaireLePointPage.tsx`, `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/DashboardPage.tsx` ; un token CSS `--section-crypto`.

**Interfaces:**
- Produces : `sidebarSection(account: Account): "investissements" | "livrets" | "crypto"` — renvoie `"crypto"` ssi `account.asset_class === "crypto"`, sinon logique actuelle sur `envelope_type`.

- [ ] **Step 1: Test** — dans `ia-helpers.test.ts`, asserter : `sidebarSection({...envelope_type:"other", asset_class:"crypto"})` → `"crypto"` ; `{envelope_type:"pea"}` → `"investissements"` ; `{envelope_type:"livret_a"}` → `"livrets"` ; `{envelope_type:"other"}` (sans classe) → `"livrets"` (inchangé).
- [ ] **Step 2: RED** — `npx vitest run src/__tests__/ia-helpers.test.ts`.
- [ ] **Step 3: Implémenter**
  - `sidebarSection` : changer la signature pour prendre le **compte** (ou `{envelope_type, asset_class}`). Début du corps : `if (account.asset_class === "crypto") return "crypto";` puis le `switch` actuel sur `account.envelope_type`.
  - **Mettre à jour tous les appelants** (le compilateur les listera) : passer `account` au lieu de `account.envelope_type`. Traiter la branche `"crypto"` : `AccountRow`/`AnnualObjectives` → couleur `var(--section-crypto)` ; `AccountEditModal` (`isLivret`) et `FaireLePointPage` (`isInterest`) → `"crypto"` n'est ni livret ni intérêt (comportement par défaut, non-livret) ; `InvestissementsPage`/`LivretsPage` → leurs filtres excluent désormais naturellement les comptes crypto ; `DashboardPage` → cf. C3.
  - CSS : définir `--section-crypto` (violet/charte, distinct) là où `--section-invest`/`--section-livrets`/`--section-immo` sont définis.
- [ ] **Step 4: GREEN** — `npx vitest run` (SUITE ENTIÈRE) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(sidebar): sidebarSection ternaire (+ classe crypto)"`

---

### Task C3: Surfaçage de la section Crypto (Front)

**Files:** Create `src/pages/CryptoPage.tsx` ; Modify `src/App.tsx` (route), `src/pages/DashboardPage.tsx` (SECTIONS), `src/components/Sidebar.tsx` (nav desktop), la nav mobile (`src/components/mobile/*` — MobileTopBar/MobileNav selon le pattern) ; test.

**Interfaces:** Consumes `sidebarSection` (C2).

- [ ] **Step 1: Test** — un rendu (mock `useAppData`) avec un compte `asset_class:"crypto"` : `CryptoPage` liste ce compte ; `DashboardPage` affiche une section « Crypto » avec le bon total (Σ soldes des comptes crypto).
- [ ] **Step 2: RED.**
- [ ] **Step 3: Implémenter**
  - `CryptoPage` : calquer `InvestissementsPage` (même `section-page.css`), `sectionAccounts = accounts.filter((a) => sidebarSection(a) === "crypto")`. Titre « Crypto ».
  - `App.tsx` : `<Route path="/crypto" element={<CryptoPage />} />`.
  - `DashboardPage` `SECTIONS` : ajouter `{ key:"crypto", label:"Crypto", total: sectionCryptoTotal, color:"var(--section-crypto)", path:"/crypto" }` (avec `sectionCryptoTotal = Σ soldes des comptes dont `sidebarSection === "crypto"`) — et l'inclure dans `sectionTotal` uniquement s'il y a des comptes crypto (éviter une section vide).
  - Nav : entrée « Crypto » dans `Sidebar` (desktop) + la nav mobile, pointant `/crypto` (n'afficher que s'il existe ≥1 compte crypto — à confirmer en revue).
- [ ] **Step 4: GREEN** — `npx vitest run` + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(crypto): page /crypto + section Dashboard + nav"`

---

### Task C4: Auto-classement à l'ajout d'une crypto (Front + wiring éventuel)

**Files:** Modify le flux d'ajout de position (composant de recherche/ajout — `PositionForm`/`SearchPalette` selon le point d'entrée) + éventuellement le câblage de `set_position_asset_class`/`set_account_asset_class` (4 couches) s'ils ne sont pas déjà web/iOS ; test.

**Interfaces:** Consumes `AssetClass::Crypto`, `set_position_asset_class`, `set_account_asset_class`.

- [ ] **Step 0 (validation avant code) :** vérifier la signature de `add_position` (accepte-t-il un `asset_class` ?) et si `set_position_asset_class`/`set_account_asset_class` sont câblés web/iOS. Adapter les steps ci-dessous en conséquence (le brief sera précisé au dispatch).
- [ ] **Step 1: Test** — à l'ajout d'une position dont le résultat de recherche est `CRYPTOCURRENCY`, asserter que la position reçoit `asset_class = "crypto"` et que le compte (sans classe préalable) devient `asset_class = "crypto"`.
- [ ] **Step 2: RED.**
- [ ] **Step 3: Implémenter** — quand le résultat de recherche sélectionné a `quote_type === "CRYPTOCURRENCY"` : (a) classer la position en `Crypto` (via `add_position` si param dispo, sinon `set_position_asset_class` juste après) ; (b) si le compte cible n'a pas encore d'`asset_class`, appeler `set_account_asset_class(compte, "crypto")`. Câbler toute commande non encore présente sur web-invoke/web-api/web_server/iOS.
- [ ] **Step 4: GREEN** — `npx vitest run` + `npx tsc --noEmit` (+ `cargo` si le back est touché).
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(crypto): auto-classement position + compte à l'ajout d'une crypto"`

---

## Vérification finale
- Rust `cargo test --lib -- --test-threads=1` + front `npx vitest run` + `npx tsc --noEmit` verts.
- Manuel (après rebuild Mac) : chercher « bitcoin » → ajouter BTC-EUR dans un compte « Binance » (Other) → le compte bascule en Crypto → apparaît dans la section Crypto (nav + Dashboard) + sa tranche dans le donut ; pricing en €.
- Revue transverse finale (opus) : cohérence sidebarSection/section/donut ; pas de double-comptage (un compte crypto compte dans la section Crypto, PAS dans investissements/livrets) ; wiring mobile complet.
