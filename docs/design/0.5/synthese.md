# Synthèse : les données comme interface

La structure ne change pas : mosaïque, couches, barre honnête, anatomie du compte, lignes vivantes.

## Ce qui a changé
- **Moins de texte.** Plus de titre au-dessus de la courbe, plus d'en-têtes de colonnes. Libellés raccourcis (« Impôt · 31,4 % », « Passer »).
- **Trois styles (26/11).** « Classique » garde la police actuelle de l'app : Instrument Sans pour le texte, Martian Mono pour les chiffres (`.num`, `.amt`), les axes des graphiques et les micro-libellés en capitales, comme `src/styles.css`. « Épuré » passe tout en Instrument Sans. « Journal » passe tout en Instrument Serif à l'encre, avec des filets d'encre à la place des panneaux. La couleur est réservée aux données. La mono étant plus large, Classique a une graduation de moins sur l'axe au téléphone et une colonne de variation un peu plus large à l'ordinateur.
- **La courbe reste le héros (26/11).** Sur l'Accueil, la courbe en couches suit le grand chiffre, en pleine largeur ; puis la mosaïque ; puis « À confirmer » et « Faire le point » à gauche, le détail de la valorisation à droite.
- **Échelle typographique (26/11).** 5 tailles par appareil (`--fs-s/m/l/xl/xxl` : 12, 14, 20, 32, 72 px à l'ordinateur ; 12, 15, 20, 28, 52 px au téléphone ; Journal 24, 38, 84 px pour l'affichage), 2 graisses (400, 600), une seule largeur. Le « € » a la taille du montant. Épuré et Journal : une police par style, jamais deux sur le même écran. En Journal, tout est en Instrument Serif (`--font-ui`), une taille plus grande (14, 17, 24, 38, 84 px), sans gras (`font-synthesis: none`, la police n'a qu'une graisse). Limites : pas de chiffres à chasse fixe, et son « 1 » ressemble à un « l ». Avant : 35 à 40 styles de texte par écran ; après : 7.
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
