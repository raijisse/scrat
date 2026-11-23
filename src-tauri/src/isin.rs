//! ISIN d'une ligne, retrouvé à la demande (fiche d'une position) : rien
//! n'est stocké dans les données. Le ticker le porte parfois lui-même
//! (`IE000BI8OT95.SG`) ; sinon la recherche d'Euronext le donne pour les
//! places Euronext (`CW8.PA` → LU1681043599). Ailleurs (Xetra, US, crypto) :
//! inconnu. Réponses gardées en mémoire (une absence, quelques heures).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Une absence (place inconnue, Euronext muet ou injoignable) se retente après.
const MISS_TTL: Duration = Duration::from_secs(6 * 3600);

/// Format ISIN (2 lettres, 9 caractères, 1 chiffre) et clé de contrôle (Luhn
/// sur les chiffres, lettres converties A=10 … Z=35).
pub fn valid_isin(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 12
        || !b[..2].iter().all(u8::is_ascii_uppercase)
        || !b[2..11].iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        || !b[11].is_ascii_digit()
    {
        return false;
    }
    let digits: Vec<u32> = s
        .chars()
        .flat_map(|c| {
            let v = c.to_digit(36).expect("alphanumérique vérifié");
            if v >= 10 { vec![v / 10, v % 10] } else { vec![v] }
        })
        .collect();
    let sum: u32 = digits
        .iter()
        .rev()
        .enumerate()
        .map(|(i, &d)| if i % 2 == 1 { let x = d * 2; if x > 9 { x - 9 } else { x } } else { d })
        .sum();
    sum % 10 == 0
}

/// L'ISIN que porte le ticker lui-même (`IE000BI8OT95.SG`), s'il en porte un.
pub fn isin_in_ticker(ticker: &str) -> Option<String> {
    let root = ticker.split('.').next()?.to_ascii_uppercase();
    valid_isin(&root).then_some(root)
}

/// Places Euronext par suffixe Yahoo : marchés réglementés et de croissance.
fn euronext_mics(suffix: &str) -> &'static [&'static str] {
    match suffix {
        "PA" => &["XPAR", "ALXP", "XMLI"],
        "AS" => &["XAMS", "ALXA", "TNLA"],
        "BR" => &["XBRU", "ALXB", "MLXB"],
        "LS" => &["XLIS", "ALXL", "ENXL"],
        "IR" => &["XMSM", "XESM"],
        "OL" => &["XOSL", "MERK", "XOAS"],
        "MI" => &["MTAA", "ETFP", "EXGM"],
        _ => &[],
    }
}

/// Dans la réponse de la recherche Euronext : l'ISIN de la cotation dont le
/// mnémonique est `symbol` sur l'une des places `mics`.
pub fn pick_euronext_isin(json: &serde_json::Value, symbol: &str, mics: &[&str]) -> Option<String> {
    let tag = format!("<span class='symbol'>{}</span>", symbol.to_ascii_uppercase());
    json.as_array()?.iter().find_map(|item| {
        let isin = item.get("isin")?.as_str()?;
        let mic = item.get("mic")?.as_str()?;
        let label = item.get("label")?.as_str()?;
        (mics.contains(&mic) && label.to_ascii_uppercase().contains(&tag.to_ascii_uppercase()) && valid_isin(isin))
            .then(|| isin.to_string())
    })
}

async fn euronext_isin(ticker: &str) -> Option<String> {
    let (symbol, suffix) = ticker.rsplit_once('.')?;
    let mics = euronext_mics(&suffix.to_ascii_uppercase());
    if mics.is_empty() || symbol.is_empty() {
        return None;
    }
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(10))
        .build()
        .ok()?;
    let json: serde_json::Value = client
        .get("https://live.euronext.com/en/instrumentSearch/searchJSON")
        .query(&[("q", symbol)])
        .send()
        .await
        .ok()?
        .json()
        .await
        .ok()?;
    pick_euronext_isin(&json, symbol, mics)
}

fn cache() -> &'static Mutex<HashMap<String, (Option<String>, Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Option<String>, Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// L'ISIN d'un ticker : celui qu'il porte, sinon celui d'Euronext.
pub async fn isin_of(ticker: &str) -> Option<String> {
    let ticker = ticker.trim();
    if let Some(isin) = isin_in_ticker(ticker) {
        return Some(isin);
    }
    let key = ticker.to_ascii_uppercase();
    if let Some((hit, at)) = cache().lock().unwrap_or_else(|p| p.into_inner()).get(&key).cloned() {
        if hit.is_some() || at.elapsed() < MISS_TTL {
            return hit;
        }
    }
    let found = euronext_isin(ticker).await;
    cache().lock().unwrap_or_else(|p| p.into_inner()).insert(key, (found.clone(), Instant::now()));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isin_check_digit() {
        for ok in ["LU1681043599", "FR0000120073", "IE000BI8OT95", "IE00BK5BQT80", "US0378331005"] {
            assert!(valid_isin(ok), "{ok}");
        }
        for bad in ["LU1681043598", "FR000012007", "fr0000120073", "CW8", "1E00BK5BQT80", "IE00BK5BQT8X"] {
            assert!(!valid_isin(bad), "{bad}");
        }
    }

    #[test]
    fn a_ticker_can_carry_its_isin() {
        assert_eq!(isin_in_ticker("IE000BI8OT95.SG").as_deref(), Some("IE000BI8OT95"));
        assert_eq!(isin_in_ticker("ie000bi8ot95.sg").as_deref(), Some("IE000BI8OT95"));
        assert_eq!(isin_in_ticker("CW8.PA"), None);
        assert_eq!(isin_in_ticker("BTC-EUR"), None);
    }

    #[test]
    fn euronext_answer_is_read_on_the_right_market() {
        let label = |sym: &str, mic: &str| {
            format!("<span class='name'><a href='/x'>Fonds</a></span><span class='symbol'>{sym}</span><span class='mic'>{mic}</span>")
        };
        let json = serde_json::json!([
            { "isin": "IE00BK5BQT80", "mic": "XAMS", "label": label("CW8", "XAMS") },
            { "isin": "LU1681043599", "mic": "ETFP", "label": label("CW8", "ETFP") },
            { "isin": "FR0000120073", "mic": "XPAR", "label": label("CW8X", "XPAR") },
            { "isin": "LU1681043599", "mic": "XPAR", "label": label("CW8", "XPAR") },
        ]);
        assert_eq!(pick_euronext_isin(&json, "CW8", euronext_mics("PA")).as_deref(), Some("LU1681043599"));
        assert_eq!(pick_euronext_isin(&json, "cw8", euronext_mics("AS")).as_deref(), Some("IE00BK5BQT80"));
        assert_eq!(pick_euronext_isin(&json, "CW8", euronext_mics("BR")), None, "pas coté à Bruxelles");
        assert_eq!(pick_euronext_isin(&serde_json::json!({"x": 1}), "CW8", euronext_mics("PA")), None);
    }

    /// Réseau : `cargo test --lib isin -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_euronext_lookup() {
        assert_eq!(isin_of("CW8.PA").await.as_deref(), Some("LU1681043599"));
        assert_eq!(isin_of("AI.PA").await.as_deref(), Some("FR0000120073"));
        assert_eq!(isin_of("VWCE.DE").await, None, "Xetra : hors Euronext");
    }
}
