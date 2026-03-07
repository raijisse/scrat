<p align="center">
  <img src="public/scrat.png" width="120" alt="Scrat">
</p>

<h1 align="center">Scrat</h1>

<p align="center">
  Personal savings tracker inspired by everyone's favorite acorn-obsessed squirrel.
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

- **Savings tracking** — Monitor multiple investment accounts (Livret A, PEA, PER, PEE) toward yearly targets
- **Portfolio tracking** — Live stock positions with Yahoo Finance quotes, gain/loss per line
- **Projections** — Estimated target date based on contribution + capital gain trends
- **Monthly evolution** — Stacked area chart with contributions vs. gains breakdown
- **Real estate** — Property tracking with estimated value, remaining mortgage (CRD), and equity
- **Net worth** — Consolidated view: savings + portfolio value + property equity
- **Ultimate target** — Long-term financial goal with progress tracking
- **Multi-profile** — Separate profiles (e.g. couple), with per-property ownership shares
- **Gamification** — Badges, milestones, streaks, and coin celebrations
- **5 themes** — Midnight (neon), Charcoal (muted), Ink (light), Glacier (icy dark), Tundra (snowy light)
- **Mobile web server** — Embedded Axum server on port 3001 for iPhone access
- **Headless server** — Standalone `scrat-server` binary with launchd auto-start at boot
- **iOS integration** — Static HTML dashboard via iCloud Drive + Siri Shortcuts
- **Pull-to-refresh** — Touch-friendly mobile UX with loading indicators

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
        NYB[NewYearBanner]

        App --> AC & TC & MC & PC & NWC & UTC & TF & BDG & TT & NYB
        WEB --> AC & TC & MC & PC & NWC & UTC & BDG & TT
        TF --> EF & PF
    end

    subgraph Backend ["Backend — Rust"]
        CMD[commands.rs<br>Tauri commands]
        STR[storage.rs<br>JSON persistence]
        AGG[aggregation.rs<br>Monthly snapshots]
        PRJ[projection.rs<br>Target estimation]
        NW[net_worth.rs<br>Equity calculation]
        QT[quotes.rs<br>Yahoo Finance quotes]
        DSH[dashboard.rs<br>HTML generation]
        WS[web_server.rs<br>Mobile web server]
        SRV[bin/server.rs<br>Headless server]

        CMD --> STR & AGG & PRJ & NW & QT
        STR --> DSH
        WS --> STR & QT
        SRV --> WS & DSH & QT
    end

    subgraph Storage ["Storage — iCloud Drive"]
        PRF[profiles.json]
        DATA1[regis/data.json]
        DATA2[eva/data.json]
        HTML[dashboard.html]
        ICN[icon.png]
    end

    App -- "invoke()" --> CMD
    WEB -- "web-api.ts" --> WS
    STR -- "read/write" --> PRF & DATA1 & DATA2
    DSH -- "generates" --> HTML
    HTML -. "iOS Quick Look" .-> iPhone[iPhone]
    ICN -. "Shortcut icon" .-> iPhone
