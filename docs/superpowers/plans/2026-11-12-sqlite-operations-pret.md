# Plan — Persistance SQLite, opérations atomiques serveur, prêt amorti

**Date** : 2026-11-12 · **Départ** : `feat/step-up-communaute` (en prod) · **Statut** : validé par Régis (« go pour SQLite, prêt amorti »), décisions ouvertes en §10.
**Base** : spec approuvée `docs/superpowers/specs/2026-08-12-sqlite-migration-design.md`, remise à jour ici d'après le code actuel.

## 0. Constats dans le code (depuis août)

- Un seul binaire `scrat-server` (Axum) sert tout en HTTP (navigateur, iPhone, app Mac via `bootDesktop` → `createWebApiInvoke`). Les commandes Tauri de stockage de `lib.rs` ne sont plus appelées (sauf `offline_cache_read/write`) et écrivent encore dans l'iCloud local. `delete_property` n'a pas de route HTTP.
- `storage.rs` (~2 400 l.) = modèle + E/S JSON + migrations : ~40 fonctions « charger → modifier → réécrire `data.json` » sous `write_lock()` global ; `base_dir()` relit `SCRAT_DATA_DIR` à chaque appel. Les modules de calcul (`history`, `projection`, `net_worth`, `exit_tax`, `tax`, `envelopes`, `allocation`, `aggregation`) sont purs sur `AppData`.
- À préserver : `schema_version` (TooNew → 409), `validate_profile_id`, `profile_exists` (listé OU `data.json`), corbeille `_trash/`, `_backups/` à la restauration, `.bak` quotidien, migration `category → envelope_type`, refus des saisies orphelines (9c1b8f0), vente totale = ligne à 0 part avec historique (90a97ea).
- L'ordre des tableaux compte : même jour → la dernière saisie insérée gagne (test `same_day_entries_resolve_by_insertion_order_not_modified_at`, `lastCash`) ; 1er profil = défaut ; ordre des comptes = affichage.
- Écritures front en plusieurs appels non atomiques : `OperationSheet` (Step[] en série + `failureMessage`), `pointWrites.ts` (`writeAs`, delete+add+N update_position, une écriture par copropriétaire), `PositionSheet`, `PropertyUpdateSheet`, `CashEditor`. Achat/vente datés du jour.
- CRD saisi à la main (`PropertyUpdate.crd`), lu côté serveur (`net_worth.rs`, `history.rs::equity_series`) et côté front (`growth.ts propertyAt`, `projections.ts`, `homeModel`, `patrimoineModel`, `fiscalModel`, `PropertyDetailPage`, `pointModel suggestCrd`, `mergeProfiles`). Bien commun = une copie par profil (valeur et CRD du bien entier, quote-part au calcul).
- Tests : `SCRAT_DATA_DIR` + verrous d'env ; CI en `--test-threads=1`.
- Prod : `deploy.sh` (zigbuild → image → `docker save | ssh`), compose en réseau host, `/var/lib/scrat:/data`, `backup.sh` = `rclone sync` du dossier (incompatible avec une base en marche).
- Prérequis : fusionner le flux « `profile_id` des partages » (lot 4) avant A2.

## 1. Frontière de stockage

Objectif : plus aucun `std::fs` hors backend ; code métier écrit une fois.

Module `src-tauri/src/storage/` : `model.rs` (structs serde, SCHEMA_VERSION, migrations, validation, `latest_balance`, `StorageError`), `store.rs` (trait `Store` + unité de travail `Uow`), `ops.rs` (fonctions métier actuelles, signature `ops::x(store: &dyn Store, …)`), `json.rs` (`JsonStore { base, read_only }`), `sqlite.rs` (feature `sqlite`), `migrate.rs` (import, vérificateur, export inverse).

