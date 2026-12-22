//! Static side of the MCP endpoint: tool schemas, rules texts, prompt.
//! Schemas stay in the subset every client accepts: one string `type` per
//! field, no `oneOf` / `anyOf` / `allOf` / `$ref`, at most 2 levels of objects.
//! The rules are repeated in the tool descriptions and in `instructions`:
//! a small local model may never read the prompt.

use serde_json::{json, Value};

pub const SERVER_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
pub const DEFAULT_VERSION: &str = "2025-06-18";

pub const TOOL_NAMES: [&str; 5] = ["list_accounts", "check_import", "save_import", "undo_import", "list_imports"];

pub const PROMPT_NAME: &str = "import-statement";
pub const PROMPT_BOURSOBANK: &str = "boursobank-pea";

/// (name, title, description) of each prompt.
pub const PROMPTS: [(&str, &str, &str); 2] = [
    (PROMPT_NAME, "Importer un relevé", "Règles pour saisir un relevé bancaire dans Scrat."),
    (PROMPT_BOURSOBANK, "Relevé PEA BoursoBank", "Relevé d'espèces d'un PEA BoursoBank, champ par champ."),
];

/// Rules of an import, one sentence each.
const RULES: &str = "\
1. Lis le texte du PDF, pas une image.\n\
2. Recopie les chiffres sans les calculer.\n\
3. Une opération par ligne du relevé.\n\
4. Date d'opération, pas date de valeur.\n\
5. Mets dans `amount` le montant débité ou crédité ; n'invente rien d'absent du relevé : ni cours, ni frais, ni parts détenues.\n\
6. Sans ISIN, choisis la ligne (`position_id`) par son nom dans `list_accounts`.\n\
7. Solde de départ dans `opening_cash`, nouveau solde dans `closing_cash`.\n\
8. Choisis le compte avec `list_accounts` ; demande à l'utilisateur en cas de doute.\n\
9. Appelle `check_import` jusqu'à zéro erreur.\n\
10. Montre le résumé tel quel et attends le go de l'utilisateur.\n\
11. Puis appelle `save_import`.";

pub fn instructions() -> String {
    format!("Scrat : saisie d'un relevé bancaire. Règles :\n{RULES}")
}

pub fn prompt_text() -> String {
    format!("Importe un relevé dans Scrat. Règles :\n{RULES}")
}

/// Text of a prompt by name.
pub fn prompt_by_name(name: &str) -> Option<String> {
    match name {
        PROMPT_NAME => Some(prompt_text()),
        PROMPT_BOURSOBANK => Some(boursobank_prompt_text()),
        _ => None,
    }
}

/// BoursoBank PEA cash statement: where each field sits on the page.
pub fn boursobank_prompt_text() -> String {
    format!(
        "Importe un relevé PEA BoursoBank (« Extrait de votre compte en EUR — Compte à vue P.E.A. ») dans Scrat.\n\
Correspondances :\n\
- `Période Du … au …` : `period_from` / `period_to`.\n\
- `Solde au` : `opening_cash`. `Nouveau solde en EUR` : `closing_cash`. Un « 1 » isolé avant « Nouveau solde » est parasite : vérifie départ + crédits − débits = nouveau solde.\n\
- `VIR Virement depuis BoursoBank` : `deposit`.\n\
- `COUPONS ECHEANCE` : `dividend`.\n\
- `ACHAT COMPTANT` : `buy`. `Nom de la valeur` : ligne choisie par son nom dans `list_accounts` (`position_id`), ex. « AMUND.PEA MOND.ETF » est Amundi PEA Monde, pas l'ETF Émergents. `Quantité` : `shares`. Le débit tel qu'imprimé, frais compris : `amount`.\n\
- `VENTE COMPTANT` : `sell`, même principe avec le crédit.\n\
- Colonne « Date opération », jamais « Date valeur ».\n\
- C'est un relevé d'espèces : pas d'ISIN, pas de cours, pas de liste de titres. N'envoie jamais `closing_lines`.\n\
- Tout autre libellé : demande à l'utilisateur.\n\
Règles générales :\n{RULES}"
    )
}

