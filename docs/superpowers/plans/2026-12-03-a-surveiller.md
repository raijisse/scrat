# « À surveiller » : moins d'alertes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fewer alerts on the Accueil: every alert can be dismissed by touching it and only comes back when its situation changes; the PER reminder respects regular payments; stale balances leave; near-full livrets and maturities tighten; missing-info alerts are grouped.

**Architecture:** Everything stays in the pure insight engine `src/utils/alerts.ts` (`buildInsights`) plus one sheet on the Accueil. "Seen" reuses the existing per-person store (`seenKey`, `useSeenInsights`): the situation is encoded in the key, so nothing new is stored.

**Tech Stack:** React + TypeScript, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-a-surveiller-design.md`

## Global Constraints

- Branch `feat/a-surveiller` (from `feat/projets`). Régis authorized commit and push on it, then merge and a 0.6.0 deploy.
- UI text French, no explanatory text, dates with the year. Code and commits in English.
- Tests: `npx vitest run --dir src <pattern>`, never piped into `head`/`tail`.
- Visible count unchanged: 4 alerts on desktop, 3 on phone; « Tout voir » lists everything.

## Review Focus

1. **No PER at all, or PER with no ceiling known** → no crash, existing behaviour (the reminder logic only adds conditions). Task 1, `the PER reminder ignores a household without PER`.
2. **A paused, ended or not-yet-started plan** → it does not count as an active plan. Task 1, `only an active plan silences the PER reminder`.
3. **A seen key must be stable across reloads** (no date of the day, no float) → the same situation gives the same key. Task 2, `every insight has a stable seen key`.
4. **Exactly one missing info** → no sheet, the single alert keeps today's title and link. Task 3, `a single missing info keeps its own alert`.
5. **Foyer view** → missing infos of both people are grouped in one alert; PER rule looks at each household's own PER accounts. Task 1 and Task 3 foyer cases.

---

### Task 1: PER reminder, stale balances, near-full livret, maturities

**Files:** Modify `src/utils/alerts.ts` (§2 PER L194–250, §3 stale L286–314, §5 maturities L339–377, §6 near-full L379–400). Test: new `src/utils/__tests__/alerts.surveiller.test.ts`; update `alerts.test.ts`, `alerts.lotA.test.ts`, `DashboardPage.test.tsx` cases that assert removed or moved behaviour.

**Interfaces:** Produces nothing new; `Data` already has `plans?` and `entries`.

- [ ] **Step 1: Write the failing tests** in `alerts.surveiller.test.ts`, reusing the `data()`/`acc()`/`entry()` helper style of `alerts.lotA.test.ts`:
  - `the PER reminder waits 3 months after a payment`: PER with ceiling remaining; a deposit entry (contribution > 0) 2 months before `today` → no `per-remaining:*`; deposit 4 months before → present.
  - `only an active plan silences the PER reminder`: a plan on the PER, not paused, `start_date <= today`, no `end_date` → no reminder; same plan paused → reminder; `end_date < today` → reminder; `start_date > today` → reminder.
  - `the PER reminder ignores a household without PER`: no PER account → no PER insight, no throw.
  - The same two silencing rules apply to `per-deadline` (last quarter, no ceiling known).
  - `stale balances are no longer an alert`: an account without reading for 5 months → no `stale:*` and no grouped stale insight.
  - `a near-full livret shows only when full within 3 months`: 92 % with a pace that fills it in 2 months → present; in 8 months → absent; no pace → absent.
  - `maturities warn 3 months before`: `months_remaining` 3 → `maturity-soon`; 4 → absent; matured within 92 days → `maturity-done` (unchanged).
- [ ] **Step 2: Run, expect FAIL.** `npx vitest run --dir src alerts.surveiller`
- [ ] **Step 3: Implement.**
  - PER: a PER account belongs to a household when its owner (`ownerOf(id) || self`) is one of the household's declarants. "Last payment" = latest entry date with `contribution > 0` on those accounts. "Active plan" = a plan on those accounts with `!paused && start_date <= today && (!end_date || end_date >= today)`. Skip the household when a payment is less than 3 months old (`addMonths(lastPayment, 3) > today`) or an active plan exists. Same test for `per-deadline` over all PER accounts in view.
  - Remove §3 (both the single and the grouped stale insight). Keep `computeReviewState` import only if still used.
  - Near-full: push only when `pace > 0 && Math.ceil(e.remaining / pace) <= 3`.
  - Maturities: `m.months_remaining <= 3`.
- [ ] **Step 4: Run** `npx vitest run --dir src alerts DashboardPage`, update the old tests that pinned the removed behaviour (say why in the commit), expect PASS.
- [ ] **Step 5: Commit** → `feat(alerts): PER reminder waits for regular payments, no stale balances, tighter thresholds`

### Task 2: every alert can be dismissed

**Files:** Modify `src/utils/alerts.ts` (every `out.push` that has no `seenKey`). Test: `alerts.surveiller.test.ts`.

**Interfaces:** `Insight.seenKey` stays `string | undefined` in the type, but every insight built by `buildInsights` now carries one (the type is unchanged so callers stay compatible).

Keys (built with the existing `seen(kind, subject)` helper so the person is always named; `#…` suffixes encode the situation):
- `per-remaining`: `seen("per-remaining", household)` + `#${year}#${quarter}` where `quarter = Math.floor(monthsSinceLastPayment / 3)` (no payment ever → months since `${year}-01`).
- `per-deadline`: `seen("per-deadline", "per")` + same suffix computed over all PER accounts in view.
- `per-notice`: `seen("per-notice", household)` + `#${year}`.
- `projects-short`: `seen("projects-short", `${pid}:${bucket}`)` + `#${Math.round(missing / 10) * 10}`.
- `project-due`: `seen("project-due", key)`.
- grouped todo (Task 3): `seen("todo", "infos")` + `#${sortedIds.join(",")}`.
- Existing keys (ceiling-full, ceiling-near, pea-pme, maturity-*, av-allowance, cto-loss) unchanged.

