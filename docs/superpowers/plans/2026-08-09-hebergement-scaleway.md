# Hébergement Scaleway (VM privée Tailscale) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rendre Scrat auto-hébergeable pour 2 personnes sur une VM Scaleway privée (Tailscale, IPv6-only, Docker), en découplant d'abord le serveur Axum de Tauri.

**Architecture :** cf. `docs/superpowers/specs/2026-08-09-scaleway-hosting-design.md`. VM Stardust1-S fr-par-1 IPv6-only + Tailscale (aucun port entrant) ; app en image Docker slim (binaire headless `scrat-server` sans Tauri) ; volume Block Storage 10 Go (boot+données) ; backup offsite Object Storage. ~1,39 €/mois.

**Tech Stack :** Rust (Axum, rustls), cargo features + cargo-zigbuild (cross-compile x86_64), Docker + docker compose, cloud-init, Tailscale, rclone, bash.

## Global Constraints

- **Le build desktop + iOS existant ne doit pas régresser.** `cargo build` (features par défaut) et la suite de tests actuelle restent verts à chaque tâche. iOS/mobile build avec la feature Tauri active.
- **Feature Cargo = `tauri-app`**, activée par défaut (supersede le nom tentatif `desktop-app` de la spec — plus juste car elle couvre desktop *et* iOS). `default = ["tauri-app"]`.
- **Le binaire serveur ne doit lier ni Tauri ni webkit/gtk.** Vérif : `cargo build --no-default-features --bin scrat-server` compile, et `otool -L`/`nm` ne montrent aucun symbole tauri/webkit.
- **Le serveur exige `SCRAT_DATA_DIR`** (jamais le répertoire par défaut) — échec bruyant sinon.
- TLS = **rustls** (déjà en place) — aucune dépendance OpenSSL, cross-compile trivial.
- **App macOS = client HTTP pur** : après M5, l'app Mac n'embarque plus de serveur (`web_server::start` retiré de `run()`) et n'a plus de mode autonome — elle pointe un backend distant comme l'iOS (écran `ServerSetup` si non configuré). Réglage via menu natif macOS « Serveur… ».
- Port serveur = **3001** (défaut `WebConfig`), bind `127.0.0.1`.
- `find_dist()` cherche `dist` à côté de l'exécutable → placer `dist/` à côté du binaire dans l'image.
- Travailler sur `main`, **commit après chaque tâche**. **Ne pas pousser** sans demande explicite.
- Les étapes qui touchent le compte Scaleway (provisioning, auth key Tailscale, bucket) sont **exécutées par Régis** ; elles sont documentées dans le runbook (Task 9), pas implémentées ici.

---

## Structure de fichiers

**Créés :**
- `src-tauri/src/bin/scrat-server.rs` — binaire headless (Axum sans Tauri)
- `deploy/Dockerfile` — image runtime slim
- `deploy/Dockerfile.dockerignore` (nom imposé par Docker : `<Dockerfile>.dockerignore`, sinon inerte ; BuildKit-only)
- `deploy/docker-compose.yml`
- `deploy/smoke-test.sh` — test de fumée local (build+run+curl)
- `deploy/cloud-init.yaml` — user-data 1er boot (Docker, Tailscale, ufw, volume, cron backup)
- `deploy/deploy.sh` — cross-compile + ship image + `compose up` depuis le Mac
- `deploy/backup.sh` — rclone nocturne → Object Storage (tourne sur la VM)
- `deploy/tailscale-acl.example.json` — ACL exemple (2 users)

**Modifiés :**
- `src-tauri/Cargo.toml` — tauri optionnel, `[features]`, `[[bin]]` targets
- `src-tauri/build.rs` — `tauri_build::build()` conditionnel
- `src-tauri/src/lib.rs` — (M1) gate `run()` + thread dashboard + import AppState ; (M5) retire `web_server::start` du desktop + ajoute le menu natif « Serveur… »
- `src-tauri/src/main.rs` — no-op hors feature (ou required-features)
- `src-tauri/src/commands/mod.rs` — gate `use tauri::State`, `AppState`, `get_all_data`, 7 sous-modules
- `src-tauri/src/commands/portfolio.rs` — gate les 7 `#[tauri::command]`
- `src-tauri/src/commands/tax.rs` — gate les 6 `#[tauri::command]`
- `src/main.tsx` — (M5) branche desktop → client HTTP (via `chooseDesktopBoot`)
- `src/components/ServerSetup.tsx` — (M5) support modal + boot-gate + copie « URL du Mac » → « URL du serveur »
- `src/App.tsx` — (M5) écoute l'événement `open-server-settings` → ouvre le modal
- `README.md` — section « Auto-hébergement (Scaleway) » (runbook)

**Créés (M5) :**
- `src/utils/desktopBoot.ts` — helper pur `chooseDesktopBoot(peer)` + son test

---

# Milestone 1 — Découplage serveur/Tauri

### Task 1: Feature `tauri-app` + Tauri optionnel + gate `lib.rs`/`main.rs`/`build.rs`

**Files:**
- Modify: `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`

**Interfaces:**
- Produces: la feature `tauri-app` (défaut). Après cette tâche, le build par défaut est inchangé ; le build `--no-default-features` ne compile PAS encore (commands pas encore gatés — Task 2).

- [ ] **Step 1 : Cargo.toml — tauri optionnel + features + bins**

Remplacer les lignes de dépendances tauri et ajouter les sections features/bin :

