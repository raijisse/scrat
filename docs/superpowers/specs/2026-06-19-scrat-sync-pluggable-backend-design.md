# Scrat — Sync local-first à backend pluggable — Design

**Date** : 2026-06-19 · **Statut** : validé (brainstorm) · **Type** : feature (mode `Peer`) + cadre d'archi (`Local`/`Peer`/`Remote`)

## Contexte & motivation

Le spike Tauri-iOS (Phase 1, voir `2026-06-15-tauri-ios-spike-design.md`) a prouvé que Scrat **tourne en natif sur iPhone** : l'app boote, le WKWebView rend tout le dashboard avec les vraies données, le **fetch Yahoo marche on-device**, et le stockage écrit dans le sandbox de l'app. L'app native est donc déjà un **mode `Local` autonome** (mono-device, hors-ligne).

Le **dernier frein** de Régis reste : avoir ses comptes **sur le Mac ET l'iPhone**, sans devoir laisser le Mac allumé en permanence. Ce doc cadre la **synchronisation des données** entre appareils, et pose l'architecture qui rend l'outil **réplicable pour la communauté** sous trois formes.

### Décisions de cadrage (validées en brainstorm)

1. **Backend de sync pluggable**, pas trois apps ni deux forks. L'app native est **toujours local-first** ; le « mode » = *un pair de sync configuré ou pas* :
   - **`Local`** — aucun pair → standalone mono-device (= le spike actuel).
   - **`Peer`** — un pair = l'URL Scrat d'un autre appareil (le **Mac**). ← objet principal de ce spec, court terme.
   - **`Remote`** — même mécanique, le pair = un **Raspberry Pi** always-on. ← plus tard, *changement d'URL, pas de branche*.
   La **web app (Safari over Tailscale)** reste un client *thin séparé* qui réutilise le même serveur — l'option « full features » pour qui n'a pas l'app native.
2. **Écriture hors-ligne autorisée des deux côtés** → le Mac et le tel sont des **pairs symétriques** qui se réconcilient (plus de source de vérité unique).
3. **Fusion = union par UUID + LWW par enregistrement** (stratégie « B », cf. §4). Perte assumée = uniquement une **édition concurrente du *même* enregistrement** ; pas de CRDT.
4. **Transport = Tailscale** (réutilise le design `2026-05-30-shared-backend-tailscale-ios-design.md`).
5. **Déclenchement = au premier plan + pull-to-refresh manuel** (pas de push temps-réel).

## Le modèle unificateur

```
        app native (Mac / iPhone / autre)             Safari (client thin, optionnel)
        local-first : storage sandbox + Yahoo on-device      │
                 │  sync_now() quand un pair est configuré    │  HTTP live (pas de cache)
                 └───────────────┬────────────────────────────┘
                                 ▼  HTTPS over Tailscale + bearer token
                    Serveur Axum (Mac aujourd'hui → Pi demain)
                                 │
                                 ▼
                    store JSON (profiles / <profile>/data.json / households)
```

Les **trois options communauté** = la même app, le mode est une **config** choisie au setup :

| Option | Mode | Setup | Réplicabilité |
|--------|------|-------|---------------|
| Standalone mono-device | `Local` | installer, rien d'autre | triviale |
| Sync sans serveur dédié | `Peer` | Tailscale + URL du pair (le Mac) | moyenne (mur Apple pour le natif iOS) |
| Full features | `Remote` (Pi) + web app | Pi + Tailscale + déploiement | élevée mais robuste, **sans compte Apple** côté web |

> Réplicabilité — point dur assumé : la **distribution de l'app *native* iOS** bute sur Apple (compte dev 99 $/an *par utilisateur*, ou App Store). Pour la communauté, les chemins vraiment partageables sont **`Local`** (standalone) et la **web app sur serveur**. Le natif iOS reste un usage perso/power-user (ou App Store plus tard).

## Architecture & flux

