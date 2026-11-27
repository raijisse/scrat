# Éditorial : le relevé de banque privée

**L'idée.** Scrat se lit comme un relevé imprimé : les chiffres font les titres, des filets remplacent les cartes, la hausse s'additionne sous les yeux.

## Gestes signature
1. **Chiffres-titres** en Instrument Serif, à l'encre (136 px). La couleur ne marque que la valorisation.
2. **Un relevé qui s'additionne.**
   - Accueil : une règle en quatre et quatre lignes.
   - Compte : versé net + plus-value = valeur, puis valeur − impôt = net de sortie, sous un double filet.
   - Hausse détaillée : tableau Apports / Valorisation, sous-totaux, une colonne par personne.
3. **Un seul graphique, façon presse.**
   - Apports en pointillé, bande verte (rouge si perte).
   - Étiquettes directes, annotation en italique, pas de légende.
   - Au glissé : filet et fiche datée.
4. **Masthead de journal.** Date en italique, onglets texte soulignés de violet. Au téléphone, une colonne et une barre d'onglets à filet.
5. **Violet rare** : onglet actif, courbe, une action par écran. La mono ne sert plus qu'aux codes (VWCE.DE).

## Dans le code : coût L
- `styles.css` :
  - `@font-face` Instrument Serif auto-hébergée ;
  - échelles : espacements 4 à 96, rayons 0 et 3, boutons 36 et 44 ;
  - filet `--rule-ink`.
- Shell : `Sidebar` et `Topbar` deviennent un masthead ; `TabBar` restylée.
- Accueil : `NetWorthHero` et `GrowthBreakdown` en relevé ; `NetWorthAreaChart` en mode presse.
- Compte : dans `ComptesDetailPage`, les tuiles deviennent le relevé ; tableau des positions.
- Les feuilles gardent leurs cartes.

## Risques
- Sans cartes, seuls les filets portent la hiérarchie. Un écran dense comme Fiscalité peut virer à la grille : à valider avant de généraliser.
- Le masthead tient 5 entrées, pas 6.
- Instrument Serif n'a qu'une graisse : les grands chiffres sont fins en sombre.
- Rendements en grand à l'encre et non en vert : un choix à valider.
