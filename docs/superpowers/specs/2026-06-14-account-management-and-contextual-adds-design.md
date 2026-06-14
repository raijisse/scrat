# Gestion de comptes (création + édition) + ajouts contextuels — Design

**Date** : 2026-06-14 · **Statut** : validé (brainstorm complet) · **Lot** : B+ (premier des 3 lots onboarding ; suivants : C wizard first-run, A tour explicatif)

## Contexte

Aujourd'hui les comptes sont **seedés en dur** (`default_data()` : 4 comptes) ; il n'existe **aucune création de compte** (ni UI ni commande backend — seul `delete_account` existe), et `label`/`initial_balance` ne sont **pas éditables** (seuls `target` via `set_account_target` et `envelope_type`/`opening_date` via `set_account_envelope` le sont). C'est le prérequis d'un onboarding utile.

En parallèle, le bouton **« Ajouter » global** (sidebar → `EntryFormModal` + `TabbedForm`, onglets Épargne / Immobilier / Paramètres) est devenu un fourre-tout à moitié périmé : l'onglet **Paramètres** (devise) **double** la page Réglages livrée le 2026-06-14, et les ajouts Épargne/Immobilier sont des actions **contextuelles** qui vivraient mieux sur leurs pages. On profite de ce lot pour rendre tous les ajouts contextuels et **retirer la modale Ajouter globale**.

## Décisions de design (validées)

### Le solde initial disparaît comme notion perf-depuis-T
`initial_balance` avait deux rôles : base de perf « depuis l'instant T » et point de départ d'un indicateur « épargné sur l'année ». Or la vraie base de perf est le **total versé** (`gain = valeur − versé`) et le **reste à faire** vient de l'objectif. Avec le **modèle porte-monnaie**, pour un compte d'investissement la valeur ET le versé **émergent des flux** (achats à versement préalable, versements de cash). Donc :
- `initial_balance` **reste dans le modèle** (solde d'un livret ; `0` pour un compte d'invest) mais n'est plus présenté comme « solde initial ».
- L'indicateur « épargné sur l'année » sera un **YTD dashboard** calculé depuis l'historique quotidien (`account_history` + snapshots) — **lot séparé, hors de cette spec**.

### Création adaptative selon la nature
- **Compte d'investissement** (PEA, PEA-PME, CTO, PER, PEE, Assurance-vie) : **aucun champ montant**. Libellé + type + objectif (optionnel) + date d'ouverture (types datés). `initial_balance = 0`, `total_deposits = None`. À la création → **navigation vers la page détail** du nouveau compte, où l'on ajoute positions/cash (le versé et la valeur émergent de ces flux ; perf = 0 % au départ, pas de transitoire négatif).
- **Livret / épargne** (Livret A, LDDS, LEP, PEL, Autre) : Libellé + type + objectif (optionnel) + **solde actuel** (= sa valeur ; pas de notion de versé). `initial_balance = solde actuel`, `total_deposits = None`. Création → navigation vers la page détail.

## Volet 1 — Backend : `add_account` + `update_account`

Deux nouvelles commandes, calquées **exactement** sur le pattern `delete_account` (storage fn avec `write_lock` → commande Tauri dans `commands/accounts.rs` → enregistrement `lib.rs` → route + payload + handler `web_server.rs` → fn `web-api.ts` → case `main.tsx`). Tests d'intégration Rust (comme `tests/account_deletion.rs`).

- **`add_account(label, envelope_type, initial_balance, target, opening_date) → Account`** : pousse un `Account` dans `data.accounts` avec **id `Uuid::new_v4()`**, `color` défaut (champ vestigial — couleur de section : invest `#b388ff`, livret `#7c6fd8`), `needs_typing: false`, `total_deposits: None`, `target_history: {}`. Renvoie le compte créé (le front en a besoin pour naviguer vers `/comptes/<id>`).
- **`update_account(account_id, label, envelope_type, opening_date, initial_balance) → bool`** : met à jour ces champs de structure sur le compte existant ; met `needs_typing: false`. Ne touche pas `target` (reste `set_account_target`) ni `total_deposits`.

`set_account_envelope` et `set_account_target` restent (bannière de typage dashboard + objectif inline).

## Volet 2 — Création (UI contextuelle)

- **`AccountForm`** (composant) : modale de création. Props : `section: "investissements" | "livrets"` (filtre la liste de types) + callbacks. Champs : **Libellé** (requis), **Type** (déroulant `ENVELOPE_LABELS` filtré par section), **Objectif** (optionnel, défaut 0), **Date d'ouverture** (affichée seulement pour les types datés — réutiliser la logique `DATED_TYPES` d'`EnvelopeEditModal`), et **Solde actuel** (uniquement si `section === "livrets"`). Anti-double-submit. À la validation : `invoke("add_account", …)` → récupère l'`Account` → `reload()` → `navigate("/comptes/" + created.id)`.
  - Types par section : invest = `pea, pea_pme, cto, per, pee, assurance_vie` ; livrets = `livret_a, ldds, lep, pel, other`.