```rust
pub trait Store: Send + Sync {
    fn backend(&self) -> Backend;                       // Json | Sqlite, exposé dans /healthz
    fn data_dir(&self) -> &Path;                        // _trash, _backups
    fn config_or_init(&self) -> Result<(WebConfig, bool)>;
    fn profiles(&self) -> Result<Vec<Profile>>;         // listés, dans l'ordre
    fn profile_exists(&self, id: &str) -> Result<bool>;
    fn load_data(&self, profile: &str) -> Result<AppData>; // vide si jamais écrit ; une lecture n'écrit jamais
    fn households(&self) -> Result<Households>;
    fn shares(&self) -> Result<ShareTokens>;
    fn find_share(&self, token: &str, now: DateTime<Utc>) -> Result<Option<ShareToken>>;
    fn write(&self, f: &mut dyn FnMut(&mut Uow) -> Result<()>) -> Result<()>; // tout ou rien
    fn snapshot(&self, dest: &Path) -> Result<()>;      // JSON : copie ; SQLite : VACUUM INTO
}
```

`Uow` charge à la demande les agrégats touchés (`data_mut(profile)`, `profiles_mut()`, `households_mut()`, `shares_mut()`, `remove_profile(id)`) et retient ce qui change ; si la fonction réussit, le backend écrit : JSON = comportement actuel (tmp + rename, `.bak`), SQLite = `BEGIN IMMEDIATE`, lignes des profils modifiés remplacées (DELETE + INSERT préparés, FK différées), un COMMIT ; cible < 20 ms par profil réel.

Écart assumé avec août (requêtes ciblées) : réécriture d'agrégat en transaction en phase 1 → parité garantie, atomicité réelle, schéma relationnel interrogeable.

Injection : `build_router(token, AppCtx { store: Arc<dyn Store>, quotes }, dist)` ; le store va aussi à `auth_middleware`, `profile_guard`, `build_dashboard_data`, `commands::tax`, `backup`, `quotes::start_refresh_loop`. `scrat-server` choisit le store selon `SCRAT_STORAGE`. `build_dashboard_data` = `gather_inputs` (async : cours, historique, snapshots, seed) + `assemble_dashboard(inputs, today, scope)` pur. Cache de prix passé explicitement.

## 2. Schéma SQLite (DDL v1 = parité exacte avec le JSON)

Un seul `scrat.db` ; tables `STRICT` ; `PRAGMA journal_mode=WAL, synchronous=FULL, foreign_keys=ON, busy_timeout=5000` ; dates `TEXT 'AAAA-MM-JJ'` ; horodatages = chaîne serde exacte ; enums = chaîne serde ; montants `REAL` ; colonne `ord` partout où le JSON est un tableau ; clé `(profile_id, id)`.

| Table | Colonnes (hors `profile_id`/`ord`) | Source |
|---|---|---|
| `schema_migrations` | `version PK, description, applied_at` | — |
| `meta` | `key PK, value` (`data_schema_version`, `json_imported_at`, `json_fingerprint`, `imported_by_version`) | — |
| `config` | `id=1, web_token, port` | `config.json` |
| `profiles` | `id PK, name, color, ord, listed` (0 = profil « dossier seul ») | `profiles.json` + dossiers |
| `profile_settings` | `profile_id PK, schema_version, objective_deadline, currency, ultimate_target_amount, ultimate_target_date, projection_interest_enabled, projection_interest_rate, modified_at` (pas de ligne ⇔ `AppData::empty()`) | scalaires d'`AppData` |
| `accounts` | `id, label, initial_balance, target, color, total_deposits, envelope_type, opening_date, needs_typing, legacy_category, asset_class, modified_at` | `accounts[]` |
| `account_targets` | `account_id, year, target` | `target_history` |
| `entries` | `id, account_id, date, contribution, balance, deductible, modified_at` ; index `(profile_id, account_id, date)` | `entries[]` |
| `positions` | `id, account_id, ticker, label, shares, avg_cost, asset_class, modified_at` | `positions[]` |
| `position_shares` | `position_id, ord, date, shares` (désordre/doublons conservés) | `shares_history` |
| `properties` | `id, label, purchase_price, share, modified_at` | `properties[]` |
| `property_updates` | `id, property_id, date, estimated_value, crd, modified_at` | `property_updates[]` |
| `badges` | `badge_id, unlocked_at` | `badges{}` |
| `portfolio_snapshots` | `key ('AAAA-MM_<compte>'), value`, sans FK | `portfolio_snapshots{}` |
| `pace_overrides` | `account_id, month, included`, sans FK | `pace_overrides[]` |
| `tombstones` | `scope, profile_id, id, deleted_at` | `tombstones[]` |
| `households` | `id PK, ord, label, parts, mutualize_ceilings, modified_at` | `households.json` |
| `household_declarants` | `household_id FK CASCADE, ord, profile_id (sans FK), taxable_income, ceiling_mode, ceiling_amount` | `declarants[]` |
| `shares` | `id PK, ord, token UNIQUE, label, created_at, expires_at, profile_id FK CASCADE` | `shares.json` |

