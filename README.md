<p align="center">
  <img src="icon.svg" width="120" alt="Ascent">
</p>

<h1 align="center">Ascent</h1>

<p align="center">
  Personal finance tracker for savings goals and net worth.
  <br>Built with <strong>Tauri 2</strong> (Rust) + <strong>React 19</strong> (TypeScript).
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-2.0-blue?logo=tauri" alt="Tauri 2">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-2021-orange?logo=rust" alt="Rust">
  <img src="https://img.shields.io/badge/Platform-macOS-lightgrey?logo=apple" alt="macOS">
</p>

---

## Features

- **Savings tracking** — Monitor 4 investment accounts (Livret A, PEA, PER, PEE) toward a target
- **Projections** — Estimated target date based on contribution + capital gain trends
- **Monthly evolution** — Stacked area chart with contributions vs. gains breakdown
- **Real estate** — Property tracking with estimated value, remaining mortgage (CRD), and equity
- **Net worth** — Consolidated view: savings + property equity
- **Multi-profile** — Separate profiles for couples, with per-property ownership shares
- **Gamification** — Badges, milestones, and coin celebrations for reaching savings goals
- **Themes** — Three visual themes: Midnight (neon), Charcoal (muted), Ink (light)
- **Mobile web app** — Standalone web version with embedded server for mobile access
- **iOS integration** — Static HTML dashboard via iCloud Drive + Siri Shortcuts for mobile data entry

## Architecture

```mermaid
graph TB
    subgraph Frontend ["Frontend — React 19 + TypeScript"]
        App[App.tsx]
        WEB[WebApp.tsx]
        AC[AccountCard]
        TC[TotalCard]
        MC[MonthlyChart]
        PC[PropertyCard]
        NWC[NetWorthCard]
        UTC[UltimateTargetCard]
        TF[TabbedForm]
        EF[EntryForm]
        PF[PropertyForm]
        BDG[BadgesSection]
        TT[ThemeToggle]

        App --> AC & TC & MC & PC & NWC & UTC & TF & BDG & TT
        WEB --> AC & TC & MC & PC & NWC & UTC & BDG & TT
        TF --> EF & PF
    end

    subgraph Backend ["Backend — Rust"]
        CMD[commands.rs<br>Tauri commands]
        STR[storage.rs<br>JSON persistence]
        AGG[aggregation.rs<br>Monthly snapshots]
        PRJ[projection.rs<br>Target estimation]
        NW[net_worth.rs<br>Equity calculation]
        DSH[dashboard.rs<br>HTML generation]
        WS[web_server.rs<br>Mobile web server]

        CMD --> STR & AGG & PRJ & NW
        STR --> DSH
        WS --> STR
    end

    subgraph Storage ["Storage — iCloud Drive"]
        PRF[profiles.json]
        DATA1[regis/data.json]
        DATA2[eva/data.json]
        HTML[dashboard.html]
    end

    App -- "invoke()" --> CMD
    WEB -- "web-api.ts" --> WS
    STR -- "read/write" --> PRF & DATA1 & DATA2
    DSH -- "generates" --> HTML
    HTML -. "iOS Quick Look" .-> iPhone[iPhone]
```

## Data Model

```mermaid
erDiagram
    PROFILE ||--o{ APP_DATA : has
    APP_DATA ||--o{ ACCOUNT : contains
    APP_DATA ||--o{ ENTRY : contains
    APP_DATA ||--o{ PROPERTY : contains
    APP_DATA ||--o{ PROPERTY_UPDATE : contains

    PROFILE {
        string id
        string name
        string color
    }
    ACCOUNT {
        string id
        string label
        float initial_balance
        float target
        string color
    }
    ENTRY {
        string id
        string account_id
        date date
        float contribution
        float balance
    }
    PROPERTY {
        string id
        string label
        float purchase_price
        float share
    }
    PROPERTY_UPDATE {
        string id
        string property_id
        date date
        float estimated_value
        float crd
    }
```

