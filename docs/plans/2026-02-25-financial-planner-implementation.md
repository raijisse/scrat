# Financial Planner Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a Tauri 2.0 desktop app that tracks savings across 4 accounts toward a 55k€ year-end target, with a btop-inspired TUI aesthetic.

**Architecture:** Rust backend handles CRUD, monthly aggregation, and projection via Tauri commands. React/TS frontend renders a single-screen dashboard with account cards, charts, and an entry form. Data persisted in a single JSON file at `~/.financial-planner/data.json`.

**Tech Stack:** Tauri 2.0, Rust (serde, chrono, uuid), React 18, TypeScript, Vite, Recharts, CSS (no framework — custom TUI theme)

**Design doc:** `docs/plans/2026-02-25-financial-planner-design.md`

---

## Task 1: Scaffold Tauri 2.0 Project

**Files:**
- Create: entire project scaffold via `npm create tauri-app`
- Modify: `package.json` (add recharts)
- Modify: `src-tauri/Cargo.toml` (add dependencies)

**Step 1: Create the Tauri project**

From `~/Documents/perso/financial-planner`:

```bash
npm create tauri-app@latest . -- --template react-ts --manager npm
```

If the directory already has files, the CLI may prompt — accept overwriting. The scaffold creates:
- `src/` — React frontend
- `src-tauri/` — Rust backend
- `package.json`, `vite.config.ts`, `tsconfig.json`

**Step 2: Add frontend dependencies**

```bash
npm install recharts
```

**Step 3: Add Rust dependencies**

Edit `src-tauri/Cargo.toml`, add to `[dependencies]`:

```toml
serde = { version = "1", features = ["derive"] }
serde_json = "1"
chrono = { version = "0.4", features = ["serde"] }
uuid = { version = "1", features = ["v4"] }
dirs = "6"
```

Note: `tauri` and `serde` may already be present from the scaffold. Only add what's missing.

**Step 4: Verify build**

```bash
npm run tauri dev
```

Expected: The app opens with the default Tauri welcome page. Close it.

**Step 5: Commit**

```bash
git add -A
git commit -m "feat: scaffold Tauri 2.0 project with React/TS template"
```

---

## Task 2: Rust Data Model & Storage

**Files:**
- Create: `src-tauri/src/models.rs`
- Create: `src-tauri/src/storage.rs`
- Modify: `src-tauri/src/lib.rs` (or `main.rs` — depends on scaffold)

**Step 1: Write tests for the data model and storage**

Create `src-tauri/src/storage.rs` with both the types and tests in one file (Rust convention):

```rust
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub initial_balance: f64,
    pub target: f64,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub account_id: String,
    pub date: NaiveDate,
    pub contribution: f64,
    pub balance: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppData {
    pub accounts: Vec<Account>,
    pub entries: Vec<Entry>,
    pub objective_deadline: NaiveDate,
}

impl AppData {
    pub fn default_data() -> Self {
        AppData {
            accounts: vec![
                Account {
                    id: "livret-a".into(),
                    label: "Livret A".into(),
                    initial_balance: 18700.0,
                    target: 22250.0,
                    color: "#00ff9f".into(),
                },
                Account {
                    id: "per".into(),
                    label: "PER".into(),
                    initial_balance: 3750.0,
                    target: 6000.0,
                    color: "#b388ff".into(),
                },
                Account {
                    id: "pee".into(),
                    label: "PEE Picta".into(),
                    initial_balance: 2100.0,
                    target: 6000.0,
                    color: "#ffb300".into(),
                },
                Account {
                    id: "pea".into(),
                    label: "PEA".into(),
                    initial_balance: 12500.0,
                    target: 23000.0,
                    color: "#00d4ff".into(),
                },
            ],
            entries: vec![],
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        }
    }
}

fn data_file_path() -> PathBuf {
    let home = dirs::home_dir().expect("Could not find home directory");
    home.join(".financial-planner").join("data.json")
}

pub fn load_data() -> AppData {
    let path = data_file_path();
    if path.exists() {
        let content = fs::read_to_string(&path).expect("Failed to read data file");
        serde_json::from_str(&content).expect("Failed to parse data file")
    } else {
        let data = AppData::default_data();
        save_data(&data);
        data
    }
}

pub fn save_data(data: &AppData) {
    let path = data_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("Failed to create data directory");
    }
    let json = serde_json::to_string_pretty(data).expect("Failed to serialize data");
    fs::write(&path, json).expect("Failed to write data file");
}

pub fn add_entry(account_id: String, date: NaiveDate, contribution: f64, balance: f64) -> Entry {
    let mut data = load_data();
    let entry = Entry {
        id: Uuid::new_v4().to_string(),
        account_id,
        date,
        contribution,
        balance,
    };
    data.entries.push(entry.clone());
    save_data(&data);
    entry
}

pub fn delete_entry(entry_id: &str) -> bool {
    let mut data = load_data();
    let len_before = data.entries.len();
    data.entries.retain(|e| e.id != entry_id);
    let deleted = data.entries.len() < len_before;
    if deleted {
        save_data(&data);
    }
    deleted
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    // Tests use a temp dir to avoid touching real data
    // We test serialization/deserialization roundtrip

    #[test]
    fn test_default_data_has_four_accounts() {
        let data = AppData::default_data();
        assert_eq!(data.accounts.len(), 4);
        assert_eq!(data.accounts[0].id, "livret-a");
        assert_eq!(data.accounts[3].id, "pea");
    }

    #[test]
    fn test_serde_roundtrip() {
        let data = AppData::default_data();
        let json = serde_json::to_string_pretty(&data).unwrap();
        let parsed: AppData = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.accounts.len(), 4);
        assert_eq!(parsed.objective_deadline, NaiveDate::from_ymd_opt(2026, 12, 31).unwrap());
    }

    #[test]
    fn test_entry_serde() {
        let entry = Entry {
            id: "test-id".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
            contribution: 500.0,
            balance: 13000.0,
        };
        let json = serde_json::to_string(&entry).unwrap();
        let parsed: Entry = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.contribution, 500.0);
        assert_eq!(parsed.balance, 13000.0);
        assert_eq!(parsed.date, NaiveDate::from_ymd_opt(2026, 3, 15).unwrap());
    }
}
```