- **Boutons « + Nouveau compte »** : en bas de `InvestissementsPage` (`section="investissements"`) et `LivretsPage` (`section="livrets"`), ouvrant `AccountForm`.

## Volet 3 — Édition (modale unifiée sur la page détail)

- **`AccountEditModal`** (composant) : le ✎ de l'en-tête de `ComptesDetailPage` (aujourd'hui « Modifier l'enveloppe fiscale ») devient **« Éditer le compte »** et ouvre cette modale. Champs : **Libellé**, **Type d'enveloppe**, **Date d'ouverture** (types datés), et **Solde actuel** (uniquement pour les comptes non-investissement). Validation : `invoke("update_account", …)` → `reload()`.
  - Pour un compte d'investissement (pas de champ solde), `update_account` est appelé avec l'`initial_balance` **actuel inchangé** (le cash se corrige via CashEditor « Corriger »).
  - Le bouton « renseigner la date d'ouverture » de la ligne maturité ouvre aussi `AccountEditModal`.
  - Sur la page détail, `AccountEditModal` **remplace** `EnvelopeEditModal`. `EnvelopeEditModal` **reste** utilisé par `EnvelopeTypingBanner` (typage des comptes non typés au dashboard).
- L'**objectif reste éditable en inline** (✎/✕) là où la barre de progression s'affiche — inchangé.

## Volet 4 — Relocalisation des ajouts + retrait de la modale globale

- **Opération (entry)** : sur la page détail d'un compte **non-investissement** (livret/autre), un bouton **« + Opération »** ouvre `EntryForm` **scopé à ce compte** (`accounts={[account]}`). Les comptes d'investissement n'en ont pas besoin (CashEditor + positions couvrent déjà les écritures).
- **Bien immobilier** : un bouton **« + Ajouter un bien »** sur `ImmobilierPage` ouvre `PropertyForm`.
- **Onglet « Paramètres »** (devise) du `TabbedForm` : **supprimé** (redondant avec la page Réglages).
- **Modale « Ajouter » globale** : une fois Épargne + Immobilier + Paramètres relocalisés, retirer le bouton **`+ Ajouter`** de la sidebar, la prop `onAddClick` (Sidebar → AppShell → App), l'état `modalOpen`, l'`EntryFormModal` global et le `TabbedForm`. Les composants `EntryForm` et `PropertyForm` **survivent** (montés en contextuel).

## Tests

- **Rust** : `tests/account_management.rs` — `add_account` (id non vide/unique, champs + défauts corrects, compte présent après reload), `update_account` (champs mis à jour, `needs_typing` remis à false, renvoie false si id inconnu).
- **TS** :
  - `AccountForm` : invest → pas de champ solde, création appelle `add_account` (initial_balance 0) puis navigate ; livret → champ solde présent, `add_account` avec le solde ; type filtré par section ; date d'ouverture conditionnelle aux types datés.
  - `AccountEditModal` : champs pré-remplis, `update_account` appelé ; solde présent seulement pour non-invest ; remplace l'ouverture de l'enveloppe sur la page détail.
  - `InvestissementsPage`/`LivretsPage` : bouton « + Nouveau compte » présent.
  - `ImmobilierPage` : bouton « + Ajouter un bien » présent.
  - `ComptesDetailPage` : compte non-invest montre « + Opération » ; compte invest ne le montre pas.
  - `Sidebar` : plus de bouton « Ajouter ».
  - `TabbedForm` (s'il survit transitoirement) / App : la modale globale n'existe plus.

## Mobile / hors-périmètre

- Marche sur mobile (parité écriture en place) : `add_account`/`update_account` auront leurs routes web + dispatch.
- **Hors périmètre** : le **YTD dashboard** (lot séparé, exploite `account_history`/snapshots) ; le **wizard first-run** (lot C) ; le **tour explicatif** (lot A) ; le fix **PER déductible via CashEditor** (régression latente du lot porte-monnaie : un versement PER passe par CashEditor qui force `deductible:false` → à corriger séparément).
- Pas de sélecteur de **couleur** (champ `color` vestigial — dérivé de la section).

## Notes

- `latest_balance` retombe sur `initial_balance` quand il n'y a pas d'écriture → un livret créé avec un solde actuel l'affiche immédiatement ; un compte d'invest créé à 0 affiche 0 puis grandit via positions/cash.
- id généré en `Uuid::new_v4()` (cohérent avec entries/positions ; les seedés gardent leurs slugs « pea », « livret-a »).
