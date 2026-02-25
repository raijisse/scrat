# Financial Planner — Design Document

**Date**: 2026-02-25
**Status**: Approved

## Overview

Minimalist desktop app for tracking personal savings objectives across 4 investment accounts (Livret A, PEA, PER, PEE). TUI-modern aesthetic (btop/lazygit-inspired). Built with Tauri 2.0 (Rust backend + React/TS frontend).

**Objective**: Track progress toward a 55k€ total savings target by end of 2026, with month-by-month visibility on contributions vs capital gains.

## Goals

- **V1 scope**: 4 fixed accounts, free-form transaction entry, dashboard with projections
- **Core features**: (1) Dashboard with per-account gauges, sparklines, progress bars, (2) Free-date transaction entry (contribution + balance), (3) Monthly evolution chart, (4) Linear projection to target
- **Non-goals for V1**: Multi-year objectives, bank import, notifications, expense categories, account CRUD

## Tech Stack

- **Framework**: Tauri 2.0 (Rust backend + webview shell)
- **Frontend**: React + TypeScript + Vite
- **Charting**: Recharts (stacked area chart, sparklines)
- **Backend**: Rust for CRUD, aggregation, projection, JSON file I/O
- **Storage**: Single local JSON file (`~/.financial-planner/data.json`)
- **Font**: JetBrains Mono or Fira Code (monospace)

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                    Tauri 2.0 Shell                    │
│                                                      │
│  ┌───────────────────────┐  ┌──────────────────────┐ │
│  │    React Frontend      │  │    Rust Backend      │ │
│  │                        │  │                      │ │
│  │  - Dashboard (gauges,  │  │  - Account storage   │ │
│  │    sparklines, progress│  │  - Entry CRUD        │ │
│  │    bars)               │◄─►  - Monthly aggregator│ │
│  │  - Transaction form    │  │  - Projection engine │ │
│  │  - Monthly history     │  │  - JSON file I/O     │ │
│  │    chart               │  │                      │ │
│  │                        │  │  Storage:            │ │
│  │  Style: TUI moderne    │  │  ~/.financial-planner│ │
│  │  (btop-inspired)       │  │    /data.json        │ │
│  └───────────────────────┘  └──────────────────────┘ │
└──────────────────────────────────────────────────────┘
```

Communication via Tauri `invoke` (JS calls Rust commands, Rust returns JSON).

## Data Model

### Stored

```rust
struct Account {
    id: String,           // "livret-a", "pea", "per", "pee"
    label: String,        // "Livret A", "PEA", etc.
    initial_balance: f64, // Balance at tracking start
    target: f64,          // Target by deadline
    color: String,        // Display color hex
}

struct Entry {
    id: String,           // UUID
    account_id: String,   // Ref to Account
    date: NaiveDate,      // Free date
    contribution: f64,    // Amount deposited (0 if just a balance update)
    balance: f64,         // Total balance observed at this date
}

struct AppData {
    accounts: Vec<Account>,
    entries: Vec<Entry>,
    objective_deadline: NaiveDate, // 2026-12-31
}
```

### Computed (not stored)

```rust
struct MonthlySnapshot {
    month: String,              // "2026-02"
    account_id: String,
    balance: f64,               // Last observed balance of the month
    total_contributions: f64,   // Sum of contributions for the month
    capital_gain: f64,          // balance - prev_month_balance - contributions
    progress_pct: f64,          // % toward target
}
```

## Tauri Commands (API)

```rust
#[tauri::command]
fn get_accounts() -> Vec<Account>

#[tauri::command]
fn add_entry(account_id: String, date: String, contribution: f64, balance: f64) -> Entry

#[tauri::command]
fn delete_entry(entry_id: String) -> bool

#[tauri::command]
fn get_entries(account_id: Option<String>) -> Vec<Entry>

#[tauri::command]
fn get_monthly_snapshots() -> Vec<MonthlySnapshot>

#[tauri::command]
fn get_projection() -> Projection
```

```rust
struct Projection {
    per_account: Vec<AccountProjection>,
    total_current: f64,
    total_target: f64,
    estimated_target_date: Option<NaiveDate>,
}

