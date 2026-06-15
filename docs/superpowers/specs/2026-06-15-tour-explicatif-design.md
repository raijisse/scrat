# Tour explicatif (onboarding lot A) — Design

**Date** : 2026-06-15 · **Statut** : validé (brainstorm complet) · **Lot** : A (3e et dernier des 3 lots onboarding)

## Contexte

Les 3 lots onboarding : **B+** = gestion/création de comptes (mergé), **C** = wizard first-run qui *saisit* les données + édition du foyer (mergé), **A** = le **tour explicatif**, renvoyé « hors périmètre » dans tous les specs précédents (B+, C, YTD).

Le wizard (lot C) fait *entrer des données* ; il n'explique rien. Le tour, lui, **explique les concepts qui font la singularité de Scrat** (perf YTD, foyer fiscal → déduction PER, objectif long terme…) **en les localisant dans l'UI réelle** : à chaque étape, on pointe le vrai élément concerné. C'est la couche pédagogique manquante.

## Décisions de design (validées)

- **Job** : *concept + localisation entrelacés*. Le tour est **ancré sur l'UI réelle** (il désigne les vrais éléments en expliquant la notion), pas un carrousel de cartes abstraites.
- **Déclenchement** : démarre **automatiquement une fois** à la fermeture du wizard (lot C), **flag par profil** `scrat-tour-done.<profil>` ; **rejouable** à tout moment via un bouton **« Revoir le tour »** dans Réglages (le replay ignore le flag).
- **Format** (validé sur maquette, option « C ») : **anneau sur la cible + `scrollIntoView` + panneau fixe en bas** portant le texte et la navigation. **Pas de bulle flottante** à positionner. Découple le texte de la géométrie de la cible → robuste **mobile/iOS** et quand l'UI bouge.
- **Moteur maison, zéro dépendance** : pas de `react-joyride`/`driver.js`. Cohérent avec le repo (le wizard lot C est 100 % maison) et avec le format C (qui n'est le défaut d'aucune lib).
- **Skip gracieux** : si l'ancre d'une étape est introuvable après navigation + court timeout (ex : pas de compte PER), l'étape **se saute** sans bloquer le parcours.
- **7 étapes**, toutes **skippables**, copy **d'une phrase** chacune.
- **Pur frontend** : aucune commande Tauri/web n'est nécessaire (navigation react-router + DOM uniquement) → marche desktop **et** mobile sans web-routing, contrairement au wizard.

## Volet 1 — Le moteur de tour

- **Config déclarative** — une seule source de vérité, facile à réordonner/trimmer :
  ```ts
  type TourStep = { key: string; route: string; anchor: string; title: string; body: string };
  const TOUR_STEPS: TourStep[] = [ /* les 7 étapes, cf. Volet 3 */ ];
  ```
  `anchor` = la valeur d'un attribut `data-tour="<anchor>"` posé sur l'élément cible.
- **`TourProvider` + `useTour()`** (nouveau contexte, monté au niveau `App`) : expose `{ active, index, start(), next(), prev(), skip(), close() }` et l'étape courante.
- **Déroulé d'une étape** : `navigate(step.route)` (react-router) → **attendre que `[data-tour="<anchor>"]` soit monté** (MutationObserver sur `document.body` + timeout ~800 ms) → `el.scrollIntoView({ block: "center", behavior: "smooth" })` → ajouter la classe `.tour-ring` sur l'élément → afficher le panneau bas. Au changement d'étape, retirer `.tour-ring` de l'élément précédent.
- **Cible absente** (timeout dépassé) → on **passe à l'étape suivante automatiquement** (skip gracieux), sans afficher de panneau « cassé ».
- **State** : `active` + `index` dans le provider. `close()`/`skip()`/Terminer/Échap → `active=false` + retire l'anneau + **pose le flag** `scrat-tour-done.<profil>`.

## Volet 2 — Déclenchement & flag

