# Monthly Gains Includes Portfolio Value — Design Spec

Fix the monthly summary "gains" line so it reflects the *economic* gain (cash + portfolio market value) for accounts with positions, not just the change in cash balance.

## Problem

The Total card displays `Mois : +X versés · ±Y gains · ±Z% vs mois préc.` The `gains` figure is computed as `sum(MonthlySnapshot.capital_gain)` (`TotalCard.tsx:48`, `dashboard.rs:1168`), where each `capital_gain = balance − prev_balance − total_contributions` (`aggregation.rs:46`).

For accounts that hold market positions (e.g. PEA), the recorded `balance` is **cash only** — it does not include the market value of the held positions. So when cash is deployed into shares, the cash balance drops, and `capital_gain` looks deeply negative even though the value was just transferred from cash into stock.

Concrete current symptom (mai 2026, profil regis) : `gains` = −1 749€, dominated by PEA at −1 984€. Real cause: the user reinvested the cash proceeds from a "gestion profilée" liquidation into the 8 tracked ETF/stock positions; cash dropped from 2 250€ to 691€, but that ~1 559€ + the +425€ deposit + the now-absorbed gestion profilée value all became market value of the positions. The actual market move was small.

The `% vs mois préc.` line, just to the right, is already correct: its `total_at_month` helper uses `cash + portfolio` (`TotalCard.tsx:60-65`, `dashboard.rs`). The inconsistency is between two adjacent figures on the same line.

## Solution

Replace the `gains` sum with a per-account computation that mirrors how `total_at_month` already accounts for portfolio value.

### New per-account formula (current month)

```
gain_account = (cash_now + portfolio_now)
             − (cash_prev + portfolio_prev)
             − contributions_current_month
```

where, for the latest month in the snapshots series and its predecessor:

- `cash_now` = current month `MonthlySnapshot.balance` for the account.
- `cash_prev` = balance of the last snapshot for that account with `month ≤ prev_month`, falling back to `account.initial_balance` if none exists.
- `portfolio_now` = `livePortfolioValues[account.id] ?? 0`.
- `portfolio_prev` = `portfolio_snapshots["{prev_month}_{account.id}"] ?? 0`.
- `contributions_current_month` = current month `MonthlySnapshot.total_contributions` for the account.

The displayed `gains` is the sum of `gain_account` across all accounts that have a snapshot in the current month (same set as today).

For accounts **without positions**, both portfolio terms collapse to 0, and the formula degenerates to `cash_now − cash_prev − contributions = capital_gain`. Livret A, PER, PEE Picta keep their existing numbers exactly.

### Files Changed

| File | Change |
|------|--------|
| `src/components/TotalCard.tsx` | Add a pure `computeMonthlyGains(...)` helper; `computeMonthlySummary` calls it instead of `sum(s.capital_gain)`. |
| `src-tauri/src/dashboard.rs` | Apply the same logic in `compute_monthly_summary` (the function around line ~1150-1185) for the iCloud `dashboard.html` and the mobile web view. |
| `src/utils/__tests__/totalCard.test.ts` *(new)* | Unit tests for the TS helper. |

### Display

Unchanged. The text remains `Mois : +X versés · ±Y gains · ±Z% vs mois préc.` — only the *value* of `gains` changes (`gains >= 0 ? green : red`, sign prefix as today). The label "gains" becomes accurate instead of misleading.

### Edge Cases

- **No positions in the account** → both portfolio terms = 0 → matches today's behaviour.
- **First month after positions were added (no `portfolio_snapshots` for prev month)** → `portfolio_prev = 0`, so the entire `portfolio_now` registers as a gain that month. Symmetric to how `total_at_month` already behaves; acceptable one-time effect, accepted by current code.
- **Account has no snapshot in current month** → not summed (same exclusion as today).
- **Account has positions but no live quote yet** → `livePortfolioValues[id]` undefined → `portfolio_now = 0`. Same fallback policy as `total_at_month`.

### Testing

Vitest tests in `src/utils/__tests__/totalCard.test.ts` cover:
1. Account without positions: the gain matches the legacy `capital_gain`.
2. Position account where cash is converted to shares mid-month: gain ≈ market move (small), not the cash drop.
3. Missing prev portfolio snapshot: portfolio_prev defaults to 0, no crash.
4. Multi-account mix (one cash account + one position account): sum is the sum of the two formulas.
5. No prior month (months.length < 2): summary is `null` (same as today).

The Rust side reuses existing tests in `dashboard.rs`; one additional unit test is added beside `compute_monthly_summary` to mirror case (2).

## Out of Scope

- `MonthlySnapshot.capital_gain` field semantics — unchanged. It remains cash-based; other consumers (aggregation tests, projection averages) keep their current behaviour.
- `projection.rs:77` — `monthly_avg_gain` for position accounts suffers from the same biais. Tracked, separate concern.
- Backfilling stored history. The fix is a derived calculation; no data migration.
- Reworking how the gestion profilée removal is recorded historically. Once the formula uses `cash + portfolio`, the May 2026 number self-corrects without touching historical entries.
