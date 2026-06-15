# YTD dashboard (épargne + perf de l'année) — Design

**Date** : 2026-06-15 · **Statut** : validé (brainstorm complet)

## Contexte

Le « solde initial » servait à Régis d'indicateur perso pour estimer ce qu'il avait épargné sur une année civile (cf. lot B+ où on l'a retiré comme notion de perf). On le remplace par un vrai **YTD** calculé depuis les données quotidiennes (`account_history`/snapshots) + les écritures, affiché sur le dashboard : **ce que j'ai épargné cette année** + **la perf de l'année**.

## Décisions de design (validées)

- **Deux mesures**, de définitions distinctes (chacune dans sa def naturelle) :
  - **Épargne YTD** = `Σ contributions` (net : versements − retraits) sur l'année civile, **tous comptes**. « Combien j'ai mis de côté cette année. »
  - **Perf YTD** = gain de marché **des comptes d'investissement uniquement**, depuis le 1er janvier (hors versements). Type « rendement YTD ».
- **Placement** : une **ligne discrète sous la ligne de perf du héros**, **étiquetée** (parce qu'elle mêle € d'épargne et % de perf — à ne pas confondre avec la ligne de perf principale qui est « € · % » d'une même chose).
- **Perf YTD = backend** (clé `ytd` sur `PeriodPerf`), pas de re-dérivation frontend (qui rejouerait les bugs corrigés : amplification, −10,9 %).
- **Année partielle (2026)** : le suivi a démarré en cours d'année → la perf YTD part du début d'historique dispo (même honnêteté que les autres fenêtres) ; l'épargne YTD ne compte que les écritures enregistrées. Assumé.

## Volet 1 — Backend : clé `ytd` sur `PeriodPerf`

- Ajouter `ytd: Option<PerfStat>` à la struct Rust `PeriodPerf` (à côté de `m1`/`m3`/`y1`/`all`).
- Dans `compute_history` (Rust, famille `compute_projection`/`history.rs`), calculer `ytd` sur la fenêtre **[1er janvier de l'année de `today`, `today`]** avec **exactement la même fonction de perf par fenêtre** que `m1`/`m3`/`y1` (ΔV − versements nets sur la fenêtre, sur l'historique groundé). `None` quand il n'y a aucun compte d'investissement (comme les autres fenêtres). Si le 1er janvier précède le début de l'historique dispo, la fenêtre démarre au début dispo (comportement identique aux autres fenêtres).
- Ajouter `ytd: PerfStat | null` au type TS `PeriodPerf`.
- Parité Tauri/web : `period_perf` voyage déjà dans `DashboardData` (`/api/all`) → la clé `ytd` suit automatiquement, rien à router.

## Volet 2 — Frontend : épargne YTD

Dans `DashboardPage`, calculer `ytdSavings = Σ entries.contribution` pour les écritures dont `date >= "${année courante}-01-01"` (net des retraits, tous comptes). Ajouter `entries` au destructure `useAppData`. `année courante` = `new Date().getFullYear()`.

## Volet 3 — Hero : la ligne YTD discrète

`Hero` gagne deux props : `ytdSavings?: number` et `ytdPerf?: PerfStat | null` (= `periodPerf?.ytd`). Sous la ligne de perf existante (`.hero-sub`), rendre une petite ligne `.hero-ytd` **étiquetée** :

- Si `ytdPerf` présent : `Cette année : +8 400 € épargnés · +3,2 % de perf` — l'épargne en € (signe + couleur selon signe), la perf en % (signe + couleur). Les libellés « épargnés » / « de perf » lèvent l'ambiguïté.
- Si `ytdPerf` null (pas d'investissement) : `Cette année : +8 400 € épargnés` (épargne seule).
- **Masquée** si rien à montrer (`ytdSavings === 0` ET `ytdPerf` null/absent).

Formatage : `money()` pour l'épargne (respecte le mode confidentialité) ; le % via `toFixed(1).replace(".", ",")` comme la ligne de perf existante.

## Tests

- **Rust** : un test `compute_history` qui, sur un historique d'invest traversant le 1er janvier, renvoie un `period_perf.ytd` non nul cohérent (ΔV − versements sur la fenêtre de l'année) ; `ytd` = `None` sans compte d'investissement. (Réutilise le harnais des tests history existants.)
- **TS** : `DashboardPage` —
  - calcule l'épargne YTD = Σ contributions de l'année (un fixture avec une écriture de l'année + une de l'an dernier → seule celle de l'année compte) ;
  - la ligne « Cette année » affiche l'épargne € + la perf % quand `periodPerf.ytd` existe ;
  - épargne-seule quand `periodPerf.ytd` est null ;
  - masquée quand épargne 0 et pas de perf YTD.

## Composants / fichiers

- **Modifier** `src-tauri/src/history.rs` (struct `PeriodPerf` + calcul `ytd` dans `compute_history`) + le test associé.
- **Modifier** `src/types.ts` (`PeriodPerf.ytd`).
- **Modifier** `src/components/Hero.tsx` (+ `.css`) — props `ytdSavings`/`ytdPerf` + la ligne `.hero-ytd`.
- **Modifier** `src/pages/DashboardPage.tsx` — calcul `ytdSavings` + passage des props au `Hero`.
- **Tests** : `src-tauri/src/history.rs` (ou tests history), `src/pages/__tests__/DashboardPage.test.tsx`.

## Hors périmètre

- Le **tour explicatif (lot A)**.
- Pas de sélecteur d'année (YTD = année civile courante uniquement).
- Pas de YTD par compte (dashboard global seulement).

## Notes

- Épargne YTD = tous comptes (livrets + invest), net. Perf YTD = invest uniquement (def du modèle de perf de l'app). Le léger écart de périmètre est voulu (chaque chiffre dans sa def naturelle).
- La struct exacte de `PeriodPerf`/`PerfStat` et la fonction de perf par fenêtre sont dans `history.rs` ; le plan d'implémentation en donnera le code exact.