struct AccountProjection {
    account_id: String,
    current_balance: f64,
    target: f64,
    monthly_avg_contribution: f64,
    monthly_avg_gain: f64,
    estimated_target_date: Option<NaiveDate>,
    on_track: bool,
}
```

Accounts are hardcoded at first launch (no account CRUD in V1).

## UI Design

Single-screen dashboard, btop-inspired TUI-modern style.

### Layout

```
┌─ FINANCIAL PLANNER ──────────────────────────────────────────┐
│                                                              │
│  ┌─ LIVRET A ──────────┐  ┌─ PEA ─────────────────┐        │
│  │ 19 200€ / 20 000€   │  │ 13 800€ / 23 000€     │        │
│  │ ████████████░░ 96%   │  │ █████░░░░░░░░░ 38%    │        │
│  │ +1 500€ versé        │  │ +1 300€ versé          │        │
│  │ +0€ plus-value       │  │ +200€ plus-value       │        │
│  │ ▁▂▃▃▄▅▆▇ sparkline  │  │ ▁▂▂▃▃▄▅▅ sparkline    │        │
│  └──────────────────────┘  └────────────────────────┘        │
│                                                              │
│  ┌─ PER ───────────────┐  ┌─ PEE PICTA ───────────┐        │
│  │ 4 500€ / 6 000€     │  │ 4 200€ / 6 000€       │        │
│  │ █████████░░░░ 75%    │  │ ████████░░░░░ 70%     │        │
│  │ +750€ versé          │  │ +2 100€ versé          │        │
│  │ ▁▂▃▄▅▅▆▆ sparkline  │  │ ▁▃▅▆▇▇ sparkline      │        │
│  └──────────────────────┘  └────────────────────────┘        │
│                                                              │
│  ┌─ TOTAL ───────────────────────────────────────────┐      │
│  │ 41 700€ / 55 000€    ██████████░░░░░░ 75.8%      │      │
│  │ Projection: target atteint en Nov 2026 ✓          │      │
│  └───────────────────────────────────────────────────┘      │
│                                                              │
│  ┌─ ÉVOLUTION MENSUELLE ─────────────────────────────┐      │
│  │  Stacked area chart (Recharts)                     │      │
│  │  - One area per account, colored                   │      │
│  │  - Dashed line at 55k target                       │      │
│  │  - X axis: months, Y axis: euros                   │      │
│  └────────────────────────────────────────────────────┘      │
│                                                              │
│  ┌─ SAISIE ──────────────────────────────────────────┐      │
│  │ > Date: [25/02/2026]  Support: [PEA ▾]            │      │
│  │   Versement: [500€]   Solde: [13 000€]            │      │
│  │                                    [ENREGISTRER]   │      │
│  └────────────────────────────────────────────────────┘      │
└──────────────────────────────────────────────────────────────┘
```

### Visual Style

- **Background**: `#0a0a0f` (near black)
- **Borders**: `#1a1a2e` (subtle blue-grey)
- **Text**: `#c0c0d0` (light grey)
- **Account colors**: Livret A `#00ff9f` (neon green), PEA `#00d4ff` (cyan), PER `#b388ff` (violet), PEE `#ffb300` (amber)
- **Progress**: green (on track), orange (behind), red (critical)
- **Font**: JetBrains Mono / Fira Code, monospace throughout

### Components

- **4 account cards**: balance/target, progress bar, cumulative contributions, capital gain, 6-month sparkline
- **Total card**: aggregated with projection sentence
- **Monthly evolution chart**: stacked area (Recharts), dashed target line, color legend
- **Entry form**: always visible at bottom, date + dropdown + contribution + balance

## Storage

Single file: `~/.financial-planner/data.json`

### Initial data (first launch)

```json
{
  "accounts": [
    { "id": "livret-a", "label": "Livret A", "initial_balance": 18700.0, "target": 22250.0, "color": "#00ff9f" },
    { "id": "per", "label": "PER", "initial_balance": 3750.0, "target": 6000.0, "color": "#b388ff" },
    { "id": "pee", "label": "PEE Picta", "initial_balance": 2100.0, "target": 6000.0, "color": "#ffb300" },
    { "id": "pea", "label": "PEA", "initial_balance": 12500.0, "target": 23000.0, "color": "#00d4ff" }
  ],
  "entries": [],
  "objective_deadline": "2026-12-31"
}
```

- First launch: create file with initial data if not exists
- Each mutation: atomic read-modify-write of the file
- Human-readable and editable

**Note**: Livret A target is 22 250€ (amount to reach before December PER transfer), not 20k€.

## Projection Engine

Linear projection per account:
1. Compute `monthly_avg_contribution` from all entries
2. Compute `monthly_avg_gain` (capital gains) from monthly snapshots
3. `monthly_growth = avg_contribution + avg_gain`
4. `months_to_target = (target - current_balance) / monthly_growth`
5. `estimated_date = now + months_to_target`

Global projection: sum of all accounts vs total target (55k€).

`on_track = estimated_date <= objective_deadline`
