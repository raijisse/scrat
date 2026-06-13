# Page Objectifs + suppression de compte + lignes progression/perf — Design

**Date** : 2026-06-13 · **Statut** : validé (brainstorm complet, 4 volets)

## Contexte

Les objectifs (long terme + par compte) sont éparpillés/éditables au dashboard ; la section Badges
occupe un onglet peu utile ; les lignes de comptes basculent entre progression et perf via un
toggle ; et il n'existe aucune suppression de compte (comptes seedés). Régis veut centraliser les
objectifs dans un onglet dédié (ex-Badges), épurer le dashboard, voir les deux métriques d'un coup,
et pouvoir supprimer un compte depuis sa carte.

## Volet 1 — Page « Objectifs » (remplace Badges)

- Sidebar : entrée **« Badges ★ »** → **« Objectifs 🎯 »** ; route `/badges` → `/objectifs` ;
  `BadgesPage` → nouvelle `ObjectifsPage`. `BadgesPage` + `BadgesSection` supprimés.
  Les **notifications de palier + animation pièces restent** (logique `AppDataContext`, inchangée ;
  `unlock_badge`/`get_badges` backend laissés en place, inertes côté UI).
- `ObjectifsPage` contient :
  1. **Objectif long terme** : le `UltimateTargetCard` existant (déplacé du dashboard).
  2. **Objectifs court terme par compte** : le composant `AnnualObjectives` (déjà fait) déplacé ici,
     listant tous les comptes avec objectif éditable inline (**✎** fixer/modifier, **✕** retirer =
     target → 0). Pas de création/suppression de compte ici (voir Volet 4).
- `/badges` redirige vers `/objectifs` (lien obsolète). `SearchPalette`/breadcrumbs mis à jour si
  ils référencent Badges.

## Volet 2 — Dashboard épuré

- **Retirer** du `DashboardPage` : la section « Mes objectifs annuels » (`AnnualObjectives`) ET la
  section « Objectif long-terme » (`UltimateTargetCard`) — les deux migrent vers `ObjectifsPage`.
- Le dashboard garde : héros, `EnvelopeTypingBanner`, répartition par section.
- Le label héros « Vers l'objectif annuel » reste tel quel.

## Volet 3 — Lignes de comptes : progression ET perf (toggle conservé)

- Sur `InvestissementsPage` et `LivretsPage` : **supprimer le `MetricToggle`** et son
  `useMetricMode`. Chaque `AccountRow` affiche désormais **les deux métriques en même temps** :
  - progression vers l'objectif (jauge + % violet), toujours visible ;
  - perf (€ **ou** %, vert/rouge) — **une unité à la fois, togglable** via `PerfUnitContext`.
- **Le toggle %⇄€ est conservé** : cliquer **soit la perf, soit le solde €** bascule l'unité
  (`toggleUnit`). `PerfUnitContext` reste (consommé par `AccountRow`).
- `AccountRow` : retirer la prop `mode` (plus de bascule progression/perf) ; rendre solde + perf
  cliquables (stopPropagation pour ne pas naviguer). Si le compte n'a pas d'objectif (target ≤ 0),
  la jauge affiche « — » au lieu de 0 %.

```
●  PEA Croissance      9 000 €    ▓▓▓▓▓░ 78%    +1 240 €
   Régis              (clic→%/€)   objectif      perf (clic→%/€)
```

## Volet 4 — Suppression de compte (depuis la carte)

- **Backend (nouveau)** : `storage::delete_account(profile, account_id) -> Result<bool, _>` qui
  supprime en cascade, sous `write_lock` : l'`Account`, ses `entries` (account_id), ses `positions`
  (account_id), et ses `portfolio_snapshots` (clés finissant par `_<account_id>`, en réutilisant la
  validation de forme `YYYY-MM_<id>` exacte). Renvoie `true` si un compte a été retiré.
  Commande Tauri `delete_account` + cas dans l'adaptateur web (`web-api.ts` + `web_server.rs`).
- **UI** : sur `ComptesDetailPage`, action **« Supprimer ce compte »** (desktop-only, `isTauri`),
  en bas de page, discrète (texte rouge). **Confirmation inline** avant suppression (« Supprimer
  {label} et tout son historique ? Irréversible. » → Confirmer / Annuler), pattern identique à la
  suppression d'opération existante. Après confirmation : `invoke("delete_account", {accountId})`
  → `reload()` → `navigate(backPath)` (page de section).
- Foyers fiscaux non impactés (référencent le profil, pas l'account).

## Tests

- **Rust** : `delete_account` retire l'account + ses entries + positions + snapshots `_<id>`, laisse
  les autres comptes intacts, renvoie false si l'id n'existe pas.
- **TS** : `ObjectifsPage` rend long-terme + objectifs par compte ; `/badges` redirige ; le dashboard
  ne contient plus `AnnualObjectives`/`UltimateTargetCard` ; `AccountRow` affiche progression + perf
  simultanément et le clic sur solde/perf bascule l'unité ; `MetricToggle` absent des pages section ;
  suppression de compte → confirm → invoke `delete_account` + navigation.

## Hors périmètre

Création de compte (comptes seedés) ; page Settings (thème/font) et onboarding (chantiers suivants).
