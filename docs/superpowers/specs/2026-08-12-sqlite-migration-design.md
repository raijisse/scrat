# Migration de la persistance JSON → SQLite

**Date :** 2026-08-12
**Statut :** design — en attente de relecture utilisateur avant le plan
**Contexte amont :** discussion « JSON vs autre chose » (2026-08-12). L'utilisateur doute de JSON sur **4 axes** : durabilité/corruption, concurrence (2 users), requêtes/features, pérennité (« ça fait bricolage »). SQLite coche les 4 → décision retenue : **SQLite relationnel, par phases**.

## Objectif

Remplacer la persistance « fichiers JSON » de Scrat par **SQLite** (embarqué, un seul fichier `.db`), sans changer l'API ni les DTO exposés (le front, `web_server`, les `commands` continuent de manipuler les mêmes structs `serde` — seule la **couche de stockage** change). Gains visés : écritures **ACID** (anti-corruption), **concurrence** transactionnelle propre pour les 2 utilisateurs, **requêtes SQL** (index/agrégats), base **standard et pérenne**.

## Contraintes

- **Ne pas régresser** : le comportement fonctionnel (mêmes données, mêmes calculs) doit être identique après migration ; suite de tests verte.
- **Zéro perte de données** : migration one-shot idempotente + les fichiers JSON d'origine **conservés** comme filet (rollback) ; c'est un refactor du cœur des données → revue transverse obligatoire (l'utilisateur a un historique d'incident de perte de données).
- **Cross-compile headless** : le binaire `scrat-server` se cross-compile en `x86_64-unknown-linux-gnu` via `cargo zigbuild` **sans dépendance système** → `rusqlite` en **feature `bundled`** (SQLite compilé en statique par zigbuild ; pas de `libsqlite3` système).
- **Multi-profil** conservé (regis / eva / bianca + extensibles).
- **Compatible hébergement Scaleway** : un seul fichier `scrat.db` dans `SCRAT_DATA_DIR` (`/var/lib/scrat`) → sauvegardé par le snapshot du volume (cf. spec hébergement). Plus simple à snapshoter qu'une arbo de JSON.
- Travailler sur `main`, commit souvent, push seulement sur demande.

## Décisions d'architecture

