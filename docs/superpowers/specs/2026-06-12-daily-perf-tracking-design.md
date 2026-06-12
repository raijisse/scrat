# Suivi quotidien de la performance (sous-projet B) — Design

**Date** : 2026-06-12
**Statut** : validé par Régis (brainstorm complet, toutes sections approuvées)

## Objectif

Remplacer la courbe mensuelle grossière du dashboard par une **courbe quotidienne** du patrimoine net, et rendre le **KPI de performance sensible à la période** sélectionnée (1M/3M/1A/Tout). Périmètre : dashboard d'abord ; les pages de détail viendront plus tard. La perf ne concerne que les comptes **Actions & Fonds** (section `investissements`) — jamais les livrets ni l'immobilier (présents dans la courbe, exclus de la perf).

## Décisions structurantes (validées)

1. **Sémantique de la perf** : gain net des versements.
   `gain_€(fenêtre) = V_fin − V_début − versements(fenêtre)` ; `gain_% = gain_€ / V_début`.
   Les dividendes (cash, capitalisés, DRIP) comptent comme de la perf — comportement voulu.
   « Tout » = calcul lifetime actuel (`gain / total versé`), strictement inchangé.
2. **Portée** : le graphe héros du dashboard devient quotidien. Détail des comptes plus tard.
3. **Quantités futures** : event log léger `shares_history` daté sur `Position` — on n'historise que ce que Yahoo ne connaît pas (les quantités) ; les cours sont délégués à Yahoo, refetchables rétroactivement.
4. **Passé (avant la feature)** : courbe **ancrée** sur les saisies existantes — entre deux ancres, la forme suit l'indice de prix Yahoo des positions actuelles, recalée affinement pour passer exactement par les ancres.
5. **KPI lié aux onglets du graphe** : un seul sélecteur de période pilote graphe + KPI perf + delta (comportement Finary).
6. **Nudge achat** (anti-perf-fictive) : à l'augmentation des parts, 3 radios — versement / cash du compte / dividendes-rien. Remplace la discipline implicite par une question au moment exact de l'ambiguïté. Pas de ledger buy/sell façon Wealthfolio (écarté : friction + changement de nature de Scrat).
7. **Dividendes (est.)** : brique optionnelle finale, **affichage seul** (jamais injectés dans la valorisation/perf — donnée brute à l'ex-date, approximative). Droppable si B s'allonge.

## 1. Modèle de données

`storage.rs` — une seule modification de structure :

```rust
pub struct Position {
    // champs existants inchangés (id, account_id, ticker, label, shares, avg_cost)
    #[serde(default)]
    pub shares_history: Vec<SharesAt>,
}

pub struct SharesAt {
    pub date: NaiveDate,
    pub shares: f64,
}
```

- À chaque `add_position` / `update_position` où `shares` change : append `{date: aujourd'hui, shares}`.
- `shares_at(date)` : dernier événement ≤ date ; aucun → mécanisme d'ancrage du passé.
- **Migration** : `#[serde(default)]` suffit (historique vide au chargement). Au premier accès en écriture, chaque position existante reçoit un événement initial `{aujourd'hui, shares}`. Pas de script, pas de backup.
- `avg_cost` non historisé (sert à l'affichage de plus-value par ligne, pas à la valorisation).
- Pas de nouvelle DB : les quantités datées vivent dans les JSON iCloud existants.

## 2. Algorithme — `history.rs` (nouveau module Rust, fonctions pures)

`compute_history(data, prices, today) -> (Vec<DailyPoint>, PeriodPerf)` pour chaque jour J de la première saisie à aujourd'hui :

**Comptes Actions & Fonds** = positions + cash :
- **Zone « futur »** (J couvert par `shares_history`) : `Σ shares_at(J) × clôture(J)` + cash interpolé linéairement entre les `Entry`.
- **Zone « passé »** : ancres = `portfolio_snapshots` fin de mois existants (+ valeur live en dernière ancre). Entre deux ancres `(d1,v1)`, `(d2,v2)` : indice de prix `I(J)` des positions actuelles, recalé affinement :
  `v(J) = v1 + (I(J) − I(d1)) × (v2 − v1) / (I(d2) − I(d1))`.
  Indice plat ou indisponible → interpolation linéaire (la courbe passe toujours par les ancres ; l'approximation ne vit qu'entre elles).
- **Positions sans ticker Yahoo** (fonds euros, poches opaques) : interpolation de solde, comme un livret.

**Livrets** : interpolation linéaire entre saisies mensuelles. **Immobilier** : idem entre `property_updates`.

**Jours sans cotation** (week-ends/fériés) : forward-fill de la dernière clôture.

**Perf par fenêtre** (1M/3M/1A glissants + Tout) : formule du §Décisions, sur les comptes invest uniquement ; `versements(fenêtre)` = Σ `Entry.contribution` des comptes invest datés dans la fenêtre. Limite assumée : un versement non saisi compte comme perf (le nudge §6 réduit ce risque).

## 3. Cache des cours & dividendes

- **Fichier** : `price_history.json` dans `app_data_dir` Tauri (local machine, **hors iCloud** — donnée publique reconstructible, pas de sync, pas de conflit multi-machines).
- **Structure** : `ticker → BTreeMap<date, clôture>` + `ticker → Vec<{date, montant}>` (dividendes, même réponse Yahoo via `response.dividends()`).
- **Fetch incrémental** (dans `get_all_data`) : par ticker, ne demander que `[dernière date cachée + 1 … aujourd'hui]` ; premier passage depuis la première saisie. Les clôtures passées sont immuables → pas d'invalidation, pas de TTL.
- **Cours du jour** : reste servi par le cache mémoire 60 s existant de `quotes.rs` (l'un gère l'immuable, l'autre le vivant).
- **Dégradation** : Yahoo KO / hors-ligne → servir le cache ; plage manquante → interpolation linéaire entre ancres. Le dashboard ne bloque jamais sur le réseau.

## 4. `DashboardData` & UI

Rust — `compute_history()` rejoint la famille `compute_projection`/`compute_maturities` dans `get_all_data` ; la vue iPhone (web server `/api/all/{profile}`) hérite de la parité gratuitement :

```rust
history: Vec<DailyPoint>,   // { date, total } — patrimoine net quotidien
period_perf: PeriodPerf,    // { m1, m3, y1, all: { gain_eur, gain_pct } } — invest only
```

UI (`DashboardPage` + `Hero`) :
- **Héros fusionné** : `NetWorthAreaChart` en arrière-plan du héros (couche absolue, dégradé s'estompant vers le haut pour la lisibilité des chiffres), KPIs par-dessus, `PeriodTabs` intégrés au coin, héros agrandi (réf. Finary/Revolut/Wealthfolio). La section graphe séparée disparaît.
- **Un sélecteur pilote tout** : graphe découpé par dates (plus de `.slice(-n)` mensuel), KPI perf lit `period_perf[période]`, « +X ce mois » devient « +X sur la période ». Toggle %⇄€ (`PerfUnitContext`) inchangé — les deux valeurs sont exposées.
- **« Tout »** : série complète, sous-échantillonnée en hebdo au-delà de ~1 500 points.
- **Doublon supprimé** : la section standalone « Projections au rythme actuel » (`DashboardPage.tsx:190-201`) saute — `UltimateTargetCard` affiche déjà les mêmes jalons en interne.
- **Nudge achat** : dans la modal position, quand les parts augmentent → « Financé comment ? » 3 radios : nouveau versement (crée l'Entry contribution), cash du compte (ajuste le solde cash — corrige aussi le double comptage cash+positions), dividendes réinvestis/rien (aucune écriture). Desktop-only.
- **Brique optionnelle finale** : « Dividendes reçus (est.) » en affichage sur la page Investissements — gross, ex-date, jamais dans la valorisation.

## 5. Tests & invariants

- **Rust** (`history.rs`, pur, zéro réseau) : le recalage affine passe par les ancres ; dégénérescence en linéaire (indice plat/absent) ; `shares_at` ; forward-fill ; perf par fenêtre avec/sans versements ; fusion incrémentale du cache (fetcher injecté).
- **TS** (vitest co-localisés) : liaison période → graphe + KPI + delta ; les 3 branches du nudge produisent les bons appels ; rendu héros avec overlay.
- **Invariant explicite** : « Tout » = exactement la perf lifetime actuelle (aucun changement de comportement existant).
- **Invariant données** : positions existantes sans `shares_history` chargent et se comportent comme avant tant qu'aucune édition n'a lieu.

## Hors périmètre

- Pages de détail des comptes en quotidien (plus tard, réutilisera `compute_history` par compte).
- Perf/forecast sur les livrets (décision phase 2).
- Conversion de devises : v1 suppose des tickers cotés en EUR (limitation notée).
- Ledger transactions buy/sell (écarté).
