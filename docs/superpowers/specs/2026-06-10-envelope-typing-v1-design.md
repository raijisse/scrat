# Typage des enveloppes fiscales (V1) — design

**Date** : 2026-06-10
**Statut** : validé

## Objectif

Donner à chaque compte Scrat un type d'enveloppe fiscale française (Livret A,
LDDS, LEP, PEA, PEA-PME, PER, PEE) avec suivi du plafond légal de versement.
C'est la fondation du module fiscal : aucune logique d'impôt en V1, mais le
modèle de données et l'affichage qui permettront les horloges fiscales et la
déductibilité PER en V2.

Positionnement produit : aucun outil gratuit (Wealthfolio, Ghostfolio) ne
modélise les enveloppes françaises. C'est l'axe différenciant de Scrat, avec
le mode couple.

## Périmètre

**Inclus** :
- Enum `EnvelopeType` : `livret_a | ldds | lep | pea | pea_pme | per | pee | other`
- Suppression du champ `category` ("safe"/"market"/"retirement") au profit
  de `envelope_type` (remplacement complet, avec migration)
- `opening_date` optionnelle sur les comptes PEA/PEA-PME/PER/PEE (inerte en
  V1, alimente les horloges V2)
- Jauge de plafond légal sur l'AccountCard (design validé en mockup : A1 +
  alerte A3)
- Règles (plafonds) dans un fichier JSON versionné par année, embarqué dans
  le binaire
- Parité mobile : API web (`web_server.rs`) et dashboard iOS (`dashboard.rs`)

**Exclus** (voir Backlog) : assurance-vie, calculs fiscaux, horloges de
maturité, couplage PEA/PEA-PME, allocation cible.

## Modèle de données

### Account (modifié)

```rust
pub struct Account {
    // ... champs existants inchangés ...
    pub envelope_type: EnvelopeType,      // défaut: Other
    pub opening_date: Option<String>,     // ISO 8601, optionnel
    pub needs_typing: bool,               // flag post-migration, défaut false
    // category: SUPPRIMÉ
}
```

- Enum serde `snake_case`, partagé Rust (`storage.rs`) / TS (`types.ts`)
- Désérialisation d'un `envelope_type` inconnu (fichier édité à la main,
  type V2 ouvert par un binaire V1) → repli `Other`, jamais de crash

### Migration (storage.rs, au chargement)

Déclencheur : présence de `category` / absence de `envelope_type` dans le
JSON. Chaque profil (regis, eva) migre indépendamment à son premier
chargement.

1. **Backup d'abord** : copie `data.json` → `data.pre-envelope.bak` (une
   seule fois). Si le backup échoue → pas de migration, app en
   lecture sur l'ancien schéma, erreur loggée.
2. **Heuristique par label** (insensible casse/accents) :
   `"livret a"` → `livret_a`, `"ldds"`/`"livret dd"` → `ldds`,
   `"lep"` → `lep`, `"pea-pme"` → `pea_pme`, `"pea"` → `pea`,
   `"per"` → `per`, `"pee"` → `pee`
3. **Repli par ancienne catégorie** : `retirement` → `per` ;
   `safe`/`market` → `other` + `needs_typing: true` (on ne devine jamais
   entre Livret A et LDDS). Un compte sans clé `category` (cas non
   atteignable avec les fichiers réels — l'ancien binaire sérialisait
   toujours le champ) est ignoré par la migration : il reste `other`,
   non flagué.
4. **Résolution du flag** : sauvegarder le formulaire d'un compte flagué
   remet `needs_typing: false`, quel que soit le type choisi (y compris
   "Autre" confirmé).
5. La première sauvegarde réécrit le fichier au nouveau format (le champ
   `category` disparaît). Recharger un fichier migré ne re-migre pas
   (idempotence).

### Règles versionnées — `envelope_rules_2026.json`

Embarqué via `include_str!`. Mise à jour annuelle (loi de finances) = un
diff de données, pas de code.

```json
{
  "year": 2026,
  "envelopes": {
    "livret_a": { "label": "Livret A", "plafond": 22950,  "basis": "balance"  },
    "ldds":     { "label": "LDDS",     "plafond": 12000,  "basis": "balance"  },
    "lep":      { "label": "LEP",      "plafond": 10000,  "basis": "balance"  },
    "pea":      { "label": "PEA",      "plafond": 150000, "basis": "deposits" },
    "pea_pme":  { "label": "PEA-PME",  "plafond": 225000, "basis": "deposits" },
    "per":      { "label": "PER",      "plafond": null },
    "pee":      { "label": "PEE",      "plafond": null },
    "other":    { "label": "Autre",    "plafond": null }
  }
}
```

Bases de calcul :
- `balance` (livrets) : dernier solde connu — c'est le solde qui bloque les
  versements ; les intérêts peuvent légalement dépasser le plafond
- `deposits` (PEA) : `initial_balance + Σ contributions positives` — les
  retraits ne réduisent pas les versements cumulés (règle légale).
  `total_deposits` (champ utilisateur, inclut le pré-tracking) fait foi
  quand il est défini ; reconstruction par entries sinon.

