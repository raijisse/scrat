# Module fiscal V2b — Plafond épargne retraite (disponible de déduction)

**Date** : 2026-06-11
**Statut** : validé

## Contexte

Deuxième des trois specs de la V2 fiscale (V2a PER/économie d'impôt = faite et
mergée ; V2c horloges PEA/AV = à venir). V2b répond à « combien puis-je encore
verser **en déductible** ? » — le pendant de l'économie d'impôt de la V2a.

Prérequis V2a (en place) : `Household`/`Declarant` dans `households.json`, le
moteur `tax.rs` (`compute_tax_saving`, `simulate`, barème versionné), la carte
foyer (`FoyerPanel`) et la modal foyer (`HouseholdModal`), `DashboardData.tax_savings`.

## Principe & périmètre

Le plafond épargne retraite réel = 10 % des revenus pro N-1 (plancher/plafond
PASS) **+ report des 3 années non utilisées + mutualisation conjoint**. Modéliser
tout ça est lourd et — sans l'avis d'imposition — **moins juste** que de lire le
chiffre que l'administration calcule déjà. Donc, comme le raccourci TMI→revenu de
la V2a : on **saisit le disponible depuis l'avis d'imposition** (report 3 ans
inclus par construction).

**Tout le suivi du plafond est opt-in, par déclarant**, en 3 modes :

- **`disabled`** (défaut) — pas de jauge, pas d'alerte ; la carte économie d'impôt
  V2a fonctionne à 100 %, le plafond n'est simplement pas affiché. Pour qui verse
  peu et se sait loin du plafond.
- **`exact`** — montant saisi depuis l'avis (« Plafond épargne retraite »).
  Exact, report 3 ans inclus.
- **`estimated`** — calcul de secours pour qui n'a pas l'avis sous la main :
  `clamp(10 % × revenu, plancher = 10 % × PASS, plafond = 10 % × 8 × PASS)`,
  **sans report**, libellé « estimation ».

**Mutualisation** : toggle foyer (défaut `false`) mettant les plafonds des
déclarants suivis dans un **pool commun** où chacun puise. Couvre le cas
pacsé/marié.

Hors périmètre V2b : modélisation du report 3 ans et des revenus pro N-1 (l'avis
les capture en mode exact) ; horloges PEA/AV (V2c) ; décote/CEHR (déjà hors V2a).

## Modèle de données (`storage.rs`)

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CeilingMode {
    #[default]
    Disabled,
    Exact,
    Estimated,
}

pub struct Declarant {
    pub profile_id: String,
    pub taxable_income: f64,
    #[serde(default)]
    pub ceiling_mode: CeilingMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceiling_amount: Option<f64>, // montant de l'avis, mode `exact`
}

pub struct Household {
    pub id: String,
    pub label: String,
    pub parts: f64,
    pub declarants: Vec<Declarant>,
    #[serde(default)]
    pub mutualize_ceilings: bool,
}
```

Rétro-compat : un `households.json` V2a (sans ces champs) se charge en
`ceiling_mode: Disabled`, `ceiling_amount: None`, `mutualize_ceilings: false`.

### PASS versionné

Ajouter au fichier embarqué `tax_brackets_2026.json` un champ `pass` (valeur du
plafond annuel de la Sécurité sociale ; **à confirmer** loi de finances). Utilisé
uniquement par le mode `estimated`.

```json
{ "year": 2026, "pass": 47100, "parts_per_child": [...], "brackets": [...] }
```

## Moteur (`tax.rs`, pur)

```rust
/// Plafond résolu d'un déclarant : None si le suivi est désactivé.
pub fn resolve_ceiling(d: &Declarant) -> Option<f64> {
    match d.ceiling_mode {
        CeilingMode::Disabled => None,
        CeilingMode::Exact => d.ceiling_amount,
        CeilingMode::Estimated => {
            let pass = pass(); // depuis le fichier versionné
            let raw = 0.10 * d.taxable_income;
            Some(raw.clamp(0.10 * pass, 0.10 * 8.0 * pass))
        }
    }
}

pub struct DeclarantCeiling {
    pub profile_id: String,
    pub mode: CeilingMode,
    pub ceiling: Option<f64>,   // plafond résolu
    pub used: f64,              // versements déductibles déjà faits cette année
    pub remaining: Option<f64>, // max(0, ceiling - used) ; None si non suivi
    pub estimated: bool,        // true en mode Estimated (libellé UI)
}

pub struct CeilingStatus {
    pub household_id: String,
    pub mutualized: bool,
    pub per_declarant: Vec<DeclarantCeiling>,
    /// Pool commun quand mutualized : somme des plafonds suivis − somme des used.
    pub pool_ceiling: Option<f64>,
    pub pool_remaining: Option<f64>,
}

