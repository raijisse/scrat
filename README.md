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
- **Savings simulator** — "What if" slider to project target dates at different monthly amounts
- **Monthly evolution** — Stacked area chart with contributions vs. gains breakdown
- **Real estate** — Property tracking with estimated value, remaining mortgage (CRD), and equity
- **Net worth** — Consolidated view: savings + portfolio value + property equity
- **Ultimate target** — Long-term financial goal with progress tracking
- **Multi-profile** — Separate profiles (e.g. couple), with per-property ownership shares
- **Gamification** — Badges, milestones, streaks, and coin celebrations
- **5 themes** — Midnight (neon), Charcoal (muted), Ink (light), Glacier (icy dark), Tundra (snowy light)
- **Mobile web server** — Embedded Axum server on port 3001 for iPhone access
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
        CMD --> STR & AGG & PRJ & NW & QT
        STR --> DSH
        WS --> STR & QT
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

The embedded web server starts automatically with the app on port 3001, accessible from any device on the local network.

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

## Auto-hébergement (Scaleway)

Scrat s'auto-héberge sur une petite VM Scaleway (~**1,4 €/mois**) en **IPv6-only**, joignable **uniquement via Tailscale** (rien d'exposé sur l'internet public). Modèle : **un seul serveur** (le binaire Axum `scrat-server`, packagé par `deploy/Dockerfile`) + des **clients fins** (navigateur, app macOS, app iOS) qui pointent tous vers lui.

> **⚠️ Pièges rencontrés au 1er déploiement — à connaître :**
> - **cloud-init ne fait PAS l'install réseau en IPv6-only** : au 1er boot, pas d'IPv4/DHCP → métadonnées Scaleway injoignables (`DataSourceNone`) → les `runcmd` réseau échouent. L'IPv6 monte ensuite via SLAAC/RA (noyau), trop tard pour cloud-init. → **bootstrap manuel** (§5).
> - **L'URL du serveur doit inclure `https://`** côté client (sinon l'app repart sur une URL relative → écran vide, pris à tort pour un souci de token). Le champ tolère désormais l'absence de schéma, mais mets `https://` par sécurité.
> - **`tauri ios build` doit tourner HORS d'un shell sandboxé** (il utilise un socket localhost interne ; sandboxé → `WebSocket ConnectionRefused` → `ARCHIVE FAILED`).
> - **Le DMG repollue Spotlight** : chaque build DMG monte un `/Volumes/dmg.*` → enregistrement fantôme dans LaunchServices → l'app disparaît de la recherche. Purge : `lsregister -u <path>` en boucle (le `-kill` a été retiré de macOS) puis `sudo mdutil -E /`.

### 1. Prérequis (Mac)
```bash
rustup target add x86_64-unknown-linux-gnu
cargo install cargo-zigbuild
brew install zig
```
+ Docker Desktop lancé (BuildKit activé par défaut — **obligatoire**, cf. §7).

### 2. Provisioning Scaleway
Compte Scaleway **perso** (jamais Pictarine) :
- Instance **Stardust1-S**, zone **fr-par-1**, image **Ubuntu 24.04**.
- Réseau : **décocher l'IPv4 publique** (IPv6 seul → 0 € d'IP ; l'egress IPv6 joint bien Yahoo Finance + Tailscale).
- Stockage : le **volume de boot** (Block Storage, ~10-20 Go). Il est **persistant + snapshotable** → `/var/lib/scrat` est un simple dossier dessus, **pas de 2ᵉ volume ni de `mkfs`**.
- User-data : coller `deploy/cloud-init.yaml` après avoir remplacé `CHANGE_ME_console_password` par un mot de passe root (sert **uniquement** à la console série). Ce cloud-init ne fait que le non-réseau (mot de passe + `docker-compose.yml` + `mkdir /var/lib/scrat`) ; tout le réseau vient en §5.