fn operation_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "date": {"type": "string", "description": "Date d'opération AAAA-MM-JJ (pas la date de valeur)."},
            "kind": {"type": "string", "enum": ["deposit", "withdrawal", "buy", "sell", "dividend", "fee"],
                "description": "deposit/withdrawal : versement/retrait ; buy/sell : achat/vente ; dividend : dividende ; fee : frais."},
            "isin": {"type": "string", "description": "ISIN du titre, s'il figure sur le relevé."},
            "position_id": {"type": "string", "description": "Id de la ligne (list_accounts), à défaut d'ISIN."},
            "ticker": {"type": "string", "description": "Ticker, pour créer une ligne absente du compte."},
            "label": {"type": "string", "description": "Libellé du relevé."},
            "shares": {"type": "number", "description": "Nombre de parts (achat, vente)."},
            "price": {"type": "number", "description": "Cours unitaire, seulement s'il figure sur le relevé."},
            "fees": {"type": "number", "description": "Frais, seulement s'ils figurent sur le relevé."},
            "amount": {"type": "number", "description": "Montant débité ou crédité du relevé, positif."}
        },
        "required": ["date", "kind"]
    })
}

fn import_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "profile": {"type": "string", "description": "Id du profil ; facultatif si le jeton n'en voit qu'un."},
            "account": {"type": "string", "description": "Id du compte (list_accounts)."},
            "source": {"type": "string", "description": "Nom du relevé, ex. « Relevé PEA novembre 2026 »."},
            "period_from": {"type": "string", "description": "Début de la période AAAA-MM-JJ."},
            "period_to": {"type": "string", "description": "Fin de la période AAAA-MM-JJ."},
            "operations": {"type": "array", "description": "Une opération par ligne du relevé.", "items": operation_schema()},
            "opening_cash": {"type": "number", "description": "Solde espèces de départ du relevé."},
            "closing_cash": {"type": "number", "description": "Nouveau solde espèces du relevé."},
            "closing_lines": {"type": "array", "description": "Parts détenues en fin de période, seulement si le relevé les liste. Relevé d'espèces sans liste de titres : omets ce champ.",
                "items": {
                    "type": "object",
                    "properties": {
                        "isin": {"type": "string", "description": "ISIN de la ligne."},
                        "position_id": {"type": "string", "description": "Id de la ligne, à défaut d'ISIN."},
                        "shares": {"type": "number", "description": "Parts détenues."}
                    },
                    "required": ["shares"]
                }}
        },
        "required": ["account", "source", "period_from", "period_to", "operations"]
    })
}

fn profile_only_schema() -> Value {
    json!({
        "type": "object",
        "properties": {"profile": {"type": "string", "description": "Id du profil ; facultatif si le jeton n'en voit qu'un."}}
    })
}

pub fn tools() -> Value {
    json!([
        {
            "name": "list_accounts",
            "title": "Comptes",
            "description": "Liste les comptes du profil (id, libellé, enveloppe, espèces, date de la dernière saisie) et leurs lignes (position_id, ticker, libellé, ISIN, parts). À appeler en premier pour choisir le compte et les lignes.",
            "inputSchema": profile_only_schema(),
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "check_import",
            "title": "Contrôler un relevé",
            "description": format!("Contrôle un relevé sans rien écrire : ce qui est juste, à corriger, à ajouter, et le rapprochement avec le solde de fin. Rappelle-le jusqu'à zéro erreur, puis montre le résumé tel quel à l'utilisateur et attends son go. Règles :\n{RULES}"),
            "inputSchema": import_schema(),
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "save_import",
            "title": "Enregistrer un relevé",
            "description": format!("Enregistre le relevé, seulement après un check_import sans erreur et le go de l'utilisateur. Même relevé deux fois : rien n'est écrit en double. Règles :\n{RULES}"),
            "inputSchema": import_schema(),
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true}
        },
        {
            "name": "undo_import",
            "title": "Annuler un import",
            "description": "Annule un import enregistré (id donné par save_import ou list_imports) : Scrat redevient tel qu'avant. Refusé tant qu'un import plus récent touche les mêmes opérations : annule-le d'abord.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "profile": {"type": "string", "description": "Id du profil ; facultatif si le jeton n'en voit qu'un."},
                    "import_id": {"type": "string", "description": "Id de l'import à annuler."}
                },
                "required": ["import_id"]
            },
            "annotations": {"readOnlyHint": false, "destructiveHint": true}
        },
        {
            "name": "list_imports",
            "title": "Imports",
            "description": "Liste les imports du profil, du plus récent au plus ancien, annulés compris (id, source, période, date, résumé).",
            "inputSchema": profile_only_schema(),
            "annotations": {"readOnlyHint": true}
        }
    ])
}
