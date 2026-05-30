# Monthly Gains Includes Portfolio Value Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the "gains" line of the monthly summary reflect economic gain (cash + portfolio market value) instead of cash-only `capital_gain`, so position accounts (PEA) stop reporting phantom losses when cash is deployed into shares.

**Architecture:** Extract a pure `computeMonthlyGains` helper (TS) that mirrors the existing `totalAtMonth` cash+portfolio logic. `computeMonthlySummary` (in `TotalCard.tsx`) calls it instead of summing `MonthlySnapshot.capital_gain`. The same fix is applied in `dashboard.rs::compute_monthly_summary` (Rust) for the iCloud static HTML and the mobile web view. No data migration, no change to `MonthlySnapshot.capital_gain` semantics.

**Tech Stack:** TypeScript + vitest (frontend), Rust + cargo test (backend).

---

### Task 1: `computeMonthlyGains` helper (TDD)

**Files:**
- Create: `src/utils/monthlyGains.ts`
- Test: `src/utils/__tests__/monthlyGains.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/utils/__tests__/monthlyGains.test.ts
import { describe, it, expect } from "vitest";
import { computeMonthlyGains } from "../monthlyGains";
import type { Account, MonthlySnapshot } from "../../types";

function snap(account_id: string, month: string, balance: number, contributions = 0): MonthlySnapshot {
  return { month, account_id, balance, total_contributions: contributions, capital_gain: 0, progress_pct: 0 };
}

function acct(id: string, initial_balance = 0): Account {
  return { id, label: id, initial_balance, target: 0, color: "000000", target_history: {} } as Account;
}

describe("computeMonthlyGains", () => {
  it("matches legacy capital_gain for an account with no positions", () => {
    // Livret-style account: +200€ deposit, balance went 1000 -> 1300. capital_gain = 1300-1000-200 = 100.
    const snapshots = [snap("livret", "2026-04", 1000), snap("livret", "2026-05", 1300, 200)];
    const accounts = [acct("livret")];
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, {});
    expect(gain).toBe(100);
  });

  it("absorbs a cash->shares conversion as ~0 instead of a fake loss", () => {
    // PEA: cash 2250 -> 691 (1559€ used to buy shares), +425€ deposit.
    // Portfolio went 12338 (April snapshot) -> 14000 (live). Net economic move:
    // (691 + 14000) - (2250 + 12338) - 425 = 14691 - 14588 - 425 = -322.
    const snapshots = [snap("pea", "2026-04", 2250), snap("pea", "2026-05", 691, 425)];
    const accounts = [acct("pea")];
    const portfolioSnapshots = { "2026-04_pea": 12338 };
    const livePortfolioValues = { pea: 14000 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, portfolioSnapshots, livePortfolioValues);
    expect(gain).toBeCloseTo(-322, 5);
  });

  it("uses 0 for a missing previous portfolio snapshot", () => {
    const snapshots = [snap("pea", "2026-04", 2250), snap("pea", "2026-05", 2300, 0)];
    const accounts = [acct("pea")];
    const livePortfolioValues = { pea: 500 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, livePortfolioValues);
    // (2300 + 500) - (2250 + 0) - 0 = 550
    expect(gain).toBe(550);
  });

  it("falls back to account.initial_balance when no prev snapshot exists", () => {
    const snapshots = [snap("new", "2026-05", 1200, 100)];
    const accounts = [acct("new", 1000)];
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, {}, {});
    // (1200 + 0) - (1000 + 0) - 100 = 100
    expect(gain).toBe(100);
  });

  it("sums across accounts, skipping accounts with no snapshot this month", () => {
    const snapshots = [
      snap("livret", "2026-04", 1000),
      snap("livret", "2026-05", 1300, 200), // gain = 100
      snap("pea", "2026-04", 500),
      snap("pea", "2026-05", 200, 0),       // cash dropped 300, portfolio went 1000 -> 1400 (gain = (200+1400)-(500+1000)-0 = 100)
      snap("idle", "2026-04", 800),         // no snapshot in May → skipped
    ];
    const accounts = [acct("livret"), acct("pea"), acct("idle")];
    const portfolioSnapshots = { "2026-04_pea": 1000 };
    const livePortfolioValues = { pea: 1400 };
    const gain = computeMonthlyGains("2026-05", "2026-04", snapshots, accounts, portfolioSnapshots, livePortfolioValues);
    expect(gain).toBe(200);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- src/utils/__tests__/monthlyGains.test.ts`
