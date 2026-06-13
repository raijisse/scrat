# Modèle « porte-monnaie » (versements/cash/dividendes) + 3 fixes — Design

**Date** : 2026-06-13 · **Statut** : validé (brainstorm complet, 4 volets)

## Contexte

La ligne « Cash disponible ✎ » (réglage absolu, contribution 0) et le nudge « financé comment ? »
à l'achat créent deux façons ambiguës de mettre de l'argent. Pire, éditer le cash n'enregistre
aucune contribution → un vrai versement saisi ainsi n'est **pas compté comme versé**, ce qui fausse
la perf. On clarifie avec un modèle porte-monnaie à trois natures de flux distinctes, plus 3 fixes.

**Trois natures de flux (le cœur du modèle)** :
- **Versement** = ton argent qui entre → augmente le « versé », **exclu de la perf**.
- **Dividende / vente / marché** = retour du capital → augmente la valeur, **compté en gain**.
- **Achat** = transfert cash → parts → neutre (ni versé ni gain).

## Volet A — Porte-monnaie : versements, cash, dividendes, achats

Sur `ComptesDetailPage`, pour un compte d'investissement, la ligne cash actuelle est remplacée par
un solde « Cash » + des actions explicites (toutes desktop-only, `isTauri`) :

- **Versement** (montant X) → `add_entry{contribution: +X, balance: cash + X}`. Compté comme versé.
- **Retrait** (montant X) → `add_entry{contribution: −X, balance: cash − X}`.
- **Dividende** :
  - mode **cash** : montant X → `add_entry{contribution: 0, balance: cash + X}` (gain, jamais versé).
  - mode **réinvesti** : position + montant X → `update_position(shares + X/prix, PRU pondéré au
    prix du jour)`, **cash inchangé**, aucune entry. `prix` = `current_price` de la ligne (sinon
    `avg_cost`). `newShares = shares + X/prix` ; `newPRU = round2((shares·PRU + X) / newShares)`
    (le coût ajouté = X = le montant réinvesti, conforme à la convention courtière DRIP). Compté en gain.
  - Saisie manuelle au **net** (pas de pré-remplissage Yahoo dans ce lot).
- **Corriger** (discret) : réglage absolu du cash → `add_entry{contribution: 0, balance: X}` (rectif,
  pas un flux). Pour réparer une valeur mal saisie.

**Acheter** (`PositionEditor` mode buy) : **plus de nudge « financé comment ? »**. L'achat dépense
toujours le cash : `update_position(parts+N, PRU pondéré)` + `add_entry{contribution: 0, balance:
cash − coût}`. Si `coût > cash`, un champ **« Versement préalable »** apparaît (défaut = `coût − cash`,
éditable ≥ ce manque) : il enregistre d'abord un Versement (`contribution: +dépôt, balance: cash +
dépôt`) puis l'achat ; si `dépôt > coût`, le résidu reste en cash. Flow A = Versement puis Acheter ;
Flow B = Acheter + versement préalable, en un écran. Résidu PEA (parts entières) géré naturellement.

**Vendre** (`PositionEditor` mode sell) : le produit va **toujours au cash** → `update_position`
(ou `delete_position` si parts → 0) + `add_entry{contribution: 0, balance: cash + produit}`. Plus de
toggle « vers cash / retiré » ; sortir l'argent = un Retrait séparé.

**Corriger position** (mode correct) : inchangé (parts + PRU, aucune entry).

**Backend** : aucune nouvelle commande — tout via `update_position` / `delete_position` / `add_entry`
existants. Le **Retrait** utilise `contribution: −X` : c'est déjà supporté (les vraies données ont
une entry `livret-a` à `contribution: -900` que l'app gère), et la somme des contributions sert au
« versé » → un retrait le diminue correctement.

**Composants** : un `CashEditor` (ou extension de l'édition inline existante) pour
Versement/Retrait/Dividende/Corriger ; `PositionEditor` perd la section funding (buy) et le toggle
proceeds (sell), gagne le champ « versement préalable » conditionnel au buy.

## Volet B — Colonnes fixes sur les lignes de comptes

`AccountRow` : les cellules métrique ont des **largeurs fixes** (px) + `font-variant-numeric:
tabular-nums`, pour que basculer la perf €⇄% (clic solde/perf) ne décale plus les colonnes. Réserver
l'espace de la plus large des deux unités. Solde, jauge+%, perf : colonnes alignées et stables.

## Volet C — Suppression de compte par modale (saisie « supprimer »)

Remplacer la confirmation inline (Volet 4 précédent) par une **modale** : titre « Supprimer
{label} ? », texte « Cette action est irréversible et efface tout l'historique du compte », un champ
texte, et un bouton **Supprimer** désactivé tant que la saisie ≠ `supprimer` (insensible à la casse,
trim). Annuler ferme la modale. Sur confirmation : `invoke("delete_account", {accountId})` →
`navigate(backPath)` AVANT `reload()` (cf. fix précédent). Réutiliser le pattern modale existant
(`EnvelopeEditModal`/`EntryFormModal`) pour le markup/overlay.

## Volet D — Immobilier en violet

Finir l'homogénéisation : tout `--cyan` restant dans le contexte immobilier (`ImmobilierPage.css`,
`PropertyCard*`, composants de la page) → `var(--section-immo)` (le violet de la palette de sections).
Grep `--cyan` dans la page immo et aligner ; laisser les `--cyan` non liés à l'immo.

## Tests

- **Rust** : aucun nouveau backend (negative `contribution` déjà supporté, précédent dans les données).
- **TS** : `CashEditor`/actions — Versement (contribution +, cash +), Retrait (contribution −, cash −),
  Dividende cash (contribution 0, cash +), Dividende réinvesti (parts ↑, PRU pondéré, pas d'entry),
  Corriger (absolu, contribution 0). `PositionEditor` buy sans nudge dépense le cash ; versement
  préalable quand cash insuffisant (dépôt > coût → résidu). Vendre → cash. `AccountRow` colonnes
  stables au toggle (largeurs fixes présentes). Modale suppression : bouton désactivé tant que ≠
  « supprimer », activé puis invoke + navigation. Immo : plus de `--cyan` dans la page.

## Hors périmètre

Pré-remplissage des dividendes depuis Yahoo (rapprochement estimé↔enregistré) — éventuel lot suivant.
Création de compte. Page Settings, onboarding.
