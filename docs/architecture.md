# Architecture

## Modèle : un serveur, des clients fins

```
 navigateur (ordinateur, téléphone)   app macOS (Tauri, client léger)
              │                                   │
              └──────────── HTTPS ou loopback ────┘
                                │  Authorization: Bearer <code d'accès>
                     ┌──────────▼───────────┐
                     │  scrat-server (Axum) │  ← seule source de vérité
                     │  API /api/* + front  │
                     └──────────┬───────────┘
                                │ fichiers JSON
                         SCRAT_DATA_DIR/
```

- **Un seul processus serveur** (`src-tauri/src/bin/scrat-server.rs`) sert l'API et le front compilé
  (`dist/`). Il lit et écrit les fichiers du dossier de données ; il n'y a ni base de données, ni
  synchronisation entre appareils, ni copie locale éditable sur les clients.
- **Tous les clients passent par HTTP.** Le front appelle `invoke("commande", args)` ; sur le web comme
  dans l'app macOS, `web-invoke.ts` traduit chaque commande en appel `web-api.ts` vers le serveur.
- **Une instance = un foyer de confiance** : un code d'accès propriétaire (lecture-écriture sur tous les
  profils) et des liens de partage en lecture seule (`/api/shares`, aujourd'hui valables pour tous les
  profils).

## Données

Disposition du dossier, format versionné, export et restauration : voir
[donnees-et-sauvegarde.md](donnees-et-sauvegarde.md).

- **Profil** = une personne (`profiles.json` + `<id>/data.json`). **Foyer** = unité fiscale qui
  référence des profils (`households.json`).
- Une installation neuve n'a **aucun** profil : l'onboarding crée le premier avec le prénom saisi.
  Le serveur n'écrit jamais rien sur une lecture.
- Le profil ouvert est un choix **par appareil** (localStorage `scrat-current-profile`) ; à défaut, le
  premier profil de l'instance.
- Toute écriture passe par le store (`storage/`) : `ops.rs` décrit les changements dans une unité de
  travail (`Uow`), appliquée tout ou rien et sérialisée par le verrou d'écriture du store ; en JSON,
  écriture atomique (fichier temporaire + renommage), copie `data.json.bak` quotidienne.
- Le serveur lit `SCRAT_DATA_DIR` et `SCRAT_CACHE_DIR` une fois au démarrage et passe un `AppCtx`
  (store, cours, cache des clôtures) aux routes et au tableau de bord : aucun autre code ne lit
  l'environnement ni n'ouvre un fichier de données.

## Backend (`src-tauri/src`)

| Module | Rôle |
|--------|------|
| `web_server.rs` | routes HTTP, authentification (code propriétaire / partage en lecture seule), `/healthz`, démarrage (`SCRAT_BIND`, `SCRAT_PORT`) |
| `storage/` | `model.rs` (modèle, `schema_version`, migrations en mémoire, validation des ids), `store.rs` (trait `Store`, unité de travail `Uow`), `ops.rs` (écritures métier, une fois pour tous les backends), `json.rs` (backend JSON, seul à toucher au disque), `sqlite.rs` (backend SQLite, feature `sqlite`, pas encore branché au serveur : un `scrat.db`, WAL, une transaction par écriture), `contract.rs` (tests : les mêmes scénarios sur les deux backends) |
| `ctx.rs` | `AppCtx` : store + cours en direct + cache des clôtures, construit par `scrat-server` |
| `backup.rs` | export d'une instance en un fichier, restauration validée |
| `commands/mod.rs` | `build_dashboard_data` : tout ce que l'écran principal affiche, en un appel (`/api/all/{profil}`) = `gather_inputs` (stockage, cours, caches, écritures du propriétaire) + `assemble_dashboard` (calcul pur sur des entrées figées) |
| `history.rs`, `aggregation.rs`, `projection.rs`, `net_worth.rs`, `allocation.rs` | calculs : courbes journalières, rendements (TRI), projections, patrimoine net, répartition |
| `envelopes.rs`, `tax.rs`, `exit_tax.rs` | règles fiscales françaises (plafonds, PER, ancienneté, fiscalité de sortie) |
| `quotes.rs`, `price_history.rs` | cours Yahoo Finance (cache 60 s, boucle de fond) et historique des prix |
| `lib.rs`, `commands/offline_cache.rs` | app Tauri (fenêtre, menu) ; ses seules commandes = cache hors ligne du client iOS, aucune donnée lue ni écrite |

## Frontend (`src`)

- `main.tsx` choisit le démarrage (web : code d'accès dans l'URL ou le stockage local ; macOS : URL du
  serveur configurée), puis monte `App.tsx`.
- `AppDataContext.tsx` charge profils et données, gère le profil courant et la vue cumulée multi-profils.
- `command-map.ts` est le manifeste typé des commandes ; `web-invoke.ts` les route vers `web-api.ts`.
  **Règle des couches** : une nouvelle commande = entrée dans `CommandMap` + gestionnaire dans
  `web-invoke.ts` + fonction `web-api.ts` + route `web_server.rs` (+ `WRITES` dans `ios-invoke.ts` si
  elle modifie des données). `src/__tests__/command-wiring.test.ts` invoque chaque commande et vérifie
  que ses requêtes correspondent à une route de `build_router`.
- Les réglages de profils et de données sont des composants autonomes (`components/settings/`).
- Taux des livrets réglementés : `src/rules/regulated_rates.json` (périodes datées, sources), lu par
  `utils/livrets.ts` (taux en vigueur, intérêts par quinzaine, revenus mensuels, livrets de la
  projection). Une révision de taux (1er février, 1er août) = une période de plus dans le JSON.

## Invariants

1. Le serveur ne sème **jamais** de données : ni profil, ni compte d'exemple.
2. Un id de profil est un nom de dossier validé (`validate_profile_id`), jamais un chemin.
3. Un fichier d'un format plus récent que le serveur est refusé, jamais réécrit.
4. Supprimer ou restaurer **déplace** l'existant (`_trash/`, `_backups/`), n'efface rien.
5. Les montants s'affichent via `useMoney()` (mode discret), jamais via un formateur direct.
