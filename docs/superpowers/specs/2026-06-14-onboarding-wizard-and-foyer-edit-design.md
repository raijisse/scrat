# Wizard first-run + édition du Foyer fiscal — Design

**Date** : 2026-06-14 · **Statut** : validé (brainstorm complet) · **Lot** : C (2e des 3 lots onboarding ; reste lot A = tour explicatif)

## Contexte

Lot B+ a livré la création/édition de comptes. Lot C = le **wizard de mise en place first-run** qui accueille un nouvel utilisateur (les 4 comptes seedés `livret-a/per/pee/pea` sont des exemples), et corrige un **trou actuel** : le foyer fiscal n'est **éditable nulle part** dans l'app (`HouseholdModal` existe — appelle `set_household` — mais n'est branché sur aucune UI ; le `FoyerPanel` sur la carte PER ne fait qu'**afficher**). Le point d'entrée d'édition a disparu lors de la refonte UI phase 2 qui a déplacé le FoyerPanel sur la carte PER.

## Décisions de design (validées)

- **Détection** : par profil. Le wizard s'affiche si **(a)** pas de flag `scrat-onboarding-done.<profil>` en localStorage **ET (b)** données = **démo non touché** : les comptes sont exactement les 4 ids seedés (`livret-a`, `per`, `pee`, `pea`), `entries` vide, aucune position, `ultimate_target` null, aucun foyer. Le (b) garantit que Régis (données réelles) n'est jamais embêté ; même logique d'« état implicite » que `NewYearBanner`.
- **Foyer fiscal éditable là où il a un impact = sur les comptes PER** (via `FoyerPanel`), **pas** une rubrique Réglages. Un seul enregistrement foyer partagé → toute modif se répercute sur tous les `FoyerPanel` (ils relisent le même foyer via `DashboardData`).
- **Skippable** : terminer OU passer pose le flag (pas de re-nag).

## Volet 1 — Détection & montage du wizard