FK `ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED` : profil → ses lignes ; compte → entrées, positions (→ `position_shares`), cibles ; bien → relevés. Hors base : `cache/`, `_trash/`, `_backups/`. DDL v2 = opérations (§4), v3 = prêts (§5).

Parité (testée) : ordre via `ord` ; `-0.0` relu `0.0` (comparaison numérique) ; `legacy_category` restitué ; profil listé sans données = pas de `profile_settings` ; écrire pour un profil non listé crée `profiles.listed=0`.

## 3. Migration, vérificateur, sélecteur

- **Sélecteur** `SCRAT_STORAGE=json|sqlite` (json par défaut jusqu'à E). Refus d'un dossier sous iCloud Drive en mode sqlite.
- **Migration au démarrage**, idempotente : si `scrat.db` a `meta.json_imported_at`, recalcul de l'empreinte sha256 des JSON → identique : démarrage ; différente : refus (repasser en json ou `SCRAT_SQLITE_REIMPORT=1`, ancienne base vers `_backups/`). Sinon : lecture JSON en lecture seule (migrations en mémoire, aucun `.bak`), audit des orphelins (refus avec liste), import dans `scrat.db.tmp` en une transaction, relecture et comparaison `serde_json::Value` agrégat par agrégat (le moindre écart = échec), `meta`, fsync, rename. Les JSON ne sont jamais modifiés.
- **Révision après relecture adverse (12/11)** : plus d'import au démarrage (`--migrate-storage` seulement ; sans base, le serveur sqlite refuse à côté de JSON ou de copies d'une base précédente) ; `SCRAT_SQLITE_REIMPORT` remplacé par `--migrate-storage --reimport [--force]` ; `meta` garde un point de synchronisation base ↔ JSON (empreinte + compteur d'écritures) : json refuse une base avec des écritures absentes des JSON (`SCRAT_JSON_IGNORE_DB=1`), sqlite refuse des JSON modifiés depuis ; `--dump-json <dossier de données>` = retour arrière en place ; `--restore-db <copie>` ; `-wal`/`-shm` orphelins mis de côté ; arrêt propre sur SIGTERM ; restauration d'export : orphelins écartés et listés, doublons refusés, dans les deux backends.
- **CLI** : `--migrate-storage` (serveur arrêté), `--verify-storage [--against-db] [--offline]` (compare config, profils, foyers, partages, puis `AppData` et `DashboardData` via `assemble_dashboard` avec entrées figées, `PRAGMA integrity_check`, 0 écart = code 0), `--dump-json <dossier>` (retour arrière sans perte), `--backup-db <fichier>` (VACUUM INTO), copies quotidiennes `_backups/daily/` (7).
- **Équivalents SQLite** : suppression de profil = dump `_trash/` puis DELETE en cascade dans la transaction ; restauration = `_backups/<date>-avant-restauration/` (export.json + scrat.db) puis remplacement en une transaction ; export inchangé ; code d'accès en base + `--print-login-url`.

## 4. Opérations atomiques côté serveur (SCHEMA_VERSION 2, DDL v2)

`AppData.operations: Vec<Operation>` ; `Entry.operation_id`, `PropertyUpdate.operation_id` facultatifs.

```rust
pub struct Operation { id, kind: OpKind, date: NaiveDate, account_id: Option<String>,
  request: serde_json::Value, effects: Vec<Effect>, created_at, modified_at }
pub enum Effect { Entry{entry_id}, PositionCreated{position_id}, Shares{position_id, date, delta, row_created},
  AvgCost{position_id, before, after}, AssetClass{position_id, before}, TotalDeposits{account_id, delta},
  PropertyUpdate{profile_id, update_id} }
```

API (propriétaire seulement, `profile_guard` sur chaque profil cité) : `POST /api/operation/{profile}` `{ ops, replaces?, expected_cash? }` en une transaction ; `PUT /api/operation/{profile}/{id}` (annuler puis rejouer) ; `DELETE /api/operation/{profile}/{id}`.

| kind | Champs | Effets |
|---|---|---|
| `deposit` / `withdrawal` / `interest` | `account_id, date, amount, deductible?` | saisie, solde calculé serveur ; `total_deposits` += versement |
| `dividend` | `account_id, date, amount, reinvest?` | espèces, ou parts + PRU |
| `correction` | `account_id, date, balance` | saisie contribution 0 |
| `releve` (point) | `account_id, date, balance, contribution, deductible, positions?` | saisie + écarts de parts, PRU |
| `buy` | `account_id, date, position_id \| new_line, shares, price, deposit?, paid` | parts à la date, PRU, versement et règlement |
| `sell` | `account_id, date, position_id, shares, price` | parts −n (ligne gardée à 0), produit en espèces |
| `position_fix` | `position_id, shares, avg_cost, asset_class?` | écart du jour, PRU, classe |
| `property_valuation` | `date, estimated_value, crd?, targets[{profile_id, property_id}]` | un relevé par copie, tous profils dans la même transaction |

Règles : soldes calculés au COMMIT (`expected_cash` périmé > 0,005 € → 409) ; pas de date future ; mouvement d'espèces avant le dernier relevé → 400 ; parts à une date passée D : +delta à D et après, total négatif → 409, D avant le début de couverture du compte → refus ; achat/vente antidatés avant le dernier relevé d'espèces : parts seules ; annulation en ordre inverse (PRU rejoué dans l'ordre du journal à partir de l'opération retirée ou modifiée — relecture C–D : plus de formule inverse —, ligne créée supprimée seulement si rien de plus récent ne la vise) ; opération multi-profils enregistrée partout sous le même id ; anciennes routes conservées (app Mac non mise à jour), saisies anciennes reconstituées par `buildOperations`.

Front : `apply_operation / update_operation / delete_operation` câblés (command-map, web-api, web-invoke, ios-invoke WRITES) ; `operations.ts` renvoie des `Op`, `OperationSheet` = un appel + date pour Achat/Vente ; `pointWrites.ts` = un appel par étape (`releve` / `property_valuation`), `previous` → `replaces`, fin de `writeAs` ; `AccountSheets`, `PropertyForm`, `CashEditor` passent aux opérations ; journal modifiable.

## 5. Prêt amorti (SCHEMA_VERSION 3, DDL v3)

```rust
pub struct Loan { id, property_id: Option<String>, label, kind /* amortissable | in_fine */,
  principal, annual_rate /* 0 = PTZ */, duration_months, start_date, first_payment_date,
  deferral_months, deferral_kind /* partiel | total */, modified_at }
pub struct LoanAdjustment { id, loan_id, date, outstanding, modified_at }
// Assurance par périodes : un changement d'assurance (loi Lemoine) ouvre une période.
pub struct LoanInsurancePeriod { id, loan_id, start_date, label /* assureur */,
  mode /* fixed | rate_on_crd */, monthly /* si fixed */, annual_rate /* si rate_on_crd */, modified_at }
// PropertyUpdate.crd : f64 → Option<f64> (None = déduit du prêt)
```

Plusieurs prêts par bien (principal + PTZ + Action Logement). `loans.rs` pur : taux mensuel = annuel/12 ; mensualité M = P·r/(1−(1+r)^−n) arrondie au centime (n = durée − différé ; r = 0 → P/n) ; intérêts arrondis à chaque échéance, la dernière solde exactement ; échéance k = première échéance + (k−1) mois (fin de mois si besoin) ; différé partiel (intérêts + assurance), total (intérêts capitalisés), in fine ; assurance par périodes (la période en vigueur à chaque échéance s'applique ; montant fixe, ou taux annuel sur le CRD de l'échéance), hors CRD mais dans la mensualité affichée et le coût total ; CRD(t) : 0 avant déblocage, P jusqu'à la 1re échéance, puis CRD après la dernière échéance ≤ t ; correction : CRD effectif = échéancier(t) × constaté / échéancier(date de correction). `LoanView` : mensualités, fin, CRD du jour, capital remboursé, intérêts et assurance payés, coût total, échéancier.

Serveur : `net_worth.rs` (CRD = somme des CRD effectifs si prêt, sinon dernier relevé ; `crd_source`), `history.rs::equity_series` (points = relevés de valeur + échéances), `DashboardData.loans`, `property_updates.crd` = CRD effectif à leur date ; routes `POST/PUT/DELETE /api/loan/{profile}` (bien commun : même id dans chaque copie, une transaction), `POST/DELETE /api/loan-adjustment/...` ; validations (principal > 0, 0 ≤ taux < 20 %, 1–480 mois, différé < durée).

Front : `utils/propertyEquity.ts` = seul point d'accès au CRD (`crdAt`, `valueAt`, `principalAt`), utilisé par growth, projections (capital remboursé mensuel variable, arrêt en fin de prêt), homeModel, patrimoineModel, fiscalModel, PropertyDetailPage, mergeProfiles ; Faire le point : avec un prêt, seule la valeur est demandée (CRD affiché en lecture) ; fiche bien : carte par prêt, échéancier groupé par année (année en cours dépliée), Ajouter / Modifier / Supprimer / « Corriger le restant dû ».

## 6. Tests

Stores explicites (`JsonStore::new(tempdir)`, `SqliteStore::open_in_memory()`), fin des verrous d'env, CI sans `--test-threads=1` ; suite de contrat sur les 2 backends (lecture sans écriture, profils, 50 écritures concurrentes, export/import identiques, TooNew) ; migration sur arbres JSON synthétiques (aller-retour exact, idempotence, empreinte, orphelins, JSON intacts) ; vérificateur (0 écart, écart détecté) ; opérations (chaque kind, antidatage, vente totale, appliquer puis supprimer = état initial, lot invalide n'écrit rien, 409, 403, bien commun) ; prêts (200 000 € à 3,5 % sur 25 ans = 1 001,25 €/mois, PTZ, différés, in fine, échéance un 31, correction, net_worth et equity_series, cohérence serveur/front) ; front (un appel par geste, câblage, propertyEquity, point sans CRD si prêt, échéancier).