- Le **Mac (ou Pi) fait tourner le serveur Axum** déjà présent (`web_server.rs`, `#[cfg(desktop)]`). **L'iPhone n'a jamais à servir** (cohérent avec le gating fait au spike).
- **Le tel initie** le sync : il envoie son store à `POST /api/sync` du pair → le serveur **fusionne** avec son propre store via la **fonction de merge Rust partagée** → persiste → renvoie le store fusionné → le tel l'adopte. **Bidirectionnel en un aller-retour.**
- Le merge étant **commutatif**, l'initiateur n'a pas d'importance ; le résultat est identique des deux côtés après l'échange.
- Périmètre d'un sync : `profiles.json` + chaque `<profile>/data.json` + `households.json`. Payload minuscule (~10 Ko aujourd'hui) → échange du store entier acceptable.

### Nouveau module `sync.rs` (Rust, pur, partagé)

Fonctions pures, testables, utilisées par l'endpoint serveur **et** (si besoin) par le client :
- `merge_app_data(local: &AppData, remote: &AppData) -> AppData`
- `merge_households(local, remote) -> Households`
- `merge_profiles(local, remote) -> ProfilesConfig`
- Un wrapper `merge_store(local: Store, remote: Store) -> Store` (where `Store = { profiles, households, data: HashMap<profile_id, AppData> }`).

### Endpoint

`POST /api/sync` — corps = `Store` de l'appelant (+ tombstones) ; réponse = `Store` fusionné. Auth bearer token (existant). Sérialise sous le `write_lock` existant côté serveur.

## §4. Sémantique de fusion (stratégie B)

Tous les enregistrements ont un **UUID `id`** (`Account`, `Entry`, `Position`, `Property`, `PropertyUpdate`, `Household`). Règles :

- **Enregistrements** : **union par `id`**.
  - présent d'un seul côté → conservé ;
  - présent des deux côtés → celui au `modified_at` le plus récent gagne (LWW).
- **`Position.shares_history`** : **union des événements `SharesAt`** (dédup par `date`, garder la dernière valeur écrite pour une même date) — append-only, zéro perte.
- **Scalaires de `AppData`** (`currency`, `objective`, `objective_deadline`, `ultimate_target`) et champs scalaires d'un enregistrement : **LWW par champ** via le `modified_at` de l'enregistrement/store porteur.
- **Suppressions** : **tombstones**. Supprimer un enregistrement = (1) le retirer **et** (2) écrire un tombstone `{ id, kind, deleted_at }`. Au merge : un tombstone dont `deleted_at` > `modified_at` d'un enregistrement de même `id` ⇒ l'enregistrement reste supprimé et le tombstone se propage. **Purge** des tombstones plus vieux que 90 jours (au-delà, on suppose que tous les pairs ont convergé).

### Changements de schéma

- **+`modified_at: DateTime<Utc>`** sur `Account`, `Entry`, `Position`, `Property`, `PropertyUpdate`, `Household`, et un `modified_at` au niveau `AppData` pour les scalaires.
- **+`tombstones: Vec<Tombstone>`** par store (au niveau `AppData` pour ses enregistrements ; au niveau `Households` pour les foyers).
- **Migration** (au chargement, one-shot, backupée comme les migrations existantes) : les enregistrements sans `modified_at` reçoivent l'instant de migration. Conséquence bénigne : entre deux copies *legacy*, le LWW départage par ordre de migration — acceptable.
- **Stamping** : chaque commande mutante de `storage.rs` (`add_entry`, `update_*`, `delete_*`, `set_*`…) doit estampiller `modified_at = now()` sur l'enregistrement touché, et écrire un tombstone sur les suppressions. C'est l'essentiel du coût d'implémentation (changement borné mais transverse).

## Transport, auth, déclenchement

- **Tailscale** (cf. design 30 mai) : serveur bindé `127.0.0.1:3001` + `tailscale serve --bg --https 127.0.0.1:3001` → nom `.ts.net` HTTPS, joignable de partout, chiffré. Réseau restreint aux appareils du tailnet ; **bearer token** = 2ᵉ couche.
- **Config du pair** (sur le client natif) : une **URL de pair + token**, saisie une fois (lien de bootstrap ou champ Réglages), stockée. Pair vide ⇒ mode `Local`.
- **Déclenchement** : `sync_now()` au passage **premier plan** + **pull-to-refresh** manuel. Pas de websocket/push (iOS bride le background).

