# Valeur nette de sortie — titres (v1) — Design

> Design figé le 2026-07-04. Issu de l'évaluation 6-personas (coup de cœur du CGP :
> « le patrimoine net ment par optimisme »). v1 volontairement bornée aux **titres (CTO/PEA)**,
> là où le PRU donne la plus-value latente proprement et où les règles de sortie sont nettes.

## Objectif

Montrer, à côté du patrimoine **brut**, une estimation du patrimoine **net de fiscalité de sortie**
sur les comptes-titres — pour que le chiffre cesse de « mentir par optimisme » quand on a des
plus-values latentes.

## Périmètre

**Dans le v1 :**
- Fonction Rust pure qui estime l'**impôt de sortie latent** sur les comptes-titres (CTO, PEA, PEA-PME).
- Champ `latent_exit_tax` sur `NetWorth`.
- Un **toggle Brut / Net** sur le Hero du Dashboard, honnêtement étiqueté.

**Hors v1 (assumé, affiché au brut) :**
- Assurance-vie (abattement 4 600/9 200 + taux selon 8 ans), PER (sortie au barème), immobilier
  (PV immobilière, abattements durée), livrets (déjà nets). Ces enveloppes restent au brut.
- CSG déductible, abattement pour durée du CTO (titres antérieurs à 2018), clôture réelle d'un PEA <5 ans.
- Toute application de la fiscalité au **graphe** historique (le toggle n'affecte que le chiffre d'en-tête).

## Décisions de conception

1. **v1 = titres seuls.** Le PRU (`avg_cost`) donne la PV latente par ligne ; les autres enveloppes
   (opaques) sont hors scope et restent au brut. Un « patrimoine net global » qui ne nette que les
   titres serait trompeur → le toggle est **étiqueté** en conséquence (voir Toggle).
2. **Fisca en Rust** (avec `tax.rs`) : une source de vérité unique pour les règles fiscales, testable
   sans runtime Tauri (comme `tax.rs`/`envelopes.rs`).
3. **Gain agrégé par compte, `max(0, gain)`** : dans une enveloppe, moins-values et plus-values se
   compensent (comme à la liquidation) ; une enveloppe globalement en perte ne génère pas d'impôt.
4. **C'est une estimation** — affichée comme telle (label « Net\* » + note).

## Règles fiscales v1

Gain latent d'un compte-titres = `Σ (market_value − parts × avg_cost)` sur ses positions.

| Enveloppe (`envelope_type`) | Impôt sur `max(0, gain)` |
|---|---|
| `cto` | × **0,30** (PFU : 12,8 % IR + 17,2 % PS) |
| `pea` / `pea_pme`, **`matured`** (≥5 ans) | × **0,172** (exo IR ; PS 17,2 %) |
| `pea` / `pea_pme`, **non `matured`** (<5 ans) | × **0,30** (PFU) |
| gain ≤ 0 | **0** |
| tout autre `envelope_type` | **0** (hors scope v1) |

`latent_exit_tax = Σ` sur tous les comptes-titres du profil.

## Architecture — unités

| Unité | Rôle | Fichiers |
|---|---|---|
| `exit_tax.rs` | Fonction pure `latent_exit_tax(...)` + constantes de taux. | create `src-tauri/src/exit_tax.rs` (+ `mod exit_tax;` dans `lib.rs`) |
| `NetWorth` + champ | `latent_exit_tax: f64` ajouté ; rempli par l'assembleur. | `src-tauri/src/net_worth.rs` (struct) ; `commands/properties.rs` (get_net_worth) + l'assemblage de `get_all_data` |
| Toggle Hero | Bascule Brut/Net, persistée localStorage. | `src/components/Hero.tsx` (+ `.css`), `src/pages/DashboardPage.tsx` (passe la prop), `src/types.ts` (NetWorth += `latent_exit_tax`) |

### Signature Rust (pure, testable)
```
pub const PFU_RATE: f64 = 0.30;
pub const SOCIAL_RATE: f64 = 0.172;
/// Impôt de sortie latent estimé (titres uniquement), sommé sur les comptes.
/// `gain_by_account` : PV latente agrégée par compte (market_value − coût).
/// `matured_pea` : ids de comptes PEA/PEA-PME arrivés à maturité (≥5 ans).
pub fn latent_exit_tax(
    accounts: &[Account],
    gain_by_account: &HashMap<String, f64>,
    matured_pea: &HashSet<String>,
) -> f64
```
Règle par compte : `cto` → `max(0,gain)×PFU_RATE` ; `pea|pea_pme` → `max(0,gain) × (if matured {SOCIAL_RATE} else {PFU_RATE})` ; sinon `0`.
L'assembleur construit `gain_by_account` depuis les portefeuilles déjà calculés (`Portfolio.total_gain` par compte) et `matured_pea` depuis les `MaturityStatus` (`matured == true`).

## Toggle (Hero)

- Interrupteur **Brut / Net** près du chiffre de patrimoine ; état `localStorage` `scrat.networth.net`, défaut **Brut**.
- Mode **Net** : affiche `total − latent_exit_tax`, label **« Net\* »** + note « \* net de fiscalité de
  sortie estimée sur les titres (CTO/PEA) ; livrets, immo et AV au brut. »
- **Masqué si `latent_exit_tax == 0`** (rien à nette).
- Valeur via `useMoney` (privacy-safe). Le graphe reste au brut.

## Data flow
```
get_net_worth / get_all_data (Rust)
  → portefeuilles par compte (Portfolio.total_gain = PV latente/compte)
  → gain_by_account + matured_pea (depuis MaturityStatus)
  → exit_tax::latent_exit_tax(...) → NetWorth.latent_exit_tax
→ DashboardData.net_worth → front
Hero(netWorth brut, latentExitTax) + état toggle → affiche brut | brut − tax
```

## Cas limites & erreurs
- `latent_exit_tax == 0` (pas de titres / que des moins-values) → toggle masqué.
- Privacy → `useMoney` masque les deux valeurs.
- Offline / read-only → non affecté (affichage seul).
- Compte-titres sans cotation (prix indispo) → sa PV n'est pas calculable ; on l'exclut du gain (pas
  d'impôt fantôme) — cohérent avec `Portfolio.total_gain` qui n'agrège que les lignes valorisées.

## Tests
- **Rust `exit_tax`** : CTO → 30 % ; PEA mûr → 17,2 % ; PEA <5 ans → 30 % ; gain ≤ 0 → 0 ;
  enveloppe hors-titres → 0 ; somme multi-comptes ; compte sans gain (absent de la map) → 0.
- **Front Hero** : toggle bascule brut ↔ brut−tax ; label « Net\* » + note en mode net ; toggle absent
  si `latent_exit_tax == 0` ; montants via `useMoney`.

## Hors scope (rappel)
AV / PER / immo / livrets nets de sortie, CSG déductible, abattements durée, application au graphe,
patrimoine net « global » complet. Autant de slices ultérieurs.
