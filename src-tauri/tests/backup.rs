//! Export / restauration de toute l'instance (profils, données, foyers).
//! Format : un JSON unique versionné (`format` + `schema_version`).
//! Exclus : config.json (code d'accès), shares.json (liens de partage),
//! cache des cours, corbeille et sauvegardes.

mod common;

use scrat_lib::backup::{self, ExportBundle, EXPORT_FORMAT};
use scrat_lib::storage::{self, Declarant, EnvelopeType, Household, Profile, StorageError, SCHEMA_VERSION};

fn profile(id: &str, name: &str) -> Profile {
    Profile { id: id.into(), name: name.into(), color: "#7c3aed".into(), birth_year: None }
}

/// Instance « Camille & Sam » : 2 profils, des comptes, une saisie, un foyer,
/// un code d'accès et un lien de partage (qui ne doivent PAS sortir).
fn seed_instance(t: &common::TestEnv) {
    storage::ops::add_profile(t.store(), profile("camille", "Camille")).unwrap();
    storage::ops::add_profile(t.store(), profile("sam", "Sam")).unwrap();
    let a = storage::ops::add_account(t.store(), "camille", "Livret A".into(), EnvelopeType::LivretA, 1000.0, 0.0, None, None).unwrap();
    storage::ops::add_entry(t.store(), "camille", a.id, chrono::NaiveDate::from_ymd_opt(2026, 3, 1).unwrap(), 100.0, 1100.0, false).unwrap();
    storage::ops::add_account(t.store(), "sam", "PEA".into(), EnvelopeType::Pea, 5000.0, 0.0, None, None).unwrap();
    storage::ops::set_household(t.store(), Household {
        id: "foyer".into(), label: "Foyer".into(), parts: 2.0,
        declarants: vec![
            Declarant { profile_id: "camille".into(), taxable_income: 40000.0, ceiling_mode: Default::default(), ceiling_amount: None, ..Default::default() },
            Declarant { profile_id: "sam".into(), taxable_income: 30000.0, ceiling_mode: Default::default(), ceiling_amount: None, ..Default::default() },
        ],
        mutualize_ceilings: false, modified_at: chrono::Utc::now(),
        ..Default::default()
    }).unwrap();
    t.store().config_or_init().unwrap();
    storage::ops::add_share(t.store(), "Parent".into(), None, storage::ShareTarget::Profile("camille".into()), storage::ShareKind::Read).unwrap();
}

#[test]
fn export_contains_profiles_data_households_but_no_secrets() {
    let t = common::TestEnv::new("backup-export");
    seed_instance(&t);
    let token = t.store().config_or_init().unwrap().0.web_token;
    let share = t.store().shares().unwrap().tokens[0].token.clone();

    let bundle = backup::export_bundle(t.store()).unwrap();
    assert_eq!(bundle.format, EXPORT_FORMAT);
    assert_eq!(bundle.schema_version, SCHEMA_VERSION);
    assert_eq!(bundle.profiles.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["camille", "sam"]);
    assert_eq!(bundle.data["camille"].entries.len(), 1);
    assert_eq!(bundle.data["sam"].accounts[0].label, "PEA");
    assert_eq!(bundle.households.households.len(), 1);

    let json = serde_json::to_string(&bundle).unwrap();
    assert!(!json.contains(&token), "le code d'accès ne sort jamais dans un export");
    assert!(!json.contains(&share), "les liens de partage ne sortent pas");
}

#[test]
fn export_then_restore_on_a_new_instance_roundtrips() {
    let bundle_json = {
        let t = common::TestEnv::new("backup-roundtrip-src");
        seed_instance(&t);
        serde_json::to_string(&backup::export_bundle(t.store()).unwrap()).unwrap()
    };
    let t = common::TestEnv::new("backup-roundtrip-dst");
    let dir = t.data_dir();
    let bundle: ExportBundle = backup::parse_bundle(bundle_json.as_bytes()).unwrap();
    let report = backup::import_bundle(t.store(), bundle).unwrap();
    assert_eq!(report.profiles, 2);

    let ids: Vec<_> = t.store().profiles().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["camille", "sam"]);
    assert_eq!(t.store().load_data("camille").unwrap().entries[0].balance, 1100.0);
    assert_eq!(t.store().load_data("sam").unwrap().accounts[0].initial_balance, 5000.0);
    assert_eq!(t.store().households().unwrap().households[0].declarants.len(), 2);
    assert!(!dir.join("shares.json").exists(), "aucun lien de partage importé");
}

