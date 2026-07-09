# Répartition par classes d'actifs — Design

**Date** : 2026-07-09
**Statut** : validé (brainstorm), en attente de plan d'implémentation

## Objectif

Afficher sur le Dashboard la répartition du patrimoine par classes d'actifs réelles
(et non par enveloppe fiscale) : un donut + légende avec montant et pourcentage par
classe. V1 = répartition actuelle uniquement, pas de répartition cible.

## Décisions actées

| Sujet | Décision |
|---|---|
| Granularité | Classes d'actifs réelles, dérivées automatiquement + override manuel (hybride) |
| Taxonomie | 9 classes : Actions, Obligations, Fonds euros, Monétaire, Cash, Immobilier, Crypto, Or/Matières premières, Private equity |
| Emplacement | Section du Dashboard (pas de page dédiée) |
| Cible | Non — actuel seulement (itération future possible) |
| Architecture | Calcul backend, exposé dans `DashboardData` via `get_all_data` (option A) |

## Modèle de données

### Nouveau type `AssetClass`

Enum Rust (dans `storage.rs`, à côté d'`EnvelopeType`) + union TypeScript (`types.ts`),
sérialisée en snake_case :

`stocks` · `bonds` · `funds_euro` · `money_market` · `cash` · `real_estate` ·
`crypto` · `commodities` · `private_equity`

### Champs d'override (tous deux `Option<AssetClass>`, `#[serde(default)]`, aucune migration)

- `Position.asset_class` — classe du titre. `None` = dérivation auto.
- `Account.asset_class` — classe du **solde non investi** du compte (ou du compte
  entier s'il n'a pas de positions). Couvre les comptes suivis en solde seul
  (ex. compte crypto, FCPR).

Deux commandes dédiées `set_position_asset_class` / `set_account_asset_class`
(idiome `set_account_target` / `set_account_envelope`) posent ou effacent
l'override (`None` = retour à l'auto). Les flux `update_*` existants ne touchent
jamais ce champ — aucun risque d'écraser un override au passage.

## Règles de dérivation automatique

La logique vit en Rust, à côté de `EnvelopeType::category()` (`storage.rs:72-83`).
Précédence : override explicite > règle automatique > « À classer ».

Convention du codebase (`net_worth.rs:33-35`, `projection.rs:57-61`) : le solde
saisi (`storage::latest_balance`) est le **cash hors titres** ; la valeur du
portefeuille s'ajoute par-dessus. Chaque compte contribue donc :
- sa **part cash** = `latest_balance` (classée par override compte, sinon règle d'enveloppe) ;
- ses **positions valorisées** (classées par override position, sinon Actions).

Une part cash ≤ 0 est ignorée (ni tranche, ni entrée « À classer »).

| Élément | Classe automatique |
|---|---|
| Position avec ticker | **Actions** (override par position pour ETF obligataire, ETC or, ETN crypto…) |
| Livret A, LDDS, LEP, PEL (solde) | Monétaire |
| Assurance-vie (part cash) | Fonds euros |
| PEA, PEA-PME, CTO (part cash) | Cash |
| Bien immobilier | Immobilier, en net : (valeur estimée − CRD) × quote-part (convention du patrimoine net existant) |
| PER, PEE, Other (part cash sans override) | **À classer** — pas de devinette |

Principe : tout ce qui n'a pas de règle fiable atterrit dans « À classer » et invite
l'utilisateur à poser l'override (même philosophie que `needs_typing`). Une fois
l'override posé, l'élément rejoint sa classe.

## Agrégation backend

Nouveau bloc dans `DashboardData` (`commands/mod.rs`, `get_all_data`) :

```rust
pub struct Allocation {
    pub slices: Vec<AllocationSlice>,        // une par classe non vide, triées par montant décroissant
    pub unclassified: Vec<UnclassifiedItem>, // éléments en attente d'override
    pub total: f64,                          // patrimoine total (immobilier net et « À classer » inclus)
}
pub struct AllocationSlice {
    pub asset_class: AssetClass,
    pub amount: f64,
    pub pct: f64,                            // amount / total
}
pub struct UnclassifiedItem {
    pub id: String,
    pub kind: UnclassifiedKind,              // Account | Position
    pub label: String,
    pub amount: f64,
}
```

Le calcul réutilise ce que `get_all_data` assemble déjà : soldes courants, portfolios
valorisés depuis le cache de quotes (`build_portfolio_from_cache`), dernière
estimation immobilière. `unclassified` est une liste à part (pas une tranche) pour
donner au front la granularité élément-par-élément nécessaire au quick-classify ;
la tranche grise du donut est `sum(unclassified)` côté front.

## UI

Nouveau composant `AssetAllocationCard` sur le Dashboard :

- **Donut recharts** (même patron que `GeoDonut.tsx`) + légende : pastille couleur,
  libellé FR, montant, pourcentage.
- Montants rendus via `useMoney()` (respect du mode privacy — jamais
  `formatCurrency()` direct).
- Classes vides masquées ; **palette de couleurs fixe par classe** (l'ordre des
  tranches suit les montants, les couleurs non).
- Tranche grise **« À classer »** dépliable : liste les `UnclassifiedItem` avec un
  sélecteur de classe inline (quick-classify) qui appelle
  `update_account`/`update_position` avec `asset_class`.
- Carte masquée si le total est nul.

Override permanent (reclasser un élément déjà classé par défaut) :
- sélecteur « Classe d'actif » optionnel dans le formulaire d'édition de position
  (ComptesDetailPage) ;
- idem dans la modale d'édition de compte.

Le composant est du React pur partagé : il s'affiche sur le Dashboard desktop et
dans le shell mobile iOS sans travail spécifique.

## Cas limites

| Cas | Traitement |
|---|---|
| Quote indisponible (`market_value = null`) | Repli sur le prix de revient (`shares × avg_cost`) |
| Part cash nulle ou négative | Ignorée (ni tranche, ni entrée « À classer ») |
| Patrimoine total = 0 | Carte masquée |
| Multi-devises | Hors scope : mêmes montants que le reste de l'app ; le fix du bug connu (`portfolio.rs:41`) bénéficiera mécaniquement à la répartition |
| Ancien `data.json` sans les nouveaux champs | `#[serde(default)]` → `None` |
| Cache offline iOS avec ancien `DashboardData` | Champ TS `allocation?` optionnel + guard → carte absente, pas de crash |

## Tests

- **Rust** (`src-tauri/tests`, `SCRAT_DATA_DIR` en répertoire temporaire par test) :
  - précédence des overrides (position > défaut ; compte pour la part cash) ;
  - fonds euros AV = part cash ; cash PEA ; part cash ≤ 0 ignorée ;
  - PER sans override → `unclassified` ;
  - immobilier net = (valeur − CRD) × quote-part ;
  - somme des `pct` = 100 (« À classer » inclus) ;
  - repli sur prix de revient quand la quote manque.
- **Front** : rendu pur, pas de logique métier — vérification visuelle via le
  harnais Playwright existant (invoke mocké) : donut, légende, tranche « À classer »,
  quick-classify.

## Hors scope (explicitement)

- Répartition cible et écarts de rééquilibrage.
- Page dédiée / drill-down par classe.
- Détection automatique de la classe d'un ticker (ISIN, nom du fonds…) — le défaut
  « Actions » + override suffit.
- Correction multi-devises (chantier séparé déjà identifié).
