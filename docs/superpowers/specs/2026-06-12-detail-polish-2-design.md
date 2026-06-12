# Polish détail & comptes (round 2) — Design

**Date** : 2026-06-12 (nuit) · **Statut** : validé (retours directs de Régis après vérif visuelle 2)

## 1. Bullets des lignes de comptes = palette des sections (accueil)

Les dots des `AccountRow` (et le dot d'en-tête de la page détail) abandonnent `account.color`
au profit des couleurs de section de l'accueil : `--section-invest` pour Actions & Fonds,
`--section-livrets` pour Livrets (via `sidebarSection(envelope_type)`).

## 2. Courbe du compte en fond de card (page détail, tous comptes)

Même logique que le héros du dashboard, appliquée à la page détail : la Sparkline 320px est
remplacée par la **courbe quotidienne du compte en fond du bloc d'en-tête** (NetWorthAreaChart
en mode background, tooltip des valeurs au survol). Nécessite d'exposer l'historique quotidien
**par compte** : `DashboardData.account_history: HashMap<account_id, Vec<DailyPoint>>`, calculé
dans `compute_history` (valeurs déjà calculées dans la boucle quotidienne ; chaque compte ne
publie ses points qu'à partir de son `grounded_from` — zéro valeur inventée, cohérent avec le
fix du matin).

## 3. « À faire » → « Reste à faire » (résumé page détail)

## 4. « objectif atteint » en violet (thème) quand la cible est atteinte

## 5. Barre de progression de l'objectif en pleine largeur (drop du max-width 360px)

## 6. PER « −0 € via 0 € de déductible » malgré un versement +200

Diagnostic : l'entrée +200 du PER **précède la livraison du module fiscal V2a** — son flag
`deductible` a été rétro-rempli à `false` par serde. Le formulaire actuel coche déjà
« déductible » par défaut pour un PER. Correctifs :
- **Donnée** : flip `deductible: true` sur l'entrée PER existante (data.json, backup avant).
- **UI** : état zéro de FoyerPanel — quand `total_deductible == 0`, remplacer « − 0 € via 0 €
  versés en déductible · TMI x% » par un message utile : « Aucun versement déductible
  enregistré cette année — coche “déductible” en saisissant tes versements PER. »

## 7. Simulateur « Si je verse en plus » : plus visible, design épuré

Le bloc `.foyer-sim` est peu visible et brouillon. Rehausser sans en faire trop :
label plus affirmé, slider accentué violet, le résultat (« → + X € d'économie ») mis en
valeur ; espacement et bordures nettoyés (séparateur fin plutôt qu'encadré), densité réduite.

## Hors périmètre
Sparklines sur les lignes des pages sections (pas demandé) ; édition du flag déductible sur
les opérations passées (backlog) ; page Settings.