- **Nouveau flag** `scrat-tour-done.<profil>` (helper dans `src/utils/onboarding.ts`, à côté de `onboardingKey`), **par profil** comme le wizard.
- **Auto-start** : c'est `OnboardingGate` qui, **à la fermeture du wizard** (Terminer **ou** Passer → quand il pose `scrat-onboarding-done.<profil>` et `reload()`), déclenche `tour.start()` **si** `!localStorage["scrat-tour-done.<profil>"]`. Les deux phases sont séquentielles avec des flags indépendants : wizard (saisie) → tour (explication).
- **Replay** : le bouton « Revoir le tour » (Réglages) appelle `tour.start()` **inconditionnellement** (ignore le flag ; ne le ré-écrit pas, il est déjà posé).
- **Pas de re-nag** : une fois le flag posé, plus d'auto-start ; un **nouveau profil** revoit le tour (chaque profil a son flag), cohérent avec le wizard.

## Volet 3 — Les 7 étapes (ordre narratif)

| # | Route | `data-tour` (ancre) | Titre | Corps (1 phrase) |
|---|-------|---------------------|-------|------------------|
| 1 | `/` | `dashboard-perf` (bloc `.hero-primary` du `Hero`) | Ta vue d'ensemble | Ton patrimoine total, ce que tu as épargné cette année et la perf depuis janvier. |
| 2 | `/` | `nav-sections` (`<nav className="sidebar-nav">`, `Sidebar`) | Rangé par enveloppe | Tes comptes sont groupés par type : Investissements, Livrets, Immobilier. |
| 3 | `/comptes/livret-a` | `add-entry` (bouton « + Opération » sur `ComptesDetailPage`) | Alimenter le suivi | Ajoute une opération sur un compte — c'est ce qui nourrit la perf. |
| 4 ★ | `/comptes/per` | `foyer-per` (bloc `.compte-detail-foyer` sur `ComptesDetailPage`) | Ton foyer fiscal compte | Sur un PER, ton foyer (parts, TMI) détermine l'économie d'impôt de tes versements. |
| 5 | `/objectifs` | `objectif-lt` (`UltimateTargetCard`) | Le cap qui motive | Ta cible long terme : ce qui donne du sens au suivi au quotidien. |
| 6 | (route courante) | `privacy-toggle` (`PrivacyToggle`) | Masquer les montants | L'œil masque tous les montants — pour montrer Scrat sans dévoiler tes chiffres. |
| 7 | `/settings` | `settings-replay` (bouton « Revoir le tour », neuf) | Et après ? | Devise, thème… et tu peux relancer ce tour ici quand tu veux. |

★ = étape à plus forte valeur (le différenciant fiscal de Scrat).

- L'étape 3 cible **`/comptes/livret-a`** (un livret = compte *cash* → affiche bien « + Opération »). Les comptes PER/PEE/PEA sont des comptes *investissement* (`sidebarSection` → `investissements`) : ils affichent « + Acheter une position », pas « + Opération » — d'où le choix d'un livret pour l'étape « alimenter ». L'étape 4 (foyer) cible **`/comptes/per`** (id seedé `per`). Si l'utilisateur a « reparti de zéro » sans ces comptes seedés → les ancres sont absentes → **étapes sautées** (skip gracieux).
- L'étape 6 ne navigue pas (le `PrivacyToggle` vit dans la `Sidebar`, visible partout) : `route` = la route courante (ne pas forcer de navigation pour cette étape).

## Volet 4 — UI / format C

