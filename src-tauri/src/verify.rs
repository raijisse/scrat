//! `scrat-server --verify-storage [--against-db] [--offline]` : les JSON du
//! dossier de données redonnent-ils exactement la base SQLite ?
//!
//! - sans `--against-db` : répétition à blanc de la migration — import dans
//!   une base jetable hors du dossier de données (rien n'y est écrit) ;
//! - avec `--against-db` : comparaison avec `scrat.db` (après la migration).
//!
//! Comparé, agrégat par agrégat : configuration, profils, profils avec
//! données, foyers, liens de partage, `AppData` de chaque profil (égalité
//! exacte), puis le tableau de bord de chaque profil (`assemble_dashboard`)
//! calculé sur les deux stores avec les mêmes entrées figées (cours, clôtures,
//! jour) ; plus `PRAGMA integrity_check` et `foreign_key_check`. 0 écart =
//! code de sortie 0.
//!
//! Seule tolérance, dans les tableaux de bord : 1e-12 en relatif sur un
//! nombre — des sommes sur les valeurs d'un HashMap (répartition, fiscalité
//! latente) changent de dernier chiffre d'un calcul à l'autre, même sur un
//! seul backend. Les données elles-mêmes sont comparées exactement.

use crate::commands::{assemble_dashboard, frozen_inputs};
use crate::price_history::PriceHistory;
use crate::quotes::{self, QuoteData};
use crate::storage::migrate::{
    audit, diff_instances, diff_values, fingerprint_changes, json_fingerprint, Audit, Diff, FileHash, Instance,
    MigrationError, META_FILES, META_FINGERPRINT, META_IMPORTED_AT, META_SYNCED_AT, META_SYNCED_WRITES,
};
use crate::storage::sqlite::{open_unchanged, DB_FILE};
use crate::storage::{JsonStore, SqliteStore};
use chrono::NaiveDate;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Écart relatif admis entre deux nombres d'un tableau de bord (ordre de sommation).
pub const DASHBOARD_TOLERANCE: f64 = 1e-12;

#[derive(Debug, Clone, Copy, Default)]
pub struct VerifyOptions {
    /// Comparer à `scrat.db` plutôt qu'à un import à blanc.
    pub against_db: bool,
    /// Aucun cours en direct (réseau coupé) : lignes valorisées au PRU.
    pub offline: bool,
}

#[derive(Debug, Default)]
pub struct VerifyReport {
    pub lines: Vec<String>,
    pub diffs: Vec<Diff>,
    /// Nombre total d'écarts (les `diffs` en listent une partie).
    pub total: usize,
    /// Nombres égaux à `DASHBOARD_TOLERANCE` près (agrégat et chemin).
    pub tolerated: Vec<String>,
    /// Orphelins ou doublons trouvés dans les JSON (bloquent la migration).
    pub audit: Option<Audit>,
}

impl VerifyReport {
    pub fn ok(&self) -> bool {
        self.total == 0 && self.audit.as_ref().is_none_or(Audit::is_clean)
    }

    pub fn render(&self) -> String {
        let mut out = String::new();
        for l in &self.lines {
            out.push_str(l);
            out.push('\n');
        }
        if let Some(a) = self.audit.as_ref().filter(|a| !a.is_clean()) {
            out.push_str(&a.render());
        }
        for d in &self.diffs {
            out.push_str(&format!("  écart : {d}\n"));
        }
        if !self.tolerated.is_empty() {
            // Chemins généralisés (indices de tableaux masqués), une fois chacun.
            let paths: std::collections::BTreeSet<String> = self
                .tolerated
                .iter()
                .map(|p| {
                    let path = p.split_once(" $").map_or(p.as_str(), |(_, path)| path);
                    let mut out = String::from("$");
                    let mut in_index = false;
                    for c in path.chars() {
                        match c {
                            '[' => {
                                in_index = true;
                                out.push_str("[*]");
                            }
                            ']' => in_index = false,
                            _ if in_index => {}
                            _ => out.push(c),
                        }
                    }
                    out
                })
                .collect();
            out.push_str(&format!(
                "({} nombre(s) de tableau de bord égaux à {DASHBOARD_TOLERANCE:e} près — sommes sur un HashMap, \
                 ordre d'addition variable : {})\n",
                self.tolerated.len(),
                paths.into_iter().collect::<Vec<_>>().join(", ")
            ));
        }
        let orphans = self.audit.as_ref().map_or(0, |a| a.orphans.len() + a.duplicates.len() + a.invalid_profiles.len());
        if self.ok() {
            out.push_str("Résultat : 0 écart\n");
        } else {
            out.push_str(&format!("Résultat : {} écart(s), {} orphelin(s) ou doublon(s)\n", self.total, orphans));
        }
        out
    }
}

