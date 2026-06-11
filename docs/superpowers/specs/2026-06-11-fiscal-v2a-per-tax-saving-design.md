# Module fiscal V2a — PER déductible & économie d'impôt

**Date** : 2026-06-11
**Statut** : validé

## Contexte & découpage

La V2 du module fiscal est découpée en **trois specs séquentielles**,
chacune livrable et testable seule :

- **V2a** *(cette spec)* — moteur fiscal multi-foyers + flag déductible +
  carte « économie d'impôt »
- **V2b** — plafond épargne retraite (déductibilité : combien je peux
  encore verser ; report 3 ans, mutualisation conjoint)
- **V2c** — horloges fiscales PEA/AV (consomme `opening_date` posé en V1)

Prérequis : V1 (typage enveloppes) mergée. Les comptes `per` existent déjà.

## Objectif V2a

Répondre à « combien ce versement PER me fait-il économiser d'impôt ? »
de façon **exacte**, y compris l'effet d'un versement à cheval sur une
tranche. C'est l'accroche visuelle de l'axe différenciant (fiscalité
française + couple).

## Principe de calcul (le cœur)

L'économie n'est **pas** `TMI × versement` (faux dès qu'on change de
tranche). C'est un **différentiel** :

```
économie = IR_foyer(revenu) − IR_foyer(revenu − versement_déductible)
```

`IR_foyer()` applique le barème progressif via le quotient familial. Le
différentiel capture automatiquement l'effet de tranche — aucune logique
spéciale de franchissement.

**Fidélité assumée en V2a** : on ignore la décote (bas revenus), le
plafonnement du quotient familial et la CEHR (hauts revenus). Pour le cœur
de cible (foyers à 30/41 %), le différentiel reste juste à quelques euros
près. Ces raffinements sont au backlog, mentionnés à l'UI comme
« estimation ».

## Modèle de données

### Foyer fiscal — entité de premier ordre (nouveau)

Générique multi-foyers d'emblée (ambition produit open-source). Stocké
**hors-profil**, dans un nouveau fichier `households.json` à la racine du
`base_dir` (à côté de `profiles.json`).

```rust
pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,                    // quotient familial (saisi ou dérivé)
    pub declarants: Vec<Declarant>,    // 1 ou 2
}

pub struct Declarant {
    pub profile_id: String,            // référence un profil Scrat
    pub taxable_income: f64,           // revenu net imposable AU BARÈME
}

pub struct Households {               // households.json
    pub households: Vec<Household>,
}
```

- `parts` : saisi, ou dérivé d'une saisie « marié/pacsé + N enfants »
  (1 déclarant = 1 part ; 2 = 2 parts ; +0,5 par enfant rang 1-2 ; +1
  au-delà). La dérivation est une aide de saisie ; `parts` reste la
  valeur faisant foi.
- `taxable_income` : revenu net imposable **au barème**, **avant**
  déduction des versements PER de l'année. Le capital au PFU est
  hors-assiette → exclu (l'utilisateur qui a opté pour le barème l'inclut
  lui-même). Un seul champ par déclarant.
- Un déclarant référence un profil ; un profil appartient à au plus un
  foyer. Multi-foyers autorisé (concubins/colocs partageant une instance).

### Flag déductible sur les versements

```rust
// sur Entry (storage.rs) :
#[serde(default)]
pub deductible: bool,
```

- Pertinent uniquement sur les comptes `envelope_type == per`.
- Migration : entries existantes sans le champ → `false` (serde default),
  aucune réécriture forcée.
- À la saisie d'un versement sur un compte `per`, la case « versement
  déductible » est **cochée par défaut** (cas courant), décochable.

## Moteur — `src-tauri/src/tax.rs` (Rust pur)

### Barème versionné

`tax_brackets_2026.json` embarqué via `include_str!` (même pattern
qu'`envelope_rules_2026.json`). Mise à jour annuelle = diff de données.

```json
{
  "year": 2026,
  "parts_per_child": [0.5, 0.5, 1.0],
  "brackets": [
    { "up_to": 11497,  "rate": 0.00 },
    { "up_to": 29315,  "rate": 0.11 },
    { "up_to": 83823,  "rate": 0.30 },
    { "up_to": 180294, "rate": 0.41 },
    { "up_to": null,   "rate": 0.45 }
  ]
}
```

> ⚠️ Valeurs de seuils **à figer/vérifier à l'implémentation** contre le
> barème de la loi de finances 2026 (indexation inflation). La structure
> est correcte ; seuls les nombres sont à confirmer.

### Fonctions (pures, testables)

```rust
pub fn impot_par_part(quotient: f64, brackets: &[Bracket]) -> f64;
pub fn impot_foyer(revenu_total: f64, parts: f64) -> f64
    // = impot_par_part(revenu_total / parts) * parts

pub struct TaxSaving {
    pub household_id: String,
    pub total_deductible: f64,   // somme versements déductibles de l'année
    pub total_saving: f64,       // IR(R) − IR(R − total_deductible)
    pub per_declarant: Vec<DeclarantSaving>,
    pub marginal_rate: f64,      // TMI courant (pour l'affichage)
}

pub struct DeclarantSaving {
    pub profile_id: String,
    pub deductible: f64,         // versements déductibles de CE déclarant, année
    pub saving: f64,             // part d'économie attribuée (différentiel marginal)
}
```

- **Calcul cross-profil** (nouveau pour Scrat) : le moteur agrège, pour
  chaque déclarant du foyer, la somme des versements `deductible` de
  l'année en cours sur ses comptes `per` (chargés depuis le `data.json`
  de chaque profil), plus le `Household`.
