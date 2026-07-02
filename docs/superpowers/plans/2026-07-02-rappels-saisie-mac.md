# Rappels macOS « Faire le point » (slice 2) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poster une notification macOS honnête (« Tu n'as pas fait le point depuis X ») quand l'utilisateur n'a rien saisi depuis ≥ 30 jours, sur l'app Mac uniquement, en réutilisant la logique de staleness du slice 1.

**Architecture:** Front-driven. Le hook `useReviewReminder()` (monté dans `AppShell`) lit les données via `useAppData`, appelle la fonction extraite `maybeNotify(data, now, isDesktop)` sur un timer horaire ; `maybeNotify` réutilise `computeReviewState` (slice 1), applique un throttle hebdo (localStorage), demande la permission au besoin et poste via `tauri-plugin-notification`. Le seul code Rust est le câblage du plugin.

**Tech Stack:** React 19 + TypeScript, `@tauri-apps/plugin-notification` (JS) + `tauri-plugin-notification` (Rust), Vitest + @testing-library/react. Spec : `docs/superpowers/specs/2026-07-02-rappels-saisie-mac-design.md`.

## Global Constraints

- **Mac uniquement.** Toute la logique de notification est gardée par `isTauri && !isIOS` — no-op dans le navigateur web et sur iOS.
- **Réutilise le slice 1** : `computeReviewState`, `formatAgo`, `daysSinceDate` de `src/utils/accountRecency.ts`. **Aucune ré-écriture Rust** de la staleness.
- **Seuil = 30 j** (via `computeReviewState.staleForNudge`, déjà défini slice 1). Ce plan n'y touche pas.
- **Throttle = 7 jours** (`REMINDER_THROTTLE_DAYS = 7`), clé `localStorage["scrat-review-notified"]`, **distincte** du snooze in-app (`"scrat-review-notified"` ≠ `"scrat-review-snooze"`).
- **Permission** demandée contextuellement ; refus → no-op propre (le nudge in-app reste).
- **Seul changement Rust** = boilerplate d'enregistrement du plugin (Cargo + `lib.rs` + capability). Pas de logique métier Rust.
- Contenu notif : titre `"Scrat"`, corps `` `Tu n'as pas fait le point depuis ${formatAgo(lastReviewDaysSince)}.` ``.
- Tests : Vitest, idiome `vi.mock`. Run ciblé : `npx vitest run <path>`. Suite complète : `npm test`.

---

## File Structure

- **Modify** `src-tauri/Cargo.toml` — dépendance `tauri-plugin-notification = "2"`.
- **Modify** `src-tauri/src/lib.rs` — `.plugin(tauri_plugin_notification::init())` dans le builder.
- **Modify** `src-tauri/capabilities/default.json` — permission `"notification:default"`.
- **Modify** `package.json` (+ `package-lock.json`) — dépendance `@tauri-apps/plugin-notification`.
- **Create** `src/utils/reviewReminder.ts` — `REMINDER_THROTTLE_DAYS`, `isReminderThrottled`, `recordReminderSent`, `maybeNotify`, `useReviewReminder`.
- **Create** `src/__tests__/reviewReminder.test.tsx` — throttle helpers + `maybeNotify` (5 cas).
- **Modify** `src/components/AppShell.tsx` — appelle `useReviewReminder()` (1 ligne). `AppShell` n'a pas de test dédié (vérifié par `tsc` + les tests de `maybeNotify`).

---

### Task 1: Câbler `tauri-plugin-notification`

Scaffolding requis par la Task 2. Pas de test unitaire (boilerplate) : la vérification = ça compile (Rust), ça installe (JS), et la suite JS reste verte.

**Files:**
- Modify: `src-tauri/Cargo.toml`
- Modify: `src-tauri/src/lib.rs:82`
- Modify: `src-tauri/capabilities/default.json`
- Modify: `package.json` (+ `package-lock.json` via npm)

**Interfaces:**
- Produces: le plugin de notification est enregistré et sa permission accordée ; le package JS `@tauri-apps/plugin-notification` est installé (résolvable par les imports de la Task 2).

- [ ] **Step 1: Add the Rust dependency**

In `src-tauri/Cargo.toml`, under `[dependencies]` (after the `tauri-plugin-opener = "2"` line):

```toml
tauri-plugin-opener = "2"
tauri-plugin-notification = "2"
```

- [ ] **Step 2: Register the plugin in the builder**

In `src-tauri/src/lib.rs`, add the plugin right after the existing opener plugin (currently line 82):

```rust
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
```

- [ ] **Step 3: Grant the capability**

