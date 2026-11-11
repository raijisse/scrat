# Licence : recommandation (décision réservée au propriétaire)

Aucun fichier `LICENSE` n'est publié pour l'instant. Sans licence, le code reste sous droit d'auteur,
tous droits réservés : personne ne peut légalement l'utiliser, le modifier ni le redistribuer. Cette
note prépare la décision ; elle ne la prend pas.

## Recommandation : AGPL-3.0-or-later

**Pourquoi l'AGPL plutôt que MIT ou GPL :**

- Scrat est un **serveur** auto-hébergé. Avec une licence permissive (MIT, Apache-2.0) ou la GPL, un
  tiers peut en faire un service hébergé payant, modifié, sans jamais publier ses modifications : la GPL
  ne s'applique qu'à la *distribution* du logiciel, pas à son usage à travers un réseau.
- L'AGPL ajoute cette obligation réseau (article 13) : quiconque fait tourner une version modifiée pour
  des utilisateurs doit leur en proposer le code source. La communauté garde les améliorations.
- C'est le choix de projets comparables auto-hébergés en finance personnelle (Ghostfolio, Maybe), ce
  qui rend les contributions croisées plus simples et la licence familière aux utilisateurs.
- « or-later » permet de suivre une éventuelle AGPL-4 sans recontacter chaque contributeur.

**Ce que ça ne change pas :** chacun reste libre d'utiliser Scrat pour lui-même, sans rien publier.

**Alternative** si l'objectif est l'adoption maximale (y compris intégration dans des produits fermés) :
MIT. À éviter si l'on veut empêcher un « Scrat hébergé » fermé.

## À mettre en place le jour de la décision

1. Fichier `LICENSE` (texte intégral de l'AGPL-3.0, sans modification).
2. `license = "AGPL-3.0-or-later"` dans `src-tauri/Cargo.toml` et `"license": "AGPL-3.0-or-later"` dans
   `package.json`.
3. Un fichier `NOTICE` listant les éléments tiers et leur provenance : polices (licence OFL), fond de
   carte `public/world-countries.json` (provenance à vérifier), cotations Yahoo Finance (non officielles,
   soumises à leurs conditions).
4. Section « Licence » du README mise à jour.
5. Pour les contributions extérieures : un simple DCO (`Signed-off-by`) suffit, pas besoin de CLA.

## Points à vérifier avant de publier

- **Employeur.** Si une partie du code a été écrite avec des moyens ou sur un compte professionnel, il
  faut s'assurer par écrit, auprès de l'employeur, que le projet est personnel et que l'auteur en détient
  les droits (en France, les logiciels créés par un salarié « dans l'exercice de ses fonctions ou d'après
  les instructions de son employeur » reviennent à l'employeur : article L113-9 du Code de la propriété
  intellectuelle). Un accord écrit lève le doute ; il est bien plus difficile à obtenir après publication.
- **Historique git.** Les adresses e-mail des commits sont publiques une fois le dépôt ouvert. Publier
  depuis un historique neuf, ou réécrire les auteurs, si nécessaire.
- **Nom.** Vérifier la disponibilité du nom (bases INPI et EUIPO) et l'absence de confusion avec une
  marque ou un personnage existant ; renommer est plus simple avant le lancement.