```

## Data Model

```mermaid
erDiagram
    PROFILE ||--o{ APP_DATA : has
    APP_DATA ||--o{ ACCOUNT : contains
    APP_DATA ||--o{ ENTRY : contains
    APP_DATA ||--o{ POSITION : contains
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
        map target_history
    }
    ENTRY {
        string id
        string account_id
        date date
        float contribution
        float balance
    }
    POSITION {
        string id
        string account_id
        string ticker
        float shares
        float avg_cost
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
scrat/
├── src/                          # React frontend
│   ├── App.tsx                   # Main desktop app
│   ├── WebApp.tsx                # Mobile web app variant
│   ├── web-main.tsx              # Web app entry point
│   ├── web-api.ts                # HTTP API client for web version
│   ├── invoke-adapter.ts         # Tauri invoke abstraction
│   ├── types.ts                  # TypeScript interfaces
│   ├── utils.ts                  # Currency formatting + theme helpers
│   └── components/
│       ├── AccountCard.tsx        # Account balance, progress, sparkline, portfolio
│       ├── TotalCard.tsx          # Total savings + projection date
│       ├── MonthlyChart.tsx       # Stacked area chart (Recharts)
│       ├── PropertyCard.tsx       # Property value, CRD, equity
│       ├── NetWorthCard.tsx       # Savings + equity = net worth
│       ├── UltimateTargetCard.tsx # Long-term financial target
│       ├── BadgesSection.tsx      # Gamification badges & achievements
│       ├── CoinCelebration.tsx    # Coin animation on milestones
│       ├── MilestoneToast.tsx     # Toast notification for milestones
│       ├── NewYearBanner.tsx      # Yearly target update prompt
│       ├── ThemeToggle.tsx        # Theme switcher (5 themes)
│       ├── TabbedForm.tsx         # Entry / Property form tabs
│       ├── EntryForm.tsx          # Add savings entry
│       ├── PropertyForm.tsx       # Add property or valuation update
│       ├── ProgressBar.tsx        # Gradient progress bar
│       └── Sparkline.tsx          # Inline area chart with gradient fill
├── public/
│   ├── scrat.png                 # In-app header logo (3D acorn)
│   └── scrat-icon.png            # macOS app icon (acorn on glacier bg)
├── src-tauri/                    # Rust backend
│   ├── Cargo.toml
│   ├── src/
│   │   ├── main.rs               # Entry point
│   │   ├── lib.rs                # Tauri setup + command registration
│   │   ├── bin/server.rs         # Headless server binary (no GUI)
│   │   ├── commands.rs           # Tauri command handlers
│   │   ├── storage.rs            # JSON file I/O, profile management
│   │   ├── aggregation.rs        # Monthly snapshot computation
│   │   ├── projection.rs         # Target date estimation
│   │   ├── net_worth.rs          # Net worth calculation
│   │   ├── quotes.rs             # Yahoo Finance quote fetching (with retry)
│   │   ├── dashboard.rs          # Static HTML dashboard generator
│   │   └── web_server.rs         # Embedded Axum web server (port 3001)
│   └── icons/                    # App icons (all generated from scrat-icon.png)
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

### Headless Server (auto-start at boot)

A standalone server binary serves the web dashboard without opening a GUI window:

```bash
# Build the headless server
cargo build --manifest-path src-tauri/Cargo.toml --release --bin server

# Install
sudo cp src-tauri/target/release/server /usr/local/bin/scrat-server
sudo mkdir -p /usr/local/share/scrat
sudo cp -R dist-web /usr/local/share/scrat/dist-web

# Auto-start via launchd (plist at ~/Library/LaunchAgents/com.scrat.server.plist)
launchctl load ~/Library/LaunchAgents/com.scrat.server.plist
```

The server runs on `http://localhost:3001` and is accessible from any device on the local network.

### Run Tests

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

## Storage

Data is stored as JSON files in iCloud Drive for cross-device sync:

```
~/Library/Mobile Documents/com~apple~CloudDocs/scrat/
├── profiles.json           # Profile definitions
├── dashboard.html          # Generated HTML dashboard (Glacier theme)
├── icon.png                # App icon for iOS Shortcuts
├── regis/
│   └── data.json           # Accounts, entries, positions, properties
└── eva/
    └── data.json
```

## Themes

| Theme | Style |
|-------|-------|
| **Midnight** | Dark with neon accents |
| **Charcoal** | Dark with muted tones |
| **Ink** | Light with high contrast |
| **Glacier** | Dark icy blues and cyan (default) |
| **Tundra** | Light snowy whites and soft blues |

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | [Tauri 2](https://v2.tauri.app/) |
| Backend | Rust 2021 edition |
| Frontend | React 19 + TypeScript 5.8 |
| Bundler | Vite 7 |
| Charts | Recharts 3 |
| Web server | Axum (embedded + standalone) |
| Stock quotes | Yahoo Finance API (with retry) |
| Serialization | serde + serde_json |
| Date handling | chrono |
| Font | JetBrains Mono |

## License

Private project.
