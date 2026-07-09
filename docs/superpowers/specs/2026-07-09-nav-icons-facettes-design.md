# Icônes de navigation facettées + couleur barre court terme

**Date :** 2026-07-09
**Statut :** design validé (itérations visuelles avec l'utilisateur, compagnon Superpowers)

## Contexte

Deux retouches issues du travail sur l'onglet Objectifs :

1. La barre de progression de la carte « Objectif court terme » était en `--green`, ce qui
   jure avec l'identité **violet monochrome** de Scrat (chart net worth, rampe des sections,
   barre de l'objectif long terme, tout est violet).
2. Les icônes du menu du bas (mobile) et du rail latéral (desktop) sont des **glyphes Unicode**
   posés dans un `<span>` (`◆ ≡ ▣ ⌂ ◎ ◷ ⚙︎`) — placeholders qui ne partagent ni le trait ni la
   géométrie du reste de l'app.

## Décisions

### Couleur de la barre « objectif court terme »
`var(--section-invest)` (= `#B388FF`, violet clair de la rampe). On reste dans la charte
(rampe violette, pas de couleur étrangère) tout en distinguant cette barre de la barre
long terme (`--violet` primaire) empilée juste au-dessus.

### Direction des icônes : géométrique facetté
Grammaire commune, dérivée du mark (triangles violets imbriqués) :
- géométrie angulaire, `stroke-linejoin/​linecap: round`, `stroke-width ~1.7` sur viewBox 24 ;
- **dégradé violet du logo** `#a78bfa → #8b5cf6 → #6d28d9` ;
- petits accents « facette » pleins (dégradé) sur certaines icônes.

### Inventaire final (7 icônes, viewBox `0 0 24 24`)

| clé | destination | plateforme | construction |
|---|---|---|---|
| `home` | Accueil | mobile + desktop | maison : toit + corps + toit refendu + porte |
| `invest` | Actions & Fonds | mobile + desktop | courbe ascendante + pointe triangulaire pleine |
| `livrets` | Livrets | mobile + desktop | tuiles isométriques empilées (tuile haute pleine) |
| `immo` | Immobilier | mobile + desktop | **clé classique** diagonale (anneau + tige + panneton denté) |
| `objectifs` | Objectifs | mobile + desktop | cible : 2 cercles concentriques + cœur plein |
| `point` | Faire le point | desktop only | hexagone + check |
| `settings` | Réglages | desktop only | engrenage denté (8 dents) + trou central |

Note sémantique : Accueil garde la convention **maison** ; Immo est donc distingué par une
**clé** (la propriété / le bien qu'on possède), la maison étant déjà prise par l'Accueil.

Note cohérence : Objectifs (cible) et Réglages (engrenage) sont tous deux « rond + centre ».
Non gênant : ils ne se côtoient jamais dans la barre du bas (Réglages n'est pas dans les
onglets mobiles). Les dents de l'engrenage restent le point de distinction.

### Chemins SVG de référence (traits `stroke="url(#grad)"`, `fill="none"` sauf accents)

- **home** : `M3.5 11 L12 4 L20.5 11` · `M6 11 V20 H18 V11` · `M12 4 L12 11` · `M10.5 20 V15 H13.5 V20`
- **invest** : `M3 16 L9 10 L13 13 L20.5 5.5` · *(plein)* `M20.5 5.5 L15 5.5 L20.5 11 Z`
- **livrets** : *(plein)* `M12 3.5 L19.5 7.5 L12 11.5 L4.5 7.5 Z` · `M4.5 10.5 L12 14.5 L19.5 10.5` · `M4.5 13.5 L12 17.5 L19.5 13.5`
- **immo** : `<circle 7.5 15.5 r5>` · `M20.5 2.5 L11.2 11.8` · `M15.3 7.7 L18.3 10.7 L21.5 7.5 L18.5 4.5` · *(plein)* `<circle 7.5 15.5 r1>`
- **objectifs** : `<circle 12 12 r8.5>` · `<circle 12 12 r4.5>` · *(plein)* `<circle 12 12 r1.4>`
- **point** : `M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z` · `M8.5 12 L11 14.5 L15.5 8.5`
- **settings** : `M20.96 9.93 L20.96 14.07 L18.33 13.46 L17.51 15.44 L19.80 16.88 L16.88 19.80 L15.44 17.51 L13.46 18.33 L14.07 20.96 L9.93 20.96 L10.54 18.33 L8.56 17.51 L7.12 19.80 L4.20 16.88 L6.49 15.44 L5.67 13.46 L3.04 14.07 L3.04 9.93 L5.67 10.54 L6.49 8.56 L4.20 7.12 L7.12 4.20 L8.56 6.49 L10.54 5.67 L9.93 3.04 L14.07 3.04 L13.46 5.67 L15.44 6.49 L16.88 4.20 L19.80 7.12 L17.51 8.56 L18.33 10.54 Z` · `<circle 12 12 r2.7>`

### États (100 % CSS, sur les classes actives existantes)
- **inactif** : `filter: grayscale(1) opacity(.45–.5)` → le dégradé violet se lit gris atténué.
- **actif** : pas de grayscale + `filter: drop-shadow(0 0 8px rgba(139,92,246,.6))` (halo violet),
  label en `--violet`. Se branche sur `.mobile-tab-active` / `.sidebar-item-active`.

## Implémentation

- **Nouveau** `src/components/icons/NavIcon.tsx` : composant `<NavIcon name=... />`, SVG inline
  auto-suffisant (dégradé avec id unique via `useId()`), table `name → paths`.
- **Modif** `src/components/mobile/nav.ts` : `MobileTab.icon` passe de glyphe string à clé d'icône.
- **Modif** `src/components/mobile/MobileTabBar.tsx` : rendre `<NavIcon>` au lieu du glyphe.
- **Modif** `src/components/mobile/MobileTabBar.css` : dimensions svg + états actif/inactif.
- **Modif** `src/components/Sidebar.tsx` : `NAV_ITEMS` en clés d'icônes + rendu `<NavIcon>`
  (les boutons recherche `⌕` / refresh `↻` / toggles restent inchangés).
- **Modif** `src/components/Sidebar.css` : idem états.
- **Modif** `src/components/AnnualTargetCard.tsx` : couleur barre `var(--violet)` → `var(--section-invest)`.

## Hors périmètre / prudence
- Ne touche pas au backend (l'autre agent travaille sur `feature/peer-sync`, Rust) — commits fréquents.
- Icônes du logo (mark) inchangées ; on réutilise seulement sa grammaire.