| Décision | Choix | Pourquoi |
|---|---|---|
| Moteur | **SQLite** (via `rusqlite`, feature `bundled`) | Embarqué (0 serveur DB), ACID/WAL, SQL, standard. Postgres = overkill (un serveur de plus) ; sled/redb = pas de SQL (rate l'axe requêtes). `bundled` = cross-compile propre. |
| Abstraction | **Trait `Storage`** | Aujourd'hui l'accès `std::fs` est éparpillé (~30 fonctions, pas d'abstraction). Un trait permet : impl JSON (rollback) + impl SQLite qui coexistent, et des tests sur SQLite `:memory:`. |
| Fichier | **Un seul `scrat.db`** (tous profils), `profile_id` en clé | Un fichier à snapshoter/sauvegarder ; multi-profil via colonne, pas via arborescence. WAL activé (`PRAGMA journal_mode=WAL`) pour concurrence + crash-safety. |
| Concurrence | `Mutex<Connection>` (ou pool r2d2 si besoin) + **transactions** pour les écritures multi-entités | Simple et suffisant pour 2 users faible trafic ; les transactions remplacent le `Mutex` process-global actuel et rendent les maj multi-tables atomiques. |
| Modèle | **Relationnel** pour les entités cœur (pas de blobs JSON opaques) | Débloque l'axe requêtes/features (#3) — c'est justement ce que « JSON-dans-SQLite » ne donnerait pas. |
| Migration | **One-shot** `migrate_json_to_sqlite` idempotente, gardée (ne tourne que si `scrat.db` absent/vide) ; JSON d'origine conservé | Filet de rollback ; convient à 3 profils. |
| Convention temporelle | Colonnes `modified_at` conservées | Compatibilité avec la logique existante (epoch stamps) ; l'ordre est désormais garanti par les transactions. |

## Schéma (Phase 1 — entités cœur en tables relationnelles)

Une table par entité du modèle actuel (`AppData` par profil + globaux). Colonnes = champs des structs `serde` existantes (détail exact = plan). Esquisse :

- `config(web_token, port)` — 1 ligne (ex-`config.json`).
- `profiles(id PK, name, color, sort_order)` + `app_state(current_profile)`.
- `profile_settings(profile_id PK, currency, projection_interest_enabled, projection_interest_rate, ultimate_target_amount, ultimate_target_date)`.
- `accounts(profile_id, id, label, envelope_type, asset_class, initial_balance, target, color, opening_date, total_deposits, modified_at, PRIMARY KEY(profile_id, id))`.
- `account_targets(profile_id, account_id, year, target)` — l'ex-`target_history` (map année→cible).
- `entries(id PK, profile_id, account_id, date, contribution, balance, deductible, modified_at)`.
- `positions(id PK, profile_id, account_id, ticker, label, shares, avg_cost, asset_class, modified_at)` + `position_shares_history(position_id, date, shares)`.
- `properties(id PK, profile_id, label, purchase_price, share, …)` + `property_updates(id PK, profile_id, property_id, date, estimated_value, crd)`.
- `portfolio_snapshots(profile_id, key, value)` — map « YYYY-MM_<account> » → valeur.
- `badges(profile_id, id, …)`.
- `households(id PK, …)` — global (partagé). `pace_overrides` si présent.
- `shares(token PK, profile_id, scope, …)` — jetons de partage read-only (ex-`shares.json`).

Index de base : `entries(profile_id, account_id, date)`, `positions(profile_id, account_id)`, FK `profile_id`. Migrations schéma via une table `schema_version` + steps idempotents.

## Composants & travail

1. **`storage::Storage` trait** — extraire l'interface des ~30 fonctions de mutation/lecture actuelles (load/save par entité + les helpers). Point d'attention : aujourd'hui tout charge/réécrit `AppData` en entier ; le trait peut garder cette granularité au début (load_data/save_data par profil) **ou** passer à des ops fines (add_entry, etc.). Reco : commencer par des **ops ciblées** côté SQLite (INSERT/UPDATE/DELETE par entité) pour bénéficier de l'atomicité, en gardant la signature publique des fonctions `commands`/`storage` stable.
2. **Backend `SqliteStorage`** — `rusqlite` bundled, WAL, `Mutex<Connection>`, `schema_version` + `CREATE TABLE` idempotents, mapping structs↔lignes (manuel, ou `serde_rusqlite`).
3. **Migration `migrate_json_to_sqlite`** — lit les blobs JSON existants (config, profiles, households, shares, `<profil>/data.json`) et remplit SQLite en une transaction. Gardée sur `scrat.db` absent/vide. Test de round-trip (JSON→SQLite→structs identiques).
4. **Bascule** — `resolve_base_dir` inchangé ; `scrat.db` vit dans `SCRAT_DATA_DIR`. Les JSON restent sur disque (rollback) mais ne sont plus la source de vérité.
5. **Tests** — remplacer le pattern « `SCRAT_DATA_DIR` = temp dir JSON » par une **connexion SQLite `:memory:`** (ou un `.db` temp) derrière le trait. Adapter les tests existants (`storage`, `web_server`, littéraux `AppData`).
6. **Backup/hébergement** — le snapshot du volume Scaleway couvre `scrat.db` (cf. spec hébergement). Documenter la restauration (copier `scrat.db`).

## Phasage

- **Phase 1 (ce projet)** : trait `Storage` + `SqliteStorage` (entités cœur relationnelles) + migration one-shot + bascule + tests. Livre durabilité/concurrence/pérennité **et la fondation requêtes**.
- **Phase 2 (plus tard, incrémental)** : déplacer en SQL les agrégats aujourd'hui calculés en Rust (historique, allocation) quand une feature le demande ; index additionnels ; entités restantes affinées. Pas de big-bang.

## Risques

1. **Refactor du cœur des données** → risque de régression/perte. Mitigation : trait + tests exhaustifs + migration round-trip testée + JSON conservé + **revue transverse finale** (comme l'hébergement).
2. **Cross-compile `rusqlite bundled`** via zigbuild (C sqlite) → à valider tôt (`cargo zigbuild --no-default-features --bin scrat-server` doit compiler). Risque faible (zigbuild gère le C).
3. **Mapping structs↔lignes verbeux** (beaucoup de champs) → envisager `serde_rusqlite` pour réduire le boilerplate ; à trancher au plan.
4. **Concurrence** : WAL + transactions ; vérifier que le `Mutex<Connection>` ne sérialise pas trop (non-enjeu à 2 users).

## Hors périmètre (YAGNI)

- Postgres / multi-tenant / SaaS.
- « JSON-dans-SQLite » (rejeté : ne débloque pas les requêtes).
- Réécrire les calculs (history/allocation/projection) en SQL dès la Phase 1 (→ Phase 2, au besoin).
- Changer l'API HTTP / les DTO / le front (inchangés — seule la persistance change).
