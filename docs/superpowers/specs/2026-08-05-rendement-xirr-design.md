# Rendement XIRR (money-weighted) — design

**Date :** 2026-08-05
**Statut :** design validé en brainstorming, prêt pour revue puis plan d'implémentation

## Contexte & problème

Scrat n'a aujourd'hui **aucune métrique de rendement digne de ce nom**. Le seul indicateur de perf est `PeriodPerf`/`PerfStat` (`src-tauri/src/history.rs`) : un gain brut par fenêtre (`gain = V_fin − V_début − versements`) et un `gain_pct = gain / V_début`. C'est un gain de période approximatif, pas un rendement money-weighted comparable dans le temps ni annualisé. C'est le plus gros écart identifié vs Finary (éval 2026-08-05).

Objectif : afficher un **vrai rendement money-weighted (XIRR)**, qui reflète ce que l'argent de l'utilisateur a réellement rapporté, **timing des versements inclus** (choix produit assumé — pour un particulier qui gère lui-même, le timing fait partie de sa compétence d'allocation).

## Objectifs

- **XIRR** (taux de rendement interne annualisé sur flux datés) comme métrique de rendement, **global** et **par compte d'investissement**.
- Un **toggle Annualisé / Cumulé** pour choisir la présentation, cohérent sur toutes les périodes.
- Réutiliser les fenêtres de période existantes (m1 / m3 / ytd / 1A / Tout) et l'infra de perf déjà en place.

## Non-objectifs (décidés en cadrage)

- **Pas de benchmark / « vs indice »** (abandonné : n'apporte que la réponse « est-ce que je bats l'indice ? », hors besoin v1 ; réévaluable en v2).
- **Pas de TWR** ni de double métrique XIRR+TWR (l'utilisateur veut le money-weighted, pas de comparaison actif/passif en v1).
- Pas de XIRR par **classe d'actif** en v1 (extension possible ; le périmètre v1 = global + par compte).

## La métrique

### XIRR
XIRR = le taux annualisé `r` qui annule la valeur actuelle nette des flux :

`Σ  CF_i / (1 + r)^(days_i / 365)  = 0`

Modèle de flux **par fenêtre** (réutilise la structure de `window_perf`, `history.rs:456-467`) :
- **Flux initial** à `w_start` : `−V_début` (la valeur investie en début de fenêtre = un « apport » initial). Pour « Tout », `w_start` = date grounded ; `V_début` = 0 si le compte démarre dans la fenêtre.
- **Versements** de la fenêtre à leurs dates réelles : `−contribution` (argent qui entre dans le portefeuille = sortie côté investisseur). Source = `Entry.contribution` des comptes d'investissement (`envelope_type.is_investment()`), même filtrage que `window_perf`.
- **Flux final** à `today` : `+V_fin` (valeur actuelle = cash + titres, depuis `invest_by_date` / `account_history`).

Résolution : **bisection** sur `r ∈ [−0,999, +10]` (robuste, pas de dérivée, convergence garantie si un signe change), tolérance ~1e-7. (Newton possible mais la bisection est plus sûre sur des flux pathologiques ; à confirmer en revue.)

### Les deux vues du toggle (une seule source de vérité)
- **Annualisé** = le XIRR `r` directement (ex. `+8,0 %/an`).
- **Cumulé** = l'équivalent sur la durée réelle de la fenêtre : `(1 + r)^(T_années) − 1` où `T_années = (today − w_start)/365` (ex. sur « Tout » de 3 ans à 8 %/an → `+26 %`).

⚠️ **Décision à valider en revue** : dériver « Cumulé » du XIRR (formule ci-dessus) garantit que les deux vues se réconcilient exactement (même sous-jacent, deux présentations). L'alternative (un rendement de période Modified-Dietz calculé séparément) donnerait un chiffre légèrement différent du XIRR annualisé — moins cohérent pour un toggle. → on retient la dérivation depuis le XIRR.

### Cas limites
- **Aucun flux / pas d'historique d'investissement** → pas de XIRR (affichage « — », rien).
- **Solveur ne converge pas** (flux dégénérés, aucun changement de signe) → `None` → « — » (jamais un chiffre inventé).
- **`V_début = 0`** (compte entré dans la fenêtre) → flux initial 0, le premier versement amorce ; XIRR calculé sur les flux restants.
- **Fenêtre plus longue que les données** → clamp à la date grounded (déjà fait par `window_perf`).
- Cohérent avec le mode privacy (`useMoney`) : les % passent par les utilitaires d'affichage existants ; aucun montant brut.

## Périmètre & affichage

### Global — Hero
Le XIRR **global** (patrimoine investi agrégé) remplace/augmente le `%` du bloc perf du Hero (`Hero.tsx:70-77`), selon le toggle et la période sélectionnée. Le gain **€** (`gain_eur`) reste inchangé.

### Par compte — page détail
Le XIRR **par compte** s'affiche sur `ComptesDetailPage` (chaque enveloppe d'investissement : PEA, CTO, AV…), calculé sur la série de valeurs et les versements de ce compte (`account_history` + entries du compte).

### Toggle Annualisé / Cumulé (reco UX, agent 2026-08-05)
- **Composant** : réutiliser le pattern **`.hero-netmode`** (la pastille binaire Brut/Net\* déjà en place, `Hero.tsx:44-64`, persistée en `localStorage`) → **pas un nouveau type de contrôle**, ce qui répond à la contrainte « ne pas alourdir ».
- **Termes** : **« Annualisé » / « Cumulé »** (pas « Total » — collision avec le gain € affiché à côté).
- **Placement** : collé au chiffre de perf dans `.hero-primary`, **pas** à côté des onglets de période (`.hero-period-tabs`) — questions distinctes (*quelle fenêtre* vs *quelle version du chiffre*).
- **Note explicative** (réutilise le pattern `.hero-net-note`, `Hero.tsx:66-69`) : « Annualisé = rendement moyen par an. Cumulé = gain total sur la période affichée. »
- **Persistance** : le choix Annualisé/Cumulé est mémorisé en `localStorage` (comme Brut/Net\*).

### Avertissement période courte
Quand mode = **Annualisé** ET période ∈ {m1, m3, ytd}, afficher un caveat auto (même mécanisme conditionnel que la note Net\*) : « extrapolé sur un an à partir d'une courte période — volatile ». (On **n'interdit pas** le mode — un bouton grisé embrouille ; on légende honnêtement.)

