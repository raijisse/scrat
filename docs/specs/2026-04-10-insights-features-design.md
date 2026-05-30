# Insights Features — Design Spec

Three additions to the existing dashboard to improve temporal awareness and asset visibility, without adding new screens or cards.

## 1. Cumulative Curve (toggle on MonthlyChart)

### React App

Add a text toggle above the existing `MonthlyChart`: **Mensuel | Cumulé**.

- **Mensuel** (default): current stacked area chart (contributions vs gains per month).
- **Cumulé**: single line chart showing total savings over time (sum of all account balances at each month). A horizontal dashed line at the total target level.
- Toggle is local component state, not persisted.

Data source: the existing `MonthlySnapshot[]` already has per-account per-month balances. The cumulative view groups by month and sums all account balances.

### Static HTML Dashboard

A small inline SVG sparkline showing the cumulative trajectory, placed below the "Total Épargne" progress bar. No interactivity (no JS). The sparkline is generated in `dashboard.rs` using the same snapshot data.

Dimensions: ~200px wide, ~30px tall. Single stroke line, same green color as the total bar.

## 2. Monthly Summary Line

A single text line inserted in `TotalCard` (React) and in the Total Épargne card (HTML), below the progress bar and above the countdown/projection.

Format:
```
{month} : +{contributions} versés · {gains_sign}{gains} gains · {pct}% ({delta_sign}{delta}%)
```

Example:
```
Avril : +1 200 € versés · +340 € gains · 68.2% (+2.1%)
```

### Logic

- **Which month**: current month if it has at least one entry, otherwise last complete month.
- **Contributions**: sum of `total_contributions` across all accounts for that month.
- **Gains**: sum of `capital_gain` across all accounts for that month.
- **Progress %**: current total balance / total target × 100.
- **Delta %**: difference in progress % vs previous month. Green if positive, orange if negative.
- **No data**: if fewer than 2 months of snapshots exist, don't render the line at all.

### Style

Same font size and weight as the existing `projection-text` class. Single line. Colors: gains green if positive, red if negative. Delta green if positive, orange if negative.

## 3. Savings Allocation Bars

Horizontal stacked bars in `TotalCard` (React) and Total Épargne card (HTML), below the monthly summary line.

### Categories

Each account gets a `category` field (new optional field on `Account`):

| Category | Label (FR) | Color | Examples |
|----------|-----------|-------|----------|
| `safe` | Sécurisé | `#00ff9f` (green) | Livret A, LDDS |
| `market` | Marchés | `#00d4ff` (cyan) | PEA, PEE, CTO |
| `retirement` | Retraite | `#b388ff` (violet) | PER |

Default value: `"safe"` (backward compatible via `#[serde(default)]`).

### Data Model Change

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    // ... existing fields ...
    #[serde(default = "default_category")]
    pub category: String,
}

fn default_category() -> String { "safe".into() }
```

Existing accounts in `default_data()` get their category set explicitly:
- `livret-a` → `"safe"`
- `pea`, `pee` → `"market"`
- `per` → `"retirement"`

### Rendering

Three horizontal bars, one per category, showing:
```
{label}   {bar}  {pct}%  {amount}
```

Bar widths proportional to their share of total savings. Only categories with at least one account are shown.

### React

Rendered as a small component inside `TotalCard`, below the monthly summary. Bars use the same `progress` CSS class structure already in the app.

### HTML Dashboard

Same layout using existing `detail-row` and `progress` CSS patterns from `dashboard.rs`.

## Out of Scope

- Account category editing UI (for now, set in default_data and editable via JSON)
- Net worth allocation (C2) — can be added later with the same pattern
- Portfolio sub-allocation by sector/geography (C3)
- Persistence of chart toggle state
