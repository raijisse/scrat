# iOS Shortcut Setup Guide

## Pre-requisites

1. Copy `data-partner.json` to her iPhone's iCloud Drive at:
   `iCloud Drive/financial-planner/data.json`

2. Copy `dashboard-template.html` to:
   `iCloud Drive/financial-planner/dashboard-template.html`

3. For your own Shortcut, copy `dashboard-template.html` to your iCloud Drive at the same path.

4. Update your `data.json` to add `"property_share": 0.55` (edit in any text editor or via the Tauri app).

---

## Shortcut 1: "Financial Planner" (Saisie + Dashboard)

### Overview
This shortcut asks what to record, modifies data.json, then regenerates dashboard.html.

### Steps to build in the Shortcuts app:

#### 1. Menu — Choose action type
- **Action**: `Choose from Menu`
- **Prompt**: "Que veux-tu enregistrer ?"
- **Options**: `Épargne`, `Immobilier - Mise à jour`, `Immobilier - Nouveau bien`, `Consulter`

---

#### 2. Branch: Épargne

**2a.** `Choose from List`
- Items (one per line):
  ```
  Livret A
  PEA
  PER
  PEE BL
  ```
- Set variable `accountLabel` = Chosen Item

**2b.** `If` accountLabel `is` "Livret A" → set variable `accountId` = "livret-a"
- `Otherwise if` "PEA" → `accountId` = "pea"
- `Otherwise if` "PER" → `accountId` = "per"
- `Otherwise if` "PEE BL" → `accountId` = "pee"

**2c.** `Ask for Input` — Type: Number — Prompt: "Versement (€)"
- Set variable `contribution` = Provided Input

**2d.** `Ask for Input` — Type: Number — Prompt: "Solde actuel (€)"
- Set variable `balance` = Provided Input

**2e.** `Current Date` → Format Date: `yyyy-MM-dd` (Custom, ISO 8601)
- Set variable `today` = Formatted Date

**2f.** `Get File` from iCloud Drive: `financial-planner/data.json`
- ⚠️ Uncheck "Show Document Picker" — use the path directly

**2g.** `Get Dictionary from Input` (from the file)
- Set variable `data` = Dictionary

**2h.** `Get Value for Key` "entries" from `data`
- Set variable `entries` = Dictionary Value

**2i.** `Dictionary` — Create a new dictionary:
  | Key | Type | Value |
  |-----|------|-------|
  | id | Text | `Current Date` (format: yyyyMMddHHmmss) |
  | account_id | Text | `accountId` |
  | date | Text | `today` |
  | contribution | Number | `contribution` |
  | balance | Number | `balance` |

- Set variable `newEntry` = Dictionary

**2j.** `Add` `newEntry` to `entries`
- Set variable `updatedEntries` = Combined List

**2k.** `Set Dictionary Value`: key "entries" to `updatedEntries` in `data`
- Set variable `updatedData` = Updated Dictionary

**2l.** Jump to **Generate Dashboard** section (step 5)

---

#### 3. Branch: Immobilier - Mise à jour

**3a.** `Get File` from iCloud Drive: `financial-planner/data.json`
- `Get Dictionary from Input`
- Set variable `data`

**3b.** `Get Value for Key` "properties" from `data`
- `Repeat with Each` — get "label" from each → build a list of property names
- `Choose from List` — Prompt: "Quel bien ?"
- Set variable `chosenLabel`

**3c.** Find the matching property_id:
- `Repeat with Each` item in properties list
  - `If` item.label = chosenLabel → set `propertyId` = item.id

**3d.** `Ask for Input` — Number — "Valeur estimée (€)" → `estimatedValue`
**3e.** `Ask for Input` — Number — "CRD (€)" → `crd`
**3f.** `Current Date` → format `yyyy-MM-dd` → `today`

**3g.** `Get Value for Key` "property_updates" from `data`

**3h.** Create new dictionary:
  | Key | Type | Value |
  |-----|------|-------|
  | id | Text | `Current Date` (yyyyMMddHHmmss) |
  | property_id | Text | `propertyId` |
  | date | Text | `today` |
  | estimated_value | Number | `estimatedValue` |
  | crd | Number | `crd` |

**3i.** Add to property_updates list, set back on `data`
- Set variable `updatedData`

**3j.** Jump to **Generate Dashboard** (step 5)

---

#### 4. Branch: Immobilier - Nouveau bien

**4a.** `Get File` from iCloud Drive: `financial-planner/data.json`
- `Get Dictionary from Input`
- Set variable `data`

**4b.** `Ask for Input` — Text — "Nom du bien" → `propertyLabel`
**4c.** `Ask for Input` — Number — "Prix d'achat (€)" → `purchasePrice`

**4d.** `Get Value for Key` "properties" from `data`

**4e.** Create new dictionary:
  | Key | Type | Value |
  |-----|------|-------|
  | id | Text | `Current Date` (yyyyMMddHHmmss) |
  | label | Text | `propertyLabel` |
  | purchase_price | Number | `purchasePrice` |

**4f.** Add to properties list, set back on `data`
- Set variable `updatedData`

**4g.** Jump to **Generate Dashboard** (step 5)

---

#### 5. Generate Dashboard (shared ending for all branches)

**5a.** Convert `updatedData` to JSON:
- `Get Dictionary from` updatedData (it should already be a dictionary)
- Use `Make JSON from Input` action (or `Get Text from Input` if JSON isn't available)

**5b.** `Save File` — Save the JSON text to:
- Path: `financial-planner/data.json`
- iCloud Drive, overwrite: YES

**5c.** `Get File` from iCloud Drive: `financial-planner/dashboard-template.html`
- `Get Text from Input` → set variable `template`

**5d.** `Replace Text` in `template`:
- Find: `__DATA_JSON__`
- Replace with: the JSON text from step 5a

**5e.** `Save File` — Save the result to:
- Path: `financial-planner/dashboard.html`
- iCloud Drive, overwrite: YES

**5f.** `Show Notification`: "✅ Enregistré !"

---

#### 6. Branch: Consulter

**6a.** `Get File` from iCloud Drive: `financial-planner/dashboard.html`
**6b.** `Quick Look` — preview the file

---

## Shortcut 2: "Mon Dashboard" (Quick view only)

A simpler shortcut just to view:

1. `Get File` from iCloud Drive: `financial-planner/dashboard.html`
2. `Quick Look`

That's it. Add it to Home Screen with the app icon for quick access.

---

## Cross-sharing dashboards

To see each other's dashboards:

1. Create a shared iCloud folder: `financial-planner-shared/`
2. In each person's Shortcut, add a step after 5e:
   - `Save File` to `financial-planner-shared/dashboard-regis.html` (or `dashboard-partner.html`)
   - Overwrite: YES
3. Create a "Dashboard Partner" shortcut:
   - `Get File` from `financial-planner-shared/dashboard-partner.html`
   - `Quick Look`

---

## Tips

- Add the shortcut to the Home Screen for one-tap access
- Use the custom icon (icon.png from the project) for the Home Screen shortcut
- The date in entries uses ISO format (yyyy-MM-dd) — this matches the Tauri app format
- Entry IDs use timestamp format (yyyyMMddHHmmss) which is unique enough for manual entry