In `src-tauri/capabilities/default.json`, add `"notification:default"` to `permissions`:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Capability for the main window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "opener:default",
    "notification:default"
  ]
}
```

- [ ] **Step 4: Add the JS dependency**

Run: `npm install @tauri-apps/plugin-notification@^2`
Expected: adds the dep to `package.json` dependencies and updates `package-lock.json`. (No error.)

- [ ] **Step 5: Verify the Rust side compiles**

Run: `cd src-tauri && cargo check`
Expected: compiles successfully (may take a few minutes the first time as the plugin is fetched/built). No errors. Then `cd ..`.

- [ ] **Step 6: Verify the JS suite still passes**

Run: `npm test`
Expected: full suite green (adding the dep changes no existing behavior).

- [ ] **Step 7: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs src-tauri/capabilities/default.json package.json package-lock.json
git commit -m "chore(rappels): câble tauri-plugin-notification (slice 2)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: `reviewReminder.ts` — helpers, `maybeNotify`, hook + montage

**Files:**
- Create: `src/utils/reviewReminder.ts`
- Test: `src/__tests__/reviewReminder.test.tsx`
- Modify: `src/components/AppShell.tsx:1-14`

**Interfaces:**
- Consumes: `computeReviewState`, `formatAgo`, `daysSinceDate` from `src/utils/accountRecency.ts` (slice 1) ; `isTauri`, `isIOS` from `src/platform.ts` ; `useAppData` from `src/AppDataContext.tsx` ; `isPermissionGranted`, `requestPermission`, `sendNotification` from `@tauri-apps/plugin-notification` (Task 1).
- Produces:
  - `REMINDER_THROTTLE_DAYS: number` (= 7)
  - `isReminderThrottled(now: Date): boolean`
  - `recordReminderSent(now: Date): void`
  - `maybeNotify(data: { accounts: Account[]; entries: Entry[]; allPositions: Position[] }, now: Date, isDesktop: boolean): Promise<void>`
  - `useReviewReminder(): void`

- [ ] **Step 1: Write the failing tests**

Create `src/__tests__/reviewReminder.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isReminderThrottled,
  recordReminderSent,
  maybeNotify,
  REMINDER_THROTTLE_DAYS,
} from "../utils/reviewReminder";

const grantedMock = vi.fn();
const requestMock = vi.fn();
const sendMock = vi.fn();
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: (...a: unknown[]) => grantedMock(...a),
  requestPermission: (...a: unknown[]) => requestMock(...a),
  sendNotification: (...a: unknown[]) => sendMock(...a),
}));

const NOW = new Date(2026, 6, 2); // 2 juillet 2026

function isoDaysAgo(days: number): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Un compte manuel dont la dernière saisie est très ancienne → stale.
const staleData = {
  accounts: [{ id: "a", label: "A", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "livret_a" }],
  entries: [{ id: "e", account_id: "a", date: "2000-01-01", contribution: 0, balance: 0 }],
  allPositions: [],
} as any;

beforeEach(() => {
  localStorage.clear();
  grantedMock.mockReset().mockResolvedValue(true);
  requestMock.mockReset().mockResolvedValue("granted");
  sendMock.mockReset();
});

describe("throttle helpers", () => {
  it("is not throttled when never sent", () => {
    expect(isReminderThrottled(NOW)).toBe(false);
  });
  it("is throttled within the window", () => {
    recordReminderSent(NOW);
    expect(isReminderThrottled(NOW)).toBe(true);
    expect(isReminderThrottled(new Date(2026, 6, 2 + (REMINDER_THROTTLE_DAYS - 1)))).toBe(true);
  });
  it("is not throttled after the window", () => {
    localStorage.setItem("scrat-review-notified", isoDaysAgo(REMINDER_THROTTLE_DAYS));
    expect(isReminderThrottled(NOW)).toBe(false);
  });
});