- [ ] **Step 1: Write the failing tests**
  - `every insight has a stable seen key`: build a data set that produces each kind above; assert every insight has a `seenKey`, and building again (same `today`) gives the same keys.
  - `the PER reminder comes back after 3 more months without payment`: last payment 4 months before → key K1; 7 months before → key K2 ≠ K1; a new year → different key.
  - `a project shortfall comes back when the missing amount changes`: missing 2 000 → K1; 2 004 → same K1; 2 500 → K2.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the keys above. Update the comments that say "Une action : pas de « vu »".
- [ ] **Step 4: Run** `npx vitest run --dir src alerts seenInsights DashboardPage`, expect PASS (the "ended keys" cleanup must still forget keys of situations that no longer exist).
- [ ] **Step 5: Commit** → `feat(alerts): every alert can be dismissed until its situation changes`

### Task 3: « N infos à compléter » and its sheet

**Files:** Modify `src/utils/alerts.ts` (§8 L426–475), `src/pages/DashboardPage.tsx`. Create `src/components/home/TodoSheet.tsx`. Test: `alerts.surveiller.test.ts`, `src/pages/__tests__/DashboardPage.test.tsx`.

**Interfaces:**
- `Insight` gains `items?: { id: string; title: RichText; href: string }[]` (only on the grouped alert).
- Grouped alert: `id: "todo"`, `tone: "warn"`, `icon: "pencil"`, `rank: 40`, `title: [`${n} infos à compléter`]`, `body: []`, `href: "/?a-completer"`, `items` = the former alerts (`todo-versed:*`, `todo-income`, `todo-opening:*`) as `{ id, title, href }`, in today's order.
- With exactly one missing info: emit that single former alert unchanged (its id, title, href), plus its seen key `seen("todo", "infos") + #<id>`.
- `TodoSheet({ items, onClose, currency })`: a `Sheet` titled « À compléter », one link row per item (`<Link to={href}>` with the item title), closing on navigation.
- `DashboardPage`: when the URL has `a-completer`, open `TodoSheet` with the `items` of the `todo` insight; closing removes the parameter.

- [ ] **Step 1: Write the failing tests**
  - `missing infos are grouped in one alert`: one account with unknown versé + one undated PEA + income missing → one `todo` insight titled « 3 infos à compléter » with 3 items in that order, and no `todo-versed:*` / `todo-opening:*` / `todo-income` insight.
  - `a single missing info keeps its own alert`: only an undated PEA → `todo-opening:<id>` with today's title and href.
  - Foyer: missing infos of Camille and Sam → one grouped alert, items named with the owner (« PEA de Sam : date d'ouverture à compléter »).
  - `DashboardPage.test.tsx`: rendering at `/?a-completer` with the grouped data opens a dialog « À compléter » listing the 3 rows as links.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --dir src alerts DashboardPage` and `npx tsc --noEmit -p .`, expect PASS.
- [ ] **Step 5: Commit** → `feat(alerts): group missing infos in one alert with a sheet`

### Task 4: full check

- [ ] Run the whole front suite `npx vitest run --dir src` and `npx tsc --noEmit -p .`; expect all green.
- [ ] Visual check on the demo (camille, then sam, then foyer), Accueil at 1280 px and 390 px: the « À surveiller » card, the « Tout voir » sheet, and the « À compléter » sheet if the demo has missing infos. No text overflow, dates with the year.
