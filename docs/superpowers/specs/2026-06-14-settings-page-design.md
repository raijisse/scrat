# Page Réglages (Settings) — Design

**Date** : 2026-06-14 · **Statut** : validé (brainstorm complet)

## Contexte

Scrat n'a pas de page de réglages. Le thème (`halo`/`geek`) et la confidentialité (masquer
les montants) sont pilotés par deux toggles dans le **pied** de la sidebar ; la **devise** est
déjà persistée côté backend par profil (`set_currency`/`get_currency`) mais sans aucune UI pour
la changer ; la **police** est figée (`--font-family: 'Space Grotesk'`). On crée une page
Réglages organisée en rubriques, on y ajoute le choix de devise, de police et de taille
d'interface, et on remonte les toggles rapides en haut de la sidebar.

## Décisions de design (validées)

- **Persistance** : les préfs d'**apparence** (thème, police, échelle) sont **par appareil** →
  `localStorage`, appliquées au boot (même pattern que `utils/theme.ts`). La **devise** reste
  **backend par profil** (déjà le cas). Aucune migration backend, aucune nouvelle commande.
- **Devise = affichage seul** : changer la devise ne convertit pas les montants (pas de FX),
  ça change juste le formatage (`Intl` via `formatCurrency`).

## Volet A — Sidebar (restructuration)

- **Brand épuré** : retirer le texte « SCRAT », garder le logo `▲`.
- **Barre du haut** (zone brand) : `▲ logo` à gauche, puis **toggle thème** (☀/▲) + **toggle
  confidentialité** (👁), et la **loupe `⌕` tout à droite** (poussée par `margin-left: auto`).
  Les toggles thème + confidentialité **quittent le pied**. Largeur de sidebar ajustable d'un
  cran si besoin pour loger la rangée.
- **Nouvel onglet** `⚙ Réglages` (route `/settings`), ajouté après « Objectifs » dans
  `NAV_ITEMS`.
- **Pied épuré** : `+ Ajouter` et `↻ Rafraîchir` uniquement.

Le toggle thème du haut reste un **bouton-icône compact** (bascule halo⇄geek au clic), inchangé
dans son comportement, juste déplacé. Le toggle confidentialité (👁) idem.

## Volet B — Page `/settings`, 3 rubriques

`SettingsPage` rendue dans l'`AppShell` (layout sidebar). Trois cartes, chacune avec des lignes
`label … contrôle`.

### Apparence
- **Thème** : un **interrupteur classique** soleil ↔ lune (switch à glissière, ☀ à gauche /
  ☾ à droite, accent violet). Pilote le même état que le toggle du haut (`utils/theme.ts`).
- **Police** : menu déroulant — **Space Grotesk** (défaut), **Inter**, **Manrope**, **DM Sans**,
  **IBM Plex Sans**. Les 5 sont chargées via `@import` Google Fonts dans `styles.css`. On
  applique le choix en surchargeant `--font-family` en **inline-style sur `<html>`**
  (`document.documentElement.style.setProperty`), qui l'emporte sur le `--font-family` défini
  par le sélecteur `[data-theme]`.
- **Taille de l'interface** : segmenté `[ Compact | Normal | Grand ]` → applique un **`zoom`**
  sur l'élément `#root` (`.92 / 1 / 1.1`). Le zoom scale texte + espacements (et les modales,
  qui sont rendues inline sous `#root`, pas en portal). Pas de conversion px→rem. `#root` est
  toujours présent, donc applicable dès le boot.

### Confidentialité
- **Masquer les montants** : interrupteur lié au `PrivacyContext` existant (même état que le 👁
  du haut — deux entrées, une seule source de vérité).

### Régional
- **Devise** : menu déroulant **EUR, USD, GBP, CHF, CAD, JPY** → `invoke("set_currency", {…})`
  puis `reload()`. Sous-texte : « Affichage seul — les montants ne sont pas convertis. »

## Composants / fichiers

- **Créer** `src/pages/SettingsPage.tsx` + `SettingsPage.css` — les 3 cartes et leurs contrôles.
- **Créer** `src/utils/appearance.ts` — `getStoredFont/setStoredFont/applyFont` et
  `getStoredScale/setStoredScale/applyScale`, miroir de `utils/theme.ts`. Defaults : Space
  Grotesk / Normal. Valeur stockée inconnue → défaut. Clés localStorage `scrat-font`,
  `scrat-ui-scale`.
- **Créer** `src/components/ThemeSwitch.tsx` (+ CSS) — l'interrupteur soleil/lune de la page
  Réglages (le bouton compact existant `ThemeToggle` reste pour le haut de sidebar).
- **Modifier** `src/components/Sidebar.tsx` (+ CSS) — brand logo-only, toggles remontés (loupe à
  droite), onglet ⚙, pied épuré.
- **Modifier** `src/styles.css` — `@import` des 4 polices additionnelles.
- **Modifier** `src/App.tsx` (boot) — appliquer police + échelle au démarrage (le thème l'est
  déjà), et ajouter la route `/settings`.

## Mécanique d'application

- **Thème** : inchangé — `data-theme` sur `<html>` via `applyTheme`.
- **Police** : `applyFont(font)` = inline `--font-family` sur `<html>`. Le stack de chaque option
  inclut un fallback `sans-serif`.
- **Échelle** : `applyScale(scale)` = `zoom` sur `#root` (`Compact .92 / Normal 1 / Grand 1.1`).
- **Devise** : `SettingsPage` → `invoke("set_currency")` → `reload()` → `AppDataContext.currency`
  se met à jour → `useMoney` reformate partout.

## Tests

- **`utils/appearance`** : `setStoredFont`/`getStoredFont` round-trip ; `applyFont` pose le bon
  `--font-family` ; idem pour scale ; valeur inconnue → défaut.
- **`SettingsPage`** : rend les 3 rubriques ; changer la police appelle `applyFont` + persiste ;
  changer la devise invoque `set_currency` + `reload` ; l'interrupteur confidentialité reflète
  et bascule le `PrivacyContext` ; l'interrupteur thème bascule halo⇄geek.
- **`Sidebar`** : onglet `⚙ Réglages` présent ; thème + confidentialité en haut ; loupe à droite ;
  pied sans toggles.

## Mobile / hors-périmètre

- Fonctionne sur mobile (parité écriture déjà livrée) : la devise persiste backend ; l'apparence
  est en `localStorage` (par appareil — comportement normal). L'onglet ⚙ apparaît aussi sur mobile.
- **Hors périmètre** : conversion de devises (FX), gestion de profils, export de données,
  rubrique « À propos » (ajoutable plus tard sans refonte).

## Notes

- `formatCurrency` mappe déjà devise→locale (USD→en-US, GBP→en-GB, JPY→ja-JP, sinon fr-FR) ;
  CHF/CAD s'afficheront en locale fr-FR avec leur code/symbole — acceptable, pas de changement requis.
- `zoom` est supporté par WKWebView (macOS, le webview Tauri) et les navigateurs modernes.
