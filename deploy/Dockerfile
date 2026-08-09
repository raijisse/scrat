# syntax=docker/dockerfile:1
# Image runtime uniquement : le binaire est cross-compilé sur le Mac (cargo zigbuild)
# et le front buildé (npm run build) — voir deploy/deploy.sh. On ne compile rien ici.
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# find_dist() cherche `dist` à côté de l'exécutable → /app/dist
COPY src-tauri/target/x86_64-unknown-linux-gnu/release/scrat-server /app/scrat-server
COPY dist /app/dist

ENV SCRAT_DATA_DIR=/data \
    SCRAT_CACHE_DIR=/data/cache
EXPOSE 3001
ENTRYPOINT ["/app/scrat-server"]
