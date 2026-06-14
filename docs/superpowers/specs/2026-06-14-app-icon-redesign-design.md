# Refonte de l'icône Scrat — design validé

**Date :** 2026-06-14
**Statut :** design validé, prêt pour implémentation

## Décision

Abandon du gland marron photoréaliste. Nouvelle marque : **trois triangles
concentriques blancs sur une tuile arrondie en dégradé violet**.

C'est une élévation de la marque qui existait déjà dans l'app (`▲` blanc sur
carré dégradé violet, `src/components/Sidebar.css` `.sidebar-mark`), retenue après
exploration. Elle coche les critères exprimés : géométrique, dégradé violet de
l'app, tuile (donc cohérente sur macOS / iOS-web / Linux / Windows, sans piège de
transparence).

## Spécification visuelle (source de vérité)

`viewBox 0 0 96 96`, plein cadre (full-bleed) :

- **Tuile** : `rect` 96×96, `rx=22` (~23 %), remplie d'un dégradé linéaire
  diagonal (haut-gauche → bas-droite) :
  - `#a78bfa` à 0 %, `#8b5cf6` à 50 %, `#6d28d9` à 100 %.
- **Triangle externe** (contour) : `M48 26 L70 70 L26 70 Z`, `stroke #fff`,
  `stroke-width 6.5`, `fill none`, `stroke-linejoin round`.
- **Triangle médian** (contour) : `M48 41 L61 67 L35 67 Z`, `stroke #fff`,
  `stroke-width 6`, `fill none`, `stroke-linejoin round`.
- **Triangle interne** (plein) : `M48 54 L55 65 L41 65 Z`, `fill #fff`,
  `stroke #fff stroke-width 4 stroke-linejoin round`.

Couleurs en dur (l'icône est une marque, indépendante du thème). La marque de la
sidebar utilisera exactement le même dégradé, pour une cohérence parfaite.

## Portée de l'implémentation

1. **SVG source** canonique : `src-tauri/icons/icon.svg` + copie web `public/scrat.svg`.
2. **Assets natifs** : `rsvg-convert` → PNG 1024, puis `tauri icon` régénère tout
   `src-tauri/icons/` (PNG multi-tailles, `icon.icns`, `icon.ico`, Square*Logo, android).
3. **Web** : remplacer `public/scrat.png` (+ `public/scrat-icon.png` si référencé),
   ajouter dans `index.html` un favicon SVG + `apple-touch-icon`.
4. **Sidebar** (`Sidebar.tsx` / `Sidebar.css`) : remplacer le glyphe `▲` par la
   nouvelle marque (SVG inline), et **uniformiser logo + toggle thème + toggle
   confidentialité à la même taille (32×32)**.
5. **Vérif** : typecheck + rendu (harnais visuel headless).

## Hors-périmètre

- Pas de projet mobile Tauri actif (`src-tauri/gen` ne contient que `schemas`),
  donc pas de build iOS/Android natif à valider — iOS passe par Safari (web).
- Ne pas toucher aux fichiers déjà modifiés par l'autre agent.