```toml
[dependencies]
yahoo_finance_api = "2"
reqwest = { version = "0.12", default-features = false, features = ["json", "rustls-tls"] }
tauri = { version = "2", features = [], optional = true }
tauri-plugin-opener = { version = "2", optional = true }
tauri-plugin-notification = { version = "2", optional = true }
# … (le reste des dépendances inchangé)

[features]
default = ["tauri-app"]
# Intègre l'app Tauri (desktop + iOS). Désactivée pour le binaire serveur headless.
tauri-app = ["dep:tauri", "dep:tauri-plugin-opener", "dep:tauri-plugin-notification"]

[[bin]]
name = "scrat"
path = "src/main.rs"
required-features = ["tauri-app"]

[[bin]]
name = "scrat-server"
path = "src/bin/scrat-server.rs"
```

- [ ] **Step 2 : build.rs conditionnel**

```rust
fn main() {
    // tauri_build ne tourne que pour le build de l'app Tauri ; le binaire serveur
    // headless (--no-default-features) n'en a pas besoin.
    #[cfg(feature = "tauri-app")]
    tauri_build::build();
}
```

*(Note : `build.rs` voit les features via `cfg`. Si le `cfg(feature)` ne s'applique pas au build script sur cette version de cargo, utiliser `if std::env::var_os("CARGO_FEATURE_TAURI_APP").is_some() { tauri_build::build() }`. Choisir la variante qui compile.)*

- [ ] **Step 3 : lib.rs — gate `run()`, le thread dashboard et l'import AppState**

Mettre tout le corps GUI derrière la feature. En tête de `lib.rs`, remplacer `use commands::AppState;` par :

```rust
#[cfg(feature = "tauri-app")]
use commands::AppState;
```

et annoter la fonction :

```rust
#[cfg(feature = "tauri-app")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // … corps inchangé …
}
```

Les modules `pub mod …;` en tête de `lib.rs` restent tous déclarés (ils sont tauri-free sauf `commands`, géré en Task 2).

- [ ] **Step 4 : main.rs — corps gaté**

```rust
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(feature = "tauri-app")]
    scrat_lib::run();
}
```

*(Le `[[bin]] scrat` a `required-features=["tauri-app"]`, donc en `--no-default-features` ce bin n'est pas compilé ; le `#[cfg]` évite juste un `main` vide qui référencerait `run()` absent.)*

- [ ] **Step 5 : Vérifier le build par défaut (régression)**

Run : `cd src-tauri && cargo build`
Expected : compile OK (le bin `scrat` + lib, feature `tauri-app` active).

- [ ] **Step 6 : Vérifier la suite de tests**

Run : `cd src-tauri && cargo test`
Expected : PASS (inchangé vs avant).

- [ ] **Step 7 : Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/build.rs src-tauri/src/lib.rs src-tauri/src/main.rs
git commit -m "feat(server): feature Cargo tauri-app (Tauri optionnel) — prépare le serveur headless"
```

---

### Task 2: Gate les wrappers `#[tauri::command]` de `commands/*`

**Files:**
- Modify: `src-tauri/src/commands/mod.rs`, `src-tauri/src/commands/portfolio.rs`, `src-tauri/src/commands/tax.rs`

**Interfaces:**
- Consumes : la feature `tauri-app` (Task 1).
- Produces : après cette tâche, la lib compile SANS Tauri (`cargo build --no-default-features --lib`). Les helpers tauri-free restent exposés : `build_dashboard_data`, `AppState`(non, gaté), `portfolio::build_portfolio_from_cache`, `portfolio::needed_fx_tickers`, `tax::simulate_per`, `tax::validate_household`, `tax::dashboard_savings`, `tax::dashboard_ceilings`, `DashboardData`.

- [ ] **Step 1 : `commands/mod.rs` — gate imports, sous-modules inutiles au serveur, AppState, get_all_data**

Les 7 sous-modules NON appelés par `web_server` passent derrière la feature ; `tax` et `portfolio` restent (le serveur en a besoin) :

```rust
#[cfg(feature = "tauri-app")] pub mod accounts;
#[cfg(feature = "tauri-app")] pub mod badges;
#[cfg(feature = "tauri-app")] pub mod offline_cache;
pub mod portfolio;
#[cfg(feature = "tauri-app")] pub mod profiles;
#[cfg(feature = "tauri-app")] pub mod projection;
#[cfg(feature = "tauri-app")] pub mod properties;
#[cfg(feature = "tauri-app")] pub mod shares;
pub mod tax;
```

Gater l'import tauri et le state/command :

```rust
#[cfg(feature = "tauri-app")]
use tauri::State;
```

```rust
#[cfg(feature = "tauri-app")]
pub struct AppState {
    pub current_profile: Mutex<String>,
    pub quote_cache: quotes::QuoteCache,
}
```

```rust
#[cfg(feature = "tauri-app")]
#[tauri::command]
pub async fn get_all_data(state: State<'_, AppState>) -> Result<DashboardData, String> {
    let profile = state.current_profile.lock().unwrap().clone();
    build_dashboard_data(&profile, &state.quote_cache, Scope::Owner).await
}
```

`DashboardData`, `build_dashboard_data`, `use portfolio::{Portfolio, build_portfolio_from_cache};`, `use crate::web_server::Scope;`, `fn se(...)`, et l'import `std::sync::Mutex` **restent ungated** (utilisés par le serveur). Si `Mutex`/`quotes` ne servent plus qu'à `AppState`, gater aussi leur `use` avec `#[cfg(feature="tauri-app")]` pour éviter un warning `unused import` (à ajuster selon ce que rustc signale).

- [ ] **Step 2 : `commands/portfolio.rs` — gate les 7 commandes, garder les helpers**

Ajouter `#[cfg(feature = "tauri-app")]` juste au-dessus de chaque `#[tauri::command]` (les 7). Gater aussi tout `use tauri::…;` du fichier. **Ne pas** gater `pub fn build_portfolio_from_cache`, `needed_fx_tickers`, `struct Portfolio`, ni les autres helpers tauri-free.

- [ ] **Step 3 : `commands/tax.rs` — gate les 6 commandes, garder les helpers**

Idem : `#[cfg(feature = "tauri-app")]` au-dessus de chaque `#[tauri::command]` (les 6) + gater `use tauri::…;`. **Ne pas** gater `validate_household`, `simulate_per`, `dashboard_savings`, `dashboard_ceilings`, ni les types de retour (`SimResult`, etc.).

- [ ] **Step 4 : Vérifier le build par défaut (régression)**

Run : `cd src-tauri && cargo build && cargo test`
Expected : PASS.

- [ ] **Step 5 : Vérifier que la lib compile SANS Tauri**

Run : `cd src-tauri && cargo build --no-default-features --lib`
Expected : compile OK (aucune référence à tauri restante dans la lib hors feature). Si erreur `unused import`/`cannot find`, ajuster les `#[cfg]` sur les `use` concernés jusqu'au vert.

- [ ] **Step 6 : Commit**

```bash
git add src-tauri/src/commands/
git commit -m "feat(server): gate les #[tauri::command] derrière tauri-app (helpers restent tauri-free)"
```

---

### Task 3: Binaire headless `scrat-server`

**Files:**
- Create: `src-tauri/src/bin/scrat-server.rs`

**Interfaces:**
- Consumes : `scrat_lib::quotes::new_cache()`, `scrat_lib::web_server::start(cache)`.
- Produces : un exécutable `scrat-server` qui démarre l'Axum et reste vivant.

- [ ] **Step 1 : Écrire le binaire**

```rust
//! Entrée headless pour l'hébergement serveur (Linux/Docker) : démarre le serveur
//! web Axum SANS l'app Tauri. Le répertoire de données DOIT venir de SCRAT_DATA_DIR.

fn main() {
    // Sur un serveur on ne veut jamais le répertoire par défaut : échec bruyant.
    if std::env::var_os("SCRAT_DATA_DIR").is_none() {
        eprintln!("scrat-server: la variable SCRAT_DATA_DIR est obligatoire");
        std::process::exit(1);
    }

    let cache = scrat_lib::quotes::new_cache();
    // start() spawn le serveur + la boucle de rafraîchissement sur un thread de fond
    // et rend la main immédiatement.
    scrat_lib::web_server::start(cache);

    // Garder le process vivant pour que le thread serveur continue de tourner.
    std::thread::park();
    // Filet : si park() retourne (spurious), boucler.
    loop {
        std::thread::sleep(std::time::Duration::from_secs(3600));
    }
}
```

- [ ] **Step 2 : Vérifier le build serveur (host, sans Tauri)**

Run : `cd src-tauri && cargo build --no-default-features --bin scrat-server`
Expected : compile OK.

- [ ] **Step 3 : Vérifier l'absence de Tauri/webkit dans le binaire**

Run : `otool -L target/debug/scrat-server | grep -iE 'webkit|gtk|tauri' || echo "OK: aucun lien webkit/gtk/tauri"`
Expected : `OK: aucun lien webkit/gtk/tauri`.

- [ ] **Step 4 : Vérifier que le build par défaut compile toujours les DEUX bins**

Run : `cd src-tauri && cargo build`
Expected : compile `scrat` (feature tauri-app) + `scrat-server`.

- [ ] **Step 5 : Commit**

```bash
git add src-tauri/src/bin/scrat-server.rs
git commit -m "feat(server): binaire headless scrat-server (Axum sans Tauri)"
```

---

# Milestone 2 — Conteneurisation & vérification locale

### Task 4: Toolchain de cross-compile (x86_64 Linux)

**Files:** aucun fichier versionné (installation d'outils) — sauf éventuellement une note dans le README (faite en Task 9).

**Interfaces:**
- Produces : un binaire `scrat-server` ELF x86_64 Linux, cross-compilé depuis le Mac.

- [ ] **Step 1 : Installer la cible + zigbuild**

```bash
rustup target add x86_64-unknown-linux-gnu
cargo install cargo-zigbuild
# zig requis par cargo-zigbuild :
which zig || brew install zig
```

- [ ] **Step 2 : Cross-compiler le serveur en release**

```bash
cd src-tauri
cargo zigbuild --no-default-features --bin scrat-server --target x86_64-unknown-linux-gnu --release
```
Expected : produit `target/x86_64-unknown-linux-gnu/release/scrat-server`.

- [ ] **Step 3 : Vérifier le format ELF**

Run : `file src-tauri/target/x86_64-unknown-linux-gnu/release/scrat-server`
Expected : `ELF 64-bit LSB … x86-64`.

- [ ] **Step 4 : (pas de commit — étape outillage ; documentée dans le README en Task 9)**

---

### Task 5: `Dockerfile` + `.dockerignore`

**Files:**
- Create: `deploy/Dockerfile`, `deploy/.dockerignore`

**Interfaces:**
- Consumes : le binaire cross-compilé (Task 4) + le front buildé (`dist/`).
- Produces : une image `scrat:<tag>` qui lance `scrat-server`, sert `dist/` à côté du binaire.

- [ ] **Step 1 : `.dockerignore`**

```
*
!target/x86_64-unknown-linux-gnu/release/scrat-server
!dist
```

- [ ] **Step 2 : `Dockerfile` (COPIE du binaire pré-buildé — aucune compilation dans l'image)**

```dockerfile
# syntax=docker/dockerfile:1
# Image runtime uniquement : le binaire est cross-compilé sur le Mac (cargo zigbuild)
# et le front buildé (npm run build) — voir deploy/deploy.sh. On ne compile rien ici.
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# find_dist() cherche `dist` à côté de l'exécutable → /app/dist
COPY target/x86_64-unknown-linux-gnu/release/scrat-server /app/scrat-server
COPY dist /app/dist

ENV SCRAT_DATA_DIR=/data \
    SCRAT_CACHE_DIR=/data/cache
EXPOSE 3001
ENTRYPOINT ["/app/scrat-server"]
```

- [ ] **Step 3 : Build front + binaire (préalables), puis build image**

```bash
npm run build                                   # produit dist/
cd src-tauri && cargo zigbuild --no-default-features --bin scrat-server \
    --target x86_64-unknown-linux-gnu --release && cd ..
docker build --platform linux/amd64 -f deploy/Dockerfile -t scrat:test .
```
Expected : `docker build` réussit, image `scrat:test` créée.

- [ ] **Step 4 : Vérifier que l'image démarre et exige SCRAT_DATA_DIR**

Run : `docker run --rm --platform linux/amd64 -e SCRAT_DATA_DIR= scrat:test; echo "exit=$?"`
Expected : message « SCRAT_DATA_DIR est obligatoire » + `exit=1`.

- [ ] **Step 5 : Commit**

```bash
git add deploy/Dockerfile deploy/.dockerignore
git commit -m "feat(deploy): Dockerfile runtime slim (COPIE binaire cross-compilé + dist)"
```

---

### Task 6: `docker-compose.yml` + test de fumée local

**Files:**
- Create: `deploy/docker-compose.yml`, `deploy/smoke-test.sh`

**Interfaces:**
- Consumes : l'image `scrat:<tag>` (Task 5).
- Produces : la stack compose + un test de fumée reproductible.

- [ ] **Step 1 : `docker-compose.yml`**

```yaml
services:
  scrat:
    image: scrat:${SCRAT_TAG:-latest}
    restart: unless-stopped
    # bind localhost uniquement : l'exposition publique passe par `tailscale serve`
    ports:
      - "127.0.0.1:3001:3001"
    volumes:
      - /var/lib/scrat:/data
    environment:
      SCRAT_DATA_DIR: /data
      SCRAT_CACHE_DIR: /data/cache
```

- [ ] **Step 2 : `smoke-test.sh` (seed config.json avec un token connu, run, curl)**

```bash
#!/usr/bin/env bash
# Test de fumée local : build image (supposée déjà buildée en scrat:test), lance le
# conteneur sur un data dir temporaire seedé avec un token connu, vérifie que le
# serveur répond (index + une route API authentifiée).
set -euo pipefail

IMG="${1:-scrat:test}"
TOKEN="smoketest0000000000000000000000"
DATADIR="$(mktemp -d)"
# config.json minimal (WebConfig : web_token + port). Le serveur crée les autres
# blobs (profiles.json, etc.) au démarrage.
cat > "$DATADIR/config.json" <<JSON
{ "web_token": "$TOKEN", "port": 3001 }
JSON

CID="$(docker run -d --platform linux/amd64 -e SCRAT_DATA_DIR=/data \
  -v "$DATADIR":/data -p 127.0.0.1:3001:3001 "$IMG")"
trap 'docker rm -f "$CID" >/dev/null 2>&1 || true; rm -rf "$DATADIR"' EXIT

# Attendre le listen (condition-based, pas de sleep arbitraire)
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:3001/?token=$TOKEN" -o /dev/null 2>/dev/null; then break; fi
  sleep 1
done

echo "== index (avec token) =="
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3001/?token=$TOKEN")
echo "HTTP $code"; test "$code" = "200"

echo "== /api/all (avec token) =="
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3001/api/all?token=$TOKEN")
echo "HTTP $code"; test "$code" = "200"

echo "== /api/all SANS token (doit être rejeté) =="
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3001/api/all")
echo "HTTP $code"; test "$code" = "401" -o "$code" = "403"

echo "SMOKE TEST OK"
```

*(L'implémenteur vérifiera dans `web_server.rs`/`storage.rs` le nom exact de la route « toutes les données » — `/api/all` d'après la spec — et le champ token accepté en query (`?token=`). Ajuster l'URL/paramètre si la route diffère.)*

- [ ] **Step 3 : Valider la config compose**

Run : `docker compose -f deploy/docker-compose.yml config`
Expected : YAML validé, pas d'erreur.

- [ ] **Step 4 : Lancer le test de fumée (nécessite l'image scrat:test de Task 5 + Docker qui émule amd64)**

Run : `chmod +x deploy/smoke-test.sh && ./deploy/smoke-test.sh scrat:test`
Expected : `SMOKE TEST OK`. *(Si l'environnement d'exécution ne peut pas émuler linux/amd64, consigner explicitement que ce test doit être rejoué sur la cible, et retomber sur la vérif minimale : `docker compose config` valide + Step 4 de Task 5.)*

- [ ] **Step 5 : Commit**

```bash
git add deploy/docker-compose.yml deploy/smoke-test.sh
git commit -m "feat(deploy): docker-compose + test de fumée local (build+run+curl)"
```

---

# Milestone 3 — Provisioning & ops

### Task 7: `cloud-init.yaml` (user-data 1er boot)

**Files:**
- Create: `deploy/cloud-init.yaml`

**Interfaces:**
- Produces : un user-data qui installe Docker + Tailscale + ufw + unattended-upgrades + rclone, monte le volume Block Storage sur `/var/lib/scrat`, pose `/opt/scrat/docker-compose.yml` + le cron backup. Ne démarre pas l'app (l'image arrive via `deploy.sh`).

- [ ] **Step 1 : Écrire `cloud-init.yaml`** (placeholders `__TAILSCALE_AUTHKEY__`, `__BLOCK_DEVICE__` substitués au provisioning — documentés en Task 9)

```yaml
#cloud-config
package_update: true
packages:
  - ca-certificates
  - curl
  - ufw
  - unattended-upgrades
  - rclone

write_files:
  - path: /opt/scrat/docker-compose.yml
    content: |
      services:
        scrat:
          image: scrat:${SCRAT_TAG:-latest}
          restart: unless-stopped
          ports:
            - "127.0.0.1:3001:3001"
          volumes:
            - /var/lib/scrat:/data
          environment:
            SCRAT_DATA_DIR: /data
            SCRAT_CACHE_DIR: /data/cache
  - path: /etc/cron.d/scrat-backup
    content: |
      30 3 * * * root /opt/scrat/backup.sh >> /var/log/scrat-backup.log 2>&1

runcmd:
  # --- Volume Block Storage → /var/lib/scrat (formaté au 1er boot seulement) ---
  - [ bash, -c, "blkid __BLOCK_DEVICE__ || mkfs.ext4 -F __BLOCK_DEVICE__" ]
  - mkdir -p /var/lib/scrat
  - [ bash, -c, "grep -q /var/lib/scrat /etc/fstab || echo '__BLOCK_DEVICE__ /var/lib/scrat ext4 defaults,nofail 0 2' >> /etc/fstab" ]
  - mount -a
  - mkdir -p /var/lib/scrat/cache
  # --- Pare-feu : tout entrant refusé (Tailscale n'a besoin d'aucun port entrant) ---
  - ufw default deny incoming
  - ufw default allow outgoing
  - [ bash, -c, "yes | ufw enable" ]
  # --- Docker ---
  - [ bash, -c, "curl -fsSL https://get.docker.com | sh" ]
  # --- Tailscale (avec SSH ; aucun port entrant requis) ---
  - [ bash, -c, "curl -fsSL https://tailscale.com/install.sh | sh" ]
  - [ bash, -c, "tailscale up --ssh --hostname=scrat --authkey=__TAILSCALE_AUTHKEY__" ]
  # --- Patchs de sécurité automatiques ---
  - [ bash, -c, "dpkg-reconfigure -f noninteractive unattended-upgrades" ]
```

- [ ] **Step 2 : Valider la syntaxe cloud-init**

Run : `cloud-init schema --config-file deploy/cloud-init.yaml` *(si l'outil est présent)*
Sinon : `python3 -c "import yaml,sys; yaml.safe_load(open('deploy/cloud-init.yaml'))" && echo "YAML OK"`
Expected : validation OK.

- [ ] **Step 3 : Commit**

```bash
git add deploy/cloud-init.yaml
git commit -m "feat(deploy): cloud-init (Docker, Tailscale, ufw, volume, cron backup)"
```

---

### Task 8: `deploy.sh` + `backup.sh` + ACL Tailscale

**Files:**
- Create: `deploy/deploy.sh`, `deploy/backup.sh`, `deploy/tailscale-acl.example.json`

**Interfaces:**
- Consumes : le binaire cross-compilé + `dist/` + l'image Docker + un hôte Tailscale joignable.
- Produces : un déploiement one-shot Mac → VM et un backup nocturne.

- [ ] **Step 1 : `deploy.sh`**

```bash
#!/usr/bin/env bash
# Déploiement Mac → VM : cross-compile, build front, build image, ship via
# `docker save | ssh docker load` (pas de registry), puis compose up.
set -euo pipefail

VM="${SCRAT_VM:-scrat}"                 # hostname Tailscale de la VM
TAG="$(git rev-parse --short HEAD)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Front"
npm run build

echo "==> Cross-compile serveur (x86_64 linux, sans Tauri)"
( cd src-tauri && cargo zigbuild --no-default-features --bin scrat-server \
    --target x86_64-unknown-linux-gnu --release )

echo "==> Image scrat:$TAG"
# DOCKER_BUILDKIT=1 OBLIGATOIRE : deploy/Dockerfile.dockerignore n'est honoré que par
# BuildKit ; sans lui le builder legacy enverrait ~9,7 Go de contexte (src-tauri/target).
DOCKER_BUILDKIT=1 docker build --platform linux/amd64 -f deploy/Dockerfile -t "scrat:$TAG" -t scrat:latest .

echo "==> Ship image → $VM (Tailscale SSH)"
docker save "scrat:$TAG" | gzip | ssh "$VM" 'gunzip | docker load'

echo "==> compose up ($TAG)"
ssh "$VM" "cd /opt/scrat && SCRAT_TAG=$TAG docker compose up -d && SCRAT_TAG=$TAG docker compose ps"

echo "==> tailscale serve (HTTPS → localhost:3001)"
ssh "$VM" 'sudo tailscale serve --bg --https=443 http://127.0.0.1:3001 || true'

echo "OK — https://scrat.<ton-tailnet>.ts.net"
```

- [ ] **Step 2 : `backup.sh` (tourne sur la VM via cron)**

```bash
#!/usr/bin/env bash
# Backup offsite du data dir → Scaleway Object Storage (remote rclone `scw`,
# configuré une fois à la main — voir README). Rétention 30 jours.
set -euo pipefail

SRC="/var/lib/scrat"
BUCKET="${SCRAT_BUCKET:-scrat-backup}"
STAMP="$(date +%F)"
REMOTE="scw:${BUCKET}/scrat/${STAMP}"

rclone sync "$SRC" "$REMOTE" --exclude 'cache/**'

# Purge des sauvegardes de plus de 30 jours
rclone delete "scw:${BUCKET}/scrat" --min-age 30d
rclone rmdirs "scw:${BUCKET}/scrat" --leave-root
echo "backup ${STAMP} OK"
```

- [ ] **Step 3 : `tailscale-acl.example.json` (2 users)**

```json
{
  "groups": {
    "group:scrat-users": ["regis@example.com", "compagne@example.com"]
  },
  "tagOwners": {
    "tag:scrat": ["group:scrat-users"]
  },
  "acls": [
    { "action": "accept", "src": ["group:scrat-users"], "dst": ["tag:scrat:443"] }
  ],
  "ssh": [
    { "action": "accept", "src": ["group:scrat-users"], "dst": ["tag:scrat"], "users": ["root", "autogroup:nonroot"] }
  ]
}
```

- [ ] **Step 4 : Lint / parse (pas d'exécution end-to-end sans la VM)**

```bash
chmod +x deploy/deploy.sh deploy/backup.sh
shellcheck deploy/deploy.sh deploy/backup.sh   # si dispo ; sinon: bash -n
bash -n deploy/deploy.sh deploy/backup.sh
python3 -c "import json; json.load(open('deploy/tailscale-acl.example.json'))" && echo "ACL JSON OK"
```
Expected : shellcheck propre (ou `bash -n` sans erreur) + `ACL JSON OK`. *(Ces scripts sont exercés en vrai par Régis à la bascule, cf. runbook — consigner que la vérif ici est statique.)*

- [ ] **Step 5 : Commit**

```bash
git add deploy/deploy.sh deploy/backup.sh deploy/tailscale-acl.example.json
git commit -m "feat(deploy): deploy.sh (save|ssh load) + backup.sh (rclone) + ACL Tailscale exemple"
```

---

# Milestone 4 — Runbook & UI

### Task 9: Runbook README « Auto-hébergement (Scaleway) »

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes : tous les artefacts précédents (la copie UI « URL du serveur » est faite en Task 12).
- Produces : la doc pas-à-pas exécutée par Régis.

- [ ] **Step 1 : Section README « Auto-hébergement (Scaleway) »**

Ajouter une section au `README.md` couvrant, dans l'ordre exécutable par Régis (compte **perso**) :
1. **Prérequis Mac** : `rustup target add x86_64-unknown-linux-gnu`, `cargo install cargo-zigbuild`, `brew install zig`, Docker Desktop.
2. **Provisioning Scaleway** (console ou `scw`) : projet perso → Instance **Stardust1-S** zone **fr-par-1**, image Ubuntu 24.04, **décocher l'IPv4 publique** (IPv6 seul), **volume Block Storage 10 Go** (boot+données), coller `deploy/cloud-init.yaml` en user-data après avoir substitué `__TAILSCALE_AUTHKEY__` (auth key pré-autorisée générée dans la console Tailscale) et `__BLOCK_DEVICE__` (ex. `/dev/sdb`).
3. **Security Group** : politique entrante = **DROP**, aucune règle d'autorisation.
4. **Tailscale** : appliquer l'ACL (`deploy/tailscale-acl.example.json` adapté aux 2 comptes), vérifier `tailscale status`.
5. **Object Storage** : créer le bucket `scrat-backup` (One Zone) + une clé API ; sur la VM, `rclone config` → remote `scw` (provider Scaleway, endpoint `s3.fr-par.scw.cloud`).
6. **Migration des données** : copier le dataset JSON actuel du Mac/iCloud → `/var/lib/scrat` de la VM (`scp`/`rsync` sur Tailscale). Récupérer le token dans `/var/lib/scrat/config.json`.
7. **Premier déploiement** : `SCRAT_VM=scrat ./deploy/deploy.sh`.
8. **Vérification** : ouvrir `https://scrat.<tailnet>.ts.net` depuis Mac + iPhone + appareil compagne ; sur iOS, renseigner « URL du serveur » = ce nom `ts.net` + le token.
9. **Vérifs post-boot** (inconnues de la spec) : `curl -6 https://query1.finance.yahoo.com` depuis la VM (egress IPv6 OK) ; confirmer que le volume 10 Go est bien boot+données (un seul volume facturé).
10. **Bascule** : garder les données Mac intactes quelques jours (rollback) ; installer la **nouvelle app Mac client-pur** (build M5) une fois le backend Scaleway validé, la pointer sur `https://scrat.<tailnet>.ts.net` via le menu « Serveur… » ; ensuite le Mac cesse de faire serveur.
11. **Restauration backup** : `rclone copy scw:scrat-backup/scrat/<date> /var/lib/scrat` puis `docker compose up -d`.

- [ ] **Step 2 : Commit**

```bash
git add README.md
git commit -m "docs(deploy): runbook auto-hébergement Scaleway (README)"
```

---

# Milestone 5 — App macOS = client HTTP pur (plus de serveur embarqué)

> Testable indépendamment de Scaleway : pointer l'app Mac sur n'importe quel backend Scrat qui tourne (ex. le binaire `scrat-server` lancé en local, ou le serveur Mac actuel).

### Task 10: Shell desktop — retirer le serveur embarqué + menu natif « Serveur… »

**Files:**
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes : la feature `tauri-app` (Task 1), l'événement front `open-server-settings` (Task 12).
- Produces : une app desktop qui ne démarre **aucun** serveur et expose un item de menu natif émettant `open-server-settings`.

- [ ] **Step 1 : Retirer le serveur embarqué du desktop**

Dans `run()` : **supprimer** la ligne `#[cfg(desktop)] web_server::start(shared_cache.clone());` (lib.rs:80-81) et **tout le bloc** `#[cfg(desktop)] std::thread::spawn(|| { … refresh_dashboard … });` (lib.rs:29-73). Conserver `let shared_cache = quotes::new_cache();` + `AppState { … quote_cache: shared_cache }` (inoffensif ; le front ne l'utilise plus).

- [ ] **Step 2 : Ajouter le menu natif « Serveur… » (⌘,) qui émet un événement**

Dans le `tauri::Builder` (sous `#[cfg(feature="tauri-app")]`, desktop), ajouter un menu qui **préserve les items macOS standard** (Quitter, menu Édition copier/coller) et ajoute « Serveur… ». Schéma indicatif (adapter à l'API `tauri::menu` v2 exacte + garder les items par défaut) :

```rust
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder, PredefinedMenuItem};
use tauri::Emitter;

// … dans .setup(|app| { … }) :
let server_item = MenuItemBuilder::with_id("server-settings", "Serveur…")
    .accelerator("CmdOrCtrl+,")
    .build(app)?;
let app_menu = SubmenuBuilder::new(app, "Scrat")
    .item(&server_item)
    .separator()
    .item(&PredefinedMenuItem::quit(app, None)?)
    .build()?;
// … construire le reste du menu par défaut (Édition: copier/coller) …
let menu = MenuBuilder::new(app).item(&app_menu)/* + Édition */.build()?;
app.set_menu(menu)?;
```

et brancher l'événement :

```rust
.on_menu_event(|app, event| {
    if event.id() == "server-settings" {
        let _ = app.emit("open-server-settings", ());
    }
})
```

- [ ] **Step 3 : Vérifier le build par défaut**

Run : `cd src-tauri && cargo build`
Expected : compile OK. (Vérif manuelle au run : l'app ne lie plus rien sur `:3001` — `lsof -iTCP:3001 -sTCP:LISTEN` vide quand l'app tourne — et le menu « Serveur… » est présent.)

- [ ] **Step 4 : Commit**

```bash
git add src-tauri/src/lib.rs
git commit -m "feat(desktop): app Mac sans serveur embarqué + menu natif « Serveur… »"
```

---

### Task 11: Front — routage desktop en client HTTP (`chooseDesktopBoot`)

**Files:**
- Create: `src/utils/desktopBoot.ts`, `src/utils/desktopBoot.test.ts`
- Modify: `src/main.tsx`

**Interfaces:**
- Consumes : `getPeer()` (`utils/peer.ts`), `web-api` (`setApiBase`, `setToken`), `createWebApiInvoke` (`web-invoke.ts`).
- Produces : `chooseDesktopBoot(peer: Peer | null): { mode: "client"; url: string; token: string } | { mode: "setup" }`.

- [ ] **Step 1 : Test qui échoue**

```ts
import { describe, it, expect } from "vitest";
import { chooseDesktopBoot } from "./desktopBoot";

describe("chooseDesktopBoot", () => {
  it("sans peer → setup", () => {
    expect(chooseDesktopBoot(null)).toEqual({ mode: "setup" });
  });
  it("avec peer → client", () => {
    expect(chooseDesktopBoot({ url: "https://s.ts.net", token: "t" }))
      .toEqual({ mode: "client", url: "https://s.ts.net", token: "t" });
  });
});
```

- [ ] **Step 2 : Lancer le test → échoue**

Run : `npx vitest run src/utils/desktopBoot.test.ts`
Expected : FAIL (`chooseDesktopBoot` introuvable).

- [ ] **Step 3 : Implémenter le helper**

```ts
import type { Peer } from "./peer";

export type DesktopBoot =
  | { mode: "client"; url: string; token: string }
  | { mode: "setup" };

/** Décide comment booter l'app desktop : client HTTP si un backend est
 *  configuré, sinon écran de configuration (plus de mode local autonome). */
export function chooseDesktopBoot(peer: Peer | null): DesktopBoot {
  if (peer && peer.url && peer.token) {
    return { mode: "client", url: peer.url, token: peer.token };
  }
  return { mode: "setup" };
}
```

- [ ] **Step 4 : Câbler `main.tsx` (branche desktop)**

Remplacer la branche desktop actuelle (`import("@tauri-apps/api/core").then(({ invoke }) => { setInvokeImpl(invoke); mount(); })`) par un boot client HTTP basé sur `chooseDesktopBoot(getPeer())` :
- `mode: "setup"` → `mountServerSetup()` (comme iOS).
- `mode: "client"` → `const api = await import("./web-api"); api.setApiBase(url); api.setToken(token); window.addEventListener("scrat-unauthorized", () => { clearPeer(); location.reload(); }); setInvokeImpl(createWebApiInvoke(api).invoke); mount();`

(On réutilise le chemin **web** `createWebApiInvoke`, pas `createIosInvoke` — pas de couche offline sur Mac.)

- [ ] **Step 5 : Vérifier**

Run : `npx vitest run src/utils/desktopBoot.test.ts && npm run build`
Expected : test PASS + build PASS.

- [ ] **Step 6 : Commit**

```bash
git add src/utils/desktopBoot.ts src/utils/desktopBoot.test.ts src/main.tsx
git commit -m "feat(desktop): boot en client HTTP (chooseDesktopBoot), plus d'invoke embarqué"
```

---

### Task 12: Front — modal « Connexion au serveur » + écoute de l'événement menu + copie UI

**Files:**
- Modify: `src/components/ServerSetup.tsx`, `src/App.tsx`

**Interfaces:**
- Consumes : `getPeer`/`setPeer`/`clearPeer` (`utils/peer.ts`), l'événement Tauri `open-server-settings` (Task 10), `@tauri-apps/api/event` `listen`.
- Produces : un modal réutilisant `ServerSetup`, ouvrable depuis le menu natif.

- [ ] **Step 1 : Adapter `ServerSetup` (double usage boot-gate + modal) + copie**

Lire `src/components/ServerSetup.tsx`. Ajouter des props optionnelles `{ asModal?: boolean; onClose?: () => void }` : en mode modal, afficher le **backend courant** (`getPeer()?.url ?? "local / non configuré"`), un bouton « Utiliser ce serveur » (→ `setPeer({url, token})` + `location.reload()`), un bouton « Réinitialiser » (→ `clearPeer()` + `location.reload()`) et « Annuler » (`onClose`). Remplacer la copie « URL du Mac » → « URL du serveur ». Le mode boot-gate (sans props) reste inchangé.

- [ ] **Step 2 : Écouter l'événement menu dans `App.tsx` (desktop)**

Lire `src/App.tsx`. Ajouter un state `serverModalOpen` et, sous `isTauri && !isIOS`, un effet :

```tsx
useEffect(() => {
  if (!(isTauri && !isIOS)) return;
  let un: (() => void) | undefined;
  import("@tauri-apps/api/event").then(({ listen }) =>
    listen("open-server-settings", () => setServerModalOpen(true)).then((u) => { un = u; })
  );
  return () => un?.();
}, []);
```

Rendre `{serverModalOpen && <ServerSetup asModal onClose={() => setServerModalOpen(false)} />}`.

- [ ] **Step 3 : Test composant du modal**

Écrire un test (vitest + testing-library) : monté en `asModal`, il affiche le backend courant depuis `getPeer()`, « Utiliser ce serveur » appelle `setPeer`, « Réinitialiser » appelle `clearPeer`. Mocker `utils/peer` et `location.reload`.

- [ ] **Step 4 : Vérifier**

Run : `npx vitest run` (au moins le nouveau test) `&& npm run build`
Expected : PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/components/ServerSetup.tsx src/App.tsx src/components/*.test.tsx
git commit -m "feat(desktop): modal « Connexion au serveur » (menu natif) + copie « URL du serveur »"
```

---

## Self-Review (rempli à l'écriture du plan)

- **Couverture spec :** décision VM/IPv6/Tailscale/Docker/volume/backup → M1-M4 ✓ ; découplage serveur/Tauri (§9 spec) → M1 ✓ ; app macOS = client pur sans serveur embarqué (§10 spec) → M5 ✓ (Task 10 retire `web_server::start` + menu natif ; Task 11 routage client ; Task 12 modal) ; cross-compile → Task 4 ✓ ; migration + ship app client-pur après bascule → runbook Task 9 ✓ ; risques spec (egress IPv6, volume) → vérifs post-boot Task 9 ✓.
- **Placeholders :** `__TAILSCALE_AUTHKEY__`/`__BLOCK_DEVICE__`/`<tailnet>` sont des valeurs de déploiement substituées par Régis (documentées), pas des trous de plan.
- **Cohérence types :** feature `tauri-app` (pas `desktop-app`) partout ; port 3001, bind 127.0.0.1, `SCRAT_DATA_DIR=/data`, `dist` à côté du binaire — cohérents entre Dockerfile/compose/cloud-init/bin. Événement menu `open-server-settings` cohérent Task 10 (émission Rust) ↔ Task 12 (écoute front). `chooseDesktopBoot` défini Task 11, consommé par `main.tsx`.
- **Limites honnêtes :** cloud-init, deploy.sh, backup.sh ne sont vérifiés que statiquement ici (lint/schema) ; leur exécution réelle est à la charge de Régis à la bascule (Task 9). Le test de fumée (Task 6) exige l'émulation amd64 ; repli documenté sinon. Le menu natif (Task 10) et « pas de serveur sur :3001 » se vérifient au lancement de l'app (pas de test automatisé GUI) — gate = compilation + revue de code. L'API exacte `tauri::menu` v2 est à confirmer par l'implémenteur (schéma indicatif fourni).