pub fn ceiling_status(h: &Household, per_profile: &HashMap<String, AppData>, year: i32) -> CeilingStatus;
```

- `used` par déclarant = la somme des versements déductibles de l'année sur ses
  PER (réutilise `deductible_per_total` de la V2a).
- **Mutualisé** : `pool_ceiling = Σ resolve_ceiling(d)` sur les déclarants
  `mode != Disabled` ; `pool_remaining = max(0, pool_ceiling − Σ used)`. Les lignes
  par déclarant restent calculées (pour info) mais l'UI montre le pool.
- Si `mode != Disabled` mais `ceiling = None` (mode `exact` sans montant saisi) →
  `remaining = None`, traité comme « à compléter » côté UI.

### Simulateur plafonné

`simulate` (V2a) évolue pour borner la part déductible au disponible restant :

```rust
pub struct SimResult {
    pub saving: f64,
    pub marginal_rate: f64,
    pub deductible_capped: bool, // true si extra > plafond restant
}

pub fn simulate(h, per_profile, year, extra) -> SimResult {
    // Le simulateur du FoyerPanel est au niveau foyer ("si on verse X de plus").
    // remaining (capacité déductible restante du foyer) :
    //   - mutualize_ceilings  => pool_remaining
    //   - sinon               => Σ remaining des déclarants mode != Disabled
    //   - aucun déclarant suivi => None (pas de plafonnement, comportement V2a)
    // deductible = match remaining { Some(r) => extra.min(r), None => extra }
    // saving = IR(base) - IR(base - deductible)
    // deductible_capped = remaining.map_or(false, |r| extra > r)
}
```

Justification du « Σ remaining » non mutualisé : le différentiel d'impôt est de
toute façon calculé au niveau foyer ; la capacité déductible **totale** du foyer
est bien la somme des disponibles individuels (chaque conjoint remplit le sien).
La mutualisation ne change que la possibilité qu'**un** conjoint dépasse son
propre plafond — sans effet sur ce total foyer. `Disabled` partout →
`remaining = None` → comportement V2a strict (tout déductible).

## Commandes & types

- `ceiling_status` ajouté à `DashboardData` (`Vec<CeilingStatus>`, un par foyer),
  peuplé aux DEUX sites (commands/mod.rs + web_server.rs) comme `tax_savings`.
- `SimResult` gagne `deductible_capped` (commande `simulate_per_contribution`).
- Types TS miroir : `CeilingMode`, `DeclarantCeiling`, `CeilingStatus`, champs
  `ceiling_mode`/`ceiling_amount` sur `Declarant`, `mutualize_ceilings` sur
  `Household`, `deductible_capped` sur `SimResult`.

## UI

### HouseholdModal (desktop-only, déjà isTauri-gated)

Par déclarant coché : un select **« Suivi du plafond »** (Désactivé / Exact /
Estimation) ; en mode Exact, un champ **« Plafond disponible (avis d'imposition) »**
(`min=0`). Un toggle foyer **« Mutualiser les plafonds (conjoints) »**. Aide :
« Le plafond exact figure sur ton avis d'imposition, case Plafond épargne
retraite ; report 3 ans inclus. »

### FoyerPanel

Quand au moins un déclarant a le suivi actif :
- non mutualisé → une ligne par déclarant suivi : « Plafond restant : X € »
  (+ « estimation » si mode estimated ; + « à compléter » si exact sans montant).
- mutualisé → une ligne pool unique : « Plafond restant (foyer) : X € ».
- Le simulateur affiche l'économie **plafonnée** et, quand `deductible_capped`,
  un signal « au-delà de ton plafond, plus d'économie ».
- Quand aucun suivi actif → rien de neuf (FoyerPanel V2a inchangé).

## Gestion d'erreurs

- `ceiling_amount` négatif → rejet à la saisie (`min=0` + validation
  `set_household` : `Err("plafond négatif")`).
- Mode `exact` sans montant → `remaining = None`, UI « à compléter », pas de crash.
- `pass` absent/0 dans le fichier → le mode estimated renverrait 0 ; test
  build-validation garantit `pass > 0` dans le fichier embarqué.
- Suivi off partout → `ceiling_status` renvoie des lignes vides ; aucun impact V2a.

## Tests

- **Rust `tax.rs`** : `resolve_ceiling` (disabled→None, exact→montant, estimated
  borné plancher/plafond PASS) ; `ceiling_status` non mutualisé (remaining =
  plafond − used) ; pool mutualisé (somme des plafonds − somme des used) ;
  simulateur plafonné (extra < remaining → non capé ; extra > remaining → capé,
  saving sur la part déductible seulement, `deductible_capped = true`) ; suivi off
  → simulateur = comportement V2a.
- **Rust build-validation** : `pass > 0` dans le fichier embarqué.
- **Rust `storage.rs`** : migration `Declarant`/`Household` sans les nouveaux
  champs → `Disabled`/`false` ; round-trip serde.
- **TS (vitest)** : HouseholdModal (select mode, champ montant conditionnel,
  toggle mutualisation) ; FoyerPanel (ligne plafond restant par déclarant vs pool ;
  masquée si désactivé ; signal de dépassement du simulateur).
- **Manuel avant merge** : saisir le plafond réel de Régis (avis), vérifier le
  restant après un versement déductible connu.

## Hors périmètre (→ V2c / backlog)

- Report 3 ans et revenus pro N-1 explicites (capturés par le mode exact).
- Horloges fiscales PEA/AV (V2c).
- Bannière de changement d'année « vérifie ton foyer » (backlog).
