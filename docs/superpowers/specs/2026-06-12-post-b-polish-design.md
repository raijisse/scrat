# Polish post-B : perf ancrée aux données réelles + retours visuels — Design

**Date** : 2026-06-12 (soir, après vérif visuelle de Régis)
**Statut** : validé (diagnostic du bug perf + 2 décisions produit prises)

## Contexte

Première vérif visuelle du sous-projet B par Régis. 7 retours, dont un bug de calcul (perf −10,9 % affichée, réalité ≈ +10/+13 %).

## 1. Bug perf — root cause (reproduit numériquement)

La fenêtre 1A démarre dans une **zone fabriquée** : avant la première Entry d'un compte, la
série cash est clampée à `initial_balance`. Pour le PEA, `initial_balance` (12 500 €) est une
valeur **totale** historique (l'essentiel déjà investi en positions) — le code la traite comme
du cash d'avril ET ajoute les positions par-dessus (~5 080 € via l'ancre d'avril) →
V_début surévalué de ~4 800 €. `gain = V_fin − V_début − versements` donne alors ≈ −11/−12 %
(−10,9 % affiché, écart = cours live). Le « Tout » lifetime est, lui, correct (+13,2 %).

**Leçon** : le cash d'un compte à positions avant sa première saisie n'est pas reconstructible
(dates d'achat inconnues). Une perf calculée sur une zone inventée est inventée.

### Décision (validée) : historique ancré aux données réelles

- `grounded_from(account)` :
  - compte **avec positions** : `max(première Entry, première ancre portfolio_snapshot)` ;
    sans Entry → première ancre, cash = 0 (compte brokerage pur) ;
  - compte **sans positions** : date de la première Entry ;
  - ni Entry ni positions : non daté → contribue `initial_balance` flat (statu quo, constant).
- **Avant son grounded_from, un compte contribue 0** à la courbe (pas de valeur inventée).
- Début de série = min des `grounded_from` datés (fallback : comportement actuel si aucun).
- **Fenêtres de perf** : si le `grounded_from` d'un compte invest tombe DANS la fenêtre,
  sa première valeur observée est traitée comme un versement (entrée dans le tracking = flux
  externe). Au bord (== w_start), déjà dans V_début → pas de soustraction.
- « Tout » inchangé (formule lifetime).
- **UI** : quand l'historique est plus court que la période sélectionnée, le delta et le KPI
  disent « depuis le 30 mai » (date du premier point) au lieu de « sur 1 an ».

Effet pour Régis aujourd'hui : courbe et perf depuis le 30 mai (~+3 %), historique qui grandit
à chaque saisie. Raffinement futur possible (hors scope) : comptes à longues séries d'entries
antérieures aux positions.

## 2. Hero intégré + amplitude visible (validé)

- Le graphe ne vit plus dans un encart : il devient le **fond du panneau principal** en haut de
  page (full-bleed sur la largeur du contenu, façon Finary/Revolut), KPIs par-dessus.
- **Axe Y calé sur les données** : `<YAxis hide domain={[dataMin, dataMax]} padding>` — un
  patrimoine variant de ±3 % ne doit plus paraître plat.

## 3. Palette camaïeu violet (validé)

Actions & Fonds `#B388FF` / Livrets `#7C6FD8` / Immobilier `#5347A8` — partout où les sections
sont colorées (répartition dashboard, dots, etc.). Variables CSS dédiées.

## 4. PEE = marché (validé)

`EnvelopeType::category()` : Pee passe de "retirement" à "market" (groupes « Marché »/« Retraite »
des pages). `is_investment` inchangé (déjà investissement). Fiscal/maturités inchangés (basés sur
envelope_type, pas category).

## 5. Page détail compte (validé)

- **Barre de progression violette vers l'objectif** restaurée (ProgressBar existant).
- Bouton « ✎ enveloppe » → **✎ seul** (title/aria conservent le libellé), livrets ET fonds.

## 6. Tableau de positions (validé)

- **Déplié par défaut** (`<details open>`).
- Présentation enrichie : en-têtes de colonnes, libellé de la ligne (pas que le ticker),
  poids de chaque ligne dans le compte (% + mini-barre), gains colorés (déjà), variation du jour.

## 7. Répartition géographique par compte (validé)

GeoDonut + GeoMap + GeoZoneEditor existent (orphelins depuis la suppression de PortfolioPage,
phase 2). Les remonter sur `ComptesDetailPage` pour les comptes à positions, breakdown calculé
sur les lignes du compte (plus de vue globale pour l'instant).

## Hors périmètre

- Page Settings, onboarding (chantiers séparés).
- Sparkline par ligne, perf par compte sur les pages sections.
