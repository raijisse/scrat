# Direction « App native »

**L'idée.** Scrat se comporte comme une app Apple soignée : police du système, matières translucides, listes groupées, chiffres qu'on touche.

## Gestes signature
1. **La courbe se lit au doigt.** Le grand chiffre suit le doigt avec la date et un écart neutre. Le saut des comptes ajoutés est hachuré, jamais compté comme gain. Au lâcher, ils reviennent en défilant.
2. **La barre « stockage » décompose partout** : foyer (épargne, prêt, comptes ajoutés, valorisation) et compte (versé, plus-value, impôt, net de sortie). Un appui ouvre la feuille de détail, la page recule derrière.
3. **Le grand titre se replie** en barre compacte, qui reprend le montant quand le chiffre sort de l'écran.
4. **Élément partagé** : la ligne du CTO devient l'en-tête de sa page.
5. **Bureau macOS** : barre latérale translucide avec les comptes, barre d'outils, inspecteur. En mode discret, des pavés remplacent les montants.

## Ce que ça change, coût L
- **Polices** : `system-ui` (SF Pro), Inter en repli. Martian Mono retirée, chiffres en `tabular-nums`.
- **`styles.css`** : matières, échelles iOS et macOS, une surface violette pleine par écran.
- **Shell** : `AppShell` avec barre latérale et inspecteur au bureau, onglets et pile au mobile. Le routeur passe par `startViewTransition`.
- **Composants** : `ScrubChart` (remplace Recharts dans les héros), `Odometer`, `StorageBar`, `GroupedList`, `SegmentedControl`, `Inspector`. `BottomSheet` gagne la page qui recule et le geste « tirer pour fermer ».
- **Pages** : Dashboard et ComptesDetailPage recomposées.

## Risques
- **Identité** : sans Instrument Sans ni mono, Scrat fait « app Apple ». Le violet et la décomposition portent la marque.
- **Hors Apple**, `system-ui` change de visage.
- **View Transitions** : Safari 18 ou plus, sinon simple bascule.
- **`backdrop-filter`** coûte cher sur les vieux iPhone.
- **Glissé contre défilement** : séparés par `touch-action: pan-y`, à valider sur l'appareil.
