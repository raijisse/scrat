# syntax=docker/dockerfile:1
# Image autonome de Scrat : compile le front et le serveur depuis les sources,
# sur l'architecture de la machine qui construit (amd64 ou arm64).
#
#   docker compose up -d --build        (voir compose.yaml et README)
#
# La CI publie la même image en amd64 + arm64 sur GHCR à chaque tag v*
# (.github/workflows/docker.yml). Le chemin de déploiement historique
# (deploy/deploy.sh + deploy/Dockerfile, binaire cross-compilé hors de Docker)
# est indépendant de ce fichier.

# --- 1. Front (React + Vite) ---------------------------------------------------
# Construit sur l'architecture de la machine de build : le résultat (HTML, JS,
# CSS) est le même pour toutes les cibles, inutile de l'émuler en arm64.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS front
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json tsconfig.node.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build

# --- 2. Serveur (Rust, sans l'app Tauri, SQLite embarqué) ----------------------------
# --features sqlite : SQLite compilé depuis ses sources (rusqlite bundled), sans
# bibliothèque système ; le stockage reste en JSON par défaut. L'auto-test
# vérifie la base WAL sur l'architecture construite.
FROM rust:1-bookworm AS server
WORKDIR /src/src-tauri
COPY src-tauri/ ./
# Préréglages de frais des versements programmés, lus aussi par le front.
COPY src/rules/broker_fees.json /src/src/rules/broker_fees.json
RUN cargo build --release --locked --no-default-features --features sqlite --bin scrat-server \
 && ./target/release/scrat-server --sqlite-selftest

# --- 3. Image finale ---------------------------------------------------------------
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=server /src/src-tauri/target/release/scrat-server /app/scrat-server
# find_dist() cherche `dist` à côté de l'exécutable → /app/dist
COPY --from=front /src/dist /app/dist

# Toutes les données (profils, comptes, code d'accès) vivent dans /data :
# sauvegarder Scrat = copier ce dossier (en SCRAT_STORAGE=sqlite, la base se
# copie avec --backup-db : README). Le cache des cours y est aussi.
ENV SCRAT_DATA_DIR=/data \
    SCRAT_CACHE_DIR=/data/cache \
    SCRAT_BIND=0.0.0.0 \
    SCRAT_PORT=3001
VOLUME /data
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/app/scrat-server", "--healthcheck"]
ENTRYPOINT ["/app/scrat-server"]