describe("maybeNotify", () => {
  it("notifies when stale, not throttled, desktop, permission granted", async () => {
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toMatchObject({ title: "Scrat" });
    expect(localStorage.getItem("scrat-review-notified")).not.toBeNull();
  });
  it("does nothing when not stale", async () => {
    const fresh = { ...staleData, entries: [{ id: "e", account_id: "a", date: isoDaysAgo(1), contribution: 0, balance: 0 }] } as any;
    await maybeNotify(fresh, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when throttled", async () => {
    recordReminderSent(NOW);
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when not desktop", async () => {
    await maybeNotify(staleData, NOW, false);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when permission denied", async () => {
    grantedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue("denied");
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/__tests__/reviewReminder.test.tsx`
Expected: FAIL — `Failed to resolve import "../utils/reviewReminder"`.

- [ ] **Step 3: Write the module**

Create `src/utils/reviewReminder.ts`:

```ts
import { useEffect, useRef } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useAppData } from "../AppDataContext";
import { isTauri, isIOS } from "../platform";
import { computeReviewState, formatAgo, daysSinceDate } from "./accountRecency";
import type { Account, Entry, Position } from "../types";

export const REMINDER_THROTTLE_DAYS = 7;
const NOTIFIED_KEY = "scrat-review-notified";

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Rappel envoyé il y a moins de REMINDER_THROTTLE_DAYS jours ? */
export function isReminderThrottled(now: Date): boolean {
  const stored = localStorage.getItem(NOTIFIED_KEY);
  return stored != null && daysSinceDate(stored, now) < REMINDER_THROTTLE_DAYS;
}

export function recordReminderSent(now: Date): void {
  localStorage.setItem(NOTIFIED_KEY, isoDate(now));
}

interface ReminderData {
  accounts: Account[];
  entries: Entry[];
  allPositions: Position[];
}

/** Décision + effet : poste une notif macOS si stale, non throttlé, desktop, permission OK.
 *  `isDesktop` est injecté (calculé par le hook) pour rester testable sans mocker platform. */
export async function maybeNotify(data: ReminderData, now: Date, isDesktop: boolean): Promise<void> {
  if (!isDesktop) return;
  const { staleForNudge, lastReviewDaysSince } = computeReviewState(data.accounts, data.entries, data.allPositions, now);
  if (!staleForNudge || lastReviewDaysSince == null) return;
  if (isReminderThrottled(now)) return;
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  if (!granted) return;
  sendNotification({ title: "Scrat", body: `Tu n'as pas fait le point depuis ${formatAgo(lastReviewDaysSince)}.` });
  recordReminderSent(now);
}

/** Monté une fois (AppShell). Vérifie la staleness au montage puis chaque heure ;
 *  no-op hors app Mac (isTauri && !isIOS). */
export function useReviewReminder(): void {
  const { accounts, entries, allPositions } = useAppData();
  const dataRef = useRef<ReminderData>({ accounts, entries, allPositions });
  dataRef.current = { accounts, entries, allPositions };

  useEffect(() => {
    const isDesktop = isTauri && !isIOS;
    const check = () => { void maybeNotify(dataRef.current, new Date(), isDesktop); };
    check();
    const id = setInterval(check, 3_600_000); // horaire
    return () => clearInterval(id);
  }, []);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/__tests__/reviewReminder.test.tsx`
Expected: PASS (throttle helpers + 5 `maybeNotify` cases green).

- [ ] **Step 5: Mount the hook in AppShell**

In `src/components/AppShell.tsx`:

(a) Add the import after the other imports (e.g. after the `useAppData` import line):

```tsx
import { useAppData } from "../AppDataContext";
import { useReviewReminder } from "../utils/reviewReminder";
```

(b) Call the hook at the top of the component body, right after the `useAppData()` destructure (line 14):

```tsx
export function AppShell() {
  const { profiles, currentProfile, switchProfile, accounts, loading, reload } = useAppData();
  useReviewReminder();
```

- [ ] **Step 6: Run the full suite + typecheck**

Run: `npm test`
Expected: full suite green (no AppShell test exists; nothing regresses).

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src/utils/reviewReminder.ts src/__tests__/reviewReminder.test.tsx src/components/AppShell.tsx
git commit -m "feat(rappels): rappel macOS « faire le point » (throttle hebdo, Mac-only)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (rempli après rédaction)

**1. Spec coverage :**
- Plugin `tauri-plugin-notification` câblé (Cargo + lib.rs + capability + dep JS) → Task 1. ✓
- `useReviewReminder()` monté dans AppShell, gate `isTauri && !isIOS` → Task 2 (Step 5 + le gate dans `useReviewReminder`/`maybeNotify`). ✓
- Timer horaire + check au montage → Task 2 (`useReviewReminder`). ✓
- `now` figé une fois par check → Task 2 (`check()` passe `new Date()` unique à `maybeNotify`, qui l'utilise partout). ✓
- Réutilise `computeReviewState`/`formatAgo`/`daysSinceDate` (pas de rewrite Rust) → Task 2 imports. ✓
- Throttle 7 j, clé `scrat-review-notified` distincte du snooze → Task 2 (`REMINDER_THROTTLE_DAYS`, `isReminderThrottled`/`recordReminderSent`). ✓
- Permission contextuelle, refus → no-op → Task 2 (`maybeNotify` steps). ✓
- Contenu « Tu n'as pas fait le point depuis X » → Task 2 (`sendNotification`). ✓
- Tests : throttle purs + 5 cas `maybeNotify` (stale/non-stale/throttlé/non-desktop/permission refusée) → Task 2 Step 1. ✓ (Le hook lui-même est un wrapper mince autour de `maybeNotify` — la logique testée est dans `maybeNotify`.)

**2. Placeholder scan :** aucun TBD/TODO ; chaque step montre le code/commande complet. ✓

**3. Type consistency :** `maybeNotify(data, now, isDesktop)` / `isReminderThrottled(now)` / `recordReminderSent(now)` / `REMINDER_THROTTLE_DAYS` définis en Task 2 et utilisés de façon cohérente dans les tests (Step 1) et le montage (Step 5). Les imports slice 1 (`computeReviewState`, `formatAgo`, `daysSinceDate`) correspondent aux exports existants d'`accountRecency.ts`. ✓
