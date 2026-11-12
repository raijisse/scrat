# Déploiement sur une VM joignable uniquement via Tailscale

Variante avancée de l'installation : une petite VM (ici Scaleway, ~1,4 €/mois) en **IPv6 seul**,
joignable **uniquement via Tailscale** (rien d'exposé sur internet). Le binaire est cross-compilé sur un
Mac puis expédié sans registry. Pour une installation simple, préférer `compose.yaml` (voir README).

Ce chemin utilise `deploy/Dockerfile` (image runtime seule, binaire pré-compilé), `deploy/deploy.sh` et
`deploy/docker-compose.yml` (réseau `host`, serveur en écoute sur le loopback, `tailscale serve` devant).

> **Pièges connus**
> - **cloud-init ne fait pas l'installation réseau en IPv6 seul** : au premier démarrage, pas d'IPv4 ni
>   de DHCP → métadonnées injoignables (`DataSourceNone`) → les `runcmd` réseau échouent. L'IPv6 arrive
>   ensuite via SLAAC/RA, trop tard pour cloud-init. → amorçage manuel (§5).
> - **L'URL du serveur doit inclure `https://`** côté client.
> - **`tauri ios build` doit tourner hors d'un shell sandboxé** (socket localhost interne).
> - **Le DMG pollue Spotlight** : chaque build DMG monte un `/Volumes/dmg.*` → enregistrement fantôme
>   dans LaunchServices. Purge : `lsregister -u <chemin>` puis `sudo mdutil -E /`.

## 1. Prérequis (Mac)

```bash
rustup target add x86_64-unknown-linux-gnu
cargo install cargo-zigbuild
brew install zig
```

Docker Desktop lancé (BuildKit obligatoire, cf. §7).

## 2. Provisioning

- Instance **Stardust1-S**, zone **fr-par-1**, image **Ubuntu 24.04**.
- Réseau : **décocher l'IPv4 publique** (IPv6 seul ; l'egress IPv6 joint Yahoo Finance et Tailscale).
- Stockage : le volume de démarrage (persistant, snapshotable) ; `/var/lib/scrat` est un simple dossier.
- User-data : `deploy/cloud-init.yaml` après avoir remplacé `CHANGE_ME_console_password` (sert
  uniquement à la console série). Ce cloud-init ne fait que le non-réseau.

## 3. Groupe de sécurité

Entrant : **tout refuser**. Tailscale n'a besoin d'aucun port entrant public.

## 4. Tailscale

- Politique ACL (cf. `deploy/tailscale-acl.example.json`) définissant `tag:scrat`, avec un bloc `ssh`
  autorisant `autogroup:member → tag:scrat` en `root`.
- Clé d'authentification **taguée `tag:scrat`** (console → Settings → Keys).

## 5. Amorçage

**a. Console série** (login `root` + mot de passe du cloud-init) :

```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up --ssh --hostname=scrat --authkey=<clé-taguée>
```

**b. Depuis le Mac**, une fois `ssh root@scrat` possible (Docker + `ufw` + dossier de données) :

```bash
SCRAT_VM=root@scrat ./deploy/bootstrap.sh
```

## 6. Migration des données

Copier `config.json`, `profiles.json`, `households.json` et `*/data.json` vers `/var/lib/scrat`, ou
plus simplement : exporter depuis l'ancienne instance (Réglages › Données) et restaurer sur la nouvelle.
Le code d'accès est dans `/var/lib/scrat/config.json` (`web_token`).

## 7. Déploiement (depuis le Mac)

```bash
SCRAT_VM=root@scrat ./deploy/deploy.sh
```

`deploy.sh` : build du front, cross-compilation de `scrat-server` (zigbuild, `--features sqlite` :
SQLite embarqué, stockage toujours en JSON), image (`DOCKER_BUILDKIT=1` obligatoire pour honorer
`deploy/Dockerfile.dockerignore`, sinon plusieurs Go de contexte), auto-test SQLite de l'image en local
(`--sqlite-selftest`, linux/amd64), expédition sans registry (`docker save | ssh 'docker load'`), `docker compose up -d`, puis
`tailscale serve --https=443 → 127.0.0.1:3001`. Le conteneur tourne en `network_mode: host` sans port
publié : `SCRAT_BIND` n'y est pas défini, le serveur écoute donc sur `127.0.0.1`.

## 8. Clients

- **Navigateur** : `https://scrat.<tailnet>.ts.net` + code d'accès.
- **App macOS** : `npm run tauri build`, puis menu **Scrat → Serveur… (⌘,)** → URL `https://…` + code.
- **App iPhone** (inactive : l'iPhone utilise la page web) — build hors sandbox :

  ```bash
  APPLE_DEVELOPMENT_TEAM=<TEAM_ID> npm run tauri ios build -- --debug --export-method debugging
  xcrun devicectl device install app --device <device-id> src-tauri/gen/apple/build/arm64/Scrat.ipa
  ```

## 9. Durabilité

Snapshot planifié du volume dans la console de l'hébergeur, et/ou export régulier depuis Réglages ›
Données. `deploy/backup.sh` (rclone vers un stockage objet) reste disponible pour une copie hors site.
