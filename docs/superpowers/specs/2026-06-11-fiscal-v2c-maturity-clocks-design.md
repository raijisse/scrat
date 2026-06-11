# Module fiscal V2c — Horloges fiscales PEA / Assurance-vie

**Date** : 2026-06-11
**Statut** : validé

## Contexte

Troisième et dernière spec de la V2 fiscale (V2a PER/économie + V2b plafond
épargne retraite = faites et mergées). V2c affiche, sur la page détail d'un
compte, l'**horloge de maturité fiscale** des enveloppes datées : PEA/PEA-PME
(exonération d'IR après 5 ans) et assurance-vie (abattement annuel sur les
gains après 8 ans). Nécessite d'**ajouter l'enveloppe `assurance_vie`** (absente
du catalogue V1).

Prérequis en place : `Account.opening_date` (posé inerte en V1), le mécanisme
`DATED_TYPES` de `EnvelopeEditModal`, `envelope_rules_2026.json` embarqué et
chargé par `envelopes.rs`, le pattern `DashboardData` (desktop + web).

## Périmètre

- Nouvelle enveloppe `assurance_vie`.
- Horloge de maturité = **pur calcul de dates** (`opening_date + seuil`) :
  mûr / temps restant, sur PEA, PEA-PME (5 ans) et AV (8 ans).
- **Annotation statique** de la conséquence fiscale (texte non chiffré) :
  PEA → exonération d'IR ; AV → abattement 4 600 € (seul) / 9 200 € (couple).