/// Dossier jetable, effacé à la fin (base de l'import à blanc).
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> std::io::Result<Self> {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("scrat-verify-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        Ok(Scratch(dir))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Cours en direct de toutes les lignes de l'instance (et des indices et
/// devises utiles), une fois : les deux stores calculent sur les mêmes.
pub async fn live_quotes(inst: &Instance) -> HashMap<String, QuoteData> {
    let mut tickers: Vec<String> = inst.data.values().flat_map(|d| d.positions.iter().map(|p| p.ticker.clone())).collect();
    tickers.extend(crate::benchmark::BENCHMARK_TICKERS.iter().map(|t| t.to_string()));
    tickers.sort();
    tickers.dedup();
    let mut found = quotes::fetch_quotes(&tickers).await;
    let mut fx: Vec<String> = Vec::new();
    for d in inst.data.values() {
        fx.extend(crate::commands::portfolio::needed_fx_tickers(&found, &d.currency));
    }
    fx.sort();
    fx.dedup();
    if !fx.is_empty() {
        found.extend(quotes::fetch_quotes(&fx).await);
    }
    found
}

fn short_digest(d: &str) -> &str {
    &d[..16.min(d.len())]
}

/// Compare les JSON de `base` à une base SQLite (voir l'en-tête du module).
/// `prices` : le cache des clôtures, lu tel quel (jamais réécrit).
pub async fn verify_storage(
    base: &Path,
    prices: &PriceHistory,
    opts: VerifyOptions,
    today: NaiveDate,
) -> Result<VerifyReport, MigrationError> {
    let mut report = VerifyReport::default();
    let fingerprint = json_fingerprint(base)?;
    if fingerprint.files.is_empty() {
        return Err(MigrationError::Refused(format!("aucun fichier de données JSON dans {}", base.display())));
    }
    report.lines.push(format!(
        "JSON : {} fichier(s) dans {}, empreinte {}",
        fingerprint.files.len(),
        base.display(),
        short_digest(&fingerprint.digest)
    ));
    let json = JsonStore::open_read_only(base);
    let inst = Instance::read(&json)?;
    let found = audit(&inst);
    let clean = found.is_clean();
    report.audit = Some(found);
    if !clean && !opts.against_db {
        report.lines.push("Import à blanc impossible : orphelins ou doublons (voir --purge-orphans).".into());
        return Ok(report);
    }

    let scratch;
    let view;
    let blank;
    let store: &SqliteStore = if opts.against_db {
        let db = base.join(DB_FILE);
        if !db.exists() {
            return Err(MigrationError::Refused(format!("{} n'existe pas : lancer d'abord --migrate-storage", db.display())));
        }
        // Vérifier ne change pas la base : d'un format plus ancien, elle est
        // lue sur une copie mise à niveau (l'image d'avant la relit ensuite).
        view = open_unchanged(base)?;
        let store = &view.store;
        if !view.is_live() {
            report.lines.push("Base d'un format plus ancien : comparée sur une copie mise à niveau, laissée telle quelle".into());
        }
        let synced_at = match store.meta(META_SYNCED_AT)? {
            Some(at) => Some(at),
            None => store.meta(META_IMPORTED_AT)?,
        };
        let digest = store.meta(META_FINGERPRINT)?;
        let at_sync: u64 = store.meta(META_SYNCED_WRITES)?.and_then(|v| v.parse().ok()).unwrap_or(0);
        let writes = store.writes()?.0.saturating_sub(at_sync);
        match (synced_at, digest) {
            (Some(at), Some(d)) if d == fingerprint.digest => report.lines.push(format!(
                "Base : {} synchronisée avec ces JSON le {at} (import ou --dump-json), JSON inchangés depuis, \
                 {writes} écriture(s) en base depuis",
                db.display()
            )),
            (Some(at), _) => {
                let stored: Vec<FileHash> =
                    store.meta(META_FILES)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
                report.lines.push(format!(
                    "Base : {} synchronisée le {at} ; JSON modifiés depuis : {} ; {writes} écriture(s) en base depuis",
                    db.display(),
                    fingerprint_changes(&stored, &fingerprint.files).join(", ")
                ));
            }
            (None, _) => report.lines.push(format!("Base : {} (sans import JSON enregistré)", db.display())),
        }
        store
    } else {
        scratch = Scratch::new()?;
        blank = SqliteStore::open_file(&scratch.0, scratch.0.join(DB_FILE))?;
        blank.import_instance(&inst)?;
        report.lines.push("Base : import à blanc dans un dossier temporaire (rien n'est écrit dans le dossier de données)".into());
        &blank
    };

    let back = Instance::read(store)?;
    let (diffs, total) = diff_instances(&inst, &back);
    report.diffs.extend(diffs);
    report.total += total;
    let entries: usize = inst.data.values().map(|d| d.entries.len()).sum();
    report.lines.push(format!(
        "Agrégats : config, {} profil(s) listé(s), {} avec données, {} saisie(s), {} foyer(s), {} lien(s) de partage — {}",
        inst.profiles.len(),
        inst.data.len(),
        entries,
        inst.households.households.len(),
        inst.shares.tokens.len(),
        if total == 0 { "identiques".to_string() } else { format!("{total} écart(s)") }
    ));
    store.integrity_check()?;
    report.lines.push("Intégrité SQLite (integrity_check, foreign_key_check) : ok".into());

    let quotes = if opts.offline { HashMap::new() } else { live_quotes(&inst).await };
    report.lines.push(format!(
        "Tableaux de bord au {today} : {} cours en direct{}, {} titre(s) en cache de clôtures",
        quotes.len(),
        if opts.offline { " (--offline)" } else { "" },
        prices.prices.len()
    ));
    for id in inst.all_profile_ids() {
        let left = assemble_dashboard(frozen_inputs(&json, &id, &quotes, prices, today)?, today);
        let right = assemble_dashboard(frozen_inputs(store, &id, &quotes, prices, today)?, today);
        let to_value = |d| serde_json::to_value(d).map_err(crate::storage::StorageError::from);
        let (l, r) = (to_value(&left)?, to_value(&right)?);
        let what = format!("tableau de bord de {id}");
        let n = diff_values(&what, &l, &r, DASHBOARD_TOLERANCE, &mut report.diffs, &mut report.tolerated);
        report.total += n;
        report.lines.push(format!("  {id} : {}", if n == 0 { "identique".to_string() } else { format!("{n} écart(s)") }));
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::contract::{households_fixture, rich_data, small_data};
    use crate::storage::migrate::migrate;
    use crate::storage::{ops, write_with, Profile, ShareKind, ShareTarget, Store};
    use crate::testutil::TempDir;

    fn profile(id: &str) -> Profile {
        Profile { id: id.into(), name: id.into(), color: "#000".into(), birth_year: None }
    }

    fn tree(dir: &Path) {
        let s = JsonStore::new(dir);
        ops::add_profile(&s, profile("eva")).unwrap();
        ops::add_profile(&s, profile("regis")).unwrap();
        ops::replace_data(&s, "eva", rich_data()).unwrap();
        ops::replace_data(&s, "regis", small_data()).unwrap();
        write_with(&s, |uow| {
            uow.put_households(households_fixture());
            Ok(())
        })
        .unwrap();
        ops::add_share(&s, "Marie".into(), None, ShareTarget::Profile("eva".into()), ShareKind::Read).unwrap();
        s.config_or_init().unwrap();
    }

    fn run(dir: &Path, against_db: bool) -> VerifyReport {
        let today = NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let opts = VerifyOptions { against_db, offline: true };
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(verify_storage(dir, &PriceHistory::default(), opts, today))
            .unwrap()
    }

    fn listing(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort();
        names
    }

    #[test]
    fn zero_diff_before_and_after_migration_then_a_tampered_amount_is_caught() {
        let dir = TempDir::new("verify-tamper");
        tree(dir.path());
        let before = listing(dir.path());

        // À blanc : rien n'est écrit dans le dossier de données.
        let dry = run(dir.path(), false);
        assert!(dry.ok(), "{}", dry.render());
        let text = dry.render();
        assert!(text.contains("import à blanc") && text.contains("Résultat : 0 écart"), "{text}");
        assert!(text.contains("eva : identique") && text.contains("regis : identique"), "{text}");
        assert_eq!(listing(dir.path()), before, "aucun fichier créé");

        migrate(dir.path()).unwrap();
        let after = run(dir.path(), true);
        assert!(after.ok(), "{}", after.render());
        assert!(after.render().contains("JSON inchangés depuis"), "{}", after.render());

        // Un montant altéré dans la base : l'agrégat et le tableau de bord le disent.
        let conn = rusqlite::Connection::open(dir.path().join(DB_FILE)).unwrap();
        conn.execute("UPDATE entries SET balance = balance + 1 WHERE profile_id = 'eva' AND id = 'e3'", []).unwrap();
        drop(conn);
        let tampered = run(dir.path(), true);
        assert!(!tampered.ok());
        let found: Vec<(String, String)> = tampered.diffs.iter().map(|d| (d.what.clone(), d.path.clone())).collect();
        assert!(found.contains(&("données de eva".into(), "$.entries[0].balance".into())), "{found:?}");
        assert!(found.iter().any(|(what, _)| what == "tableau de bord de eva"), "{found:?}");
        assert!(tampered.render().contains("13000.0 ≠ 13001.0"), "{}", tampered.render());

        // Des JSON réécrits après l'import sont signalés comme tels.
        ops::set_currency(&JsonStore::new(dir.path()), "regis", "CHF".into()).unwrap();
        let stale = run(dir.path(), true);
        assert!(!stale.ok());
        assert!(stale.render().contains("JSON modifiés depuis : modifié : regis/data.json"), "{}", stale.render());
    }

    #[test]
    fn operations_are_verified_like_the_rest_and_a_tampered_effect_is_caught() {
        use crate::storage::operations::{apply_batch, Batch, Op, ValuationTarget};
        let dir = TempDir::new("verify-operations");
        tree(dir.path());
        let today = NaiveDate::from_ymd_opt(2026, 11, 12).unwrap();
        let ops = vec![
            Op::Deposit { account_id: "pea".into(), date: today, amount: 25.0, deductible: false },
            Op::Sell { account_id: "pea".into(), date: today, position_id: "cw8".into(), shares: 2.5, price: 410.0, fees: 0.0 },
            Op::PropertyValuation {
                date: today,
                estimated_value: 315_000.0,
                crd: Some(170_000.0),
                targets: vec![ValuationTarget { profile_id: "eva".into(), property_id: "maison".into() }],
            },
        ];
        apply_batch(&JsonStore::new(dir.path()), "eva", Batch { ops, replaces: vec![], expected_cash: None }, today).unwrap();

        let dry = run(dir.path(), false);
        assert!(dry.ok(), "{}", dry.render());
        migrate(dir.path()).unwrap();
        let after = run(dir.path(), true);
        assert!(after.ok(), "{}", after.render());

        let conn = rusqlite::Connection::open(dir.path().join(DB_FILE)).unwrap();
        conn.execute("UPDATE operations SET effects = '[]' WHERE profile_id = 'eva' AND kind = 'sell'", []).unwrap();
        drop(conn);
        let tampered = run(dir.path(), true);
        assert!(!tampered.ok());
        let found: Vec<(String, String)> = tampered.diffs.iter().map(|d| (d.what.clone(), d.path.clone())).collect();
        assert!(found.contains(&("données de eva".into(), "$.operations[1].effects".into())), "{found:?}");
        assert!(found.iter().any(|(what, path)| what == "tableau de bord de eva" && path.starts_with("$.operations")), "{found:?}");
    }

    #[test]
    fn loans_are_verified_like_the_rest_and_a_tampered_loan_or_crd_is_caught() {
        let dir = TempDir::new("verify-loans");
        tree(dir.path());
        assert_eq!(JsonStore::new(dir.path()).load_data("eva").unwrap().loans.len(), 3);
        let dry = run(dir.path(), false);
        assert!(dry.ok(), "{}", dry.render());
        migrate(dir.path()).unwrap();
        let after = run(dir.path(), true);
        assert!(after.ok(), "{}", after.render());

        let conn = rusqlite::Connection::open(dir.path().join(DB_FILE)).unwrap();
        conn.execute("UPDATE loans SET principal = principal + 1 WHERE profile_id = 'eva' AND id = 'pret'", []).unwrap();
        // CRD saisi d'un bien à crédit : sans effet sur le tableau de bord, mais une donnée.
        conn.execute("UPDATE property_updates SET crd = NULL WHERE profile_id = 'eva' AND id = 'u1'", []).unwrap();
        drop(conn);
        let tampered = run(dir.path(), true);
        assert!(!tampered.ok());
        let found: Vec<(String, String)> = tampered.diffs.iter().map(|d| (d.what.clone(), d.path.clone())).collect();
        assert!(found.contains(&("données de eva".into(), "$.loans[0].principal".into())), "{found:?}");
        assert!(found.contains(&("données de eva".into(), "$.property_updates[1].crd".into())), "{found:?}");
        // Le capital change l'échéancier, donc le CRD, l'historique et le patrimoine.
        assert!(found.iter().any(|(what, path)| what == "tableau de bord de eva" && path.starts_with("$.history")), "{found:?}");
    }

    #[test]
    fn plans_are_verified_like_the_rest_and_a_tampered_occurrence_is_caught() {
        let dir = TempDir::new("verify-plans");
        tree(dir.path());
        let eva = JsonStore::new(dir.path()).load_data("eva").unwrap();
        assert_eq!((eva.plans.len(), eva.plan_occurrences.len()), (2, 3));
        let dry = run(dir.path(), false);
        assert!(dry.ok(), "{}", dry.render());
        migrate(dir.path()).unwrap();
        let after = run(dir.path(), true);
        assert!(after.ok(), "{}", after.render());

        let conn = rusqlite::Connection::open(dir.path().join(DB_FILE)).unwrap();
        conn.execute("UPDATE plans SET amount = 260 WHERE profile_id = 'eva' AND id = 'dca'", []).unwrap();
        conn.execute("DELETE FROM plan_occurrences WHERE profile_id = 'eva' AND date = '2026-03-31'", []).unwrap();
        drop(conn);
        let tampered = run(dir.path(), true);
        assert!(!tampered.ok());
        let found: Vec<(String, String)> = tampered.diffs.iter().map(|d| (d.what.clone(), d.path.clone())).collect();
        assert!(found.contains(&("données de eva".into(), "$.plans[0].amount".into())), "{found:?}");
        assert!(found.iter().any(|(what, path)| what == "données de eva" && path.starts_with("$.plan_occurrences")), "{found:?}");
        // Mars redevient dû : le tableau de bord le dit aussi.
        assert!(
            found.iter().any(|(what, path)| what == "tableau de bord de eva" && path.starts_with("$.due_occurrences")),
            "{found:?}"
        );
    }

    #[test]
    fn orphans_are_listed_and_block_the_dry_run() {
        let dir = TempDir::new("verify-orphans");
        tree(dir.path());
        write_with(&JsonStore::new(dir.path()), |uow| {
            let d = uow.data_mut("regis")?;
            let mut e = d.entries[0].clone();
            e.id = "perdue".into();
            e.account_id = "disparu".into();
            d.entries.push(e);
            Ok(())
        })
        .unwrap();
        let report = run(dir.path(), false);
        assert!(!report.ok());
        let text = report.render();
        assert!(text.contains("regis | saisie | perdue") && text.contains("compte disparu"), "{text}");
        assert!(!dir.path().join(DB_FILE).exists());
    }
}