- `showOnboarding` dérivé (dans `AppDataContext` après `reload`, à côté de `showNewYear`, ou calculé dans `App` depuis les données + localStorage) = `(b) untouched-demo` ET `!localStorage["scrat-onboarding-done." + currentProfile]`.
- Composant **`OnboardingWizard`** plein écran (overlay `position: fixed; inset: 0; z-index` sous les modales ~150 pour qu'`HouseholdModal` (z 200/201) passe au-dessus), monté dans `AppOverlays` (`App.tsx`) quand `showOnboarding`. Bloque le dashboard jusqu'à terminé/passé.
- Terminer/passer → `localStorage.setItem("scrat-onboarding-done." + currentProfile, "true")` + `reload()` → l'overlay disparaît.

## Volet 2 — Étapes du wizard (machine à états, skippables)

State machine à 4 étapes avec indicateur de progression + boutons Précédent / Suivant / Passer / Terminer.

1. **Bienvenue** — la philosophie en 2 lignes (suivi de perf + objectif qui motive). Bouton « C'est parti ».
2. **Comptes** — sous-choix d'abord : « Repartir de zéro » (→ `delete_account` sur les 4 démo, puis boucle de création) ou « Partir des exemples et adapter » (liste les 4 avec ✎ `AccountEditModal` / ✕ `DeleteAccountModal` + ajout). La création réutilise **`AccountForm`** en **variante sans navigation** (voir Volet 4) : on reste dans le wizard, le compte créé s'ajoute à la liste affichée. Bouton « Continuer ».
3. **Foyer fiscal** (optionnel) — bouton « Configurer mon foyer » ouvre **`HouseholdModal`** par-dessus le wizard (`household={null}`, `profiles` depuis `useAppData`) ; `onSaved` → `reload()`. Bouton « Passer ».
4. **Objectif long terme** (optionnel) — un **formulaire propre au wizard**, minimal : champ montant + champ date cible (optionnel) → `invoke("set_ultimate_target", { amount, targetDate })` (pas d'extraction de `UltimateTargetCard` — un petit form local évite de refactorer ce composant). Bouton « Passer » / « Terminer ».

Toutes les commandes utilisées (`delete_account`, `add_account`, `update_account`, `set_account_target`, `set_account_envelope`, `set_ultimate_target`, `set_household`) seront web-routées → le wizard marche desktop ET mobile.

## Volet 3 — Édition du Foyer fiscal sur les comptes PER (corrige le trou actuel)

- **Parité web** : router **`set_household`** (POST `/api/household/{profile}`) et **`delete_household`** (DELETE `/api/household/{profile}/{id}`) — payload + handler `web_server.rs`, fns `web-api.ts`, cases `main.tsx`. `get_households` arrive déjà via `/api/all`.
- **Affordance sur la page détail d'un compte PER** (`ComptesDetailPage`, bloc `compte-detail-foyer`) :
  - Si un foyer est associé (`perHousehold` existe) → `FoyerPanel` + un bouton **✎ « Éditer le foyer »** ouvrant `HouseholdModal` (`household={perHousehold}`).
  - Si aucun foyer → un bouton **« + Configurer mon foyer fiscal »** ouvrant `HouseholdModal` (`household={null}`).
  - `onSaved` → `reload()`. Comme le foyer est un enregistrement unique partagé, l'édition depuis n'importe quel PER se répercute sur tous les `FoyerPanel` (carte PER de chaque déclarant) et le calcul d'économie d'impôt.
- Hors PER : pas d'affordance foyer (le foyer n'a d'impact que sur la déduction PER).

## Volet 4 — Réutilisation `AccountForm` sans navigation

`AccountForm` (lot B+) navigue vers `/comptes/<id>` après création. On ajoute une prop optionnelle **`onCreated?: (account: Account) => void`** : si absente → comportement actuel (navigation, inchangé sur les pages de section) ; si fournie (wizard) → on appelle `onCreated(created)` au lieu de naviguer, puis on reset le formulaire pour enchaîner. Le wizard fournit `onCreated` pour rester et lister les comptes créés.

## Composants / fichiers

- **Créer** `src/components/OnboardingWizard.tsx` + `.css` — l'overlay plein écran + la machine à états des 4 étapes (compose `AccountForm`, `AccountEditModal`, `DeleteAccountModal`, `HouseholdModal`, et un mini-formulaire objectif LT).
- **Modifier** `src/components/AccountForm.tsx` — prop `onCreated?`.
- **Modifier** `src/AppDataContext.tsx` (ou `App.tsx`) — exposer/dériver `showOnboarding` ; `App.tsx` monte `OnboardingWizard` dans `AppOverlays`.
- **Modifier** `src/components/FoyerPanel.tsx` (ou le bloc foyer de `ComptesDetailPage`) — bouton ✎ « Éditer le foyer » ; gérer le cas « pas de foyer » avec « + Configurer ».
- **Modifier** `src/pages/ComptesDetailPage.tsx` — rendre l'affordance foyer (édit/créer) sur les comptes PER, ouvrant `HouseholdModal`.
- **Backend** : `web_server.rs` (routes + payloads + handlers `set_household`/`delete_household`), `src/web-api.ts` (`setHousehold`/`deleteHousehold`), `src/main.tsx` (dispatch). `set_household`/`delete_household`/`get_households` commandes Tauri existent déjà.

## Tests

- **Détection** : `showOnboarding` vrai sur démo-non-touché sans flag ; faux si flag posé ; faux si données touchées (une écriture, un objectif, un foyer, ou un compte non-seedé). 
- **OnboardingWizard** : navigation entre étapes ; « Repartir de zéro » appelle `delete_account` × 4 ; création via `AccountForm` reste dans le wizard (pas de navigation) ; « Passer » sur foyer/objectif ; terminer pose le flag + `reload`.
- **Foyer édit** : sur un compte PER avec foyer → ✎ ouvre `HouseholdModal` pré-rempli ; sans foyer → « + Configurer » ouvre `HouseholdModal` vide ; `onSaved` → reload. Hors PER → pas d'affordance.
- **Backend** : tests Rust déjà existants pour `set_household`/`delete_household` (vérifier) ; routes web exercées via les tests TS (mock invoke).
- **AccountForm** : `onCreated` fourni → pas de navigation, callback appelé + form reset ; absent → navigation (régression inchangée).

## Mobile / hors-périmètre

- Marche sur mobile : toutes les commandes seront web-routées (`set_household`/`delete_household` ajoutées ici).
- **Hors périmètre** : le **tour explicatif (lot A)** ; le **YTD dashboard** ; le fix **PER-déductible-via-CashEditor** ; la gestion **multi-foyers avancée** (on gère le foyer principal du PER courant ; `HouseholdModal` gère déjà 1-2 déclarants/parts).
- Le **`set_currency` non web-routé** (no-op sur mobile, trou latent du lot Réglages) n'est PAS dans ce lot — le wizard ne touche pas la devise (défaut EUR, éditable dans Réglages sur desktop).

## Notes

- Profils : le wizard et le flag sont **par profil** (chaque `data.json` a ses 4 comptes démo). Un nouveau profil revoit le wizard.
- `HouseholdModal` z-index (200/201) > overlay wizard (~150) → la modale s'affiche bien par-dessus le wizard.