## Calcul — `src-tauri/src/envelopes.rs`

Nouveau module, même gabarit que `net_worth.rs`.

```rust
pub struct EnvelopeSummary {
    pub account_id: String,
    pub envelope_type: EnvelopeType,
    pub label: String,            // depuis les règles
    pub plafond: Option<f64>,
    pub basis: Option<String>,    // "balance" | "deposits"
    pub basis_amount: f64,
    pub remaining: f64,           // max(0, plafond - basis_amount)
    pub pct: f64,                 // clamp [0, 100]
    pub near_limit: bool,         // pct >= NEAR_LIMIT_PCT (90.0)
}
```

- Plafond `null` → pas de jauge (badge seul)
- Solde > plafond → `pct = 100`, `remaining = 0`, pas de warning rouge
- Compte sans entry → base = `initial_balance`
- Exposé via commande Tauri `get_envelope_summaries()`, le JSON de
  `web_server.rs` et le HTML de `dashboard.rs`

## UI

### AccountCard (design validé en mockup)

- Badge enveloppe : pill violette uppercase 9px, cohérente avec les labels
  existants
- Jauge objectif **inchangée** (violet, 6px) + libellé "Objectif 2026" —
  la target reste le héros de la carte
- Jauge plafond : barre fine cyan 3px + libellé "Plafond légal" + ligne
  "Reste X €" — uniquement si l'enveloppe a un plafond
- Pill ambre "Plafond à X%" dans le header dès `near_limit` (90 %)
- `per`/`pee`/`other` : badge seul, silhouette inchangée

### Formulaires

- Select "Type d'enveloppe" (8 valeurs, défaut Autre) dans le formulaire
  compte — concrètement la modal `EnvelopeEditModal` (premier formulaire
  d'édition de compte de l'app), desktop-only (pas de route POST web en V1)
- Champ "Date d'ouverture" visible uniquement pour PEA/PEA-PME/PER/PEE,
  optionnel

### Bannière post-migration

Pattern `NewYearBanner` : "N comptes à typer", clic → formulaire du compte.
Disparaît quand plus aucun compte n'a `needs_typing` (typer un compte ou
confirmer "Autre" le résout).

### Mobile

- `web_server.rs` : `EnvelopeSummary` dans le JSON pour la web app iPhone
- `dashboard.rs` : version texte ("Reste 4 500 €") dans le HTML statique

## Gestion d'erreurs

- Jamais de migration sans backup réussi
- `envelope_type` inconnu → `Other` (forward-compat V2)
- Règles JSON : validées par un test au build (parse + 8 types présents),
  pas de validation runtime (`include_str!` rend l'absence impossible)
- `pct` clampé [0, 100], `remaining` jamais négatif

## Tests

- **Rust `envelopes.rs`** : chaque `basis` (deposits ignore les retraits),
  plafond null, solde > plafond, compte vide, `near_limit` à 89/90/91
- **Rust `storage.rs`** : heuristique label (casse/accents), repli
  catégorie, `needs_typing`, backup créé, idempotence de la migration
- **TS (vitest)** : AccountCard avec/sans plafond, pill ambre ≥ 90 %,
  champ date conditionnel
- **Manuel avant merge** : migration sur copie des vrais `data.json`
  (regis + eva)

## Limitations connues

- Plafond PEA-PME traité par compte (225 k€), sans couplage légal avec le
  PEA (225 k€ *combinés*). Faux à la marge pour les gros patrimoines —
  assumé en V1.
- Les plafonds sont ceux de 2026 ; pas de mécanisme de sélection d'année
  (le fichier embarqué fait foi).

## Backlog — à explorer plus tard

- **Couplage PEA/PEA-PME** : plafond combiné 225 k€
- **Assurance-vie** : enveloppe + abattements 4 600/9 200 € après 8 ans
- **Horloges fiscales** : maturité 5 ans PEA, 8 ans AV (consomme
  `opening_date`)
- **PER V2** : versements déductibles, TMI en réglage de profil, plafond
  épargne retraite (10 % revenus N-1, report 3 ans, mutualisation couple),
  carte "économie d'impôt estimée"
- **Widget "capacité foyer"** sur le Dashboard (option B écartée du mockup) :
  capacité de versement restante agrégée par type, niveau couple
- **Allocation cible par enveloppe + drift** (inspiration Wealthfolio
  `allocation-targets` : `current-vs-target-card`, `drift-band-slider`) :
  définir "60 % sécurisé / 30 % marché / 10 % retraite" et suggérer où
  verser le prochain euro — lecture "épargnant" du rebalancing
- **Retirement planner** (inspiration Wealthfolio `features/goals/
  retirement-planner`) : à étudier pour le PER V2
- **Donut par enveloppe** : variante du `GeoDonut` existant
- **Font** : remplacer JetBrains Mono ? (discussion thème globale)
- **Refresh UI général** : à cadrer séparément
