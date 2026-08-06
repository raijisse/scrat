# Crypto — section dédiée & pricing — design

**Date :** 2026-08-06
**Statut :** design validé (arbitrages utilisateur : section complète · tickers EUR · auto-classement), prêt pour plan.

## Contexte & problème
Scrat ne permet pas aujourd'hui de suivre de la crypto : `search_ticker` (`quotes.rs:191`) filtre `EQUITY|ETF|MUTUALFUND` et **jette les résultats `CRYPTOCURRENCY`** → on ne peut ni chercher ni ajouter « bitcoin ». L'utilisateur veut suivre sa crypto **comme une classe/section à part** dans son patrimoine.

Bonne nouvelle — l'essentiel existe déjà : `AssetClass::Crypto` (répartition le gère, `allocation.rs`), les overrides de classe **par compte** (`Account.asset_class`, commande `set_account_asset_class`) et **par position** (commit `0d241de`), et le pipeline de cotation gère les tickers arbitraires + FX (BTC-EUR = ticker EUR direct, aucun FX requis).

## Objectifs (arbitrages)
1. **Recherche & ajout** : débloquer `CRYPTOCURRENCY` dans `search_ticker` → « bitcoin »/« BTC » cherchables ; une crypto = une `Position` normale (ticker `BTC-EUR`, quantité fractionnaire, prix moyen) dans un compte.
2. **Tickers EUR** en direct (BTC-EUR, ETH-EUR) — pas d'indirection FX (fallback FX existant si une paire manque).
3. **Auto-classement** : une position ajoutée depuis un résultat `CRYPTOCURRENCY` prend `AssetClass::Crypto` ; et le **compte** qui la reçoit est auto-marqué `asset_class = Crypto` **s'il n'a pas déjà une classe** (pour qu'il rejoigne la section).
4. **Section Crypto dédiée** (choix utilisateur) : nav sidebar (desktop + mobile) + page `/crypto` + total sur le Dashboard, **en plus** de sa tranche dans le donut de répartition (déjà gérée). Marqueur = `account.asset_class == Crypto`.
5. **Pas de nouveau `EnvelopeType`** : la crypto vit dans un compte générique `EnvelopeType::Other` (renommable « Ledger », « Binance »…). Écarté : `EnvelopeType::Crypto` (toucherait maturités/fiscalité/etc., hors périmètre).

## Non-objectifs
- Pas de connexion exchange/wallet automatique (saisie manuelle des positions, comme le reste de Scrat).
- Pas de gestion du staking/rewards, pas de fiscalité crypto (flat tax) en v1.
- Le « passif/dette » (autre proposition) reste hors périmètre de ce chantier.

## Architecture

### Backend
- **`quotes.rs:191`** : ajouter `|| q.quote_type == "CRYPTOCURRENCY"` au filtre de `search_ticker`. (Pricing : aucun changement — `fetch_quotes` gère déjà `BTC-EUR`.)
- **Auto-classement** (à l'ajout d'une position crypto) : décision d'implémentation — le front, quand le résultat de recherche est `CRYPTOCURRENCY`, (a) passe/assigne `asset_class = Crypto` à la position, et (b) appelle `set_account_asset_class(compte, Crypto)` si le compte n'a pas encore de classe. (Alternative back : un paramètre `asset_class` optionnel sur `add_position` — à trancher au plan selon la signature réelle.)

### Frontend
- **`sidebarSection`** (`src/utils.ts:45`) : passe de `(t: EnvelopeType) → "investissements"|"livrets"` à une signature **prenant le compte** (ou `envelope_type + asset_class`) et renvoyant `"investissements"|"livrets"|"crypto"`. Retourne `"crypto"` quand `account.asset_class === "crypto"` (quel que soit l'`envelope_type`). Met à jour **tous les appelants** (~6) : `AccountRow` (couleur point), `AnnualObjectives` (couleur), `AccountEditModal` (`isLivret`), `FaireLePointPage` (`isInterest`), `InvestissementsPage`/`LivretsPage` (filtres — les comptes crypto en sortent), `DashboardPage` (SECTIONS). **Effet de bord voulu** : un compte crypto (Other) ne tombe plus par défaut dans « Livrets ».
- **`CryptoPage`** : nouvelle page calquée sur `InvestissementsPage` (même `section-page.css`), filtrant `accounts` dont `sidebarSection(account) === "crypto"`. Route `/crypto` dans `App.tsx`.
- **Nav** : entrée « Crypto » dans le `Sidebar` (desktop) et la nav mobile.
- **DashboardPage `SECTIONS`** : ajouter une entrée Crypto (total = Σ soldes des comptes crypto, couleur `var(--section-crypto)`, path `/crypto`).
- **CSS** : token `--section-crypto` (violet/charte, distinct des 3 autres sections).
- **types.ts** : vérifier que `Account.asset_class` et l'enum `AssetClass` (avec `"crypto"`) sont bien typés côté front (a priori déjà, via le commit `0d241de`).

## Tests
- **Rust** : `search_ticker` renvoie désormais les résultats `CRYPTOCURRENCY` (fixture de réponse Yahoo avec un item crypto) ; l'allocation compte un compte `asset_class=Crypto` dans la tranche Crypto (test existant `allocation.rs:237` déjà là).
- **Front** : `sidebarSection` renvoie `"crypto"` pour un compte `asset_class="crypto"` et `"investissements"/"livrets"` inchangés sinon ; `CryptoPage` liste les comptes crypto ; le Dashboard affiche la section Crypto avec le bon total ; auto-classement (position + compte) à l'ajout d'une crypto.

## Décisions à confirmer en revue
1. **Auto-flag du compte en Crypto** à l'ajout d'une 1ʳᵉ crypto (compte sans classe) — vs exiger que l'utilisateur marque le compte manuellement. Retenu : auto-flag (fluide).
2. Signature de `sidebarSection` : prendre le `Account` complet (plus lisible) vs `(envelope_type, asset_class)`. Retenu : le compte.
3. Où loger l'auto-classement (front après `add_position`, vs paramètre back sur `add_position`) — à trancher selon la signature réelle de `add_position`.
