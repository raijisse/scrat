# Insights Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add cumulative curve toggle, monthly summary line, and savings allocation bars to the existing dashboard — no new screens or cards.

**Architecture:** Three independent additions that layer onto existing components. The `Account` data model gains a `category` field. `TotalCard` gains two new sub-sections (summary line + allocation bars). `MonthlyChart` gains a toggle between stacked-area and cumulative-line views. `dashboard.rs` gets matching static HTML for all three.

**Tech Stack:** Rust (storage, aggregation, dashboard HTML), React/TypeScript (components), Recharts (chart), inline SVG (HTML sparkline)

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `src-tauri/src/storage.rs` | Modify | Add `category` field to `Account` |
| `src/types.ts` | Modify | Add `category` to `Account` interface |
| `src/components/TotalCard.tsx` | Modify | Add monthly summary + allocation bars |
| `src/components/TotalCard.css` | Modify | Styles for new sub-sections |
| `src/components/MonthlyChart.tsx` | Modify | Add cumulative toggle + line chart mode |
| `src/components/MonthlyChart.css` | Modify | Toggle button styles |
| `src-tauri/src/dashboard.rs` | Modify | Monthly summary, allocation bars, SVG sparkline |
| `src-tauri/src/aggregation.rs` | No change | Already provides all data needed |

---

### Task 1: Add `category` field to Account

**Files:**
- Modify: `src-tauri/src/storage.rs` — `Account` struct (~line 8-21)
- Modify: `src/types.ts` — `Account` interface (~line 7-15)

- [ ] **Step 1: Add category field to Rust Account struct**

In `src-tauri/src/storage.rs`, add a `category` field to the `Account` struct and a default function:

```rust
fn default_category() -> String {
    "safe".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
    #[serde(default)]
    pub target_history: HashMap<u16, f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_deposits: Option<f64>,
    #[serde(default = "default_category")]
    pub category: String,
}
```

Update `default_data()` accounts to set explicit categories:
- `livret-a` → `"safe"`
- `per` → `"retirement"`
- `pee` → `"market"`
- `pea` → `"market"`

- [ ] **Step 2: Add category to TypeScript Account interface**

In `src/types.ts`, add to `Account`:

```typescript
export interface Account {
  id: string;
  label: string;
  initial_balance: number;
  target: number;
  color: string;
  target_history: Record<number, number>;
  total_deposits?: number;
  category?: string;  // "safe" | "market" | "retirement", defaults to "safe"
}
```

- [ ] **Step 3: Run cargo test to verify backward compatibility**