Expected: FAIL — cannot resolve `../monthlyGains`.

- [ ] **Step 3: Write the implementation**

```ts
// src/utils/monthlyGains.ts
import type { Account, MonthlySnapshot } from "../types";

/**
 * Economic gain for the current month, summed across accounts.
 *
 * Per account:
 *   gain = (cash_now + portfolio_now) - (cash_prev + portfolio_prev) - contributions_now
 *
 * For accounts without positions, portfolio terms are 0 and this collapses to the
 * legacy capital_gain formula. Accounts with no snapshot this month are skipped.
 */
export function computeMonthlyGains(
  currentMonth: string,
  prevMonth: string,
  snapshots: MonthlySnapshot[],
  accounts: Account[],
  portfolioSnapshots: Record<string, number>,
  livePortfolioValues: Record<string, number>,
): number {
  let total = 0;
  for (const account of accounts) {
    const cur = snapshots.find((s) => s.account_id === account.id && s.month === currentMonth);
    if (!cur) continue;

    const prevSnap = snapshots
      .filter((s) => s.account_id === account.id && s.month <= prevMonth)
      .sort((a, b) => a.month.localeCompare(b.month))
      .at(-1);
    const cashPrev = prevSnap?.balance ?? account.initial_balance;
    const portfolioNow = livePortfolioValues[account.id] ?? 0;
    const portfolioPrev = portfolioSnapshots[`${prevMonth}_${account.id}`] ?? 0;

    total += cur.balance + portfolioNow - (cashPrev + portfolioPrev) - cur.total_contributions;
  }
  return total;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- src/utils/__tests__/monthlyGains.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/monthlyGains.ts src/utils/__tests__/monthlyGains.test.ts
git commit -m "feat(monthly): computeMonthlyGains helper (cash + portfolio)"
```

---

### Task 2: Wire `computeMonthlyGains` into `computeMonthlySummary`

**Files:**
- Modify: `src/components/TotalCard.tsx` (the `computeMonthlySummary` function, around lines 32-82)

- [ ] **Step 1: Replace the gains computation**

In `src/components/TotalCard.tsx`, add the import near the top of the existing import block:

```tsx
import { computeMonthlyGains } from "../utils/monthlyGains";
```

Then in `computeMonthlySummary`, replace this line:

```tsx
  const gains = currentSnaps.reduce((sum, s) => sum + s.capital_gain, 0);
```

with:

```tsx
  const gains = computeMonthlyGains(
    currentMonth,
    prevMonth,
    snapshots,
    accounts,
    portfolioSnapshots,
    livePortfolioValues,
  );
```

The `currentSnaps` filter immediately above (`const currentSnaps = snapshots.filter((s) => s.month === currentMonth);`) is still used by the `contributions` reduce on the next line — leave it alone.

- [ ] **Step 2: Run the full test suite**

Run: `npm test`
Expected: all tests pass (no test asserts the old buggy `gains` value, so nothing should regress).

- [ ] **Step 3: Run the build**

Run: `npm run build`
Expected: tsc passes, vite build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/components/TotalCard.tsx
git commit -m "fix(monthly): use cash + portfolio for monthly gains line (frontend)"
```

---

### Task 3: Apply the same fix in `dashboard.rs` (Rust) + a Rust unit test

**Files:**
- Modify: `src-tauri/src/dashboard.rs` (the `compute_monthly_summary` function, around lines 1150-1201)

- [ ] **Step 1: Replace the gains computation in `compute_monthly_summary`**

In `src-tauri/src/dashboard.rs`, locate this line inside `compute_monthly_summary`:

```rust
    let gains: f64 = current_snaps.iter().map(|s| s.capital_gain).sum();
```

Replace it with a per-account economic gain (mirror of the TS helper). The `current_month`, `prev_month`, `snapshots`, `accounts`, `portfolio_snapshots`, `live_portfolio_values` variables are all already in scope from earlier in the function:

```rust
    let gains: f64 = accounts.iter().filter_map(|account| {
        // Skip accounts without a snapshot this month (matches existing behaviour).
        let cur = snapshots.iter().find(|s| s.account_id == account.id && &s.month == current_month)?;
        let cash_prev = snapshots.iter()
            .filter(|s| s.account_id == account.id && s.month.as_str() <= prev_month.as_str())
            .max_by(|a, b| a.month.cmp(&b.month))
            .map(|s| s.balance)
            .unwrap_or(account.initial_balance);
        let portfolio_now = live_portfolio_values.get(&account.id).copied().unwrap_or(0.0);
        let portfolio_prev = portfolio_snapshots
            .get(&format!("{}_{}", prev_month, account.id))
            .copied()
            .unwrap_or(0.0);
        Some((cur.balance + portfolio_now) - (cash_prev + portfolio_prev) - cur.total_contributions)
    }).sum();
