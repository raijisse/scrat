# Net Worth / Property Tracking — Design Document

**Date**: 2026-02-26
**Status**: Approved

## Overview

Extend the Financial Planner with real estate tracking to compute total net worth. Users can add properties, update their estimated value and remaining mortgage (CRD) over time. Net worth = total savings + total property equity.

## Goals

- **V2 scope**: Dynamic property CRUD, property value + CRD updates, net worth computation
- **Core features**: (1) Property cards in dashboard, (2) Second form tab for property input, (3) Net worth summary card, (4) Updated HTML dashboard for iOS
- **Non-goals**: Mortgage amortization simulation, rental income tracking, sharing between users, notifications

## Data Model — Additions

```rust
struct Property {
    id: String,           // UUID
    label: String,        // "Résidence principale"
    purchase_price: f64,  // Reference purchase price
}

struct PropertyUpdate {
    id: String,           // UUID
    property_id: String,
    date: NaiveDate,
    estimated_value: f64, // Current estimated market value
    crd: f64,             // Capital Restant Dû (remaining mortgage)
}
```

**Computed:**
- `equity = estimated_value - crd` (per property, from latest PropertyUpdate)
- `net_worth = total_savings + sum(equity)`

**AppData extension:**
```rust
struct AppData {
    accounts: Vec<Account>,
    entries: Vec<Entry>,
    properties: Vec<Property>,              // NEW
    property_updates: Vec<PropertyUpdate>,   // NEW
    objective_deadline: NaiveDate,
}
```

Properties are user-created (not hardcoded like accounts).

## Tauri Commands — Additions

```rust
fn get_properties() -> Vec<Property>
fn add_property(label: String, purchase_price: f64) -> Property
fn delete_property(property_id: String) -> bool
fn add_property_update(property_id: String, date: String, estimated_value: f64, crd: f64) -> PropertyUpdate
fn get_property_updates(property_id: Option<String>) -> Vec<PropertyUpdate>
fn get_net_worth() -> NetWorth
```

```rust
struct PropertySummary {
    property_id: String,
    label: String,
    purchase_price: f64,
    estimated_value: f64,
    crd: f64,
    equity: f64,
}

struct NetWorth {
    total_savings: f64,
    total_equity: f64,
    total: f64,
    properties: Vec<PropertySummary>,
}
```

## UI Changes

### Layout

Existing layout stays untouched above. New sections added below the monthly chart:

1. **PATRIMOINE section** (only if properties exist)
   - Property cards in 2-column grid (1 card full-width if single property)
   - Each card: label, estimated value, CRD, equity, purchase price reference
   - Progress bar showing equity/value ratio (ownership %)
   - Color: `#4a9eff` (blue)

2. **NET WORTH card** (only if properties exist)
   - Épargne total
   - Equity immo total
   - Separator line
   - Net worth total

3. **Form tabs** replacing current form
   - Tab "Épargne" — existing entry form (unchanged)
   - Tab "Immobilier" — property selector dropdown, estimated value, CRD, [ENREGISTRER], [+ NOUVEAU]

### Responsive behavior
- 0 properties → PATRIMOINE and NET WORTH sections hidden, no Immobilier tab
- 1 property → single card full width
- 2+ properties → 2-column grid

## HTML Dashboard — Additions

Same sections appended below existing savings dashboard:
- PATRIMOINE with property cards (equity, CRD, progress bar)
- NET WORTH summary
- Hidden if 0 properties

## Backward Compatibility

`data.json` gets two new optional arrays (`properties`, `property_updates`). The `load_data` function should handle missing fields gracefully (default to empty arrays) so existing data files work without migration.
