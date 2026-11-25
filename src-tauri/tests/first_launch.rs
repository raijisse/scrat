//! Premier lancement neutre + garantie « no-op » pour une instance existante.
//!
//! - Une installation neuve ne crée AUCUN profil ni compte : ni à la lecture,
//!   ni au démarrage. Le 1er profil vient de l'onboarding (POST /api/profiles).
//! - Une instance déjà peuplée (plusieurs profils avec leurs données) doit
//!   rester octet pour octet identique après les lectures du démarrage :
//!   aucun reseed, aucun renommage d'id, aucun fichier ajouté.

mod common;

use scrat_lib::storage::{self, AppData, Profile};
use std::collections::BTreeMap;
use std::path::Path;

/// Tous les fichiers sous `dir` (chemin relatif → contenu), pour comparer un
/// dossier de données avant / après.
fn snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(base: &Path, cur: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for entry in std::fs::read_dir(cur).unwrap() {
            let p = entry.unwrap().path();
            if p.is_dir() {
                walk(base, &p, out);
            } else {
                let rel = p.strip_prefix(base).unwrap().to_string_lossy().to_string();
                out.insert(rel, std::fs::read(&p).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, dir, &mut out);
    out
}

#[test]
fn fresh_install_has_no_profile_and_writes_nothing_on_read() {
    let t = common::TestEnv::new("first-launch-fresh");
    let dir = t.data_dir();

    let profiles = t.store().profiles().unwrap();
    assert!(profiles.is_empty(), "aucun profil semé à l'installation");

    let data = t.store().load_data("alice").unwrap();
    assert!(data.accounts.is_empty(), "aucun compte semé");
    assert!(data.entries.is_empty());

    assert!(snapshot(&dir).is_empty(), "une lecture ne doit rien écrire : {:?}", snapshot(&dir).keys());
}

#[test]
fn new_profile_starts_empty() {
    let t = common::TestEnv::new("first-launch-new-profile");
    storage::ops::add_profile(t.store(), Profile { id: "camille".into(), name: "Camille".into(), color: "#7c3aed".into(), birth_year: None }).unwrap();

    let profiles = t.store().profiles().unwrap();
    assert_eq!(profiles.len(), 1, "seul le profil créé par l'onboarding existe");
    assert_eq!(profiles[0].name, "Camille");

    let data = t.store().load_data("camille").unwrap();
    assert!(data.accounts.is_empty() && data.entries.is_empty() && data.positions.is_empty());
    assert!(data.ultimate_target.is_none());
}

#[test]
fn empty_data_has_no_owner_specific_content() {
    let data = AppData::empty();
    assert!(data.accounts.is_empty());
    let json = serde_json::to_string(&data).unwrap().to_lowercase();
    for needle in ["regis", "picta", "livret"] {
        assert!(!json.contains(needle), "AppData::empty() ne doit rien contenir de « {needle} »");
    }
}

/// Instance du propriétaire : 3 profils peuplés, dont un id « regis » et des
/// comptes aux ids historiques (livret-a, per…). Rien ne doit bouger.
#[test]
fn existing_multi_profile_instance_is_untouched_by_startup_reads() {
    let t = common::TestEnv::new("first-launch-existing");
    let dir = t.data_dir();

    let profiles_json = r##"{
  "profiles": [
    { "id": "regis", "name": "Régis", "color": "#00ff9f" },
    { "id": "eva", "name": "Eva", "color": "#f472b6" },
    { "id": "bianca", "name": "Bianca", "color": "#06b6d4" }
  ]
}"##;
    std::fs::write(dir.join("profiles.json"), profiles_json).unwrap();
    // Fichiers « anciens » : sans schema_version, avec des ids semés historiques.
    let legacy = |label: &str, balance: f64| format!(
        r##"{{"accounts":[{{"id":"livret-a","label":"{label}","initial_balance":{balance},"target":1000.0,"color":"#00ff9f","envelope_type":"livret_a"}}],"entries":[{{"id":"e1","account_id":"livret-a","date":"2026-03-01","contribution":100.0,"balance":{balance}}}],"objective_deadline":"2026-12-31"}}"##
    );
    for (id, label, bal) in [("regis", "Livret A", 18700.0), ("eva", "Livret A Eva", 21000.0), ("bianca", "Livret Bianca", 300.0)] {
        std::fs::create_dir_all(dir.join(id)).unwrap();
        std::fs::write(dir.join(id).join("data.json"), legacy(label, bal)).unwrap();
    }
    let before = snapshot(&dir);

    // Ce que fait le serveur au démarrage et à l'ouverture de l'app.
    let profiles = t.store().profiles().unwrap();
    let ids: Vec<_> = profiles.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["regis", "eva", "bianca"], "ids et ordre conservés");
    for p in &profiles {
        let data = t.store().load_data(&p.id).unwrap();
        assert_eq!(data.accounts.len(), 1, "{} garde ses comptes", p.id);
        assert_eq!(data.entries.len(), 1, "{} garde ses saisies", p.id);
    }

    assert_eq!(snapshot(&dir), before, "aucune écriture, aucun reseed, aucun fichier ajouté");
}