```

The `current_snaps` binding immediately above stays — it's still used by the `contributions` sum on the next line.

- [ ] **Step 2: Append a `#[cfg(test)]` mod block at the end of `src-tauri/src/dashboard.rs`**

At the very end of `src-tauri/src/dashboard.rs`, append:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::aggregation::MonthlySnapshot;
    use crate::storage::Account;
    use std::collections::HashMap;

    fn snap(account_id: &str, month: &str, balance: f64, contributions: f64) -> MonthlySnapshot {
        MonthlySnapshot {
            month: month.to_string(),
            account_id: account_id.to_string(),
            balance,
            total_contributions: contributions,
            capital_gain: 0.0,
            progress_pct: 0.0,
        }
    }

    fn acct(id: &str, initial_balance: f64) -> Account {
        Account {
            id: id.to_string(),
            label: id.to_string(),
            initial_balance,
            target: 0.0,
            color: "000000".to_string(),
            target_history: Default::default(),
            category: None,
        }
    }

    #[test]
    fn monthly_gains_use_portfolio_value_for_position_accounts() {
        // PEA: cash 2250 -> 691 (-1559), deposit +425; portfolio 12338 (April) -> 14000 (live).
        // Expected gain ≈ (691 + 14000) - (2250 + 12338) - 425 = -322.
        let snapshots = vec![
            snap("pea", "2026-04", 2250.0, 0.0),
            snap("pea", "2026-05", 691.0, 425.0),
        ];
        let accounts = vec![acct("pea", 0.0)];
        let mut portfolio_snapshots = HashMap::new();
        portfolio_snapshots.insert("2026-04_pea".to_string(), 12338.0);
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 14000.0);

        let summary = compute_monthly_summary(&snapshots, &accounts, 0.0, &portfolio_snapshots, &live)
            .expect("summary should be Some when 2+ months exist");

        assert!((summary.gains - (-322.0)).abs() < 0.01, "gains was {}", summary.gains);
    }
}
```

If the `Account` struct in `src-tauri/src/storage.rs` does not have a `category: Option<String>` field, drop that line from `acct(...)`. Confirm by checking `src-tauri/src/storage.rs` once — adjust the literal to match the real struct. (Do NOT add any field to `Account`; only mirror what's there.)

- [ ] **Step 3: Run cargo build + tests**

Run: `cd src-tauri && cargo test --no-default-features compute_monthly && cd ..`
Expected: the new test passes; no other test breaks. If `--no-default-features` is not how this project usually runs Rust tests, also try `cd src-tauri && cargo test compute_monthly && cd ..`.

- [ ] **Step 4: Verify the full frontend test suite + build still pass**

Run: `npm test && npm run build`
Expected: 54+ tests pass (no regression), build succeeds.

- [ ] **Step 5: Manual sanity check on the running app**

If `npm run tauri dev` is already running, the app should auto-reload. Confirm: the « Mai : … gains » line is no longer −1 749€ — the value should be small (within a few hundred €) and reflect the real market move, while Livret A / PER / PEE Picta contributions remain identical.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/dashboard.rs
git commit -m "fix(monthly): use cash + portfolio for monthly gains line (rust)"
```

---

## Self-Review Notes

- **Spec coverage:** TS helper (T1), TotalCard wiring (T2), Rust mirror + test (T3). Display unchanged (no task needed; the spec says we don't touch the label or layout). `capital_gain` semantics unchanged (no task needed; we don't touch `aggregation.rs`).
- **Type consistency:** `computeMonthlyGains` signature in T1 (`(currentMonth, prevMonth, snapshots, accounts, portfolioSnapshots, livePortfolioValues)`) is exactly the call site used in T2. The Rust formula in T3 takes the same 6 inputs (already in scope inside `compute_monthly_summary`).
- **Account struct field-set risk:** the Rust test builds an `Account` literal. The plan flags the one field (`category`) to verify against the real struct before committing — that's the single point where the engineer needs to look at `storage.rs` to confirm. Everything else uses the real public types (`MonthlySnapshot`, `HashMap`).
- **No placeholders:** every step contains exact code, exact paths, exact commands, expected outcomes.