### 3. Security Group Scaleway
Entrant : **DROP total**, aucune règle. Tailscale n'a besoin d'aucun port entrant public — ceinture de sécurité en plus de l'`ufw` (posé en §5).

### 4. Tailscale
- Appliquer une policy ACL (cf. `deploy/tailscale-acl.example.json`) définissant `tag:scrat` + l'accès des 2 utilisateurs. Version minimale robuste : `acls` allow-all entre appareils du tailnet, `tagOwners: {"tag:scrat": ["autogroup:admin"]}`, bloc `ssh` autorisant `autogroup:member → tag:scrat` en `root`.
- Générer une **auth key taguée `tag:scrat`** (console → Settings → Keys) — c'est elle qui **tague** la VM (l'ACL SSH ne vise que les nœuds tagués).

### 5. Bootstrap (manuel — cloud-init ne le fait pas en IPv6-only)
**a. Console série Scaleway** (instance → onglet *Console*), login `root` + le mot de passe du cloud-init → installer et joindre Tailscale :
```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up --ssh --hostname=scrat --authkey=<auth-key-taguée>
```
Vérifier que `scrat` apparaît (avec `tag:scrat`) dans la console Tailscale (*Machines*).

**b. Depuis le Mac**, une fois `scrat` joignable en SSH (`ssh root@scrat`, ou via l'IPv6 + clé) — installer Docker + `ufw` + le répertoire de données :
```bash
SCRAT_VM=root@scrat ./deploy/bootstrap.sh
```

### 6. Migration des données
Copie propre (config + profils, sans les `.bak`/`dashboard.html`) du dataset JSON (Mac/iCloud) → `/var/lib/scrat` :
```bash
SRC="$HOME/Library/Mobile Documents/com~apple~CloudDocs/scrat"
( cd "$SRC" && tar czf - config.json profiles.json households.json */data.json ) \
  | ssh root@scrat 'tar xzf - -C /var/lib/scrat'
```
Le token d'accès est dans `/var/lib/scrat/config.json` (`web_token`).

### 7. Déploiement (depuis le Mac)
```bash
SCRAT_VM=root@scrat ./deploy/deploy.sh
```
`deploy.sh` : build front + cross-compile `scrat-server` (zigbuild) + image (`DOCKER_BUILDKIT=1` **obligatoire** pour honorer `deploy/Dockerfile.dockerignore` — sinon ~9,7 Go de contexte) + expédition sans registry (`docker save | ssh 'docker load'`) + `docker compose up -d` + `tailscale serve --https=443 → 127.0.0.1:3001`. Le conteneur tourne en `network_mode: host` sans `ports:` publiés (car `scrat-server` bind toujours `127.0.0.1`).

### 8. Clients
- **Navigateur** : `https://scrat.<tailnet>.ts.net` + token.
- **App macOS** : `npm run tauri build` → installer `Scrat.app` (`ditto ... /Applications/Scrat.app`, ou depuis le `.dmg` si `targets` inclut `dmg`). Au lancement → menu **Scrat → Serveur… (⌘,)** → URL `https://…` + token (le modal affiche/édite la config courante).
- **App iPhone** — build **hors sandbox** :
  ```bash
  APPLE_DEVELOPMENT_TEAM=B8B75S8243 npm run tauri ios build -- --debug --export-method debugging
  xcrun devicectl device install app --device <device-id> \
    src-tauri/gen/apple/build/arm64/Scrat.ipa
  ```
  Sur l'iPhone : approuver le profil dev (Réglages → VPN et gestion de l'appareil) + Mode développeur + **Tailscale connecté** → dans l'app, URL `https://…` + token.

### 9. Durabilité
Pas de backup nocturne : le disque de boot (Block Storage) est **persistant + snapshotable**. Recommandé : **snapshot planifié** du volume dans la console Scaleway. Backup offsite optionnel : `deploy/backup.sh` (rclone → Object Storage) reste dans le repo, à rebrancher via un cron + un remote rclone `scw` si besoin d'une copie hors-Scaleway.

## License

Private project.