**Step 2: Wire the module into the crate**

In the main lib file (`src-tauri/src/lib.rs` or `src-tauri/src/main.rs` — check which the scaffold created), add:

```rust
mod storage;
```

**Step 3: Run tests**

```bash
cd src-tauri && cargo test
```

Expected: 3 tests pass.

**Step 4: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/lib.rs src-tauri/Cargo.toml
git commit -m "feat: add data model and storage layer with tests"
```

---

## Task 3: Rust Monthly Aggregation

**Files:**
- Create: `src-tauri/src/aggregation.rs`
- Modify: `src-tauri/src/lib.rs` (add `mod aggregation`)

**Step 1: Write the aggregation module with tests**

Create `src-tauri/src/aggregation.rs`:

```rust
use crate::storage::{Account, AppData, Entry};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonthlySnapshot {
    pub month: String,              // "2026-02"
    pub account_id: String,
    pub balance: f64,
    pub total_contributions: f64,
    pub capital_gain: f64,
    pub progress_pct: f64,
}

/// Compute monthly snapshots from app data.
/// For each account, for each month that has entries:
/// - balance = last entry's balance in that month
/// - total_contributions = sum of contributions in that month
/// - capital_gain = balance - previous_balance - total_contributions
///   where previous_balance is the last known balance before this month
///   (or initial_balance if no prior entries)
/// - progress_pct = (balance / target) * 100
pub fn compute_monthly_snapshots(data: &AppData) -> Vec<MonthlySnapshot> {
    let mut snapshots = Vec::new();

    for account in &data.accounts {
        let mut account_entries: Vec<&Entry> = data
            .entries
            .iter()
            .filter(|e| e.account_id == account.id)
            .collect();
        account_entries.sort_by_key(|e| e.date);

        // Group by month
        let mut by_month: BTreeMap<String, Vec<&Entry>> = BTreeMap::new();
        for entry in &account_entries {
            let month = entry.date.format("%Y-%m").to_string();
            by_month.entry(month).or_default().push(entry);
        }

        let mut prev_balance = account.initial_balance;

        for (month, entries) in &by_month {
            let balance = entries.last().unwrap().balance;
            let total_contributions: f64 = entries.iter().map(|e| e.contribution).sum();
            let capital_gain = balance - prev_balance - total_contributions;
            let progress_pct = if account.target > 0.0 {
                (balance / account.target) * 100.0
            } else {
                100.0
            };

            snapshots.push(MonthlySnapshot {
                month: month.clone(),
                account_id: account.id.clone(),
                balance,
                total_contributions,
                capital_gain,
                progress_pct,
            });

            prev_balance = balance;
        }
    }

    snapshots
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry};
    use chrono::NaiveDate;

    fn test_account() -> Account {
        Account {
            id: "pea".into(),
            label: "PEA".into(),
            initial_balance: 12500.0,
            target: 23000.0,
            color: "#00d4ff".into(),
        }
    }

    fn test_data(entries: Vec<Entry>) -> AppData {
        AppData {
            accounts: vec![test_account()],
            entries,
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        }
    }

    #[test]
    fn test_no_entries_gives_no_snapshots() {
        let data = test_data(vec![]);
        let snapshots = compute_monthly_snapshots(&data);
        assert!(snapshots.is_empty());
    }

    #[test]
    fn test_single_entry() {
        let data = test_data(vec![Entry {
            id: "1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
            contribution: 500.0,
            balance: 13200.0,
        }]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].month, "2026-02");
        assert_eq!(snapshots[0].balance, 13200.0);
        assert_eq!(snapshots[0].total_contributions, 500.0);
        // capital_gain = 13200 - 12500 (initial) - 500 = 200
        assert!((snapshots[0].capital_gain - 200.0).abs() < 0.01);
    }

    #[test]
    fn test_two_entries_same_month() {
        let data = test_data(vec![
            Entry {
                id: "1".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 5).unwrap(),
                contribution: 400.0,
                balance: 13100.0,
            },
            Entry {
                id: "2".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 20).unwrap(),
                contribution: 300.0,
                balance: 13500.0,
            },
        ]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].balance, 13500.0); // last entry
        assert_eq!(snapshots[0].total_contributions, 700.0); // 400 + 300
        // capital_gain = 13500 - 12500 - 700 = 300
        assert!((snapshots[0].capital_gain - 300.0).abs() < 0.01);
    }

    #[test]
    fn test_two_months_chain() {
        let data = test_data(vec![
            Entry {
                id: "1".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
                contribution: 500.0,
                balance: 13200.0,
            },
            Entry {
                id: "2".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 600.0,
                balance: 14000.0,
            },
        ]);
        let snapshots = compute_monthly_snapshots(&data);
        assert_eq!(snapshots.len(), 2);
        // March: capital_gain = 14000 - 13200 (prev balance) - 600 = 200
        assert!((snapshots[1].capital_gain - 200.0).abs() < 0.01);
    }

    #[test]
    fn test_progress_pct() {
        let data = test_data(vec![Entry {
            id: "1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 2, 25).unwrap(),
            contribution: 0.0,
            balance: 11500.0,
        }]);
        let snapshots = compute_monthly_snapshots(&data);
        // 11500 / 23000 * 100 = 50.0
        assert!((snapshots[0].progress_pct - 50.0).abs() < 0.01);
    }
}
```

**Step 2: Wire module**

Add to `src-tauri/src/lib.rs`:

```rust
mod aggregation;
```

**Step 3: Run tests**

```bash
cd src-tauri && cargo test
```

Expected: 5 new tests + 3 previous = 8 pass.

**Step 4: Commit**

```bash
git add src-tauri/src/aggregation.rs src-tauri/src/lib.rs
git commit -m "feat: add monthly aggregation with capital gain computation"
```

---

## Task 4: Rust Projection Engine

**Files:**
- Create: `src-tauri/src/projection.rs`
- Modify: `src-tauri/src/lib.rs` (add `mod projection`)

**Step 1: Write the projection module with tests**

Create `src-tauri/src/projection.rs`:

```rust
use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::storage::AppData;
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProjection {
    pub account_id: String,
    pub current_balance: f64,
    pub target: f64,
    pub monthly_avg_contribution: f64,
    pub monthly_avg_gain: f64,
    pub estimated_target_date: Option<NaiveDate>,
    pub on_track: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Projection {
    pub per_account: Vec<AccountProjection>,
    pub total_current: f64,
    pub total_target: f64,
    pub estimated_target_date: Option<NaiveDate>,
}

/// Add N months to a date (clamping day to month length).
fn add_months(date: NaiveDate, months: u32) -> NaiveDate {
    let total_months = date.month0() + months;
    let year = date.year() + (total_months / 12) as i32;
    let month = (total_months % 12) + 1;
    let day = date.day().min(days_in_month(year, month));
    NaiveDate::from_ymd_opt(year, month, day).unwrap()
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

pub fn compute_projection(data: &AppData, today: NaiveDate) -> Projection {
    let snapshots = compute_monthly_snapshots(data);

    let mut per_account = Vec::new();
    let mut total_current = 0.0;
    let mut total_target = 0.0;

    for account in &data.accounts {
        let account_snapshots: Vec<&MonthlySnapshot> = snapshots
            .iter()
            .filter(|s| s.account_id == account.id)
            .collect();

        let current_balance = account_snapshots
            .last()
            .map(|s| s.balance)
            .unwrap_or(account.initial_balance);

        let num_months = account_snapshots.len() as f64;

        let monthly_avg_contribution = if num_months > 0.0 {
            account_snapshots.iter().map(|s| s.total_contributions).sum::<f64>() / num_months
        } else {
            0.0
        };

        let monthly_avg_gain = if num_months > 0.0 {
            account_snapshots.iter().map(|s| s.capital_gain).sum::<f64>() / num_months
        } else {
            0.0
        };

        let monthly_growth = monthly_avg_contribution + monthly_avg_gain;
        let remaining = account.target - current_balance;

        let estimated_target_date = if remaining <= 0.0 {
            Some(today) // Already reached
        } else if monthly_growth > 0.0 {
            let months_needed = (remaining / monthly_growth).ceil() as u32;
            Some(add_months(today, months_needed))
        } else {
            None // No growth, can't reach target
        };

        let on_track = estimated_target_date
            .map(|d| d <= data.objective_deadline)
            .unwrap_or(false);

        total_current += current_balance;
        total_target += account.target;

        per_account.push(AccountProjection {
            account_id: account.id.clone(),
            current_balance,
            target: account.target,
            monthly_avg_contribution,
            monthly_avg_gain,
            estimated_target_date,
            on_track,
        });
    }

    // Global projection: sum of all monthly growths
    let total_monthly_growth: f64 = per_account
        .iter()
        .map(|a| a.monthly_avg_contribution + a.monthly_avg_gain)
        .sum();
    let total_remaining = total_target - total_current;

    let estimated_target_date = if total_remaining <= 0.0 {
        Some(today)
    } else if total_monthly_growth > 0.0 {
        let months_needed = (total_remaining / total_monthly_growth).ceil() as u32;
        Some(add_months(today, months_needed))
    } else {
        None
    };

    Projection {
        per_account,
        total_current,
        total_target,
        estimated_target_date,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Account, AppData, Entry};

    fn make_data(entries: Vec<Entry>) -> AppData {
        AppData {
            accounts: vec![
                Account {
                    id: "pea".into(),
                    label: "PEA".into(),
                    initial_balance: 12500.0,
                    target: 23000.0,
                    color: "#00d4ff".into(),
                },
            ],
            entries,
            objective_deadline: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        }
    }

    #[test]
    fn test_no_entries_projection() {
        let data = make_data(vec![]);
        let today = NaiveDate::from_ymd_opt(2026, 2, 25).unwrap();
        let proj = compute_projection(&data, today);
        assert_eq!(proj.total_current, 12500.0);
        assert_eq!(proj.per_account[0].current_balance, 12500.0);
        // No data => no growth => no estimated date
        assert!(proj.per_account[0].estimated_target_date.is_none());
    }

    #[test]
    fn test_projection_with_entries() {
        let data = make_data(vec![
            Entry {
                id: "1".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 2, 15).unwrap(),
                contribution: 800.0,
                balance: 13500.0,
            },
            Entry {
                id: "2".into(),
                account_id: "pea".into(),
                date: NaiveDate::from_ymd_opt(2026, 3, 15).unwrap(),
                contribution: 800.0,
                balance: 14500.0,
            },
        ]);
        let today = NaiveDate::from_ymd_opt(2026, 3, 25).unwrap();
        let proj = compute_projection(&data, today);
        let ap = &proj.per_account[0];
        assert_eq!(ap.current_balance, 14500.0);
        assert_eq!(ap.monthly_avg_contribution, 800.0);
        // Month 1 gain: 13500 - 12500 - 800 = 200
        // Month 2 gain: 14500 - 13500 - 800 = 200
        // Avg gain = 200
        assert!((ap.monthly_avg_gain - 200.0).abs() < 0.01);
        // remaining = 23000 - 14500 = 8500, monthly_growth = 1000
        // months_needed = ceil(8500/1000) = 9
        assert!(ap.estimated_target_date.is_some());
    }

    #[test]
    fn test_already_reached() {
        let data = make_data(vec![Entry {
            id: "1".into(),
            account_id: "pea".into(),
            date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
            contribution: 0.0,
            balance: 25000.0, // Over target
        }]);
        let today = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();
        let proj = compute_projection(&data, today);
        assert_eq!(proj.per_account[0].estimated_target_date, Some(today));
        assert!(proj.per_account[0].on_track);
    }

    #[test]
    fn test_add_months() {
        let d = NaiveDate::from_ymd_opt(2026, 1, 31).unwrap();
        let result = add_months(d, 1);
        assert_eq!(result, NaiveDate::from_ymd_opt(2026, 2, 28).unwrap());
    }
}
```

**Step 2: Wire module**

Add to `src-tauri/src/lib.rs`:

```rust
mod projection;
```

**Step 3: Run tests**

```bash
cd src-tauri && cargo test
```

Expected: 4 new tests + 8 previous = 12 pass.

**Step 4: Commit**

```bash
git add src-tauri/src/projection.rs src-tauri/src/lib.rs
git commit -m "feat: add linear projection engine with tests"
```

---

## Task 5: Tauri Commands (wire Rust to frontend)

**Files:**
- Create: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs` (register commands)

**Step 1: Create commands module**

Create `src-tauri/src/commands.rs`:

```rust
use crate::aggregation::{compute_monthly_snapshots, MonthlySnapshot};
use crate::projection::{compute_projection, Projection};
use crate::storage::{self, Account, Entry};
use chrono::{Local, NaiveDate};

#[tauri::command]
pub fn get_accounts() -> Vec<Account> {
    let data = storage::load_data();
    data.accounts
}

#[tauri::command]
pub fn get_entries(account_id: Option<String>) -> Vec<Entry> {
    let data = storage::load_data();
    match account_id {
        Some(id) => data.entries.into_iter().filter(|e| e.account_id == id).collect(),
        None => data.entries,
    }
}

#[tauri::command]
pub fn add_entry(account_id: String, date: String, contribution: f64, balance: f64) -> Result<Entry, String> {
    let parsed_date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid date format: {}", e))?;
    Ok(storage::add_entry(account_id, parsed_date, contribution, balance))
}

#[tauri::command]
pub fn delete_entry(entry_id: String) -> bool {
    storage::delete_entry(&entry_id)
}

#[tauri::command]
pub fn get_monthly_snapshots() -> Vec<MonthlySnapshot> {
    let data = storage::load_data();
    compute_monthly_snapshots(&data)
}

#[tauri::command]
pub fn get_projection() -> Projection {
    let data = storage::load_data();
    let today = Local::now().date_naive();
    compute_projection(&data, today)
}
```

**Step 2: Register commands in the Tauri builder**

In `src-tauri/src/lib.rs`, find the `tauri::Builder` chain and register all commands:

```rust
mod aggregation;
mod commands;
mod projection;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_accounts,
            commands::get_entries,
            commands::add_entry,
            commands::delete_entry,
            commands::get_monthly_snapshots,
            commands::get_projection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

Note: Adapt to whatever the scaffold generated. The key is adding `.invoke_handler(...)` with all 6 commands.

**Step 3: Verify it compiles**

```bash
cd src-tauri && cargo build
```

Expected: compiles without errors.

**Step 4: Commit**

```bash
git add src-tauri/src/commands.rs src-tauri/src/lib.rs
git commit -m "feat: wire Tauri commands for accounts, entries, snapshots, projection"
```

---

## Task 6: Frontend — TUI Theme & Base Layout

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/App.css` (or replace entirely)
- Create: `src/index.css` (global styles, may already exist)
- Create: `src/types.ts`

**Step 1: Define TypeScript types**

Create `src/types.ts`:

```typescript
export interface Account {
  id: string;
  label: string;
  initial_balance: number;
  target: number;
  color: string;
}

export interface Entry {
  id: string;
  account_id: string;
  date: string;
  contribution: number;
  balance: number;
}

export interface MonthlySnapshot {
  month: string;
  account_id: string;
  balance: number;
  total_contributions: number;
  capital_gain: number;
  progress_pct: number;
}

export interface AccountProjection {
  account_id: string;
  current_balance: number;
  target: number;
  monthly_avg_contribution: number;
  monthly_avg_gain: number;
  estimated_target_date: string | null;
  on_track: boolean;
}

export interface Projection {
  per_account: AccountProjection[];
  total_current: number;
  total_target: number;
  estimated_target_date: string | null;
}
```

**Step 2: Create global TUI styles**

Replace `src/index.css` (or `src/styles.css` — whatever the scaffold uses as global CSS):

```css
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&display=swap');

:root {
  --bg-primary: #0a0a0f;
  --bg-card: #0f0f1a;
  --border: #1a1a2e;
  --border-highlight: #2a2a4e;
  --text-primary: #c0c0d0;
  --text-secondary: #6a6a8a;
  --text-bright: #e0e0f0;
  --green: #00ff9f;
  --cyan: #00d4ff;
  --violet: #b388ff;
  --amber: #ffb300;
  --red: #ff5555;
  --orange: #ff9f43;
}

* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  font-family: 'JetBrains Mono', monospace;
  background-color: var(--bg-primary);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  overflow-x: hidden;
}

/* Scrollbar */
::-webkit-scrollbar { width: 6px; }
::-webkit-scrollbar-track { background: var(--bg-primary); }
::-webkit-scrollbar-thumb { background: var(--border); border-radius: 3px; }
```

**Step 3: Create base App layout**

Replace `src/App.tsx`:

```tsx
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Account, Projection, MonthlySnapshot } from "./types";
import "./App.css";

function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [snapshots, setSnapshots] = useState<MonthlySnapshot[]>([]);

  const loadData = async () => {
    const accs = await invoke<Account[]>("get_accounts");
    const proj = await invoke<Projection>("get_projection");
    const snaps = await invoke<MonthlySnapshot[]>("get_monthly_snapshots");
    setAccounts(accs);
    setProjection(proj);
    setSnapshots(snaps);
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">FINANCIAL PLANNER</span>
        <span className="app-subtitle">
          {projection
            ? `${formatEuro(projection.total_current)} / ${formatEuro(projection.total_target)}`
            : "Loading..."}
        </span>
      </header>

      <main className="app-main">
        <section className="cards-grid">
          {accounts.map((account) => (
            <div key={account.id} className="card" style={{ borderColor: account.color }}>
              <div className="card-header" style={{ color: account.color }}>
                {account.label}
              </div>
              <div className="card-body">
                {/* AccountCard component will go here */}
                <span className="text-secondary">Loading...</span>
              </div>
            </div>
          ))}
        </section>

        <section className="card total-card">
          <div className="card-header">TOTAL</div>
          <div className="card-body">
            {/* TotalCard component will go here */}
            <span className="text-secondary">Loading...</span>
          </div>
        </section>

        <section className="card chart-card">
          <div className="card-header">ÉVOLUTION MENSUELLE</div>
          <div className="card-body">
            {/* Chart component will go here */}
            <span className="text-secondary">No data yet</span>
          </div>
        </section>

        <section className="card form-card">
          <div className="card-header">SAISIE</div>
          <div className="card-body">
            {/* EntryForm component will go here */}
            <span className="text-secondary">Form placeholder</span>
          </div>
        </section>
      </main>
    </div>
  );
}

function formatEuro(n: number): string {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n);
}

export default App;
```

**Step 4: Create App.css with TUI layout**

Replace `src/App.css`:

```css
.app {
  min-height: 100vh;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.app-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-card);
}

.app-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-bright);
  letter-spacing: 2px;
}

.app-subtitle {
  font-size: 13px;
  color: var(--text-secondary);
}

.app-main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.cards-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.card {
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-card);
  overflow: hidden;
}

.card-header {
  padding: 6px 12px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
}

.card-body {
  padding: 12px;
}

.total-card {
  border-color: var(--border-highlight);
}

.chart-card {
  min-height: 250px;
}

.form-card {
  border-color: var(--border-highlight);
}

.text-secondary {
  color: var(--text-secondary);
}
```

**Step 5: Verify it runs**

```bash
npm run tauri dev
```

Expected: Dark window with header "FINANCIAL PLANNER", 4 account cards (borders colored), and placeholder sections. The data loads from `~/.financial-planner/data.json` (created automatically on first run).

**Step 6: Commit**

```bash
git add src/types.ts src/App.tsx src/App.css src/index.css
git commit -m "feat: add TUI theme and base dashboard layout"
```

---

## Task 7: Frontend — Account Cards

**Files:**
- Create: `src/components/AccountCard.tsx`
- Create: `src/components/AccountCard.css`
- Create: `src/components/ProgressBar.tsx`
- Create: `src/components/Sparkline.tsx`
- Modify: `src/App.tsx` (use AccountCard)

**Step 1: Create ProgressBar component**

Create `src/components/ProgressBar.tsx`:

```tsx
import "./ProgressBar.css";

interface Props {
  value: number; // 0-100
  color: string;
}

export function ProgressBar({ value, color }: Props) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div className="progress-bar">
      <div
        className="progress-bar-fill"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
      <span className="progress-bar-label">{clamped.toFixed(1)}%</span>
    </div>
  );
}
```

Create `src/components/ProgressBar.css`:

```css
.progress-bar {
  position: relative;
  height: 16px;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 2px;
  overflow: hidden;
}

.progress-bar-fill {
  height: 100%;
  transition: width 0.3s ease;
  opacity: 0.8;
}

.progress-bar-label {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 10px;
  font-weight: 600;
  color: var(--text-bright);
}
```

**Step 2: Create Sparkline component**

Create `src/components/Sparkline.tsx`:

```tsx
interface Props {
  data: number[];
  color: string;
  width?: number;
  height?: number;
}

export function Sparkline({ data, color, width = 120, height = 24 }: Props) {
  if (data.length < 2) {
    return <span className="text-secondary" style={{ fontSize: 10 }}>─</span>;
  }

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const padding = 2;

  const points = data
    .map((v, i) => {
      const x = padding + (i / (data.length - 1)) * (width - padding * 2);
      const y = height - padding - ((v - min) / range) * (height - padding * 2);
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
```

**Step 3: Create AccountCard component**

Create `src/components/AccountCard.tsx`:

```tsx
import type { Account, AccountProjection, MonthlySnapshot } from "../types";
import { ProgressBar } from "./ProgressBar";
import { Sparkline } from "./Sparkline";
import { formatEuro } from "../utils";
import "./AccountCard.css";

interface Props {
  account: Account;
  projection: AccountProjection | undefined;
  snapshots: MonthlySnapshot[];
}

export function AccountCard({ account, projection, snapshots }: Props) {
  const currentBalance = projection?.current_balance ?? account.initial_balance;
  const progressPct = (currentBalance / account.target) * 100;
  const totalContributions = snapshots.reduce((sum, s) => sum + s.total_contributions, 0);
  const totalGains = snapshots.reduce((sum, s) => sum + s.capital_gain, 0);
  const sparkData = snapshots.map((s) => s.balance);

  // If no snapshots, show initial balance as single point
  if (sparkData.length === 0) {
    sparkData.push(account.initial_balance);
  }

  const statusColor = projection?.on_track
    ? "var(--green)"
    : progressPct > 60
      ? "var(--orange)"
      : "var(--red)";

  return (
    <div className="account-card">
      <div className="account-balance">
        <span className="balance-current" style={{ color: account.color }}>
          {formatEuro(currentBalance)}
        </span>
        <span className="balance-separator"> / </span>
        <span className="balance-target">{formatEuro(account.target)}</span>
      </div>

      <ProgressBar value={progressPct} color={account.color} />

      <div className="account-details">
        <div className="detail-row">
          <span className="detail-label">versé</span>
          <span className="detail-value" style={{ color: "var(--text-bright)" }}>
            +{formatEuro(totalContributions)}
          </span>
        </div>
        <div className="detail-row">
          <span className="detail-label">plus-value</span>
          <span
            className="detail-value"
            style={{ color: totalGains >= 0 ? "var(--green)" : "var(--red)" }}
          >
            {totalGains >= 0 ? "+" : ""}{formatEuro(totalGains)}
          </span>
        </div>
      </div>

      <div className="account-sparkline">
        <Sparkline data={sparkData} color={account.color} />
      </div>
    </div>
  );
}
```

Create `src/components/AccountCard.css`:

```css
.account-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.account-balance {
  font-size: 14px;
  font-weight: 600;
}

.balance-current {
  font-weight: 700;
}

.balance-separator {
  color: var(--text-secondary);
}

.balance-target {
  color: var(--text-secondary);
}

.account-details {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
}

.detail-label {
  color: var(--text-secondary);
}

.account-sparkline {
  margin-top: 4px;
}
```

**Step 4: Create utils.ts**

Create `src/utils.ts`:

```typescript
export function formatEuro(n: number): string {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n);
}
```

**Step 5: Wire AccountCard into App.tsx**

Update `src/App.tsx` to import and use `AccountCard`. Replace the cards-grid section:

```tsx
import { AccountCard } from "./components/AccountCard";
```

Replace the placeholder card content:

```tsx
<section className="cards-grid">
  {accounts.map((account) => {
    const acctProjection = projection?.per_account.find(
      (p) => p.account_id === account.id
    );
    const acctSnapshots = snapshots.filter(
      (s) => s.account_id === account.id
    );
    return (
      <div key={account.id} className="card" style={{ borderColor: account.color }}>
        <div className="card-header" style={{ color: account.color }}>
          {account.label}
        </div>
        <div className="card-body">
          <AccountCard
            account={account}
            projection={acctProjection}
            snapshots={acctSnapshots}
          />
        </div>
      </div>
    );
  })}
</section>
```

Remove the `formatEuro` function from App.tsx (now in utils.ts), update the import.

**Step 6: Verify**

```bash
npm run tauri dev
```

Expected: 4 colored account cards showing initial balances, progress bars, and contribution/gain stats.

**Step 7: Commit**

```bash
git add src/components/ src/utils.ts src/App.tsx
git commit -m "feat: add account cards with progress bars and sparklines"
```

---

## Task 8: Frontend — Total Card & Projection

**Files:**
- Create: `src/components/TotalCard.tsx`
- Create: `src/components/TotalCard.css`
- Modify: `src/App.tsx`

**Step 1: Create TotalCard**

Create `src/components/TotalCard.tsx`:

```tsx
import type { Projection } from "../types";
import { ProgressBar } from "./ProgressBar";
import { formatEuro } from "../utils";
import "./TotalCard.css";

interface Props {
  projection: Projection;
}

export function TotalCard({ projection }: Props) {
  const progressPct = (projection.total_current / projection.total_target) * 100;

  const estimatedDate = projection.estimated_target_date
    ? new Date(projection.estimated_target_date).toLocaleDateString("fr-FR", {
        month: "long",
        year: "numeric",
      })
    : null;

  const onTrack = projection.estimated_target_date
    ? new Date(projection.estimated_target_date) <= new Date("2026-12-31")
    : false;

  return (
    <div className="total-card-content">
      <div className="total-balance">
        <span className="total-current">{formatEuro(projection.total_current)}</span>
        <span className="total-separator"> / </span>
        <span className="total-target">{formatEuro(projection.total_target)}</span>
      </div>

      <ProgressBar value={progressPct} color={onTrack ? "var(--green)" : "var(--orange)"} />

      <div className="total-projection">
        {estimatedDate ? (
          <span style={{ color: onTrack ? "var(--green)" : "var(--orange)" }}>
            Projection: target atteint en {estimatedDate} {onTrack ? "✓" : "⚠"}
          </span>
        ) : (
          <span style={{ color: "var(--text-secondary)" }}>
            Pas assez de données pour projeter
          </span>
        )}
      </div>
    </div>
  );
}
```

Create `src/components/TotalCard.css`:

```css
.total-card-content {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.total-balance {
  font-size: 16px;
  font-weight: 700;
}

.total-current {
  color: var(--text-bright);
}

.total-separator {
  color: var(--text-secondary);
}

.total-target {
  color: var(--text-secondary);
}

.total-projection {
  font-size: 12px;
  font-weight: 500;
}
```

**Step 2: Wire into App.tsx**

Import `TotalCard` and replace the total-card placeholder:

```tsx
import { TotalCard } from "./components/TotalCard";
```

```tsx
<section className="card total-card">
  <div className="card-header">TOTAL</div>
  <div className="card-body">
    {projection ? (
      <TotalCard projection={projection} />
    ) : (
      <span className="text-secondary">Loading...</span>
    )}
  </div>
</section>
```

**Step 3: Verify and commit**

```bash
npm run tauri dev
```

Expected: Total card shows aggregated balance with progress bar and projection message.

```bash
git add src/components/TotalCard.tsx src/components/TotalCard.css src/App.tsx
git commit -m "feat: add total card with projection display"
```

---

## Task 9: Frontend — Monthly Evolution Chart

**Files:**
- Create: `src/components/MonthlyChart.tsx`
- Create: `src/components/MonthlyChart.css`
- Modify: `src/App.tsx`

**Step 1: Create MonthlyChart**

Create `src/components/MonthlyChart.tsx`:

```tsx
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
} from "recharts";
import type { Account, MonthlySnapshot } from "../types";
import { formatEuro } from "../utils";
import "./MonthlyChart.css";

interface Props {
  accounts: Account[];
  snapshots: MonthlySnapshot[];
  totalTarget: number;
}

export function MonthlyChart({ accounts, snapshots, totalTarget }: Props) {
  if (snapshots.length === 0) {
    return <div className="chart-empty">Pas encore de données</div>;
  }

  // Get all unique months, sorted
  const months = [...new Set(snapshots.map((s) => s.month))].sort();

  // Build chart data: each row is a month with one key per account
  const chartData = months.map((month) => {
    const row: Record<string, string | number> = { month: formatMonth(month) };
    let total = 0;
    for (const account of accounts) {
      const snap = snapshots.find(
        (s) => s.month === month && s.account_id === account.id
      );
      const balance = snap?.balance ?? 0;
      row[account.id] = balance;
      total += balance;
    }
    row.total = total;
    return row;
  });

  return (
    <div className="monthly-chart">
      <ResponsiveContainer width="100%" height={220}>
        <AreaChart data={chartData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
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
              borderRadius: 4,
              fontSize: 11,
              fontFamily: "JetBrains Mono, monospace",
            }}
            formatter={(value: number) => formatEuro(value)}
            labelStyle={{ color: "var(--text-bright)" }}
          />
          <ReferenceLine
            y={totalTarget}
            stroke="var(--text-secondary)"
            strokeDasharray="6 4"
            label={{
              value: `Target ${formatEuro(totalTarget)}`,
              position: "right",
              fill: "var(--text-secondary)",
              fontSize: 10,
            }}
          />
          {accounts.map((account) => (
            <Area
              key={account.id}
              type="monotone"
              dataKey={account.id}
              name={account.label}
              stackId="1"
              stroke={account.color}
              fill={account.color}
              fillOpacity={0.15}
              strokeWidth={1.5}
            />
          ))}
          <Legend
            wrapperStyle={{ fontSize: 10, fontFamily: "JetBrains Mono, monospace" }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function formatMonth(month: string): string {
  const [year, m] = month.split("-");
  const names = ["Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];
  return `${names[parseInt(m) - 1]} ${year.slice(2)}`;
}
```

Create `src/components/MonthlyChart.css`:

```css
.monthly-chart {
  width: 100%;
}

.chart-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  color: var(--text-secondary);
  font-size: 12px;
}
```

**Step 2: Wire into App.tsx**

```tsx
import { MonthlyChart } from "./components/MonthlyChart";
```

Replace chart placeholder:

```tsx
<section className="card chart-card">
  <div className="card-header">ÉVOLUTION MENSUELLE</div>
  <div className="card-body">
    <MonthlyChart
      accounts={accounts}
      snapshots={snapshots}
      totalTarget={projection?.total_target ?? 55000}
    />
  </div>
</section>
```

**Step 3: Verify and commit**

```bash
npm run tauri dev
```

Expected: Chart section shows "Pas encore de données" (no entries yet). After adding entries later, it will show stacked areas.

```bash
git add src/components/MonthlyChart.tsx src/components/MonthlyChart.css src/App.tsx
git commit -m "feat: add stacked area monthly evolution chart"
```

---

## Task 10: Frontend — Entry Form

**Files:**
- Create: `src/components/EntryForm.tsx`
- Create: `src/components/EntryForm.css`
- Modify: `src/App.tsx`

**Step 1: Create EntryForm**

Create `src/components/EntryForm.tsx`:

```tsx
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Account } from "../types";
import "./EntryForm.css";

interface Props {
  accounts: Account[];
  onEntryAdded: () => void;
}

export function EntryForm({ accounts, onEntryAdded }: Props) {
  const today = new Date().toISOString().split("T")[0];
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [contribution, setContribution] = useState("");
  const [balance, setBalance] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !balance) return;

    setSubmitting(true);
    try {
      await invoke("add_entry", {
        accountId,
        date,
        contribution: parseFloat(contribution) || 0,
        balance: parseFloat(balance),
      });
      setContribution("");
      setBalance("");
      onEntryAdded();
    } catch (err) {
      console.error("Failed to add entry:", err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="entry-form" onSubmit={handleSubmit}>
      <div className="form-row">
        <label className="form-field">
          <span className="form-label">&gt; Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="form-input"
          />
        </label>

        <label className="form-field">
          <span className="form-label">Support</span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="form-input"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>

        <label className="form-field">
          <span className="form-label">Versement</span>
          <input
            type="number"
            step="0.01"
            placeholder="0"
            value={contribution}
            onChange={(e) => setContribution(e.target.value)}
            className="form-input"
          />
        </label>

        <label className="form-field">
          <span className="form-label">Solde</span>
          <input
            type="number"
            step="0.01"
            placeholder="Solde total"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="form-input"
            required
          />
        </label>

        <button type="submit" className="form-submit" disabled={submitting}>
          {submitting ? "..." : "ENREGISTRER"}
        </button>
      </div>
    </form>
  );
}
```

Create `src/components/EntryForm.css`:

```css
.entry-form {
  width: 100%;
}

.form-row {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  flex-wrap: wrap;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 120px;
}

.form-label {
  font-size: 10px;
  color: var(--text-secondary);
  letter-spacing: 1px;
  text-transform: uppercase;
}

.form-input {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 2px;
  color: var(--text-bright);
  font-family: 'JetBrains Mono', monospace;
  font-size: 12px;
  padding: 6px 8px;
  outline: none;
  transition: border-color 0.2s;
}

.form-input:focus {
  border-color: var(--cyan);
}

.form-input::placeholder {
  color: var(--text-secondary);
}

/* Style the date input and select to match */
.form-input[type="date"]::-webkit-calendar-picker-indicator {
  filter: invert(0.7);
}

.form-input option {
  background: var(--bg-card);
  color: var(--text-primary);
}

.form-submit {
  background: transparent;
  border: 1px solid var(--green);
  color: var(--green);
  font-family: 'JetBrains Mono', monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1px;
  padding: 6px 16px;
  border-radius: 2px;
  cursor: pointer;
  transition: all 0.2s;
  white-space: nowrap;
}

.form-submit:hover {
  background: var(--green);
  color: var(--bg-primary);
}

.form-submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
```

**Step 2: Wire into App.tsx**

```tsx
import { EntryForm } from "./components/EntryForm";
```

Replace form placeholder:

```tsx
<section className="card form-card">
  <div className="card-header">SAISIE</div>
  <div className="card-body">
    <EntryForm accounts={accounts} onEntryAdded={loadData} />
  </div>
</section>
```

Make sure `loadData` is accessible (it already is from the App component scope).

**Step 3: Full integration test**

```bash
npm run tauri dev
```

Expected: Full dashboard with form at the bottom. Enter a test transaction:
- Date: today
- Support: PEA
- Versement: 500
- Solde: 13000
- Click ENREGISTRER

The dashboard should refresh: PEA card updates, chart shows a data point, projection recalculates.

**Step 4: Commit**

```bash
git add src/components/EntryForm.tsx src/components/EntryForm.css src/App.tsx
git commit -m "feat: add entry form with live dashboard refresh"
```

---

## Task 11: Polish & Window Config

**Files:**
- Modify: `src-tauri/tauri.conf.json`
- Modify: `src/App.tsx` (minor tweaks)

**Step 1: Configure Tauri window**

Edit `src-tauri/tauri.conf.json`. Find the `windows` array and update:

```json
{
  "label": "main",
  "title": "Financial Planner",
  "width": 900,
  "height": 750,
  "minWidth": 700,
  "minHeight": 600,
  "decorations": true,
  "resizable": true
}
```

Also set the app identifier:

```json
"identifier": "com.regis.financial-planner"
```

**Step 2: Verify final result**

```bash
npm run tauri dev
```

Expected: Properly sized window, all components working, data persists across restarts.

**Step 3: Final commit**

```bash
git add -A
git commit -m "feat: configure window size and app identifier"
```

---

## Summary

| Task | Description | Estimated Steps |
|------|-------------|----------------|
| 1 | Scaffold Tauri project | 5 |
| 2 | Data model & storage | 4 |
| 3 | Monthly aggregation | 4 |
| 4 | Projection engine | 4 |
| 5 | Tauri commands | 4 |
| 6 | TUI theme & layout | 6 |
| 7 | Account cards | 7 |
| 8 | Total card & projection | 3 |
| 9 | Monthly chart | 3 |
| 10 | Entry form | 4 |
| 11 | Polish & window config | 3 |