## Project Structure

```
ascent/
├── src/                          # React frontend
│   ├── App.tsx                   # Main desktop app
│   ├── WebApp.tsx                # Mobile web app variant
│   ├── web-main.tsx              # Web app entry point
│   ├── web-api.ts                # HTTP API client for web version
│   ├── invoke-adapter.ts         # Tauri invoke abstraction
│   ├── types.ts                  # TypeScript interfaces
│   ├── utils.ts                  # formatEuro helper
│   └── components/
│       ├── AccountCard.tsx        # Account balance, progress, sparkline
│       ├── TotalCard.tsx          # Total savings + projection date
│       ├── MonthlyChart.tsx       # Stacked area chart (Recharts)
│       ├── PropertyCard.tsx       # Property value, CRD, equity
│       ├── NetWorthCard.tsx       # Savings + equity = net worth
│       ├── UltimateTargetCard.tsx # Ultimate financial target tracking
│       ├── BadgesSection.tsx      # Gamification badges & achievements
│       ├── CoinCelebration.tsx    # Coin animation on milestones
│       ├── MilestoneToast.tsx     # Toast notification for milestones
│       ├── ThemeToggle.tsx        # Theme switcher (Midnight/Charcoal/Ink)
│       ├── TabbedForm.tsx         # Entry / Property form tabs
│       ├── EntryForm.tsx          # Add savings entry
│       ├── PropertyForm.tsx       # Add property or valuation update
│       ├── ProgressBar.tsx        # Reusable progress bar
│       └── Sparkline.tsx          # Tiny inline area chart
├── src-tauri/                    # Rust backend
│   ├── Cargo.toml
│   ├── src/
│   │   ├── main.rs               # Entry point
│   │   ├── lib.rs                # Tauri setup + command registration
│   │   ├── commands.rs            # Tauri command handlers
│   │   ├── storage.rs             # JSON file I/O, profile management
│   │   ├── aggregation.rs         # Monthly snapshot computation
│   │   ├── projection.rs          # Target date estimation
│   │   ├── net_worth.rs           # Net worth calculation
│   │   ├── dashboard.rs           # Static HTML dashboard generator
│   │   └── web_server.rs          # Embedded web server for mobile
│   └── icons/                    # App icons (macOS, iOS, Android, Windows)
├── templates/                    # iOS Shortcuts integration
│   ├── dashboard-template.html    # JS-powered dashboard for Shortcuts
│   ├── data-partner.json          # Partner profile template
│   └── SHORTCUT-SETUP.md         # iOS Shortcut setup guide
├── web.html                      # Web app HTML entry point
└── vite.config.web.ts            # Vite config for web build
```

## Getting Started

### Prerequisites

- [Rust](https://rustup.rs/) (stable)
- [Node.js](https://nodejs.org/) (v20+)
- [Tauri CLI](https://v2.tauri.app/start/create-project/)

### Install & Run

```bash
# Install frontend dependencies
npm install

# Run in development mode (hot-reload)
npm run tauri dev

# Build for production
npm run tauri build
```

### Run Tests

```bash
# Rust unit tests (20 tests)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Storage

Data is stored as JSON files in iCloud Drive for cross-device sync:

```
~/Library/Mobile Documents/com~apple~CloudDocs/ascent/
├── profiles.json           # Profile definitions
├── dashboard.html          # Generated HTML dashboard
├── regis/
│   └── data.json           # Accounts, entries, properties
└── eva/
    └── data.json
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | [Tauri 2](https://v2.tauri.app/) |
| Backend | Rust 2021 edition |
| Frontend | React 19 + TypeScript 5.8 |
| Bundler | Vite 7 |
| Charts | Recharts 3 |
| Serialization | serde + serde_json |
| Date handling | chrono |
| Font | JetBrains Mono |

## License

Private project.
