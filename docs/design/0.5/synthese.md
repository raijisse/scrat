# Synthèse : les données comme interface

La structure ne change pas : mosaïque, couches, barre honnête, anatomie du compte, lignes vivantes.

## Ce qui a changé
- **Moins de texte.** Plus de titre au-dessus de la courbe, plus d'en-têtes de colonnes. Libellés raccourcis (« Impôt · 31,4 % », « Passer »).
- **Deux styles.** « Classique » reste en Instrument Sans. « Journal » met Instrument Serif à l'encre sur le seul grand chiffre, avec des filets d'encre à la place des panneaux. La couleur est réservée aux données.
- **Échelle typographique (26/11).** 5 tailles par appareil (`--fs-s/m/l/xl/xxl` : 12, 14, 20, 32, 72 px à l'ordinateur ; 12, 15, 20, 28, 52 px au téléphone ; Journal 24, 38, 84 px pour l'affichage), 2 graisses (400, 600), une seule largeur. Le « € » a la taille du montant. En Journal, la serif ne sert qu'au grand chiffre de l'écran (jeton `--font-hero`) ; titres, variation et listes restent en Instrument Sans. Avant : 35 à 40 styles de texte par écran ; après : 7.
- **Le doigt sur la courbe.** Le grand chiffre suit en rouleaux et la barre honnête se recompose à la date pointée.
- **Au téléphone :**
  - le titre se replie en barre compacte ;
  - la courbe passe juste sous le chiffre ;
  - un bloc de la mosaïque ouvre une feuille, et la page recule derrière.

## Coût en code
- **Styles : S.** Un attribut `data-style` sur `<html>` et une trentaine de variables (polices, fonds, filets, rayons), indépendantes de `data-theme`.
- **Gestes : M.**
  - `Odometer` ;
  - `useScrub`, partagé par les deux courbes ;
  - repli de l'en-tête ;
  - `Sheet` avec recul de la page.
- **Total : L** avec la direction.
