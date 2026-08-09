# Scrat — Auto-hébergement sur Scaleway (VM privée Tailscale)

**Date :** 2026-08-09
**Statut :** design validé — prêt pour le plan d'implémentation
**Auteur :** Régis + Claude (équipe de 3 architectes : coûts / réseau-sécurité / impact-code)

## Objectif

Rendre Scrat disponible pour **deux personnes** (le propriétaire et sa compagne), de façon **privée** (non joignable ni scannable depuis l'internet public), **peu coûteuse** (< 2 €/mois), hébergée chez **Scaleway** (fr-par, européen).

Effet de bord recherché : **découpler Scrat du Mac du propriétaire**. Aujourd'hui le Mac fait tourner le serveur Axum comme source de vérité, exposé via Tailscale. Après migration, **la VM Scaleway devient la source de vérité unique** et le Mac redevient un simple client parmi d'autres — plus de dépendance « mon Mac doit rester allumé ».

## Contraintes (verbatim)

- Hébergeur = **Scaleway**, région **fr-par** (européen, raisons juridiques ; GCP écarté = US-only + CLOUD Act).
- Coût **< 2 €/mois**, le moins possible.
- **Privé : ligne dure** — rien ne doit être joignable/scannable depuis l'internet public.
- Compte Scaleway **personnel**, **jamais** celui de Pictarine.
- Rester **open-source / self-hosted** (pas de SaaS multi-tenant).
- Travailler sur `main`, **commit souvent** ; **pousser sur git uniquement sur demande explicite**.

## Décisions d'architecture (et pourquoi)

| Décision | Choix | Pourquoi |
|---|---|---|
| Modèle d'hébergement | **VM (Instance)**, pas serverless | Sur Scaleway, un Serverless Container a **toujours** un endpoint HTTPS public (l'ingress privé n'est « pas encore supporté »). « Non accessible via internet » est incompatible avec le serverless, quel que soit le refactor. Un tunnel privé (Tailscale) exige un process persistant, que le scale-to-zero n'a pas par nature. |
| Réseau public | **IPv6 seul** (pas d'IPv4 publique) | L'IPv4 flexible coûte ~2,92 €/mois → crève le budget à elle seule. L'IPv6 est gratuit. Test DNS `AAAA` (2026-08-09) confirmé : Yahoo Finance (`query1/2.finance.yahoo.com → 2a00:1288:88:800::4000/4001`) **et** Tailscale (control-plane + DERP) sont joignables en IPv6. La VM n'a donc besoin d'aucune IPv4 pour ses sorties. |
| Accès privé | **Tailscale sur l'hôte** | Reproduit exactement la posture Mac+Tailscale actuelle. Tailscale ne réclame **aucun port entrant** (traversée NAT sortante + relais DERP). Accès réservé aux appareils du tailnet via ACLs. |
| Compute | **Stardust1-S** (1 vCPU / 1 Gio / zone **fr-par-1**) | Seul always-on sous 2 €. Largement suffisant pour un binaire Rust + 2 users + dataset de quelques Mo (charge bursty minuscule). ⚠️ Non dispo en fr-par-2/3 → épingler la zone. |
| Empaquetage app | **Image Docker + `docker compose`** | Format standard self-hosted (aligné « open-source self-hostable »), rollback trivial (tag précédent), runtime reproductible. Overhead ~150 Mo de daemon acceptable sur 1 Gio. |
| Distribution de l'image | **`docker save \| ssh 'docker load'`** sur Tailscale SSH | Zéro registry à gérer, **0 €**. Déploiement direct Mac → VM sur le tailnet. |
| Stockage données | **Volume Block Storage dédié** aux données, monté sur `/var/lib/scrat` (formaté+monté en étape guidée post-boot, `lsblk`→`mkfs`) | Survit à la recréation de l'instance + snapshotable. Petit volume suffit (données = quelques Mo). *Révision 2026-08-09 : choix utilisateur du volume dédié plutôt qu'un dossier sur le disque de boot.* |
| Sauvegarde | **Snapshots Scaleway** du volume de données (planifiés) | *Révision 2026-08-09 :* backup nocturne rclone→Object Storage **retiré** (choix utilisateur) ; `deploy/backup.sh` reste dans le repo comme option offsite. |
| Build | **Cross-compile `x86_64` sur le Mac** (`cargo zigbuild`) | Le Mac est ARM, la Stardust x86 ; compiler Rust sur 1 Gio de RAM = OOM. On cross-compile puis on copie le binaire dans une image slim. La VM ne compile jamais rien. |
| TLS | **`tailscale serve`** (certificat `*.ts.net`) | HTTPS valide sans exposer quoi que ce soit publiquement. Pas de Let's Encrypt (qui exigerait un port 80/443 public). |
| Provisioning hôte | **cloud-init** | Installe Docker + Tailscale + ufw + unattended-upgrades + monte le volume + démarre la stack au 1er boot. Reproductible : VM reconstruite en minutes. |

## Topologie cible

```
   [ Mac ]      [ iPhone Régis ]   [ Appareils compagne ]
      \               |                    /
       \______________|___________________/
                      │  (tailnet — chiffré, ACL 2 users)
                      ▼
        scrat.<tailnet>.ts.net   (HTTPS via `tailscale serve`)
                      │
        ┌─────────────┴──────────────────────────────┐
        │  VM Scaleway Stardust1-S (fr-par-1)          │
        │  IPv6 seul · Security Group INBOUND=DROP     │
        │                                              │
        │   tailscaled (hôte)  ──serve──►  :PORT       │
        │                                   ▲          │
        │   docker compose ── scrat (Axum + dist) ─────┤
        │        └── bind localhost:PORT               │
        │        └── volume ►  /var/lib/scrat  ────────┼──► Block Storage 10 Go
        │                                              │        (boot + données)
        │   cron nocturne ── rclone ───────────────────┼──► Object Storage (backup 30j)
        └──────────────────────────────────────────────┘
                      │ (sortie IPv6 uniquement)
                      ▼
             Yahoo Finance (cours)  ·  Tailscale control/DERP  ·  apt
```

- La VM est **la source de vérité unique**. Le multi-profil existant gère « chacun ses comptes » (toi, ta compagne, éventuellement d'autres profils).
- Les appareils de ta compagne rejoignent le tailnet (invitation utilisateur Tailscale ou partage de nœud). Un client IPv4-only ↔ VM IPv6-only se connecte via **relais DERP** de Tailscale (fonctionne, légère latence — non-enjeu pour cet usage).

## Coût détaillé (~1,39 €/mois)

| Poste | Modèle | €/mois |
|---|---|---|
| Stardust1-S | €0.0006/h × 730 | 0,44 |
| Block Storage 10 Go | €0.000130/GB/h × 10 × 730 | 0,95 |
| Object Storage (backup) | quelques Mo @ €0.00803/GB/mo | ~0,00 |
| Container Registry | `docker save\|load`, non utilisé | 0,00 |
| IPv4 publique | IPv6 seul | 0,00 |
| **Total** | | **≈ 1,39 €** |

*(HT ; TVA FR éventuelle selon le compte. Si le plancher de taille du volume Block Storage autorise < 10 Go, le coût baisse proportionnellement — à vérifier au provisioning.)*

## Composants & responsabilités

### 1. Provisioning de l'hôte — `cloud-init` (user-data)
Exécuté au 1er boot de l'instance :
- **Root-only, assumé** : `cloud-init` ne provisionne **aucun** utilisateur non-root. L'admin se fait exclusivement via Tailscale SSH en `root` (pas de login par mot de passe, pas de port SSH public). Choix délibéré pour une box privée à 2 utilisateurs : `deploy.sh` a besoin de `root` pour `docker load`/`docker compose`, l'écriture dans `/opt/scrat` et le `sudo tailscale serve` non interactif — voir « Modèle de menace » ci-dessous pour la justification.
- Installe **Docker** + **docker compose plugin**, **Tailscale**, **ufw**, **unattended-upgrades**, **rclone**.
- Crée le **point de montage** `/var/lib/scrat` ; le **volume Block Storage dédié** aux données est formaté + monté en **étape guidée post-boot** (`lsblk` → `mkfs` → `mount` → `fstab`), jamais de `mkfs` aveugle (pour ne pas risquer le disque de boot). Durabilité = volume dédié + snapshots Scaleway (backup nocturne rclone retiré ; `deploy/backup.sh` reste optionnel).
- `ufw default deny incoming` / `allow outgoing`.
- Lance `tailscale up` avec une **auth key** (fournie via user-data, éphémère/pré-autorisée) + `--ssh`.
- Ne démarre PAS encore l'app (l'image n'est pas là au 1er boot) — la stack compose est déployée par `deploy.sh`.

### 2. App — image Docker + `docker-compose.yml`
- **`Dockerfile`** : image runtime slim (`debian:bookworm-slim` ou `gcr.io/distroless/cc`) qui **copie** le binaire `scrat` cross-compilé + le dossier `dist/`. Pas de compilation dans l'image (le binaire arrive déjà buildé).
- **`docker-compose.yml`** : service `scrat`, `restart: unless-stopped`, bind `127.0.0.1:PORT` (PORT = 3001 par défaut), env `SCRAT_DATA_DIR=/data` (le fait de fixer cette variable désactive le garde-fou `base_dir` — pas besoin de `SCRAT_ALLOW_DEFAULT_DIR`, qui n'est requis que pour le répertoire par défaut), volume `/var/lib/scrat:/data`, `SCRAT_CACHE_DIR=/data/cache` sur le même volume.

### 3. Tailscale — sur l'hôte (pas dans le conteneur)
- `tailscale serve` proxifie `https://scrat.<tailnet>.ts.net` → `127.0.0.1:PORT`.
- **ACL** limitant l'accès au service aux appareils des 2 users (fichier d'exemple versionné).
- Admin exclusivement par **Tailscale SSH** (aucun port SSH public).

### 4. Sécurité réseau
- **Security Group Scaleway** : politique entrante = **DROP**, zéro règle d'autorisation.
- **ufw** en défense en profondeur.
- App liée à `localhost` uniquement, jamais `0.0.0.0` public.
- **Rotation du token applicatif** Scrat à la bascule (il n'est plus « tailnet-only » au sens Mac, mais reste derrière le tailnet).

### 5. Stockage & volume
- Volume Block Storage 10 Go unique, monté `/var/lib/scrat`, contenant les 5 blobs JSON (par profil + `config.json` + `households.json` + `profiles.json` + `shares.json`) + le cache `price_history`.
- Le code respecte déjà `SCRAT_DATA_DIR` (fallback Linux générique présent) → **zéro changement Rust** pour le chemin de données.

### 6. Sauvegardes offsite — `backup.sh` (cron nocturne)
- `rclone sync /var/lib/scrat → s3://<bucket>/scrat/$(date)` (Object Storage One Zone), rétention glissante 30 jours.
- Conserve aussi le `.bak` quotidien local existant.
- Documenter la **procédure de restauration** (rclone copy retour + restart compose).

### 7. Build & déploiement — `deploy.sh` (depuis le Mac)
1. `cargo zigbuild --release --target x86_64-unknown-linux-gnu` (glibc, cohérent avec l'image runtime `debian:bookworm-slim` / `distroless/cc`).
2. `npm run build` (front → `dist/`).
3. `docker build --platform linux/amd64 -t scrat:<tag>` (copie binaire + dist).
4. `docker save scrat:<tag> | gzip | ssh <vm-tailnet> 'gunzip | docker load'`.
5. `ssh <vm-tailnet> 'cd /opt/scrat && SCRAT_TAG=<tag> docker compose up -d'`.
6. Rollback = re-`up` avec le tag précédent (images conservées sur la VM).

### 8. Migration / bascule
1. Provisionner l'instance + volume + cloud-init.
2. Copier une fois le dataset JSON actuel (Mac/iCloud) → `/var/lib/scrat` sur la VM.
3. `deploy.sh` → l'app tourne.
4. `tailscale serve` up → vérifier `https://scrat.<tailnet>.ts.net` depuis Mac + iPhone + appareil compagne.
5. Repointer l'app iOS (champ « URL du serveur ») sur le nom `ts.net`.
6. **Fenêtre de rollback** : garder les données Mac intactes quelques jours ; ensuite le Mac cesse de faire serveur et devient pur client.

### 9. Changements applicatifs — un découplage serveur/Tauri (prérequis, effort moyen)

**Découverte à l'investigation (2026-08-09) :** Scrat est une app Tauri et le serveur Axum démarre *depuis* le setup Tauri (`lib.rs:81` `web_server::start(...)`) — il n'existe **pas** de mode headless. Sur Linux, lancer Tauri exigerait webkit2gtk : inacceptable pour un serveur. **La logique métier est déjà tauri-free** (storage, history, aggregation, quotes, net_worth, projection, allocation…) ; Tauri n'est présent que dans `commands/*` (52 `#[tauri::command]`) + `lib.rs::run()`. `web_server` n'appelle que **4 helpers tauri-free** de `commands/*` : `build_dashboard_data` (mod.rs), `portfolio::build_portfolio_from_cache`, `tax::simulate_per`, `tax::validate_household` (+ `tax::dashboard_savings/ceilings`, `portfolio::needed_fx_tickers` en interne). `AppState`, `DashboardData` et `web_server::Scope` sont eux aussi tauri-free.

Il faut donc :
1. **Binaire headless `scrat-server`** (~15 lignes) : exige `SCRAT_DATA_DIR`, crée `quotes::new_cache()`, appelle `web_server::start(cache)` (qui *spawn* le serveur + la boucle de rafraîchissement 60 s — ne bloque pas), puis `std::thread::park()` pour garder le process vivant. `find_dist()` cherche déjà `dist` à côté du binaire → on place `dist/` à côté dans l'image.
2. **Feature Cargo `desktop-app` (activée par défaut)** rendant Tauri optionnel :
   - `tauri` + `tauri-plugin-*` en dépendances **optionnelles** ; `[features] default=["desktop-app"]`, `desktop-app=["dep:tauri", …]`.
   - `build.rs` n'appelle `tauri_build::build()` que si `CARGO_FEATURE_DESKTOP_APP` est présent.
   - `#[cfg(feature="desktop-app")]` sur : `lib.rs::run()` + le thread dashboard + `AppState` + `get_all_data` + `use tauri::State` + les **7** modules `commands/*` non utilisés par le serveur (accounts, badges, profiles, projection, properties, shares, offline_cache).
   - `mod.rs`, `portfolio.rs`, `tax.rs` : gardent leurs **helpers ungated**, ne gatent que leurs wrappers `#[tauri::command]`.
   - `[[bin]] name="scrat"` (main.rs) avec `required-features=["desktop-app"]` → ignoré en `--no-default-features`.

**Résultat :** `cargo zigbuild --no-default-features --bin scrat-server --target x86_64-unknown-linux-gnu --release` produit un binaire **sans Tauri ni webkit** (cross-compile propre grâce à rustls) → image Docker slim. **Le build desktop/iOS reste identique** (feature par défaut).

**Effort : moyen** — cfg-gating mécanique sur ~5 fichiers + config Cargo/build + 1 petit bin. **Vérif :** les deux configs compilent (`cargo build` défaut **et** `cargo build --no-default-features --bin scrat-server`), la suite de tests passe sous la config par défaut, et le binaire serveur ne lie ni webkit ni gtk.

**Cosmétique :** copie UI « URL du Mac » → « URL du serveur » (`ServerSetup.tsx`).

### 10. Apps Tauri (macOS + iOS) = clients HTTP purs — plus de serveur embarqué (demandé le 2026-08-09)

**Décision (renforcée par l'utilisateur) : l'app macOS ne doit plus embarquer son propre serveur.** Aujourd'hui le desktop Tauri (a) démarre un Axum embarqué (`web_server::start`, `#[cfg(desktop)]`, `lib.rs:80-81`) et (b) route le front via l'`invoke` Tauri (IPC) vers le Rust local → données locales. Garder l'app Mac telle quelle créerait une **2ᵉ source de vérité**.

**Cible : modèle uniforme « un serveur (backend Scaleway) + des clients fins partout ».** Le serveur (Axum + storage + logique) tourne UNIQUEMENT en headless (`scrat-server`) sur Scaleway. Les apps Tauri (macOS, iOS) et le navigateur sont tous des **clients HTTP** ; ils n'hébergent aucun serveur et ne détiennent aucune donnée canonique.

**Changements :**
- **Rust (shell desktop)** — `lib.rs::run()` : **supprimer** l'appel `#[cfg(desktop)] web_server::start(...)` **et** le thread `#[cfg(desktop)]` de rafraîchissement dashboard. L'app Mac ne sert plus rien sur `localhost:3001`. (N'affecte ni iOS — déjà `#[cfg(desktop)]` — ni le binaire `scrat-server`, qui appelle `web_server::start` directement.)
- **Front (routage)** — `main.tsx`, branche desktop (`isTauri && !isIOS`) : se comporter **comme iOS** → si `getPeer()` est configuré, booter en client HTTP (`setApiBase`+`setToken`+`createWebApiInvoke`) ; sinon afficher `ServerSetup`. Extraire un helper pur `chooseDesktopBoot(peer)` testable. On réutilise le chemin **web** (pas la couche offline iOS, inutile sur Mac au tailnet).
- **Front (réglage discret)** — un contrôle **discret** dans l'`AppShell` desktop ouvre un modal « Connexion au serveur » (réutilise `ServerSetup`) : affiche le backend courant, permet de le changer (`setPeer` + reload) ou de le réinitialiser (`clearPeer` + reload). Setup rare (~1×/mois). **Emplacement à décider avec l'utilisateur.**
- **Conséquence** : plus de **mode autonome** sur Mac. Premier lancement sans backend → écran `ServerSetup` (comme iOS). Plus aucune donnée locale sur le Mac.
- **Les 52 wrappers `#[tauri::command]` deviennent inutilisés côté desktop** (front en HTTP) ; on les **laisse compilés** (déjà gatés `tauri-app` pour le build serveur) — leur suppression est un nettoyage *optionnel, hors périmètre*. iOS garde `offline_cache` via IPC.
- **Ordre de migration** : l'app Mac « client pur » n'est shippée qu'**APRÈS** validation du backend Scaleway (pendant la fenêtre de rollback, l'app Mac actuelle continue de servir). Cf. runbook (Task 9).

## Répartition du travail

| J'écris (artefacts versionnés) | Toi (interactif, compte perso Scaleway) |
|---|---|
| `Dockerfile`, `docker-compose.yml` | Créer le projet Scaleway **perso** |
| `cloud-init` user-data | Provisionner l'instance + volume (console ou `scw`) avec le cloud-init |
| `deploy.sh`, `backup.sh` | Générer une **auth key** Tailscale + valider les ACL |
| Exemple d'ACL Tailscale | Lancer `deploy.sh` avec tes credentials |
| Runbook = section **« Auto-hébergement (Scaleway) »** dans le `README.md` | Copier le dataset + valider la bascule |
| Éventuel tweak UI (« URL du serveur ») | Créer le bucket Object Storage + clé rclone |

**Je ne touche jamais à ton compte cloud.** Les commandes qui utilisent tes credentials, c'est toi qui les lances (je peux te les fournir prêtes à coller).

## Modèle de menace (ce que ça protège)

- **Scan/attaque internet** : la VM ne répond à **aucun** paquet entrant depuis l'internet public (SG DROP + ufw + pas de port ouvert + Tailscale sortant). Un scan de ports ne voit rien. Posture identique au Mac+Tailscale actuel.
- **Accès aux données** : réservé aux appareils authentifiés du tailnet (ACL 2 users) + token applicatif Scrat par-dessus.
- **Perte de données** : snapshot volume + backup offsite Object Storage 30j (remplace iCloud).
- **Compromission de la VM** : la box est **délibérément root-operated** (pas d'utilisateur non-root — voir §1), un choix défendable pour une box privée à 2 utilisateurs derrière Tailscale, pas une omission. La défense en profondeur vient d'ailleurs : `unattended-upgrades`, aucun port SSH public (admin exclusivement via Tailscale SSH), et une surface minimale (un binaire, un daemon Docker, tailscaled). Le conteneur tourne lui aussi en root (pas de `USER` dans `deploy/Dockerfile`) et l'ACL Tailscale autorise le SSH root — cohérent avec le choix ci-dessus. **Durcissement optionnel, hors périmètre** : ajouter un `USER` non-root au conteneur limiterait le blast radius d'une compromission applicative (le process Axum n'aurait alors plus besoin d'être root, contrairement à `deploy.sh`/cloud-init sur l'hôte) ; non fait ici faute de bénéfice net sur une box mono-tenant 2 users.

## Risques & inconnues (à vérifier au provisioning)

1. **Egress IPv6 au runtime** : DNS confirme les `AAAA` de Yahoo/Tailscale ; confirmer par un `curl -6` réel au 1er boot. *Repli si cassé* : attacher une IPv4 (~+2,9 €/mois, on sortirait du budget) ou router la sortie via un exit-node Tailscale (réintroduit une dépendance). Confiance élevée que ce ne sera pas nécessaire.
2. **Stardust1-S : disque local vs volume boot obligatoire** — le design suppose **un** volume Block Storage 10 Go (boot+données). À confirmer ; ajuster si un disque root gratuit existe (on pourrait alors réduire le volume de données).
3. **Plancher de taille Block Storage** — si < 10 Go possible, le coût baisse ; sinon 0,95 €/mo est le plancher.
4. **Client IPv4-only ↔ VM IPv6-only** : connexion via relais DERP (OK, légère latence). Non bloquant.

## Hors périmètre (YAGNI)

- **Refactor serverless / trait `Storage` / backend S3** : abandonné (incompatible avec « privé »). Reste un projet potentiel *séparé* si un jour la contrainte de privauté change.
- Multi-région / haute dispo : inutile pour 2 users.
- Génération `dashboard.html` (usage Mac/Siri Shortcut) : laissée en l'état, inoffensive.
- Terraform / IaC complet : le cloud-init + `scw` CLI suffisent pour une box unique.