### Notes de comportement (attendues, pas des bugs)
- Sur **1A**, Cumulé ≈ Annualisé (un rendement cumulé sur 1 an ≈ l'annualisé). Le toggle « semble ne rien faire » — normal.
- Sur **Tout** (multi-années), gros Cumulé vs Annualisé modeste — c'est l'intérêt d'offrir les deux.

### Mobile
Vit dans `.hero-primary` (déjà responsive < 700px, `Hero.css:171`). Veiller à ce que les deux pastilles (Net\* + Annualisé/Cumulé) ne fusionnent pas visuellement sur ~375px (gap / style distinct).

### Libellés (FR)
- Annualisé : `+8,0 %/an`. Cumulé : `+26 %`. Gain € inchangé.
- m1/m3/ytd en mode Cumulé : `%` de période (pas de « /an »).

## Architecture

### Backend (source du calcul)
- Calcul dans `src-tauri/src/history.rs`, à côté de `window_perf` / `compute_history` (qui produisent déjà `invest_by_date`, les versements par fenêtre, et `account_history`). Ajouter une fonction pure `xirr(cashflows: &[(NaiveDate, f64)], today) -> Option<f64>` (bisection), **unit-testable** en isolation.
- Étendre la perf exposée : soit enrichir `PeriodPerf`/`PerfStat` avec le XIRR par fenêtre, soit une nouvelle structure `ReturnStat { xirr: Option<f64> }` par période — **global** et **par compte**. Surfacé via `DashboardData` (les 2 assembleurs sont désormais dédupliqués en `build_dashboard_data`, donc un seul endroit à toucher — bon timing après C2).
- Le « Cumulé » est dérivé côté front (ou back) via `(1+xirr)^T − 1` à partir du XIRR + la durée de fenêtre.

### Frontend
- `src/utils/chartSeries.ts` (déjà le hub période → clé perf) : ajouter la logique toggle + la dérivation Cumulé + le format `%/an` vs `%`.
- `src/components/Hero.tsx` : la pastille Annualisé/Cumulé (clone de `.hero-netmode`), le rendu du XIRR global, le caveat conditionnel, la note explicative.
- `src/components/ComptesDetailPage.tsx` (ou un petit composant) : le XIRR par compte.
- `AppDataContext` : porter les nouvelles données de rendement (comme `period_perf`).

## Tests
- **Rust (pur)** : `xirr()` sur des cas connus — flux simples à rendement connu (ex. −1000 à t0, +1100 à t+1an → r≈10 %), versements multiples, cas sans convergence → None, `V_début=0`. Vérifier l'annualisation.
- **Rust** : XIRR global + par compte branchés dans `compute_history`/`build_dashboard_data` sur une fixture (réutiliser les fixtures history existantes).
- **Front (vitest)** : dérivation Cumulé = `(1+xirr)^T−1` ; format `%/an` vs `%` ; le toggle persiste ; le caveat court-terme apparaît en Annualisé+m1/m3/ytd ; masquage privacy respecté.

## Décisions à confirmer en revue
1. **Cumulé dérivé du XIRR** (`(1+r)^T−1`) plutôt qu'un Modified-Dietz séparé (cohérence des deux vues). ← retenu.
2. **Solveur = bisection** (robustesse) plutôt que Newton.
3. Structure d'exposition : enrichir `PeriodPerf` vs nouvelle structure `ReturnStat`.