/// Un fichier « ancien » (sans schema_version) reste lisible, et une écriture
/// ne perd aucune donnée : seul le numéro de schéma est ajouté.
#[test]
fn legacy_file_without_schema_version_roundtrips_on_write() {
    let t = common::TestEnv::new("first-launch-legacy-write");
    let dir = t.data_dir();
    std::fs::create_dir_all(dir.join("eva")).unwrap();
    std::fs::write(
        dir.join("eva").join("data.json"),
        r##"{"accounts":[{"id":"pea","label":"PEA","initial_balance":5000.0,"target":0.0,"color":"#fff","envelope_type":"pea"}],"entries":[],"objective_deadline":"2026-12-31"}"##,
    ).unwrap();

    storage::ops::set_currency(t.store(), "eva", "EUR".into()).unwrap();
    let raw: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("eva").join("data.json")).unwrap()).unwrap();
    assert_eq!(raw["schema_version"], storage::SCHEMA_VERSION);
    assert_eq!(raw["accounts"][0]["id"], "pea", "l'id du compte ne change pas");
    assert_eq!(raw["accounts"][0]["initial_balance"], 5000.0);
}

#[test]
fn file_from_a_newer_schema_is_refused() {
    let t = common::TestEnv::new("first-launch-too-new");
    let dir = t.data_dir();
    std::fs::create_dir_all(dir.join("eva")).unwrap();
    let future = storage::SCHEMA_VERSION + 1;
    std::fs::write(
        dir.join("eva").join("data.json"),
        format!(r#"{{"schema_version":{future},"accounts":[],"entries":[],"objective_deadline":"2026-12-31"}}"#),
    ).unwrap();
    let err = t.store().load_data("eva").expect_err("un fichier plus récent que le serveur doit être refusé");
    assert!(err.to_string().contains("plus récente"), "message clair : {err}");
    // Et rien n'a été écrasé par une écriture.
    assert!(storage::ops::set_currency(t.store(), "eva", "USD".into()).is_err());
}

#[test]
fn profile_ids_are_validated() {
    let t = common::TestEnv::new("first-launch-ids");
    for bad in ["../escape", "a/b", "", "Regis", ".hidden", "_trash", "cache"] {
        assert!(storage::validate_profile_id(bad).is_err(), "« {bad} » doit être refusé");
        assert!(t.store().load_data(bad).is_err(), "load_data(« {bad} ») doit être refusé");
    }
    for ok in ["regis", "eva", "bianca", "camille-2", "t", "smoketest"] {
        assert!(storage::validate_profile_id(ok).is_ok(), "« {ok} » doit être accepté");
    }
    let err = storage::ops::add_profile(t.store(), Profile { id: "../x".into(), name: "X".into(), color: "#000".into(), birth_year: None });
    assert!(err.is_err());
}