Run: `cd src-tauri && cargo test`
Expected: all 27 tests pass — existing JSON without `category` deserializes with default `"safe"`.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/storage.rs src/types.ts
git commit -m "feat: add category field to Account for savings allocation"
```

---

### Task 2: Monthly summary line in TotalCard (React)

**Files:**
- Modify: `src/components/TotalCard.tsx`
- Modify: `src/components/TotalCard.css`

- [ ] **Step 1: Add monthly summary computation**

In `TotalCard.tsx`, add a helper function before the component:

```typescript
function computeMonthlySummary(
  snapshots: MonthlySnapshot[],
  totalCurrent: number,
  totalTarget: number,
): { month: string; contributions: number; gains: number; pct: number; deltaPct: number } | null {
  const months = [...new Set(snapshots.map((s) => s.month))].sort();
  if (months.length < 2) return null;

  // Use last month with data
  const currentMonth = months[months.length - 1];
  const prevMonth = months[months.length - 2];

  const currentSnaps = snapshots.filter((s) => s.month === currentMonth);
  const prevSnaps = snapshots.filter((s) => s.month === prevMonth);

  const contributions = currentSnaps.reduce((sum, s) => sum + s.total_contributions, 0);
  const gains = currentSnaps.reduce((sum, s) => sum + s.capital_gain, 0);
  const pct = totalTarget > 0 ? (totalCurrent / totalTarget) * 100 : 100;

  const prevTotal = prevSnaps.reduce((sum, s) => sum + s.balance, 0);
  const prevPct = totalTarget > 0 ? (prevTotal / totalTarget) * 100 : 100;
  const deltaPct = pct - prevPct;

  const [, m] = currentMonth.split("-");
  const names = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
  const month = names[parseInt(m) - 1];

  return { month, contributions, gains, pct, deltaPct };
}
```

- [ ] **Step 2: Render the summary line in TotalCard**

In the `TotalCard` component, after the `<ProgressBar>` and before the `<div className="total-stats">`, add:

```tsx
{(() => {
  const summary = computeMonthlySummary(snapshots, totalCurrent, projection.total_target);
  if (!summary) return null;
  const gainsColor = summary.gains >= 0 ? "var(--green)" : "var(--red)";
  const deltaColor = summary.deltaPct >= 0 ? "var(--green)" : "var(--orange)";
  const deltaSign = summary.deltaPct >= 0 ? "+" : "";
  const gainsSign = summary.gains >= 0 ? "+" : "";
  return (
    <div className="monthly-summary">
      {summary.month} : +{formatCurrency(summary.contributions, currency)} versés
      {" · "}<span style={{ color: gainsColor }}>{gainsSign}{formatCurrency(summary.gains, currency)} gains</span>
      {" · "}{summary.pct.toFixed(1)}% <span style={{ color: deltaColor }}>({deltaSign}{summary.deltaPct.toFixed(1)}%)</span>
    </div>
  );
})()}
```

- [ ] **Step 3: Add CSS for monthly summary**

In `src/components/TotalCard.css`, add:

```css
.monthly-summary {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
  margin: 4px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
```

- [ ] **Step 4: Verify in browser**

Run: `npm run dev` (or `cargo tauri dev`)
Expected: a summary line appears below the progress bar in the Total Épargne card showing month name, contributions, gains, and progress delta.

- [ ] **Step 5: Commit**

```bash
git add src/components/TotalCard.tsx src/components/TotalCard.css
git commit -m "feat: add monthly summary line to TotalCard"
```

---

### Task 3: Savings allocation bars in TotalCard (React)

**Files:**
- Modify: `src/components/TotalCard.tsx`
- Modify: `src/components/TotalCard.css`

- [ ] **Step 1: Update TotalCard props to include accounts**

In `TotalCard.tsx`, update the Props interface and function signature:

```typescript
interface Props {
  projection: Projection;
  snapshots: MonthlySnapshot[];
  currency: string;
  accounts: Account[];
}
```

Add the import for `Account`:
```typescript
import type { Projection, MonthlySnapshot, Account } from "../types";
```

- [ ] **Step 2: Update App.tsx to pass accounts to TotalCard**

In `src/App.tsx`, update the `<TotalCard>` usage (~line 256):

```tsx
<TotalCard projection={projection} snapshots={snapshots} currency={currency} accounts={accounts} />
```

- [ ] **Step 3: Add allocation bars rendering**

In `TotalCard.tsx`, after the monthly summary and before the `total-stats` div, add:

```tsx
{(() => {
  const CATEGORIES: { key: string; label: string; color: string }[] = [
    { key: "safe", label: "Sécurisé", color: "var(--green)" },
    { key: "market", label: "Marchés", color: "var(--cyan)" },
    { key: "retirement", label: "Retraite", color: "var(--purple)" },
  ];

  const totals: Record<string, number> = {};
  for (const a of accounts) {
    const cat = a.category || "safe";
    const ap = projection.per_account.find((p) => p.account_id === a.id);
    totals[cat] = (totals[cat] || 0) + (ap?.current_balance ?? 0);
  }

  const grandTotal = Object.values(totals).reduce((a, b) => a + b, 0);
  if (grandTotal <= 0) return null;

  const active = CATEGORIES.filter((c) => (totals[c.key] || 0) > 0);
  if (active.length <= 1) return null;

  return (
    <div className="allocation-bars">
      {active.map((cat) => {
        const amount = totals[cat.key] || 0;
        const pct = (amount / grandTotal) * 100;
        return (
          <div key={cat.key} className="allocation-row">
            <span className="allocation-label" style={{ color: cat.color }}>{cat.label}</span>
            <div className="allocation-bar-track">
              <div className="allocation-bar-fill" style={{ width: `${pct}%`, background: cat.color }} />
            </div>
            <span className="allocation-pct">{pct.toFixed(0)}%</span>
            <span className="allocation-amount">{formatCurrency(amount, currency)}</span>
          </div>
        );
      })}
    </div>
  );
})()}
```

- [ ] **Step 4: Add CSS for allocation bars**

In `src/components/TotalCard.css`, add:

```css
.allocation-bars {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 6px 0 4px;
}

.allocation-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
}