## 7. Production

Répétition complète sur le Mac avec une copie de la prod. Runbook VM : (1) tarball + export UI ; (2) déployer B en json (`/healthz` = json, 3 profils OK) ; (3) `--verify-storage` = 0 écart ; (4) stop, `--migrate-storage`, `--verify-storage --against-db` = 0 écart, `SCRAT_STORAGE=sqlite` dans `/opt/scrat/.env`, up, contrôle, `chmod 600 scrat.db*` ; (5) `backup.sh` via `--backup-db` + rclone sans les fichiers de la base ; (6) 2 semaines d'observation. Retour arrière : sans écriture → `SCRAT_STORAGE=json` ; avec écritures → `--dump-json` puis json ; ancien binaire possible tant que B ne change pas le format (tarball obligatoire avant C et D).

App Mac : retirer les commandes Tauri de stockage (garder `offline_cache_*`), retirer `SCRAT_ALLOW_DEFAULT_DIR` et les chemins iCloud, garde « chaque commande web a sa route », `rusqlite` derrière la feature `sqlite` (serveur seulement).

## 8. Étapes

| # | Contenu | Taille |
|---|---|---|
| A0 | Essai `rusqlite` bundled avec zigbuild et le Dockerfile racine (`--sqlite-selftest` sur la VM) | S |
| A1 | Retrait des commandes Tauri de stockage | S |
| A2 | Frontière `storage/` + `Uow` + `AppCtx` injecté, tests sans variables d'env | L |
| A3 | `gather_inputs` + `assemble_dashboard` pur | S |
| B1 | `SqliteStore`, DDL v1, suite de contrat | L |
| B2 | Migration, empreinte, audit des orphelins | M |
| B3 | Vérificateur, `--dump-json`, `--backup-db`, sélecteur, `/healthz`, copies quotidiennes | M |
| B4 | Outillage et docs (compose, backup.sh, docs) | S |
| B5 | Mise en prod (§7) — **avec accord explicite de Régis** | S |
| C1 | Opérations côté serveur | L |
| C2 | Front sur les opérations | M |
| D1 | Prêts côté serveur | L |
| D2 | Prêts côté front | L |
| D3 | Crédits hors immobilier comptés comme dettes (si retenu) | M |
| E | SQLite par défaut, JSON en lecture seule (après 1 mois sans incident) | S |

