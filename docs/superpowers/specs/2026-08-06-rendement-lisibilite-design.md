# Rendement — lisibilité v2 (présentation money-weighted) — design

**Date :** 2026-08-06
**Statut :** design validé (panel 7 experts + arbitrages utilisateur), prêt pour plan d'implémentation.

## Contexte & problème

Le rendement XIRR (livré 2026-08-05, commits `3565d97..11cc28a`) est **calculé juste** mais son **affichage induit en erreur sur historique court**. Avec ~2 mois de données : `35,4 %/an` s'affiche **à l'identique** sur 3M / 1A / Tout (les fenêtres se ramènent toutes à la première date → mêmes flux → même taux) → semble cassé ; c'est un gain de `5,8 %` sur 2 mois **extrapolé ×5,4**, montré **sans caveat** sur 1A/Tout ; jusqu'à **5 %/€** cohabitent ; le toggle Annualisé/Cumulé × les onglets de période multiplient les lectures.

Un panel de 7 experts (PM, UX, gestion de patrimoine, statistique, finance comportementale, rédaction FR, data-viz) a convergé **7/7**. Réf : Artifact `a378fbba` (maquette avant/après).

## Principe directeur

« Annualisé » et « Cumulé » **ne sont pas deux métriques** : c'est le **même taux money-weighted `r`**, deux présentations — cumulé = `(1+r)^T − 1` (gain total sur la période), annualisé = `r` (rythme par an). Règle d'honnêteté : **annualiser un span < 1 an = extrapolation trompeuse** (GIPS l'interdit) ; **annualiser un span ≥ 1 an = CAGR légitime et additive**.

## Objectifs (les décisions du panel)

1. **Défaut = cumulé, partout** — le titre est le *gain réel sur la période* (€ + %).
2. **Annualisé (« ≈ X %/an ») = ligne SECONDAIRE muette**, affichée **uniquement si le span réel > 1 an** (donc « Tout » pluriannuel). Sinon **absent**. Sur 1A / span ≈ 1 an : **absent** (redondant, cumulé ≈ annualisé).
3. **Supprimer le toggle Annualisé/Cumulé** (+ l'état `localStorage["scrat.return.mode"]`, le type `ReturnMode`, le helper `isShortPeriod`). C'est un remplacement de l'itération X4 (livrée la veille).
4. **Afficher le span réel** à côté du rendement, **toujours** (« depuis le 28 mai · 2 mois », « · 3 ans »). Corrige aussi le libellé de période masqué par X4.
5. **Marquer les onglets « clampés »** — un onglet 1M/3M/1A dont la fenêtre nominale dépasse l'historique (span réel < fenêtre) reçoit un marqueur (point) + une barre de couverture hachurée. « Tout » n'est jamais marqué (c'est la baseline).
6. **Caveat span-aware** — ligne calme (réutilise `.hero-net-note`) quand le span réel < 1 an. Reformulée (plus d'extrapolation à excuser puisqu'on n'affiche plus de %/an) : « Basé sur ~N mois de recul ».
7. **« Cette année »** : garder « + X € épargnés » ; **couper la perf % YTD** (3ᵉ redite du rendement).
8. **FR clair + précision honnête** : cumulé à **1 décimale** ; annualisé **arrondi à l'entier**, préfixe « ≈ ».
9. **Par compte (ComptesDetailPage)** : mêmes règles (titre cumulé + span ; annualisé secondaire seulement si le span du compte > 1 an ; pas de toggle ; pas de lecture du mode persisté).

## Comportement par onglet

| Onglet | Span réel | Titre (défaut) | Ligne secondaire « ≈ X %/an » | Onglet marqué clampé |
|---|---|---|---|---|
| 1M / 3M | < 1 an | Cumulé (« +5,8 % ») | ❌ | ✅ si span < fenêtre |
| 1A | = 1 an (données ≥ 1 an) | Cumulé (« +8,0 % ») | ❌ (cumulé ≈ annualisé) | ✅ si données < 1 an |
| Tout | ≈ 1 an | Cumulé | ❌ | — |
| Tout | > 1 an (multi-années) | Cumulé (« +26,0 % ») | ✅ « ≈ +8 %/an » | — |

## Architecture

### Backend (`src-tauri/src/history.rs`)
- Ajouter `return_span_days: Option<i64>` à `PerfStat`. Le calcul XIRR **n'est pas modifié** ; on expose seulement le span sous-jacent.
  - Dans la closure `window_perf` : `return_span_days = Some((today - w_start).num_days())` quand un rendement est calculé.
  - Dans `account_returns` : `Some((today - grounded).num_days())`.
  - La greffe « all » (`window_perf(start)`) porte déjà le span (celui de `start`).
- `PeriodPerf`/`DashboardData` inchangés (span voyage dans `PerfStat`).

### Frontend
- `src/utils/chartSeries.ts` : **retirer** `ReturnMode`, `formatReturn(stat, mode)`, `isShortPeriod`. **Ajouter** :
  - `returnSpanDays(stat)` / `returnSpanLabel(stat)` → « 2 mois », « 3 ans ».
  - `isShortSpan(stat)` = `span_days != null && span_days < 365`.
  - `showAnnualized(stat)` = `span_days != null && span_days > 365 && return_annualized != null`.
  - `formatCumulative(stat)` → « +5,8 % » (1 décimale, virgule) ; `formatAnnualized(stat)` → « ≈ +8 %/an » (entier).
- `src/components/Hero.tsx` : retirer toggle + `returnMode` + `localStorage` ; titre = `+€ · +cumulé %` + **span toujours affiché** ; ligne secondaire annualisée si `showAnnualized` ; caveat si `isShortSpan` ; `period` déjà en prop.
- `src/components/PeriodTabs.tsx` : prop optionnelle `clampedPeriods?: Set<Period>` (ou `isClamped?: (p) => boolean`) → marqueur (point) + barre de couverture. Rétro-compatible (sans la prop = comportement actuel).
- `src/pages/DashboardPage.tsx` : calculer l'ensemble clampé depuis `periodPerf[periodKey(p)].return_span_days` vs la fenêtre nominale (1M=30, 3M=90, 1A=365 j ; Tout jamais clampé) ; passer à `PeriodTabs` ; **couper la perf % YTD** (garder `ytdSavings`).
- `src/pages/ComptesDetailPage.tsx` : titre cumulé + span ; annualisé secondaire si span compte > 1 an ; retirer la lecture de `scrat.return.mode`.
- `src/types.ts` : `PerfStat` gagne `return_span_days?: number | null`.
- **Nettoyage** : supprimer la clé `scrat.return.mode`, le CSS `.hero-returnmode`, `ReturnMode`, `isShortPeriod`.

## Tests
- **Rust** : `return_span_days` correct sur une fenêtre (window_perf) et par compte ; cohérent avec les fixtures existantes (~2 mois → span ≈ 60 j ; multi-années → span > 365).
- **Front (vitest)** : helpers (`isShortSpan`, `showAnnualized` frontières 364/365/366 j, `returnSpanLabel`, format cumulé 1 déc / annualisé entier « ≈ ») ; Hero (pas de toggle ; titre cumulé ; annualisé **seulement** si multi-années ; caveat si span court ; span toujours affiché) ; PeriodTabs (marqueur clampé) ; DashboardPage (perf % YTD coupée, épargnés gardés) ; ComptesDetailPage (cumulé + span, annualisé si span compte > 1 an).

## Décisions confirmées
- **Seuil = 1 an (365 j)**, aligné GIPS (utilisateur a tranché vs 6 mois).
- **Cumulé = titre partout ; annualisé = secondaire, multi-année seulement.**
- Suppression du toggle (cette v2 remplace l'itération X4 du 2026-08-05).

## Non-objectifs
- Le **calcul** XIRR n'est pas touché (on ajoute seulement `return_span_days` + on change la présentation).
- Pas de benchmark, pas de TWR, pas de XIRR par classe d'actif (inchangé).
- Pas de réintroduction d'un accès manuel au %/an sur historique court (décision assumée : sous 1 an, il n'apparaît pas du tout).