## Gestion d'erreurs

- Pair injoignable / token invalide / réseau coupé / timeout → **échec silencieux non bloquant** : on garde et affiche le cache local, on retentera au prochain trigger. Jamais de crash, jamais d'écrasement du cache par une réponse partielle (le store fusionné n'est adopté qu'en cas de réponse complète et valide).
- Réponse serveur malformée → ignorée, log, cache conservé.

## Tests

- **Merge pur** (`sync.rs`, `cargo test`, sans réseau) :
  - **commutativité** : `merge(A,B)` ≡ `merge(B,A)` (mêmes ensembles d'ids, mêmes champs gagnants) ;
  - **idempotence** : `merge(A,A) == A` et re-sync = no-op ;
  - **union ajouts** : enregistrements distincts des deux côtés tous conservés ;
  - **LWW** : même `id`, `modified_at` plus récent gagne ;
  - **tombstone** bat la résurrection (delete d'un côté ne réapparaît pas via l'autre) ;
  - **union `shares_history`** : événements des deux côtés présents, dédup par date ;
  - **migration** : enregistrements legacy reçoivent un `modified_at`, round-trip OK.
- **Endpoint** : `POST /api/sync` sans token → rejeté ; avec token → fusion + persistance correctes.
- La concurrence d'écriture côté storage est **déjà couverte** (`write_lock`, tests `storage_concurrency.rs`) — on s'appuie dessus.

## Plan de branches (incréments, pas de forks)

- **Étape 0 — `main` propre** : merger `spike/tauri-ios` (iOS standalone validé + fix overlap mobile) dans `main`. `main` = app qui marche en mode `Local`.
- **Étape 1 — `feature/peer-sync`** (ce spec) : `sync.rs` (merge) + schéma (`modified_at`/tombstones + migration + stamping) + endpoint `/api/sync` + config du pair + trigger. Pair = le Mac via Tailscale. ← « online sync ».
- **Étape 2 — `feature/pi-server`** (plus tard, spec dédiée) : déploiement du serveur sur Pi (cross-compile `aarch64-unknown-linux-gnu` — le passage `rustls-tls` du spike aide déjà — + launchd + servir la web app). Réutilise la mécanique de l'étape 1 ; le natif pointe son URL de pair vers le Pi. ← « pi as a server ».

Les deux branches existent mais sont **séquentielles et partagent le même cœur** (`sync.rs` + endpoint + config), pas deux forks divergents.

## Non-goals (assumés)

- Perte d'une **édition concurrente du *même* enregistrement** entre deux syncs (choix « B », pas de CRDT, pas d'UI de conflit).
- Pas de **push temps-réel** ni de **file d'écriture offline avancée** (le LWW suffit).
- **Distribution communauté de l'app native iOS** = hors-scope (mur Apple ; perso/power-user, ou App Store ultérieur). La communauté passe par `Local` + web app.
- Pas de bascule SQLite/Postgres — JSON + merge sérialisé suffit à cette échelle.

## Références

- `docs/superpowers/specs/2026-06-15-tauri-ios-spike-design.md` — spike Phase 1 (mode `Local` validé).
- `docs/superpowers/specs/2026-05-30-shared-backend-tailscale-ios-design.md` — transport Tailscale + auth (réutilisé ici ; l'archi *thin-client* de ce doc est **superseded** pour le natif, son volet transport/web-fallback reste valable).

## Division du travail

- **Claude** : `sync.rs` + merge + tests, changements de schéma + migration + stamping, endpoint `/api/sync`, config du pair + trigger côté front, étape 0 (merge vers main).
- **Régis** : setup Tailscale (premier plan), saisie de l'URL/token du pair, vérif e2e Mac↔iPhone, et (étape 2) le Pi.