- Affichage **uniquement sur `ComptesDetailPage`** (page dédiée d'un compte) —
  **rien sur le Dashboard ni la grille Comptes** (cartes déjà denses).

**Hors périmètre** : conséquence chiffrée (gains par enveloppe, impôt évité,
prélèvements sociaux) ; blocage PER (retraite) / PEE (5 ans par versement) ;
toute modélisation de retrait. Annotation = texte statique, aucun montant de
gain calculé.

## Modèle de données

### EnvelopeType + catalogue

- Ajouter `AssuranceVie` à l'enum `EnvelopeType` (`storage.rs`), serde
  `"assurance_vie"`.
- `EnvelopeType::category()` : `AssuranceVie => "market"` (véhicule
  d'investissement ; approximation assumée — l'AV est mixte fonds €/UC).
- Heuristique de migration label (`envelope_type_from_label`) : `"assurance vie"`
  / `"assurance-vie"` / `"av"` (mot entier) → `AssuranceVie`. Utile seulement si
  un foyer n'a pas encore migré (la migration V1 a déjà tourné pour Régis/Eva).

### Règle de maturité versionnée

`EnvelopeRule` (dans `envelopes.rs`) gagne `maturity_years: Option<u32>`.
`envelope_rules_2026.json` :

```json
{
  "livret_a":     { "label": "Livret A", "plafond": 22950,  "basis": "balance"  },
  ...
  "pea":          { "label": "PEA",      "plafond": 150000, "basis": "deposits", "maturity_years": 5 },
  "pea_pme":      { "label": "PEA-PME",  "plafond": 225000, "basis": "deposits", "maturity_years": 5 },
  "assurance_vie":{ "label": "Assurance-vie", "plafond": null, "basis": null, "maturity_years": 8 },
  "per":          { "label": "PER",      "plafond": null },
  ...
}
```

Les enveloppes sans `maturity_years` (livrets, PER, PEE, Other) → pas d'horloge.
Rétro-compat : `#[serde(default)]` sur `maturity_years` ; les règles existantes
sans la clé se chargent à `None`.

### EnvelopeEditModal

`assurance_vie` ajouté aux `DATED_TYPES` (capture `opening_date`) et présent dans
`ENVELOPE_LABELS` (le select itère déjà `ENVELOPE_LABELS`).

## Calcul (`envelopes.rs`, pur)

```rust
#[derive(Debug, Clone, Serialize)]
pub struct MaturityStatus {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub maturity_years: u32,
    pub matured: bool,
    pub maturity_date: Option<String>,   // ISO ; None si opening_date absent
    pub months_remaining: Option<i64>,   // None si mûr ou opening_date absent
    pub opening_year: Option<i32>,       // pour "exonéré depuis YYYY"
    pub needs_opening_date: bool,        // dated type sans opening_date
}

/// Un MaturityStatus par compte dont l'enveloppe a un `maturity_years`.
/// `today` est passé en paramètre (testable ; la commande fournit Local::now()).
pub fn compute_maturities(data: &AppData, today: NaiveDate) -> Vec<MaturityStatus>;
```

- Pour chaque compte dont `rule.maturity_years` est `Some(n)` :
  - `opening_date` absent → `needs_opening_date = true`, `matured = false`,
    `maturity_date/months_remaining/opening_year = None`.
  - sinon `maturity_date = opening_date + n ans` (chrono) ;
    `matured = today >= maturity_date` ;
    `months_remaining = (mois entre today et maturity_date).max(0)` si non mûr,
    sinon `None` ; `opening_year = opening_date.year()`.
- Comptes dont l'enveloppe n'a pas de `maturity_years` → absents du Vec.
- Exposé via `DashboardData.maturities: Vec<MaturityStatus>` (peuplé aux deux
  sites, comme `envelope_summaries`) + commande `get_maturities` (parité API).

## UI — `ComptesDetailPage` uniquement

Sous l'en-tête du compte, une ligne de maturité affichée seulement si un
`MaturityStatus` existe pour le compte :

- mûr : « PEA · exonéré d'IR ✓ depuis {opening_year} » ;
  AV : « Assurance-vie · abattement actif ✓ (depuis {opening_year}) ».
- en cours : « PEA · exonération d'IR dans {X ans Y mois} » ;
  AV : « Assurance-vie · abattement {4 600 € seul | 9 200 € couple} dans {X ans Y mois} ».
- `needs_opening_date` : « Date d'ouverture à renseigner » → bouton ouvrant la
  `EnvelopeEditModal` déjà montée sur cette page.

**Couple-aware (AV)** : l'abattement 4 600 €/9 200 € selon que le profil du
compte (`currentProfile`) appartient à un foyer à ≥ 2 déclarants — résolu depuis
`households` (déjà dans le contexte). PEA : pas de variante couple.

Le formatage du « X ans Y mois » et le choix du texte sont composés côté
frontend à partir du `MaturityStatus` structuré + le flag couple (cohérent avec
la façon dont FoyerPanel compose son texte).

## Types TS

`EnvelopeType` gagne `"assurance_vie"` ; `ENVELOPE_LABELS` gagne l'entrée
« Assurance-vie » ; `MaturityStatus` miroir (snake_case) ; `DashboardData`
gagne `maturities: MaturityStatus[]`. Contexte : surface `maturities`
(défaut `[]`), comme `ceilingStatus`/`taxSavings`.

## Gestion d'erreurs

- `opening_date` mal formé (édition manuelle du JSON) → le parse échoue déjà au
  chargement de `AppData` (NaiveDate) ; aucun traitement neuf requis.
- Enveloppe datée sans `opening_date` → `needs_opening_date`, pas de crash.
- `maturity_years` absent du fichier pour un type → pas d'horloge (None).
- Test build-validation : PEA/PEA-PME = 5, AV = 8 dans le fichier embarqué.

## Tests

- **Rust `envelopes.rs`** : `compute_maturities` — mûr (today > maturité),
  non mûr (months_remaining > 0), pile à la date (today == maturité → mûr),
  `opening_date` absent (needs_opening_date), enveloppe sans maturity_years
  (absente du Vec), AV 8 ans vs PEA 5 ans.
- **Rust build-validation** : maturity_years attendus dans le fichier.
- **Rust `storage.rs`** : `AssuranceVie` serde `"assurance_vie"` ;
  `category()` → "market" ; heuristique label « assurance vie » → AssuranceVie ;
  legacy rules sans `maturity_years` → None.
- **TS (vitest)** : ComptesDetailPage affiche la ligne (PEA exonéré ; AV couple
  vs seul ; à compléter) ; absence de ligne pour un livret ;
  `assurance_vie` dans ENVELOPE_LABELS et le select de la modal.
- **Manuel avant merge** : saisir/ouvrir un PEA daté et une AV sur les vraies
  données, vérifier la maturité affichée.

## Hors périmètre (→ backlog)

- Conséquence fiscale chiffrée (gains, impôt évité, prélèvements sociaux 17,2 %).
- Blocage PER (retraite) / PEE (5 ans par versement, par versement).
- Bannière de changement d'année (backlog existant).
