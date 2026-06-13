# Édition de positions (Acheter/Vendre/Corriger) + polish page détail & immo — Design

**Date** : 2026-06-13 · **Statut** : validé (brainstorm complet pour l'édition ; 6 ajustements cadrés par Régis)

## Partie A — Édition de positions inline (feature, brainstormée)

### Contexte / régression

`update_position` est câblé backend mais jamais appelé depuis le front : impossible de corriger
parts/PRU d'une position sans supprimer+recréer. L'ajout/suppression vit dans une modale globale
(bouton `+` → onglet Portefeuille), séparée de la consultation. Le cash d'un compte
d'investissement se modifie via une saisie d'Entry peu intuitive.

### Modèle retenu (esprit Wealthfolio, sans ledger)

On garde le modèle **snapshot** (parts + cash = l'état courant) mais on enveloppe les mutations
dans un **vocabulaire transactionnel**. Trois gestes, **inline sur la page détail**, sur chaque
ligne de position (révélés au survol/tap) :

1. **Acheter** → mini-formulaire `Parts · Cours (pré-rempli au cours live du cache) → montant`
   + nudge financement (versement / cash du compte / dividendes-rien, identique à l'ajout actuel).
   Effets : `parts += N` ; **PRU recalculé en moyenne pondérée**
   `(parts·PRU + N·cours) / (parts + N)` ; cash ajusté selon le nudge ; événement daté
   (via `update_position`, qui appende déjà à `shares_history`).
2. **Vendre** → `Parts · Cours → produit` + « produit vers le cash (+X €) / retiré du compte ».
   Effets : `parts -= N` ; **PRU inchangé** (standard) ; cash ajusté. **Vendre tout (parts → 0)
   supprime la ligne** (`delete_position`) ; le produit va au cash si choisi.
3. **Corriger** (`⋯`, secondaire) → `Parts · PRU` bruts, **ne touche jamais au cash**. Répare une
   saisie. Passe par `update_position` (collapse du même jour dans `shares_history`, déjà géré).

**Cash** : ligne « Cash disponible : X € ✎ » au-dessus du tableau, éditable d'un tap → écrit le
nouveau solde (crée une `Entry` `{date: today, contribution: 0, balance: nouveau_cash}`).
Modèle inchangé (cash = dernière `Entry.balance`), juste rendu direct.

**Ajout** : bouton « + Acheter une position » en bas du tableau = le geste Acheter avec en plus
un champ ticker (recherche `search_ticker`). C'est l'ancien `add_position`+nudge, déplacé là.

**Nettoyage** : l'**onglet « Portefeuille » de la modale globale `+` est supprimé** (TabbedForm).
Tout le portefeuille se gère sur la page détail. La modale garde Épargne / Immobilier / Paramètres.

### Backend

**Zéro nouvelle commande.** Orchestration frontend avec l'existant : `add_position` /
`update_position` / `delete_position` (datent déjà `shares_history`) + `add_entry` (cash).
- Acheter (existante) = `update_position(new_shares, new_pru)` + éventuel `add_entry` (branche cash).
- Acheter (nouvelle) = `add_position` + éventuel `add_entry`.
- Vendre = `update_position(remaining_shares, pru)` [ou `delete_position` si 0] + éventuel `add_entry`.
- Corriger = `update_position(shares, pru)` seul.

Le nudge à l'achat réutilise la logique de `PositionForm` actuel (versement → Entry contribution ;
cash → Entry balance −montant ; rien → aucune Entry), avec les mêmes gardes (montant valide,
anti-double-submit, feedback d'échec partiel).

### Composants

- Nouveau `PositionEditor` (ou extraction depuis `PositionForm`) : mini-formulaire réutilisable
  pour les 3 gestes, monté inline (popover/expansion de ligne) sur `ComptesDetailPage`.
- `PositionForm` actuel : sa logique d'achat+nudge est réutilisée ; il n'est plus monté dans
  `TabbedForm`. Garder le code partagé, retirer le montage modale.
- `ComptesDetailPage` : ligne cash éditable + gestes par ligne + bouton « Acheter une position ».

### Tests

Frontend (vitest) : les 3 gestes produisent les bons appels (`update_position`/`add_position`/
`delete_position` + `add_entry` conditionnel) ; PRU moyen pondéré à l'achat ; vente totale → delete ;
correction ne touche pas au cash ; édition cash → Entry au bon solde ; TabbedForm n'a plus l'onglet
Portefeuille.

## Partie B — 6 ajustements (cadrés)

1. **Reste à faire dynamique** : `ComptesDetailPage` calcule `aFaire = max(target − current, 0)`
   (solde courant), pas `target − startOfYearBalance`. Sur PEE Picta (current ≥ target) →
   « objectif atteint ». (Le « reste à faire » du round précédent n'avait corrigé que le libellé.)
2. **Plus-values vert / moins-values rouge par ligne** : ajouter les règles CSS manquantes
   `.portfolio-gain.positive/.negative` et `.portfolio-day.positive/.negative`
   (`var(--green)`/`var(--red)`) — aujourd'hui seul le total `.compte-detail-portfolio-gain` est coloré.
3. **Barre de progression sous la courbe** : sortir `.compte-detail-progress` du mini-héros
   (`.compte-detail-hero`) et la rendre **sous** le bloc héros, pleine largeur — plus d'overlap
   avec la courbe de fond.
4. **Commentaire maturité au niveau du titre** : déplacer `.compte-detail-maturity` sur la même
   ligne que le `<h1>` du titre (flex, commentaire **à droite** du titre, aligné sur la baseline),
   en **gardant les deux fontes actuelles** (titre gros gras, commentaire petit). Le bouton ✎ reste
   accessible. Sur mobile étroit, le commentaire peut repasser sous le titre (wrap).
5. **Rubrique fiscale PER + slider compacts** : réduire la densité du `FoyerPanel` (paddings,
   tailles, hauteur du slider) d'un cran — plus discret, sans changer le contenu ni le comportement.
6. **Couleurs immobilier homogénéisées** : `PropertyCard` + `ImmobilierPage` —
   **CRD en rouge** (`.property-negative` : `var(--orange)` → `var(--red)`) et **violet à la place
   du bleu ciel** : `PROPERTY_COLOR` (TSX) et `.property-equity` (CSS) passent `var(--cyan)` →
   `var(--section-immo)` (le violet profond de la palette de sections, pour cohérence avec le dot
   Immobilier du dashboard). Grep tout `--cyan` restant dans le contexte immo et aligner.

## Hors périmètre

Page Settings (thème/font), onboarding — chantiers suivants. Ledger de transactions daté (écarté).
Sparklines sur les pages sections.