- **Attribution par déclarant** : l'économie d'un déclarant = différentiel
  marginal de SON versement, calculé en cascade (l'ordre n'affecte pas le
  total foyer, qui reste `IR(R) − IR(R − Σ versements)`). Documenter la
  convention de cascade choisie dans le code.
- **Simulateur** : `simulate(household, declarant_id, extra) -> saving`
  réutilise le même différentiel avec `versement + extra` ; renvoie aussi
  la tranche atteinte.
- Revenu/parts manquants pour un foyer → pas de calcul, statut
  « à compléter » (pas de crash, pas de zéro trompeur).

### Exposition

- Commande Tauri `get_tax_saving()` → `Vec<TaxSaving>` (un par foyer).
- Commande `simulate_per_contribution(household_id, profile_id, extra)`.
- Commandes de gestion foyer : `get_households`, `set_household`
  (créer/éditer un foyer, ses déclarants, revenus, parts).
- Inclus dans `DashboardData` (desktop + JSON web), comme les
  `envelope_summaries` de la V1.

## UI

### Panneau foyer sur le Dashboard (maquette C validée)

- S'adapte au nombre de déclarants : **1 → vue solo** (juste mon impôt /
  mon économie) ; **2 → vue couple** (total foyer + ventilation par
  déclarant).
- Contenu vue couple : économie totale (héros vert), ventilation « qui a
  versé quoi → quelle éco », simulateur (slider « si X verse +Y → +Z €,
  tranche atteinte »).
- **Toggle d'affichage** (foyers à 2 déclarants uniquement) :
  *intégrée* (défaut — ventilation visible) vs *cloisonnée* (chacun ne
  voit que sa propre économie attribuée). **Le toggle ne change que
  l'affichage ; le calcul reste foyer/exact** (il utilise le revenu du
  conjoint, affiché ou non). Préférence stockée dans le profil courant.

### Ligne sur chaque carte PER (maquette B validée)

Sous la jauge d'objectif existante : « Versé déductible : X € · éco. impôt
− Y € » (l'économie attribuée au versement de ce compte).

### Saisie fiscale foyer

- UI desktop-only (comme la modal enveloppe V1 ; web en lecture) :
  créer/éditer un foyer, rattacher 1-2 profils-déclarants, saisir le
  revenu imposable de chacun et les parts (ou « marié/pacsé + N enfants »).
- L'économie et les chiffres sont libellés **« estimation »** (cf.
  fidélité assumée).

*Point ouvert (noté, traité à l'implémentation UI)* : densité de texte de
la carte à affiner — le contenu de la maquette C est jugé trop chargé.

## Gestion d'erreurs

- Foyer sans revenu/parts → statut « à compléter », invite à saisir, pas
  de calcul.
- `taxable_income` négatif ou parts ≤ 0 → rejet à la saisie.
- Barème JSON validé par un test au build (parse + tranches ordonnées +
  dernière tranche `up_to: null`).
- Profil référencé par un déclarant mais absent → foyer ignoré au calcul,
  signalé (pas de crash).

## Tests

- **Rust `tax.rs`** : barème par tranche ; **effet à cheval** (versement
  franchissant un seuil → économie = mix de deux taux, valeur attendue
  calculée à la main) ; quotient familial (parts = 1, 2, 2,5) ;
  foyer mono- vs bi-déclarant ; versement nul → économie 0 ; revenu sous
  le seuil d'imposition → économie 0 ; simulateur cohérent avec le réalisé.
- **Rust barème** : test build-validation (8 lignes, comme V1 rules).
- **Rust `storage.rs`** : migration `deductible` (entry sans le champ →
  false) ; `households.json` absent → liste vide, pas de crash ;
  round-trip serde Household.
- **TS (vitest)** : panneau foyer 1 vs 2 déclarants ; toggle
  intégrée/cloisonnée ne change pas les totaux ; ligne éco sur carte PER ;
  case « déductible » cochée par défaut sur un PER.
- **Manuel avant merge** : saisie du vrai foyer Régis+Eva (pacsés, 2
  parts), vérif de l'économie sur un versement déductible connu.

## Hors périmètre V2a (→ specs suivantes / backlog)

- Plafond épargne retraite / report 3 ans / mutualisation conjoint → V2b
- Horloges PEA/AV → V2c
- Décote, plafonnement du quotient familial, CEHR
- Vue cloisonnée « dure » (refus de saisir le revenu du conjoint) : géré
  par un foyer mono-déclarant + approximation assumée, pas de code dédié
- Affinage densité texte de la carte (point ouvert UI)