Ordre : A0 → A1 → A2 → A3 → B1 → B2 → B3 → B4 → (B5) → C1 → C2 → D1 → D2 → E. (D3 reporté.)

## 9. Risques

Écart silencieux (ordre, f64, dates) → `ord`, chaînes serde, comparaison à l'import, vérificateur, répétition sur copie ; base périmée → empreinte ; sauvegarde d'une base en marche → VACUUM INTO ; retour à un ancien binaire → B sans changement de format ; orphelins → audit + purge ; compilation C de SQLite → A0 d'abord ; lenteur 1 vCPU → mesure B1 ; achat antidaté → borne de couverture ; écart avec le tableau bancaire → valeurs de référence + « estimé » + correction ; ancienne app Mac → anciennes routes.

## 10. Décisions (recommandations retenues sauf avis contraire de Régis)

1. Commandes Tauri de stockage retirées (garder `offline_cache_*`) ; `rusqlite` derrière une feature serveur.
2. Phase 1 : réécriture d'agrégat en transaction.
3. Orphelins historiques purgés avant migration (ils restent dans les JSON d'origine), FK strictes.
4. Après bascule : JSON figés, pas de double écriture.
5. Code d'accès en base + `--print-login-url`.
6. Faire le point : une transaction par étape.
7. Achat/vente antidatés avant le dernier relevé d'espèces : parts seules ; antidatage avant la couverture : refusé.
8. Saisies anciennes sans `operation_id` : reconstituées côté front.
9. Prêt d'un bien commun : copié dans chaque profil sous le même id.
10. Correction du CRD par ratio (v1) ; remboursement anticipé « durée réduite » en v2.
11. Assurance emprunteur par périodes (Régis, 12/11 : changement d'assurance en cours). Chaque période a son assureur, sa date d'effet et soit un montant mensuel fixe, soit un taux annuel sur le CRD. Changer d'assurance = « Changer d'assurance » sur la fiche du prêt (nouvelle période datée) ; l'échéancier passé garde l'ancienne prime. L'assurance ne touche jamais le CRD ni le patrimoine net, seulement la mensualité et le coût total.
12. `synchronous=FULL`, 7 copies quotidiennes, montants en REAL.
13. Tranché (Régis, 12/11) : les CRD saisis à la main avant la création du prêt sont remplacés par l'échéancier (la courbe passée bouge un peu). Les relevés gardent leur CRD d'origine dans l'export pour pouvoir revenir en arrière.
14. Tranché (Régis, 12/11) : crédits auto et conso plus tard ; D3 sort de ce chantier.
