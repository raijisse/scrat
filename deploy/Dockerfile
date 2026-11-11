# syntax=docker/dockerfile:1
# Image runtime uniquement : le binaire est cross-compilé sur le Mac (cargo zigbuild)
# et le front buildé (npm run build) — voir deploy/deploy.sh. On ne compile rien ici.
FROM debian:bookworm-slim

# tzdata : chrono lit /usr/share/zoneinfo/$TZ pour « aujourd'hui » (cf. TZ plus bas).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# find_dist() cherche `dist` à côté de l'exécutable → /app/dist
COPY src-tauri/target/x86_64-unknown-linux-gnu/release/scrat-server /app/scrat-server
COPY dist /app/dist

# Le serveur date « aujourd'hui » avec chrono::Local (date par défaut d'une
# position, mois clos des snapshots, année fiscale). Sans TZ le conteneur est en
# UTC : une saisie à 0 h 30 heure de Paris tombait la veille (voire l'an passé).
ENV SCRAT_DATA_DIR=/data \
    SCRAT_CACHE_DIR=/data/cache \
    TZ=Europe/Paris
EXPOSE 3001
ENTRYPOINT ["/app/scrat-server"]