.allocation-label {
  min-width: 55px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.allocation-bar-track {
  flex: 1;
  height: 6px;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 3px;
  overflow: hidden;
}

.allocation-bar-fill {
  height: 100%;
  opacity: 0.7;
  border-radius: 3px;
}

.allocation-pct {
  min-width: 28px;
  text-align: right;
  font-weight: 600;
  color: var(--text-primary);
}

.allocation-amount {
  min-width: 60px;
  text-align: right;
  color: var(--text-secondary);
}
```

- [ ] **Step 5: Verify in browser**

Run the app. Expected: three colored bars appear in the Total Épargne card showing Sécurisé / Marchés / Retraite allocation. If only one category has accounts, bars are hidden.

- [ ] **Step 6: Commit**

```bash
git add src/components/TotalCard.tsx src/components/TotalCard.css src/App.tsx
git commit -m "feat: add savings allocation bars to TotalCard"
```

---

### Task 4: Cumulative toggle on MonthlyChart (React)

**Files:**
- Modify: `src/components/MonthlyChart.tsx`
- Modify: `src/components/MonthlyChart.css`

- [ ] **Step 1: Add toggle state and cumulative data**

In `MonthlyChart.tsx`, add a `viewMode` state and compute cumulative data alongside existing chart data. At the top of the component:

```typescript
const [viewMode, setViewMode] = useState<"monthly" | "cumulative">("monthly");
```

After the existing `chartData` computation, add:

```typescript
const cumulativeData = months.map((month) => {
  const row: Record<string, string | number> = { month: formatMonth(month), rawMonth: month };
  let total = 0;
  for (const account of accounts) {
    const snap = snapshots.find(
      (s) => s.month === month && s.account_id === account.id
    );
    let balance = snap?.balance ?? lastKnown[account.id];
    if (portfolios[account.id]) {
      balance += portfolios[account.id].total_value;
    }
    total += balance;
  }
  row.total = total;
  return row;
});
```

Note: `lastKnown` is already populated by the `chartData` computation above, so `cumulativeData` can reuse it for fallback balances, but since `chartData` already updates `lastKnown`, the cumulative total will be correct.

- [ ] **Step 2: Add toggle buttons in JSX**

Replace the opening `<div className="monthly-chart">` with:

```tsx
<div className="monthly-chart">
  <div className="chart-toggle">
    <button
      className={`chart-toggle-btn ${viewMode === "monthly" ? "active" : ""}`}
      onClick={() => setViewMode("monthly")}
    >
      Mensuel
    </button>
    <button
      className={`chart-toggle-btn ${viewMode === "cumulative" ? "active" : ""}`}
      onClick={() => setViewMode("cumulative")}
    >
      Cumulé
    </button>
  </div>
```

- [ ] **Step 3: Add cumulative chart rendering**

Wrap the existing `<ResponsiveContainer>` block in a conditional and add the cumulative chart:

```tsx
{viewMode === "monthly" ? (
  <ResponsiveContainer width="100%" height={220}>
    {/* ... existing AreaChart unchanged ... */}
  </ResponsiveContainer>
) : (
  <ResponsiveContainer width="100%" height={220}>
    <AreaChart
      data={cumulativeData}
      margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
    >
      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
      <XAxis
        dataKey="month"
        stroke="var(--text-secondary)"
        fontSize={10}
        tickLine={false}
      />
      <YAxis
        stroke="var(--text-secondary)"
        fontSize={10}
        tickLine={false}
        tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`}
      />
      <Tooltip
        contentStyle={{
          background: "var(--bg-card)",
          border: "1px solid var(--border)",
          borderRadius: 6,
          fontSize: 11,
          fontFamily: "inherit",
        }}
        formatter={(value: number) => [formatCurrency(value, currency), "Total"]}
      />
      <ReferenceLine
        y={totalTarget}
        stroke="var(--text-secondary)"
        strokeDasharray="6 4"
        label={{
          value: `Target ${formatCurrency(totalTarget, currency)}`,
          position: "right",
          fill: "var(--text-secondary)",
          fontSize: 10,
        }}
      />
      <Area
        type="monotone"
        dataKey="total"
        name="Total"
        stroke="var(--green)"
        fill="var(--green)"
        fillOpacity={0.1}
        strokeWidth={2}
      />
    </AreaChart>
  </ResponsiveContainer>
)}
```

The `selectedMonth` detail panel only shows for monthly view — wrap the existing `{selectedMonth && (...)}` block:

```tsx
{viewMode === "monthly" && selectedMonth && (
  <MonthDetail ... />
)}
```

- [ ] **Step 4: Add toggle CSS**

In `src/components/MonthlyChart.css`, add:

```css
.chart-toggle {
  display: flex;
  gap: 0;
  margin-bottom: 8px;
}

.chart-toggle-btn {
  font-family: inherit;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 1px;
  text-transform: uppercase;
  padding: 3px 10px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.15s;
}

.chart-toggle-btn:first-child {
  border-radius: 4px 0 0 4px;
}

.chart-toggle-btn:last-child {
  border-radius: 0 4px 4px 0;
  border-left: none;
}

.chart-toggle-btn.active {
  background: var(--green);
  color: var(--bg-primary);
  border-color: var(--green);
}
```

- [ ] **Step 5: Verify in browser**

Run the app. Expected: toggle buttons above the chart. "Mensuel" shows the existing stacked area. "Cumulé" shows a single smooth line with total savings over time and a dashed target line.

- [ ] **Step 6: Commit**

```bash
git add src/components/MonthlyChart.tsx src/components/MonthlyChart.css
git commit -m "feat: add cumulative view toggle to MonthlyChart"
```

---

### Task 5: Monthly summary in static HTML dashboard

**Files:**
- Modify: `src-tauri/src/dashboard.rs`

- [ ] **Step 1: Compute monthly summary data**

In `dashboard.rs`, add a helper function after the existing `compute_yearly_checkpoints`:

```rust
struct MonthlySummary {
    month_name: String,
    contributions: f64,
    gains: f64,
    pct: f64,
    delta_pct: f64,
}

fn compute_monthly_summary(
    snapshots: &[crate::aggregation::MonthlySnapshot],
    total_current: f64,
    total_target: f64,
) -> Option<MonthlySummary> {
    let mut months: Vec<String> = snapshots.iter().map(|s| s.month.clone()).collect();
    months.sort();
    months.dedup();
    if months.len() < 2 { return None; }

    let current_month = &months[months.len() - 1];
    let prev_month = &months[months.len() - 2];

    let current_snaps: Vec<_> = snapshots.iter().filter(|s| &s.month == current_month).collect();
    let prev_snaps: Vec<_> = snapshots.iter().filter(|s| &s.month == prev_month).collect();

    let contributions: f64 = current_snaps.iter().map(|s| s.total_contributions).sum();
    let gains: f64 = current_snaps.iter().map(|s| s.capital_gain).sum();
    let pct = if total_target > 0.0 { (total_current / total_target) * 100.0 } else { 100.0 };
    let prev_total: f64 = prev_snaps.iter().map(|s| s.balance).sum();
    let prev_pct = if total_target > 0.0 { (prev_total / total_target) * 100.0 } else { 100.0 };
    let delta_pct = pct - prev_pct;

    let month_names = [
        "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
        "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
    ];
    let m: usize = current_month[5..7].parse().unwrap_or(1);
    let month_name = month_names[m - 1].to_string();

    Some(MonthlySummary { month_name, contributions, gains, pct, delta_pct })
}
```

- [ ] **Step 2: Render monthly summary in HTML**

In the TOTAL ÉPARGNE section of `refresh_dashboard`, after the progress bar and before the stats row, add:

```rust
if let Some(summary) = compute_monthly_summary(&snapshots, total_current, total_target) {
    let gains_color = if summary.gains >= 0.0 { "#00ff9f" } else { "#ff5555" };
    let gains_sign = if summary.gains >= 0.0 { "+" } else { "" };
    let delta_color = if summary.delta_pct >= 0.0 { "#00ff9f" } else { "#ff9f43" };
    let delta_sign = if summary.delta_pct >= 0.0 { "+" } else { "" };
    write!(html, r#"    <div style="font-size:11px;font-weight:500;color:#8a8aa0;margin:4px 0;white-space:nowrap">
      {month} : +{contrib} versés · <span style="color:{gc}">{gs}{gains}</span> gains · {pct:.1}% <span style="color:{dc}">({ds}{dp:.1}%)</span>
    </div>
"#,
        month = summary.month_name,
        contrib = format_money(summary.contributions, &currency_symbol),
        gc = gains_color,
        gs = gains_sign,
        gains = format_money(summary.gains.abs(), &currency_symbol),
        pct = summary.pct,
        dc = delta_color,
        ds = delta_sign,
        dp = summary.delta_pct,
    ).unwrap();
}
```

- [ ] **Step 3: Run cargo test**

Run: `cd src-tauri && cargo test`
Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/dashboard.rs
git commit -m "feat: add monthly summary to static HTML dashboard"
```

---

### Task 6: Savings allocation bars in static HTML dashboard

**Files:**
- Modify: `src-tauri/src/dashboard.rs`

- [ ] **Step 1: Render allocation bars in HTML**

In the TOTAL ÉPARGNE section, after the monthly summary and before the stats row, add:

```rust
{
    let categories: Vec<(&str, &str, &str)> = vec![
        ("safe", "Sécurisé", "#00ff9f"),
        ("market", "Marchés", "#00d4ff"),
        ("retirement", "Retraite", "#b388ff"),
    ];

    let mut cat_totals: std::collections::HashMap<&str, f64> = std::collections::HashMap::new();
    for ap in &projection.per_account {
        let account = data.accounts.iter().find(|a| a.id == ap.account_id);
        let cat = account.map(|a| a.category.as_str()).unwrap_or("safe");
        *cat_totals.entry(cat).or_insert(0.0) += ap.current_balance;
    }
    let grand_total: f64 = cat_totals.values().sum();

    let active: Vec<_> = categories.iter().filter(|(k, _, _)| cat_totals.get(k).copied().unwrap_or(0.0) > 0.0).collect();

    if grand_total > 0.0 && active.len() > 1 {
        write!(html, r#"    <div style="display:flex;flex-direction:column;gap:3px;margin:6px 0 4px">"#).unwrap();
        for (key, label, color) in &active {
            let amount = cat_totals.get(key).copied().unwrap_or(0.0);
            let pct = (amount / grand_total) * 100.0;
            write!(html, r#"
      <div style="display:flex;align-items:center;gap:6px;font-size:10px">
        <span style="color:{color};min-width:55px;font-weight:600">{label}</span>
        <div style="flex:1;height:6px;background:#0a0a0f;border:1px solid #1a1a2e;border-radius:3px;overflow:hidden">
          <div style="height:100%;width:{pct:.1}%;background:{color};opacity:0.7;border-radius:3px"></div>
        </div>
        <span style="min-width:28px;text-align:right;font-weight:600;color:#e0e0f0">{pct:.0}%</span>
        <span style="min-width:60px;text-align:right;color:#8a8aa0">{amount}</span>
      </div>"#,
                color = color,
                label = label,
                pct = pct,
                amount = format_money(amount, &currency_symbol),
            ).unwrap();
        }
        write!(html, r#"
    </div>"#).unwrap();
    }
}
```

- [ ] **Step 2: Run cargo test**

Run: `cd src-tauri && cargo test`
Expected: all tests pass.

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/dashboard.rs
git commit -m "feat: add savings allocation bars to static HTML dashboard"
```

---

### Task 7: Cumulative SVG sparkline in static HTML dashboard

**Files:**
- Modify: `src-tauri/src/dashboard.rs`

- [ ] **Step 1: Add SVG sparkline generator**

In `dashboard.rs`, add a helper function:

```rust
fn cumulative_sparkline_svg(
    snapshots: &[crate::aggregation::MonthlySnapshot],
    accounts: &[crate::storage::Account],
    width: f64,
    height: f64,
) -> String {
    // Compute total balance per month
    let mut months: Vec<String> = snapshots.iter().map(|s| s.month.clone()).collect();
    months.sort();
    months.dedup();
    if months.len() < 2 { return String::new(); }

    let mut totals: Vec<f64> = Vec::new();
    let mut last_known: std::collections::HashMap<&str, f64> = accounts.iter()
        .map(|a| (a.id.as_str(), a.initial_balance))
        .collect();

    for month in &months {
        let mut total = 0.0;
        for account in accounts {
            let snap = snapshots.iter().find(|s| &s.month == month && s.account_id == account.id);
            let balance = snap.map(|s| s.balance).unwrap_or(*last_known.get(account.id.as_str()).unwrap_or(&0.0));
            if let Some(s) = snap { last_known.insert(&account.id, s.balance); }
            total += balance;
        }
        totals.push(total);
    }

    let min_val = totals.iter().cloned().fold(f64::INFINITY, f64::min);
    let max_val = totals.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let range = max_val - min_val;
    if range <= 0.0 { return String::new(); }

    let padding = 2.0;
    let draw_w = width - padding * 2.0;
    let draw_h = height - padding * 2.0;

    let points: Vec<String> = totals.iter().enumerate().map(|(i, v)| {
        let x = padding + (i as f64 / (totals.len() - 1) as f64) * draw_w;
        let y = padding + draw_h - ((v - min_val) / range) * draw_h;
        format!("{:.1},{:.1}", x, y)
    }).collect();

    format!(
        r#"<svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" style="display:block;margin:6px 0">
  <polyline points="{pts}" fill="none" stroke="#00ff9f" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
</svg>"#,
        w = width, h = height, pts = points.join(" "),
    )
}
```

- [ ] **Step 2: Render sparkline in the Total Épargne section**

In the TOTAL ÉPARGNE section, after the allocation bars and before the stats row, add:

```rust
let sparkline = cumulative_sparkline_svg(&snapshots, &data.accounts, 200.0, 30.0);
if !sparkline.is_empty() {
    write!(html, "    {}\n", sparkline).unwrap();
}
```

- [ ] **Step 3: Run cargo test**

Run: `cd src-tauri && cargo test`
Expected: all tests pass.

- [ ] **Step 4: Verify by opening the dashboard HTML**

Run the app, then open the generated `dashboard.html` in a browser. Expected: a small green sparkline appears in the Total Épargne section showing the cumulative savings trajectory.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/dashboard.rs
git commit -m "feat: add cumulative SVG sparkline to static HTML dashboard"
```
