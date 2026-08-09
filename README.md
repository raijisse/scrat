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

Le serveur Scrat (`scrat-server`, binaire Axum autonome packagé par `deploy/Dockerfile` — voir `deploy/`) peut être auto-hébergé sur une petite VM Scaleway, joignable uniquement via Tailscale (aucun port public exposé). Ce runbook couvre le provisioning complet, le premier déploiement et la bascule depuis le serveur macOS actuel.

### 1. Prérequis Mac

```bash
rustup target add x86_64-unknown-linux-gnu
cargo install cargo-zigbuild
brew install zig
```

Docker Desktop doit aussi être installé et lancé (BuildKit activé par défaut — obligatoire, voir §7).

### 2. Provisioning Scaleway

Sur le compte Scaleway **perso** (jamais le compte Pictarine) :

- Instance **Stardust1-S**, zone **fr-par-1**, image **Ubuntu 24.04**.
- Réseau : **décocher l'IPv4 publique** (IPv6 seul).
- Stockage : **un seul** volume Block Storage de **10 Go** (boot + données) — pas de second volume.
- User-data : coller le contenu de `deploy/cloud-init.yaml` après avoir substitué :
  - `__TAILSCALE_AUTHKEY__` par une auth key pré-autorisée (console Tailscale → Settings → Keys).
  - `__BLOCK_DEVICE__` par le device du volume (ex. `/dev/sdb`).

**Note :** Scaleway attache le Block Storage **avant** le boot lorsqu'il est défini à la création de l'instance — le cloud-init ne réessaie pas si le device n'est pas déjà présent, donc bien créer le volume en même temps que l'instance.

`cloud-init.yaml` installe Docker + Tailscale + `ufw` + `unattended-upgrades` + `rclone`, formate et monte le volume sur `/var/lib/scrat`, écrit `/opt/scrat/docker-compose.yml` et le cron `/etc/cron.d/scrat-backup` (qui appelle `/opt/scrat/backup.sh`, livré plus tard par `deploy.sh` à l'étape 7), puis active `ufw default deny incoming` + `ufw allow in on tailscale0`.

### 3. Security Group Scaleway

Politique entrante : **DROP** total, aucune règle d'autorisation. Tailscale ne nécessite aucun port entrant public — le Security Group est une ceinture de sécurité supplémentaire en plus de l'`ufw` posé par le cloud-init.

### 4. Tailscale

- Appliquer l'ACL `deploy/tailscale-acl.example.json` (adaptée aux 2 comptes) depuis la console d'admin Tailscale.
- Vérifier `tailscale status` : la VM doit apparaître avec le hostname `scrat`.
- **Important** : l'utilisateur ciblé par `deploy.sh` (`ssh $SCRAT_VM`, via Tailscale SSH) doit être **`root`** — c'est ce que `deploy/tailscale-acl.example.json` autorise, et c'est requis pour `docker load`/`docker compose`, l'écriture dans `/opt/scrat`, et le `sudo tailscale serve` non interactif lancé en fin de script (aucun utilisateur non-root n'est provisionné par `cloud-init.yaml`, et sans sudo sans mot de passe cette dernière étape resterait bloquée).

### 5. Object Storage (backups)

- Créer un bucket Object Storage **One Zone** nommé `scrat-backup` + une clé API (access key / secret key), zone `fr-par`.
- Sur la VM, configurer une seule fois le remote rclone `scw` (celui utilisé par `deploy/backup.sh`), à la main, **en root** (le cron `/etc/cron.d/scrat-backup` exécute `backup.sh` en tant que `root`, donc le remote doit exister dans la config rclone de root, pas celle d'un utilisateur normal) :

```ini
# /root/.config/rclone/rclone.conf (ou `sudo rclone config` / `rclone config` en étant root)
[scw]
type = s3
provider = Scaleway
access_key_id = <clé d'accès>
secret_access_key = <clé secrète>
region = fr-par
endpoint = s3.fr-par.scw.cloud
```

### 6. Migration des données

Copier le dataset JSON actuel (Mac/iCloud) vers `/var/lib/scrat` sur la VM, via `scp`/`rsync` sur Tailscale :

```bash
rsync -av ~/Library/Mobile\ Documents/com~apple~CloudDocs/scrat/ scrat:/var/lib/scrat/
```

Récupérer ensuite le token d'accès dans `/var/lib/scrat/config.json` sur la VM (nécessaire à l'étape 8).

### 7. Premier déploiement

Depuis le Mac :

```bash
SCRAT_VM=scrat ./deploy/deploy.sh
```

`deploy.sh` build le front (`npm run build`), cross-compile `scrat-server` (`cargo zigbuild --no-default-features --bin scrat-server --target x86_64-unknown-linux-gnu --release`), construit l'image (`DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f deploy/Dockerfile ...` — BuildKit est **obligatoire** : c'est le seul moteur qui honore `deploy/Dockerfile.dockerignore`, sans lui le builder legacy enverrait ~9,7 Go de contexte via `src-tauri/target`), l'expédie sans registry (`docker save | gzip | ssh scrat 'gunzip | docker load'`), copie `deploy/backup.sh` vers `/opt/scrat/backup.sh`, puis lance `docker compose up -d` dans `/opt/scrat` et active `tailscale serve --bg --https=443 http://127.0.0.1:3001`.

Le conteneur tourne en `network_mode: host` et sans `ports:` publiés : `scrat-server` bind toujours `127.0.0.1` (jamais `0.0.0.0`), donc seul ce mode réseau permet à `tailscale serve` — lancé sur le netns de l'hôte — d'atteindre le serveur.

### 8. Vérification

Ouvrir `https://scrat.<tailnet>.ts.net` depuis :
- le Mac (navigateur),
- l'iPhone,
- l'appareil de la compagne.

Sur iOS, renseigner « URL du serveur » avec ce nom `ts.net` + le token récupéré à l'étape 6.

### 9. Vérifs post-boot

- `curl -6 https://query1.finance.yahoo.com` depuis la VM : confirme que l'egress IPv6 (seul réseau public de la VM, qui n'a pas d'IPv4) fonctionne pour les cotations Yahoo Finance.
- Confirmer côté facturation Scaleway qu'un **seul** volume Block Storage de 10 Go est facturé (boot et données partagent le même volume).

### 10. Bascule

Garder les données Mac intactes quelques jours (permet un rollback). Une fois le backend Scaleway validé, installer la nouvelle app Mac **client HTTP pur** (livrée en Milestone 5, sans serveur embarqué), et la pointer sur `https://scrat.<tailnet>.ts.net` via le menu « Serveur… ». Le Mac cesse alors de faire serveur.

### 11. Restauration depuis un backup

```bash
rclone copy scw:scrat-backup/scrat/<date> /var/lib/scrat
cd /opt/scrat && docker compose up -d
```

`deploy/backup.sh` tourne chaque nuit via le cron `/etc/cron.d/scrat-backup` (3h30) : `rclone sync /var/lib/scrat` (en excluant `cache/`) vers `scw:scrat-backup/scrat/<date>`, avec purge des sauvegardes de plus de 30 jours.

## License

Private project.