#[test]
fn restore_keeps_a_copy_of_the_previous_state_and_trashes_removed_profiles() {
    let t = common::TestEnv::new("backup-restore-backup");
    let dir = t.data_dir();
    seed_instance(&t);
    let camille_before = std::fs::read(dir.join("camille").join("data.json")).unwrap();
    let profiles_before = std::fs::read(dir.join("profiles.json")).unwrap();

    // Sauvegarde ne contenant que « sam », avec d'autres données.
    let mut bundle = backup::export_bundle(t.store()).unwrap();
    bundle.profiles.retain(|p| p.id == "sam");
    bundle.data.retain(|k, _| k == "sam");
    bundle.data.get_mut("sam").unwrap().accounts[0].label = "PEA restauré".into();
    bundle.households.households.clear();

    let report = backup::import_bundle(t.store(), bundle).unwrap();
    let backup_dir = dir.join(&report.backup);
    assert!(report.backup.starts_with("_backups/"), "{}", report.backup);
    assert_eq!(std::fs::read(backup_dir.join("camille").join("data.json")).unwrap(), camille_before, "état précédent conservé");
    assert_eq!(std::fs::read(backup_dir.join("profiles.json")).unwrap(), profiles_before);
    assert!(backup_dir.join("households.json").exists());

    let ids: Vec<_> = t.store().profiles().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["sam"]);
    assert_eq!(t.store().load_data("sam").unwrap().accounts[0].label, "PEA restauré");
    assert!(!dir.join("camille").exists(), "profil absent de la sauvegarde : retiré de la liste active…");
    let trashed: Vec<_> = std::fs::read_dir(dir.join(storage::TRASH_DIR)).unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
    assert!(trashed.iter().any(|n| n.ends_with("-camille")), "…mais déplacé en corbeille, pas effacé : {trashed:?}");
    assert!(dir.join("config.json").exists(), "le code d'accès de l'instance ne change pas");
}

#[test]
fn restore_refuses_a_newer_file_and_changes_nothing() {
    let t = common::TestEnv::new("backup-too-new");
    let dir = t.data_dir();
    seed_instance(&t);
    let before = std::fs::read(dir.join("camille").join("data.json")).unwrap();

    let newer = format!(r#"{{"format":"{EXPORT_FORMAT}","schema_version":{},"profiles":[],"data":{{}}}}"#, SCHEMA_VERSION + 1);
    let err = backup::parse_bundle(newer.as_bytes()).expect_err("fichier plus récent refusé");
    assert!(matches!(err, StorageError::TooNew { .. }), "{err}");

    let mut bundle = backup::export_bundle(t.store()).unwrap();
    bundle.data.get_mut("sam").unwrap().schema_version = SCHEMA_VERSION + 1;
    assert!(matches!(backup::import_bundle(t.store(), bundle), Err(StorageError::TooNew { .. })));

    assert_eq!(std::fs::read(dir.join("camille").join("data.json")).unwrap(), before);
    assert!(!dir.join("_backups").exists(), "rien n'a été touché");
}

#[test]
fn restore_rejects_malformed_bundles() {
    let t = common::TestEnv::new("backup-malformed");
    for bad in [
        r#"{"accounts":[]}"#.to_string(),
        "pas du json".to_string(),
        format!(r#"{{"format":"autre-chose","schema_version":1,"profiles":[]}}"#),
    ] {
        assert!(matches!(backup::parse_bundle(bad.as_bytes()), Err(StorageError::Invalid(_))), "{bad}");
    }
    let base = |profiles: &str, data: &str| format!(r#"{{"format":"{EXPORT_FORMAT}","schema_version":1,"profiles":{profiles},"data":{data}}}"#);
    let empty_data = r#"{"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}"#;
    for (profiles, data) in [
        ("[]".to_string(), "{}".to_string()),                                                       // aucun profil
        (r##"[{"id":"../x","name":"X","color":"#000"}]"##.to_string(), "{}".to_string()),           // id invalide
        (r##"[{"id":"a","name":"A","color":"#000"},{"id":"a","name":"B","color":"#000"}]"##.to_string(), "{}".to_string()), // doublon
        (r##"[{"id":"a","name":"A","color":"#000"}]"##.to_string(), format!(r#"{{"zzz":{empty_data}}}"#)), // données orphelines
    ] {
        let bundle = backup::parse_bundle(base(&profiles, &data).as_bytes()).unwrap();
        // Id invalide → InvalidProfile (validateur unique des ids), le reste → Invalid ; 400 tous deux.
        assert!(
            matches!(backup::import_bundle(t.store(), bundle), Err(StorageError::Invalid(_) | StorageError::InvalidProfile(_))),
            "{profiles} / {data}"
        );
    }
    assert!(t.store().profiles().unwrap().is_empty());
}

#[test]
fn restore_drops_orphans_and_lists_them_but_refuses_duplicates_without_a_copy() {
    let t = common::TestEnv::new("backup-orphans");
    seed_instance(&t);
    let mut bundle = backup::export_bundle(t.store()).unwrap();
    let camille = bundle.data.get_mut("camille").unwrap();
    let mut orphan = camille.entries[0].clone();
    orphan.id = "orpheline".into();
    orphan.account_id = "compte-supprime".into();
    camille.entries.push(orphan);

    let mut duplicated = bundle.clone();
    let first = duplicated.data["camille"].entries[0].clone();
    duplicated.data.get_mut("camille").unwrap().entries.push(first);
    let err = backup::import_bundle(t.store(), duplicated).unwrap_err();
    assert!(matches!(err, StorageError::Invalid(_)) && err.to_string().contains("camille | saisie"), "{err}");
    assert!(!t.data_dir().join("_backups").exists(), "refus avant toute copie");

    let report = backup::import_bundle(t.store(), bundle).unwrap();
    assert_eq!(report.dropped.len(), 1);
    assert_eq!((report.dropped[0].profile.as_str(), report.dropped[0].kind.as_str()), ("camille", "saisie"));
    assert_eq!(report.dropped[0].missing, "compte compte-supprime");
    assert_eq!(t.store().load_data("camille").unwrap().entries.len(), 1, "l'orpheline n'est pas écrite");
}