- **`TourPanel.tsx` + `.css`** : panneau `position: fixed` ancré en bas (centré, largeur max ~520 px ; sur mobile, pleine largeur avec marge), z-index **sous les modales** (~150, comme l'overlay wizard) pour ne pas masquer une modale éventuelle.
- Contenu du panneau : **titre** + **corps (1 phrase)** + **indicateur** `n / total` + boutons **Précédent** (sauf étape 1) / **Passer** (ferme tout le tour) / **Suivant** (→ **Terminer** sur la dernière).
- **Anneau** : classe `.tour-ring` = `box-shadow: 0 0 0 2px <accent>, 0 0 0 6px <accent>/25 ; border-radius hérité ; transition douce`. Posée/retirée par le moteur sur l'élément `[data-tour]`.
- **Accessibilité / sortie** : `Échap` ferme le tour (= Passer) ; focus initial sur le panneau ; le panneau est `role="dialog" aria-live="polite"`. Pas de focus-trap dur (le tour ne bloque pas l'app : c'est un guide, pas une modale bloquante).
- **Pas d'overlay assombri** (choix format C) : la page reste lisible derrière, seul l'anneau attire l'œil.

## Composants / fichiers

- **Créer** :
  - `src/components/tour/TourProvider.tsx` — contexte + moteur (state, navigation, attente d'ancre, anneau, skip gracieux).
  - `src/components/tour/tour-steps.ts` — `TOUR_STEPS` (la config des 7 étapes) + le type `TourStep`.
  - `src/components/tour/TourPanel.tsx` + `TourPanel.css` — le panneau bas (format C).
- **Modifier** :
  - `src/App.tsx` — envelopper d'un `TourProvider` ; monter `<TourPanel />` à côté de `OnboardingGate`.
  - `src/components/OnboardingGate.tsx` — à la fermeture du wizard, `tour.start()` si `!scrat-tour-done.<profil>`.
  - `src/utils/onboarding.ts` — helper `tourKey(profile)` → `scrat-tour-done.<profil>`.
  - `src/pages/SettingsPage.tsx` — bouton **« Revoir le tour »** (`data-tour="settings-replay"`) → `tour.start()`.
  - **Poser les ancres `data-tour`** : `Hero.tsx` (`dashboard-perf` sur le bloc `.hero-primary`), `Sidebar.tsx` (`nav-sections` sur `<nav className="sidebar-nav">`), `ComptesDetailPage.tsx` (`add-entry` sur le bouton « + Opération », `foyer-per` sur le bloc `.compte-detail-foyer`), `UltimateTargetCard.tsx` (`objectif-lt` sur les **deux** racines `.ultimate-target-empty` et `.ultimate-target-content`), `PrivacyToggle.tsx` (`privacy-toggle` sur le bouton).

## Tests

- **Moteur** : `next`/`prev` bornés ; dernière étape → Terminer ferme + pose le flag ; `skip`/Échap ferme + pose le flag ; **ancre absente après timeout → étape suivante** (skip gracieux) ; la classe `.tour-ring` est posée sur la bonne cible et retirée au changement d'étape.
- **Déclenchement** : à la fermeture du wizard, `tour.start()` est appelé **si** flag absent ; **pas** rappelé si flag présent ; « Revoir le tour » démarre **même si** flag présent.
- **Ancres** : un test vérifie que chaque `data-tour` du `TOUR_STEPS` existe bien dans l'UI rendue (garde-fou anti-régression quand l'UI bouge) — au moins pour les étapes non conditionnelles (1, 2, 3, 5, 6, 7).
- **`tourKey`** : `tourKey("regis")` === `scrat-tour-done.regis`.
- **Réglages** : le bouton « Revoir le tour » est présent et appelle `start`.

## Mobile / hors-périmètre

- **Mobile/iOS** : marche tel quel — pur frontend (navigation + DOM), format C pensé pour le tactile (panneau pleine largeur en bas), aucune commande à web-router.
- **Hors périmètre** : i18n (FR uniquement, comme le reste de l'app) ; analytics/télémétrie du tour ; deep-link vers une étape précise ; la **refonte d'icône v2** (session parallèle, non commitée) ; toute modification du wizard lot C au-delà du hook de fermeture.

## Notes

- Le flag et le tour sont **par profil** (cohérent wizard). Un nouveau profil revoit wizard puis tour.
- **Robustesse** : l'attribut `data-tour` est la seule dépendance du moteur à l'UI ; le test « chaque ancre existe » alerte si une refonte UI casse une cible. Le skip gracieux couvre les cibles conditionnelles (PER absent).
- Longueur : 7 étapes est la limite haute ; la copy d'une phrase + le « Passer » toujours visible limitent la fatigue. À retrimmer si test utilisateur montre du décrochage.
